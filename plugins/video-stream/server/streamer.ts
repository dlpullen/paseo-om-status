import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, open, readFile, realpath, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  DEFAULT_CHUNK_BYTES,
  VIDEO_EXTENSIONS,
  type VideoSegmentInfo,
  type VideoStreamManifest,
} from "../shared/video-stream.ts";
import { parseFmp4Playlist } from "./m3u8.ts";
import { extractMp4MimeCodec } from "./mp4-codecs.ts";

const execFileAsync = promisify(execFile);

const ALLOWED_EXTENSIONS = new Set<string>(VIDEO_EXTENSIONS);
const MAX_CACHED_SESSIONS = 6;
const MAX_CACHE_BYTES = 1024 * 1024 * 1024; // 1 GiB
const HLS_TARGET_SECONDS = "3";

interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  pix_fmt?: string;
  width?: number;
  height?: number;
  duration?: string;
}

interface ProbeOutput {
  streams?: ProbeStream[];
  format?: {
    duration?: string;
    size?: string;
  };
}

interface MediaProbe {
  duration: number;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  pixFmt: string | null;
  audioCodec: string | null;
  hasAudio: boolean;
}

interface CachedSession {
  sessionId: string;
  dir: string;
  segmentPaths: string[];
  totalCacheBytes: number;
  lastAccessMs: number;
  manifest: VideoStreamManifest;
}

function rawMimeForExtension(ext: string): string {
  switch (ext) {
    case "mp4":
    case "m4v":
      return "video/mp4";
    case "mov":
      return "video/quicktime";
    case "webm":
      return "video/webm";
    case "ogv":
      return "video/ogg";
    case "mkv":
      return "video/x-matroska";
    default:
      return "video/mp4";
  }
}

async function validateVideoFile(filePath: string): Promise<{
  resolvedPath: string;
  fileName: string;
  ext: string;
  size: number;
  mtimeMs: number;
}> {
  if (!path.isAbsolute(filePath)) {
    throw new Error("Video path must be absolute");
  }

  const resolvedPath = await realpath(filePath);
  const fileStat = await stat(resolvedPath);
  if (!fileStat.isFile()) {
    throw new Error("Target path is not a regular file");
  }

  const fileName = path.basename(resolvedPath);
  const ext = path.extname(fileName).replace(/^\./, "").toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(`Unsupported video extension: .${ext || "(none)"}`);
  }

  return {
    resolvedPath,
    fileName,
    ext,
    size: fileStat.size,
    mtimeMs: fileStat.mtimeMs,
  };
}

