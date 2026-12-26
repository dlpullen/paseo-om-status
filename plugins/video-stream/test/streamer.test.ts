import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { promisify } from "node:util";
import { VideoStreamManager } from "../server/streamer.ts";

const execFileAsync = promisify(execFile);

test("VideoStreamManager remuxes H.264+AAC MP4 into fMP4 segments and serves byte slices", async () => {
  const workDir = await mkdtemp(path.join(os.tmpdir(), "vs-test-src-"));
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), "vs-test-cache-"));
  const mp4Path = path.join(workDir, "sample.mp4");
  const manager = new VideoStreamManager(cacheDir);

  try {
    // Generate a tiny 7-second H.264 + AAC test video
    await execFileAsync("ffmpeg", [
      "-v", "error",
      "-y",
      "-f", "lavfi", "-i", "testsrc=duration=7:size=320x240:rate=24",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=7",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "48",
      "-c:a", "aac", "-b:a", "96k",
      mp4Path,
    ]);

    const manifest = await manager.openStream(mp4Path);
    assert.equal(manifest.fileName, "sample.mp4");
    assert.equal(manifest.mode, "remux");
    assert.equal(manifest.width, 320);
    assert.equal(manifest.height, 240);
    assert.ok(manifest.duration >= 6.5 && manifest.duration <= 7.5);
    assert.match(manifest.mimeCodec, /^video\/mp4; codecs="avc1\.[0-9a-f]{6}, mp4a\.40\.\d+"$/);
    assert.ok(manifest.segments.length >= 2);
    assert.ok(manifest.initBase64.length > 100);

    // Re-opening the same unmodified file hits the cache with the same sessionId
    const cached = await manager.openStream(mp4Path);
    assert.equal(cached.sessionId, manifest.sessionId);

    // Read segment 0 in two byte slices and verify exact length
    const seg0 = manifest.segments[0]!;
    const half = Math.floor(seg0.size / 2);
    const part1 = await manager.readSegmentChunk(manifest.sessionId, 0, 0, half);
    const part2 = await manager.readSegmentChunk(
      manifest.sessionId,
      0,
      half,
      seg0.size - half + 100,
    );
    assert.equal(part1.byteLength, half);
    assert.equal(part2.byteLength, seg0.size - half);

    // Read raw slice for fallback mode
    const rawHead = await manager.readRawChunk(mp4Path, 0, 12);
    assert.equal(rawHead.byteLength, 12);
  } finally {
    await manager.dispose();
    await rm(workDir, { recursive: true, force: true });
    await rm(cacheDir, { recursive: true, force: true });
  }
});
