import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  openVideoStreamRpc,
  readRawChunkRpc,
  readSegmentChunkRpc,
} from "./shared/video-stream.ts";
import { VideoStreamManager } from "./server/streamer.ts";

export default function contribute(server: PluginServerContext) {
  const manager = new VideoStreamManager();

  server.handle(openVideoStreamRpc, async ({ path }) => {
    return manager.openStream(path);
  });

  server.handle(readSegmentChunkRpc, async ({ sessionId, segmentIndex, offset, length }) => {
    return manager.readSegmentChunk(sessionId, segmentIndex, offset, length);
  });

  server.handle(readRawChunkRpc, async ({ path, offset, length }) => {
    return manager.readRawChunk(path, offset, length);
  });

  return async () => {
    await manager.dispose();
  };
}
