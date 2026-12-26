import type { PluginClientContext } from "@getpaseo/plugin/client";
import { VideoStreamPanel } from "./client/VideoStreamPanel.tsx";
import { VIDEO_EXTENSIONS } from "./shared/video-stream.ts";

export default function contribute(client: PluginClientContext) {
  const removeFilePanel = client.addFilePanel({
    id: "video-stream-player",
    title: "Video",
    icon: "Film",
    files: {
      extensions: VIDEO_EXTENSIONS,
    },
    minWidth: 360,
    Component: VideoStreamPanel,
  });

  return () => {
    removeFilePanel();
  };
}