async function probeMedia(filePath: string): Promise<MediaProbe> {
  let stdout: string;
  try {
    const result = await execFileAsync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration,size:stream=codec_type,codec_name,pix_fmt,width,height,duration",
        "-of",
        "json",
        filePath,
      ],
      { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 },
    );
    stdout = result.stdout;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") {
      throw new Error("ffprobe was not found on PATH on the Paseo daemon host");
    }
    throw new Error(`ffprobe failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  const parsed = JSON.parse(stdout) as ProbeOutput;
  const streams = parsed.streams ?? [];
  const videoStream = streams.find((s) => s.codec_type === "video");
  if (!videoStream) {
    throw new Error("No video stream found in file");
  }
  const audioStream = streams.find((s) => s.codec_type === "audio");

  const formatDur = Number.parseFloat(parsed.format?.duration ?? "");
  const videoDur = Number.parseFloat(videoStream.duration ?? "");
  const duration =
    Number.isFinite(formatDur) && formatDur > 0
      ? formatDur
      : Number.isFinite(videoDur) && videoDur > 0
        ? videoDur
        : 0;

  return {
    duration,
    width: typeof videoStream.width === "number" && videoStream.width > 0 ? videoStream.width : null,
    height: typeof videoStream.height === "number" && videoStream.height > 0 ? videoStream.height : null,
    videoCodec: videoStream.codec_name?.toLowerCase() ?? null,
    pixFmt: videoStream.pix_fmt?.toLowerCase() ?? null,
    audioCodec: audioStream?.codec_name?.toLowerCase() ?? null,
    hasAudio: Boolean(audioStream),
  };
}

function chooseStreamMode(probe: MediaProbe): "remux" | "audio-transcode" | "transcode" {
  const isMseH264 =
    probe.videoCodec === "h264" &&
    (probe.pixFmt === null || probe.pixFmt === "yuv420p" || probe.pixFmt === "yuvj420p");

  if (!isMseH264) {
    return "transcode";
  }
  if (!probe.hasAudio || probe.audioCodec === "aac") {
    return "remux";
  }
  return "audio-transcode";
}

async function runFfmpegSegment(
  inputPath: string,
  outDir: string,
  mode: "remux" | "audio-transcode" | "transcode",
  hasAudio: boolean,
): Promise<void> {
  const args: string[] = [
    "-v",
    "error",
    "-y",
    "-i",
    inputPath,
    "-map",
    "0:v:0",
  ];

  if (hasAudio) {
    args.push("-map", "0:a:0?");
  }

  if (mode === "remux") {
    args.push("-c", "copy");
  } else if (mode === "audio-transcode") {
    args.push("-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-ac", "2");
  } else {
    args.push(
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "22",
      "-pix_fmt",
      "yuv420p",
      "-g",
      "72",
      "-sc_threshold",
      "0",
    );
    if (hasAudio) {
      args.push("-c:a", "aac", "-b:a", "160k", "-ac", "2");
    }
  }

  args.push(
    "-f",
    "hls",
    "-hls_time",
    HLS_TARGET_SECONDS,
    "-hls_playlist_type",
    "vod",
    "-hls_flags",
    "independent_segments",
    "-hls_segment_type",
    "fmp4",
    "-hls_fmp4_init_filename",
    "init.mp4",
    "-hls_segment_filename",
    path.join(outDir, "seg_%05d.m4s"),
    path.join(outDir, "playlist.m3u8"),
  );

  try {
    await execFileAsync("ffmpeg", args, {
      timeout: 180_000,
      maxBuffer: 4 * 1024 * 1024,
    });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") {
      throw new Error("ffmpeg was not found on PATH on the Paseo daemon host");
    }
    const stderr = (err as { stderr?: string })?.stderr?.trim();
    throw new Error(stderr || (err instanceof Error ? err.message : String(err)));
  }
}

async function readSliceFromFile(
  filePath: string,
  offset: number,
  length: number,
): Promise<Uint8Array> {
  const handle = await open(filePath, "r");
  try {
    const info = await handle.stat();
    if (offset >= info.size) {
      return new Uint8Array(0);
    }
    const toRead = Math.min(length, info.size - offset);
    const buf = new Uint8Array(toRead);
    const { bytesRead } = await handle.read(buf, 0, toRead, offset);
    return bytesRead === toRead ? buf : buf.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

export class VideoStreamManager {
  private readonly cacheRoot: string;
  private readonly sessions = new Map<string, CachedSession>();
  private readonly inflight = new Map<string, Promise<CachedSession>>();

  constructor(cacheRoot?: string) {
    this.cacheRoot =
      cacheRoot ?? path.join(os.tmpdir(), `paseo-video-stream-${process.pid}`);
  }

  async openStream(filePath: string): Promise<VideoStreamManifest> {
    const file = await validateVideoFile(filePath);
    const sessionId = createHash("sha256")
      .update(`${file.resolvedPath}\0${file.size}\0${file.mtimeMs}`)
      .digest("hex")
      .slice(0, 24);

    const existing = this.sessions.get(sessionId);
    if (existing) {
      existing.lastAccessMs = Date.now();
      return existing.manifest;
    }

    const pending = this.inflight.get(sessionId);
    if (pending) {
      const session = await pending;
      session.lastAccessMs = Date.now();
      return session.manifest;
    }

    const task = this.createSession(sessionId, file);
    this.inflight.set(sessionId, task);
    try {
      const session = await task;
      this.sessions.set(sessionId, session);
      await this.evictIfNeeded(sessionId);
      return session.manifest;
    } finally {
      this.inflight.delete(sessionId);
    }
  }

  async readSegmentChunk(
    sessionId: string,
    segmentIndex: number,
    offset: number,
    length: number,
  ): Promise<Uint8Array> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new Error("Video stream session expired; please reload the tab");
    }
    session.lastAccessMs = Date.now();
    const segmentPath = session.segmentPaths[segmentIndex];
    if (!segmentPath) {
      throw new Error(`Segment index ${segmentIndex} is out of range`);
    }
    return readSliceFromFile(segmentPath, offset, length);
  }

  async readRawChunk(filePath: string, offset: number, length: number): Promise<Uint8Array> {
    const file = await validateVideoFile(filePath);
    return readSliceFromFile(file.resolvedPath, offset, length);
  }

  async dispose(): Promise<void> {
    this.sessions.clear();
    this.inflight.clear();
    await rm(this.cacheRoot, { recursive: true, force: true }).catch(() => {});
  }

  private async createSession(
    sessionId: string,
    file: { resolvedPath: string; fileName: string; ext: string; size: number; mtimeMs: number },
  ): Promise<CachedSession> {
    const probe = await probeMedia(file.resolvedPath);
    const dir = path.join(this.cacheRoot, sessionId);
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });

    let mode = chooseStreamMode(probe);
    try {
      await runFfmpegSegment(file.resolvedPath, dir, mode, probe.hasAudio);
    } catch (err) {
      if (mode !== "transcode") {
        // Fallback to clean H.264/AAC transcode if remux fails on unusual container/bitstream
        await rm(dir, { recursive: true, force: true });
        await mkdir(dir, { recursive: true });
        mode = "transcode";
        await runFfmpegSegment(file.resolvedPath, dir, mode, probe.hasAudio);
      } else {
        await rm(dir, { recursive: true, force: true }).catch(() => {});
        throw err;
      }
    }

    const playlistText = await readFile(path.join(dir, "playlist.m3u8"), "utf8");
    const playlist = parseFmp4Playlist(playlistText);
    if (playlist.segments.length === 0) {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
      throw new Error("ffmpeg produced no playable video segments");
    }

    const initPath = path.join(dir, playlist.initFilename);
    const initBytes = await readFile(initPath);
    const mimeCodec = extractMp4MimeCodec(initBytes, probe.hasAudio);

    let totalCacheBytes = initBytes.byteLength;
    const segments: VideoSegmentInfo[] = [];
    const segmentPaths: string[] = [];

    for (const seg of playlist.segments) {
      const segPath = path.join(dir, seg.filename);
      const segStat = await stat(segPath);
      totalCacheBytes += segStat.size;
      segmentPaths.push(segPath);
      segments.push({
        index: seg.index,
        start: seg.start,
        duration: seg.duration,
        size: segStat.size,
      });
    }

    const duration =
      playlist.totalDuration > 0 ? playlist.totalDuration : probe.duration;

    const manifest: VideoStreamManifest = {
      sessionId,
      fileName: file.fileName,
      fileSize: file.size,
      duration,
      width: probe.width,
      height: probe.height,
      videoCodec: probe.videoCodec,
      audioCodec: probe.audioCodec,
      mimeCodec,
      mode,
      segments,
      initBase64: initBytes.toString("base64"),
      chunkSize: DEFAULT_CHUNK_BYTES,
      rawMimeType: rawMimeForExtension(file.ext),
    };

    return {
      sessionId,
      dir,
      segmentPaths,
      totalCacheBytes,
      lastAccessMs: Date.now(),
      manifest,
    };
  }

  private async evictIfNeeded(keepSessionId: string): Promise<void> {
    const ordered = [...this.sessions.values()].sort(
      (a, b) => a.lastAccessMs - b.lastAccessMs,
    );
    let totalBytes = ordered.reduce((sum, s) => sum + s.totalCacheBytes, 0);

    for (const session of ordered) {
      if (session.sessionId === keepSessionId) continue;
      if (this.sessions.size <= MAX_CACHED_SESSIONS && totalBytes <= MAX_CACHE_BYTES) {
        break;
      }
      this.sessions.delete(session.sessionId);
      totalBytes -= session.totalCacheBytes;
      await rm(session.dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
