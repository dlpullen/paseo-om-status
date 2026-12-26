import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const VIDEO_EXTENSIONS = ["mp4", "m4v", "mov", "webm", "ogv", "mkv"] as const;

/**
 * 1 MiB raw binary per RPC call.
 * Base64-encoded for HtmlFrame.postMessage this is ~1.33 MiB, safely below
 * HtmlFrame's 4 MiB message cap and far below Paseo's 100 MiB WS frame limit.
 */
export const DEFAULT_CHUNK_BYTES = 1024 * 1024;
export const MAX_CHUNK_BYTES = 2 * 1024 * 1024;
export const MAX_BLOB_FALLBACK_BYTES = 64 * 1024 * 1024;

export const videoSegmentSchema = z.object({
  index: z.number().int().nonnegative(),
  start: z.number().nonnegative(),
  duration: z.number().positive(),
  size: z.number().int().nonnegative(),
});

export type VideoSegmentInfo = z.infer<typeof videoSegmentSchema>;

export const videoStreamManifestSchema = z.object({
  sessionId: z.string().min(1),
  fileName: z.string().min(1),
  fileSize: z.number().int().nonnegative(),
  duration: z.number().nonnegative(),
  width: z.number().int().positive().nullable(),
  height: z.number().int().positive().nullable(),
  videoCodec: z.string().nullable(),
  audioCodec: z.string().nullable(),
  mimeCodec: z.string().min(1),
  mode: z.enum(["remux", "audio-transcode", "transcode"]),
  segments: z.array(videoSegmentSchema),
  initBase64: z.string().min(1),
  chunkSize: z.number().int().positive(),
  rawMimeType: z.string().min(1),
});

export type VideoStreamManifest = z.infer<typeof videoStreamManifestSchema>;

export const openVideoStreamRpc = defineRpc({
  name: "video.open",
  input: z.object({
    path: z.string().min(1),
  }),
  output: videoStreamManifestSchema,
});

export const readSegmentChunkRpc = defineRpc({
  name: "video.read_segment_chunk",
  input: z.object({
    sessionId: z.string().min(1),
    segmentIndex: z.number().int().nonnegative(),
    offset: z.number().int().nonnegative(),
    length: z.number().int().positive().max(MAX_CHUNK_BYTES),
  }),
  // Top-level Uint8Array crosses Paseo RPC as a raw binary frame.
  output: z.instanceof(Uint8Array),
});

export const readRawChunkRpc = defineRpc({
  name: "video.read_raw_chunk",
  input: z.object({
    path: z.string().min(1),
    offset: z.number().int().nonnegative(),
    length: z.number().int().positive().max(MAX_CHUNK_BYTES),
  }),
  output: z.instanceof(Uint8Array),
});
