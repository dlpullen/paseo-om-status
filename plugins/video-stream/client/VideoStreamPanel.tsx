import {
  type PluginFilePanelProps,
  useRpc,
} from "@getpaseo/plugin/client";
import {
  HtmlFrame,
  type HtmlFrameErrorEvent,
  type HtmlFrameHandle,
  Icon,
  Loading,
} from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  openVideoStreamRpc,
  readRawChunkRpc,
  readSegmentChunkRpc,
  type VideoStreamManifest,
} from "../shared/video-stream.ts";
import { uint8ArrayToBase64 } from "./base64.ts";
import { VIDEO_PLAYER_HTML } from "./player-html.ts";

interface FrameMessage {
  type?: string;
  requestId?: number;
  sessionId?: string;
  segmentIndex?: number;
  offset?: number;
  length?: number;
  currentTime?: number;
  message?: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[idx]}`;
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function VideoStreamPanel({ file, theme, layout, tab }: PluginFilePanelProps) {
  const openVideoStream = useRpc(openVideoStreamRpc);
  const readSegmentChunk = useRpc(readSegmentChunkRpc);
  const readRawChunk = useRpc(readRawChunkRpc);
  const { setState } = tab;

  const frameRef = useRef<HtmlFrameHandle | null>(null);
  const frameReadyRef = useRef(false);
  const mountedRef = useRef(true);
  const manifestRef = useRef<VideoStreamManifest | null>(null);
  const cancelledRequestsRef = useRef<Set<number>>(new Set());
  const resumePositionRef = useRef<number>(
    typeof (tab.state as { position?: unknown } | undefined)?.position === "number"
      ? (tab.state as { position: number }).position
      : 0,
  );

  const [reloadNonce, setReloadNonce] = useState(0);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [manifest, setManifest] = useState<VideoStreamManifest | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [frameReady, setFrameReady] = useState(false);

  const frameTheme = useMemo(
    () => ({
      bg: theme.colors.surface0,
      surface: theme.colors.surface1,
      border: theme.colors.border,
      fg: theme.colors.foreground,
      muted: theme.colors.foregroundMuted,
      accent: theme.colors.accent,
    }),
    [theme.colors],
  );
  const frameThemeRef = useRef(frameTheme);
  frameThemeRef.current = frameTheme;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelledRequestsRef.current.clear();
    };
  }, []);

  // Re-open automatically if the video file changes on disk
  useEffect(() => {
    return file.watch((event) => {
      if (event.type === "changed") {
        setReloadNonce((n) => n + 1);
      } else if (event.type === "deleted") {
        setStatus("error");
        setErrorText("This video file was deleted from disk.");
      }
    });
  }, [file]);

  // Open or refresh the server-side fMP4 stream session
  useEffect(() => {
    let active = true;
    setStatus("loading");
    setErrorText(null);
    setFrameReady(false);
    frameReadyRef.current = false;
    manifestRef.current = null;
    cancelledRequestsRef.current.clear();

    void openVideoStream({ path: file.path })
      .then((result) => {
        if (!active || !mountedRef.current) return;
        manifestRef.current = result;
        setManifest(result);
        setStatus("ready");
      })
      .catch((err) => {
        if (!active || !mountedRef.current) return;
        setStatus("error");
        setErrorText(err instanceof Error ? err.message : String(err));
      });

    return () => {
      active = false;
    };
  }, [file.path, openVideoStream, reloadNonce]);

  // Push init payload to HtmlFrame once both manifest and frame handshake are ready
  useEffect(() => {
    if (!frameReady || !manifest || !frameRef.current) return;
    frameRef.current.postMessage({
      type: "init",
      manifest,
      resumePosition: resumePositionRef.current,
      theme: frameThemeRef.current,
    });
  }, [frameReady, manifest]);

  // Keep frame theme synced without remounting HtmlFrame
  useEffect(() => {
    if (!frameReady || !frameRef.current) return;
    frameRef.current.postMessage({
      type: "theme",
      colors: frameTheme,
    });
  }, [frameReady, frameTheme]);

  const pumpSegmentToFrame = useCallback(
    async (requestId: number, sessionId: string, segmentIndex: number) => {
      const current = manifestRef.current;
      if (!current || current.sessionId !== sessionId) return;
      const seg = current.segments[segmentIndex];
      if (!seg) {
        frameRef.current?.postMessage({
          type: "request-error",
          requestId,
          message: `Segment ${segmentIndex} does not exist.`,
        });
        return;
      }

      const chunkSize = current.chunkSize;
      const totalChunks = Math.max(1, Math.ceil(seg.size / chunkSize));

      try {
        for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
          if (
            !mountedRef.current ||
            cancelledRequestsRef.current.has(requestId) ||
            manifestRef.current?.sessionId !== sessionId
          ) {
            return;
          }

          const offset = chunkIndex * chunkSize;
          const length = Math.min(chunkSize, seg.size - offset);
          const bytes = await readSegmentChunk({
            sessionId,
            segmentIndex,
            offset,
            length,
          });

          if (
            !mountedRef.current ||
            cancelledRequestsRef.current.has(requestId) ||
            manifestRef.current?.sessionId !== sessionId
          ) {
            return;
          }

          frameRef.current?.postMessage({
            type: "segment-chunk",
            requestId,
            segmentIndex,
            chunkIndex,
            totalChunks,
            base64: uint8ArrayToBase64(bytes),
          });
        }
      } catch (err) {
        if (!mountedRef.current || cancelledRequestsRef.current.has(requestId)) return;
        frameRef.current?.postMessage({
          type: "request-error",
          requestId,
          message: err instanceof Error ? err.message : String(err),
        });
      } finally {
        cancelledRequestsRef.current.delete(requestId);
      }
    },
    [readSegmentChunk],
  );

  const pumpRawChunkToFrame = useCallback(
    async (requestId: number, offset: number, length: number) => {
      try {
        const bytes = await readRawChunk({
          path: file.path,
          offset,
          length,
        });
        if (!mountedRef.current || cancelledRequestsRef.current.has(requestId)) return;
        frameRef.current?.postMessage({
          type: "raw-chunk",
          requestId,
          base64: uint8ArrayToBase64(bytes),
        });
      } catch (err) {
        if (!mountedRef.current || cancelledRequestsRef.current.has(requestId)) return;
        frameRef.current?.postMessage({
          type: "request-error",
          requestId,
          message: err instanceof Error ? err.message : String(err),
        });
      } finally {
        cancelledRequestsRef.current.delete(requestId);
      }
    },
    [file.path, readRawChunk],
  );

  const handleFrameMessage = useCallback(
    (raw: unknown) => {
      if (!raw || typeof raw !== "object") return;
      const msg = raw as FrameMessage;

      if (msg.type === "ready") {
        frameReadyRef.current = true;
        setFrameReady(true);
        return;
      }

      if (msg.type === "cancel-request" && typeof msg.requestId === "number") {
        cancelledRequestsRef.current.add(msg.requestId);
        return;
      }

      if (
        msg.type === "request-segment" &&
        typeof msg.requestId === "number" &&
        typeof msg.sessionId === "string" &&
        typeof msg.segmentIndex === "number"
      ) {
        void pumpSegmentToFrame(msg.requestId, msg.sessionId, msg.segmentIndex);
        return;
      }

      if (
        msg.type === "request-raw-chunk" &&
        typeof msg.requestId === "number" &&
        typeof msg.offset === "number" &&
        typeof msg.length === "number"
      ) {
        void pumpRawChunkToFrame(msg.requestId, msg.offset, msg.length);
        return;
      }

      if (msg.type === "playback-state" && typeof msg.currentTime === "number") {
        resumePositionRef.current = msg.currentTime;
        setState({ position: msg.currentTime });
      }
    },
    [pumpRawChunkToFrame, pumpSegmentToFrame, setState],
  );

  const handleFrameError = useCallback((event: HtmlFrameErrorEvent) => {
    if (event.type === "script" || event.type === "load") {
      setErrorText(`Player frame error: ${event.message}`);
    }
  }, []);

  const metaSummary = useMemo(() => {
    if (!manifest) return formatBytes(file.size);
    const parts: string[] = [];
    if (manifest.width && manifest.height) {
      parts.push(`${manifest.width}×${manifest.height}`);
    }
    if (manifest.duration > 0) {
      parts.push(formatDuration(manifest.duration));
    }
    parts.push(formatBytes(manifest.fileSize));
    if (manifest.mode === "transcode") {
      parts.push("transcoded");
    }
    return parts.join(" · ");
  }, [file.size, manifest]);

  const styles = useMemo(
    () => ({
      root: {
        flex: 1,
        backgroundColor: theme.colors.surface0,
      },
      header: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        justifyContent: "space-between" as const,
        gap: 8,
        paddingHorizontal: layout.compact ? 10 : 14,
        paddingVertical: layout.compact ? 8 : 10,
        backgroundColor: theme.colors.surface1,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
      },
      titleBlock: {
        flex: 1,
        minWidth: 0,
      },
      title: {
        color: theme.colors.foreground,
        fontSize: theme.fontSize?.sm ?? 13,
        fontWeight: "600" as const,
      },
      meta: {
        color: theme.colors.foregroundMuted,
        fontSize: (theme.fontSize?.sm ?? 13) - 1,
        marginTop: 2,
      },
      reloadBtn: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 5,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface2,
      },
      reloadText: {
        color: theme.colors.foreground,
        fontSize: (theme.fontSize?.sm ?? 13) - 1,
        fontWeight: "500" as const,
      },
      body: {
        flex: 1,
        minHeight: 0,
      },
      errorBox: {
        flex: 1,
        alignItems: "center" as const,
        justifyContent: "center" as const,
        padding: layout.compact ? 20 : 32,
        gap: 12,
      },
      errorTitle: {
        color: theme.colors.foreground,
        fontSize: theme.fontSize?.base ?? 15,
        fontWeight: "600" as const,
        textAlign: "center" as const,
      },
      errorMessage: {
        color: theme.colors.foregroundMuted,
        fontSize: theme.fontSize?.sm ?? 13,
        textAlign: "center" as const,
      },
    }),
    [layout.compact, theme],
  );

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <View style={styles.titleBlock}>
          <Text style={styles.title} numberOfLines={1}>
            {file.name}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            {metaSummary}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Reload video stream"
          style={styles.reloadBtn}
          onPress={() => setReloadNonce((n) => n + 1)}
        >
          <Icon name="RefreshCw" size={14} color={theme.colors.foreground} />
          {!layout.compact ? <Text style={styles.reloadText}>Reload</Text> : null}
        </Pressable>
      </View>

      <View style={styles.body}>
        {status === "error" ? (
          <View style={styles.errorBox}>
            <Icon name="AlertCircle" size={28} color={theme.colors.statusDanger} />
            <Text style={styles.errorTitle}>Unable to stream video</Text>
            <Text style={styles.errorMessage}>{errorText ?? "Unknown error"}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry video stream"
              style={styles.reloadBtn}
              onPress={() => setReloadNonce((n) => n + 1)}
            >
              <Text style={styles.reloadText}>Retry</Text>
            </Pressable>
          </View>
        ) : status === "loading" ? (
          <Loading />
        ) : (
          <HtmlFrame
            ref={frameRef}
            html={VIDEO_PLAYER_HTML}
            fill
            scrollEnabled={false}
            onMessage={handleFrameMessage}
            onError={handleFrameError}
          />
        )}
      </View>
    </View>
  );
}
