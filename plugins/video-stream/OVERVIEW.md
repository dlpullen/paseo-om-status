# Video Stream

Plays video files directly in Paseo file tabs with fast progressive startup and full seeking on desktop, browser, and mobile, including files larger than 100 MB.

## How it works

When you open a video file tab, the daemon probes the file with `ffprobe` and segments it into fragmented MP4 (fMP4) chunks using `ffmpeg` (lossless stream copy for H.264/AAC files, or automatic compatibility transcoding for other codecs). The client fetches only the segments near the playhead in 1 MiB binary RPC slices and feeds them into a sandboxed `HtmlFrame` using Media Source Extensions (`MediaSource` / `ManagedMediaSource`), avoiding Paseo's 100 MB single-message WebSocket frame limit.

## Setup

Requires `ffmpeg` and `ffprobe` on the daemon machine's `PATH`. Supports Paseo `>=0.21.1` on desktop, web, Android, and iOS.

## Capabilities and limits

- Supported file extensions: `.mp4`, `.m4v`, `.mov`, `.webm`, `.ogv`, `.mkv`.
- Reads only the video file you open on the daemon host and writes temporary segmented copies under the system temp directory, which are pruned by an LRU cache and cleaned up when the plugin stops.
- Sends no data to external services.
- On browsers without `MediaSource` or `ManagedMediaSource`, falls back to chunked Blob playback for files up to 64 MB.
