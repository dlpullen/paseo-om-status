/**
 * Static HTML document rendered inside Paseo's sandboxed HtmlFrame.
 * Kept as a module constant so HtmlFrame never remounts on theme or state updates;
 * all session metadata, theme tokens, and video chunks arrive over postMessage.
 */
export const VIDEO_PLAYER_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
  :root {
    --bg: #0e0f12;
    --surface: #181a20;
    --border: rgba(255,255,255,0.1);
    --fg: #eef0f4;
    --muted: #9aa0ad;
    --accent: #3b82f6;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: var(--bg);
    color: var(--fg);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    font-size: 13px;
    -webkit-user-select: none;
    user-select: none;
  }
  .shell {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    background: var(--bg);
  }
  .stage {
    position: relative;
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #000;
    overflow: hidden;
  }
  video {
    width: 100%;
    height: 100%;
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    background: #000;
    outline: none;
  }
  .overlay {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 20px;
    background: rgba(0, 0, 0, 0.72);
    text-align: center;
    pointer-events: none;
    transition: opacity 0.15s ease;
  }
  .overlay.hidden {
    opacity: 0;
    visibility: hidden;
  }
  .overlay.error {
    pointer-events: auto;
    background: rgba(14, 15, 18, 0.92);
  }
  .spinner {
    width: 26px;
    height: 26px;
    border-radius: 50%;
    border: 2.5px solid rgba(255,255,255,0.2);
    border-top-color: var(--accent);
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  .overlay-title {
    font-size: 14px;
    font-weight: 600;
    color: #fff;
  }
  .overlay-sub {
    font-size: 12px;
    color: #c5cad4;
    max-width: 420px;
    line-height: 1.4;
  }
  .controls {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    background: var(--surface);
    border-top: 1px solid var(--border);
    flex-wrap: wrap;
  }
  .status {
    font-size: 12px;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
    flex: 1 1 120px;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .pill {
    appearance: none;
    border: 1px solid var(--border);
    background: transparent;
    color: var(--fg);
    border-radius: 6px;
    padding: 4px 8px;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    line-height: 1.2;
  }
  .pill:hover {
    border-color: var(--accent);
  }
  .pill.active {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
</style>
</head>
<body>
<div class="shell">
  <div class="stage">
    <video id="video" controls playsinline preload="auto"></video>
    <div id="overlay" class="overlay">
      <div id="spinner" class="spinner"></div>
      <div id="overlayTitle" class="overlay-title">Preparing stream…</div>
      <div id="overlaySub" class="overlay-sub"></div>
    </div>
  </div>
  <div class="controls">
    <div id="status" class="status">Initializing…</div>
    <div class="actions">
      <button id="speedBtn" class="pill" type="button" title="Playback speed">1×</button>
      <button id="loopBtn" class="pill" type="button" title="Toggle loop">Loop</button>
    </div>
  </div>
</div>
<script>
(function () {
  var SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
  var LOOKAHEAD_SECONDS = 20;
  var EVICT_BEHIND_SECONDS = 25;
  var MAX_BUFFERED_SPAN_SECONDS = 60;
  var MAX_BLOB_FALLBACK_BYTES = 64 * 1024 * 1024;

  var video = document.getElementById("video");
  var overlay = document.getElementById("overlay");
  var spinner = document.getElementById("spinner");
  var overlayTitle = document.getElementById("overlayTitle");
  var overlaySub = document.getElementById("overlaySub");
  var statusEl = document.getElementById("status");
  var speedBtn = document.getElementById("speedBtn");
  var loopBtn = document.getElementById("loopBtn");

  var speedIndex = 2; // 1x
  var manifest = null;
  var mediaSource = null;
  var sourceBuffer = null;
  var objectUrl = null;
  var currentGeneration = 0;
  var nextRequestId = 1;
  var inFlight = null; // { requestId, generation, segmentIndex, parts, received, totalChunks }
  var appendedSegments = Object.create(null);
  var sbQueue = [];
  var sbBusy = false;
  var endSignaled = false;
  var initialResumeApplied = false;
  var resumePosition = 0;
  var pumpTimer = null;
  var lastReportMs = 0;
  var blobState = null; // fallback mode

  function post(msg) {
    window.parent.postMessage(msg, "*");
  }

  function applyTheme(colors) {
    if (!colors) return;
    var root = document.documentElement.style;
    if (colors.bg) root.setProperty("--bg", colors.bg);
    if (colors.surface) root.setProperty("--surface", colors.surface);
    if (colors.border) root.setProperty("--border", colors.border);
    if (colors.fg) root.setProperty("--fg", colors.fg);
    if (colors.muted) root.setProperty("--muted", colors.muted);
    if (colors.accent) root.setProperty("--accent", colors.accent);
  }

  function setOverlay(mode, title, sub) {
    if (mode === "hidden") {
      overlay.className = "overlay hidden";
      return;
    }
    overlay.className = mode === "error" ? "overlay error" : "overlay";
    spinner.style.display = mode === "loading" ? "block" : "none";
    overlayTitle.textContent = title || "";
    overlaySub.textContent = sub || "";
  }

  function setStatus(text) {
    statusEl.textContent = text;
  }

  function base64ToBytes(b64) {
    var bin = atob(b64);
    var len = bin.length;
    var out = new Uint8Array(len);
    for (var i = 0; i < len; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function concatBytes(parts) {
    var total = 0;
    for (var i = 0; i < parts.length; i += 1) total += parts[i].byteLength;
    var out = new Uint8Array(total);
    var offset = 0;
    for (var j = 0; j < parts.length; j += 1) {
      out.set(parts[j], offset);
      offset += parts[j].byteLength;
    }
    return out;
  }

  function getMediaSourceCtor() {
    if (typeof window.MediaSource === "function") return { Ctor: window.MediaSource, managed: false };
    if (typeof window.ManagedMediaSource === "function") return { Ctor: window.ManagedMediaSource, managed: true };
    return null;
  }

  function pickSupportedMime(Ctor, preferred) {
    if (!Ctor || typeof Ctor.isTypeSupported !== "function") return null;
    if (preferred && Ctor.isTypeSupported(preferred)) return preferred;
    var fallbacks = [
      'video/mp4; codecs="avc1.640028, mp4a.40.2"',
      'video/mp4; codecs="avc1.4d401f, mp4a.40.2"',
      'video/mp4; codecs="avc1.42e01e, mp4a.40.2"',
      'video/mp4; codecs="avc1.640028"'
    ];
    for (var i = 0; i < fallbacks.length; i += 1) {
      if (Ctor.isTypeSupported(fallbacks[i])) return fallbacks[i];
    }
    return null;
  }

  function teardown() {
    currentGeneration += 1;
    if (inFlight) {
      post({ type: "cancel-request", requestId: inFlight.requestId });
      inFlight = null;
    }
    blobState = null;
    if (pumpTimer !== null) {
      clearInterval(pumpTimer);
      pumpTimer = null;
    }
    sbQueue = [];
    sbBusy = false;
    endSignaled = false;
    appendedSegments = Object.create(null);
    initialResumeApplied = false;
    sourceBuffer = null;
    mediaSource = null;
    try { video.pause(); } catch (e) {}
    video.removeAttribute("src");
    try { video.load(); } catch (e) {}
    if (objectUrl) {
      try { URL.revokeObjectURL(objectUrl); } catch (e) {}
      objectUrl = null;
    }
  }

  function segmentIndexAtTime(t) {
    if (!manifest || manifest.segments.length === 0) return 0;
    var segs = manifest.segments;
    for (var i = 0; i < segs.length; i += 1) {
      var seg = segs[i];
      if (t < seg.start + seg.duration - 0.02) return i;
    }
    return segs.length - 1;
  }

  function isTimeBuffered(t) {
    if (!sourceBuffer) return false;
    var ranges = sourceBuffer.buffered;
    for (var i = 0; i < ranges.length; i += 1) {
      if (t >= ranges.start(i) - 0.1 && t <= ranges.end(i) + 0.1) return true;
    }
    return false;
  }

  function totalBufferedSeconds() {
    if (!sourceBuffer) return 0;
    var ranges = sourceBuffer.buffered;
    var total = 0;
    for (var i = 0; i < ranges.length; i += 1) {
      total += Math.max(0, ranges.end(i) - ranges.start(i));
    }
    return total;
  }

  function enqueueSbOp(op) {
    sbQueue.push(op);
    drainSbQueue();
  }

  function drainSbQueue() {
    if (sbBusy || !sourceBuffer || !mediaSource) return;
    if (sourceBuffer.updating) return;
    if (sbQueue.length === 0) return;

    var op = sbQueue.shift();
    if (op.generation !== currentGeneration) {
      drainSbQueue();
      return;
    }

    sbBusy = true;
    try {
      if (op.kind === "append") {
        sourceBuffer.appendBuffer(op.bytes);
      } else if (op.kind === "remove") {
        sourceBuffer.remove(op.start, op.end);
      } else if (op.kind === "end") {
        sbBusy = false;
        if (mediaSource.readyState === "open" && !sourceBuffer.updating) {
          try {
            mediaSource.endOfStream();
            endSignaled = true;
          } catch (e) {}
        }
        drainSbQueue();
        return;
      }
    } catch (err) {
      sbBusy = false;
      if (err && err.name === "QuotaExceededError" && op.kind === "append" && !op.retried) {
        op.retried = true;
        evictAggressively();
        sbQueue.unshift(op);
        drainSbQueue();
        return;
      }
      setOverlay("error", "Playback buffer error", err && err.message ? err.message : String(err));
      setStatus("Buffer error");
      post({ type: "player-error", message: err && err.message ? err.message : String(err) });
    }
  }

  function markSegmentsEvicted(startSec, endSec) {
    if (!manifest) return;
    var segs = manifest.segments;
    for (var i = 0; i < segs.length; i += 1) {
      var seg = segs[i];
      if (seg.start + seg.duration > startSec && seg.start < endSec) {
        delete appendedSegments[i];
      }
    }
  }

  function evictAggressively() {
    if (!sourceBuffer || sourceBuffer.updating) return;
    var now = video.currentTime || 0;
    var ranges = sourceBuffer.buffered;
    for (var i = 0; i < ranges.length; i += 1) {
      var s = ranges.start(i);
      var e = ranges.end(i);
      if (e < now - 5) {
        markSegmentsEvicted(s, e);
        enqueueSbOp({ kind: "remove", start: s, end: e, generation: currentGeneration });
        return;
      }
      if (s > now + 30) {
        markSegmentsEvicted(s, e);
        enqueueSbOp({ kind: "remove", start: s, end: e, generation: currentGeneration });
        return;
      }
    }
    if (now > 8) {
      markSegmentsEvicted(0, now - 5);
      enqueueSbOp({ kind: "remove", start: 0, end: now - 5, generation: currentGeneration });
    }
  }

  function maybeEvictBehind() {
    if (!sourceBuffer || sourceBuffer.updating || sbQueue.length > 0) return;
    if (totalBufferedSeconds() <= MAX_BUFFERED_SPAN_SECONDS) return;
    var cutoff = (video.currentTime || 0) - EVICT_BEHIND_SECONDS;
    if (cutoff <= 1) return;
    var ranges = sourceBuffer.buffered;
    if (ranges.length === 0) return;
    var firstStart = ranges.start(0);
    if (firstStart < cutoff - 2) {
      markSegmentsEvicted(firstStart, cutoff);
      enqueueSbOp({ kind: "remove", start: firstStart, end: cutoff, generation: currentGeneration });
    }
  }

  function updateStatusLine() {
    if (!manifest) return;
    var segCount = manifest.segments.length;
    var loaded = Object.keys(appendedSegments).length;
    var pct = segCount > 0 ? Math.min(100, Math.round((loaded / segCount) * 100)) : 0;
    if (inFlight) {
      setStatus("Streaming segment " + (inFlight.segmentIndex + 1) + "/" + segCount + " · " + pct + "% cached");
    } else if (loaded >= segCount) {
      setStatus("Ready · " + segCount + " segments");
    } else {
      setStatus("Streaming · " + loaded + "/" + segCount + " segments buffered");
    }
  }

  function pumpBuffer() {
    if (!manifest || !sourceBuffer || !mediaSource) return;
    if (inFlight) return;
    if (sbQueue.length > 1) return;

    maybeEvictBehind();

    var segs = manifest.segments;
    if (segs.length === 0) return;

    var playhead = initialResumeApplied ? (video.currentTime || 0) : resumePosition;
    var startIdx = segmentIndexAtTime(playhead);
    var lookaheadEnd = playhead + LOOKAHEAD_SECONDS;

    var candidate = -1;
    for (var i = startIdx; i < segs.length; i += 1) {
      if (i > startIdx + 1 && segs[i].start > lookaheadEnd) break;
      if (!appendedSegments[i]) {
        candidate = i;
        break;
      }
    }

    if (candidate === -1) {
      var allAfterLoaded = true;
      for (var k = startIdx; k < segs.length; k += 1) {
        if (!appendedSegments[k]) {
          allAfterLoaded = false;
          break;
        }
      }
      if (allAfterLoaded && !endSignaled && mediaSource.readyState === "open") {
        enqueueSbOp({ kind: "end", generation: currentGeneration });
      }
      updateStatusLine();
      return;
    }

    endSignaled = false;
    var reqId = nextRequestId++;
    inFlight = {
      requestId: reqId,
      generation: currentGeneration,
      segmentIndex: candidate,
      parts: [],
      received: 0,
      totalChunks: 0
    };
    updateStatusLine();
    post({
      type: "request-segment",
      requestId: reqId,
      sessionId: manifest.sessionId,
      segmentIndex: candidate
    });
  }

  function startMsePlayback(m, msInfo, supportedMime) {
    mediaSource = new msInfo.Ctor();
    if (msInfo.managed) {
      try { video.disableRemotePlayback = true; } catch (e) {}
    }

    objectUrl = URL.createObjectURL(mediaSource);
    video.src = objectUrl;
    var gen = currentGeneration;

    mediaSource.addEventListener("sourceopen", function () {
      if (gen !== currentGeneration || !mediaSource) return;
      try {
        sourceBuffer = mediaSource.addSourceBuffer(supportedMime);
        sourceBuffer.mode = "segments";
      } catch (err) {
        setOverlay("error", "Unsupported video codec", err && err.message ? err.message : String(err));
        setStatus("Codec unsupported");
        return;
      }

      if (m.duration > 0 && isFinite(m.duration)) {
        try { mediaSource.duration = m.duration; } catch (e) {}
      }

      sourceBuffer.addEventListener("updateend", function () {
        if (gen !== currentGeneration) return;
        sbBusy = false;
        if (!initialResumeApplied && resumePosition > 0.5 && isTimeBuffered(resumePosition)) {
          initialResumeApplied = true;
          try { video.currentTime = resumePosition; } catch (e) {}
        }
        if (sourceBuffer && sourceBuffer.buffered.length > 0 && video.readyState >= 2) {
          setOverlay("hidden");
        }
        drainSbQueue();
        pumpBuffer();
      });

      sourceBuffer.addEventListener("error", function () {
        if (gen !== currentGeneration) return;
        sbBusy = false;
        setOverlay("error", "Decoder error", "The browser could not decode this video segment.");
        setStatus("Decoder error");
      });

      // Append init segment first
      var initBytes = base64ToBytes(m.initBase64);
      enqueueSbOp({ kind: "append", bytes: initBytes, generation: gen });

      if (resumePosition <= 0.5) {
        initialResumeApplied = true;
      }

      pumpTimer = setInterval(pumpBuffer, 500);
      pumpBuffer();
    });
  }

  function startBlobFallback(m) {
    if (m.fileSize > MAX_BLOB_FALLBACK_BYTES) {
      setOverlay(
        "error",
        "Streaming not supported on this browser",
        "This browser does not support MediaSource streaming for files larger than 64 MB."
      );
      setStatus("MSE unavailable");
      return;
    }
    var chunkSize = m.chunkSize || (1024 * 1024);
    var totalChunks = Math.max(1, Math.ceil(m.fileSize / chunkSize));
    blobState = {
      generation: currentGeneration,
      parts: new Array(totalChunks),
      nextChunk: 0,
      totalChunks: totalChunks,
      chunkSize: chunkSize
    };
    setOverlay("loading", "Loading video…", "0%");
    setStatus("Loading video (compat mode)…");
    requestNextBlobChunk();
  }

  function requestNextBlobChunk() {
    if (!blobState || !manifest) return;
    if (blobState.nextChunk >= blobState.totalChunks) {
      var blob = new Blob(blobState.parts, { type: manifest.rawMimeType || "video/mp4" });
      blobState = null;
      objectUrl = URL.createObjectURL(blob);
      video.src = objectUrl;
      setOverlay("hidden");
      setStatus("Ready");
      if (resumePosition > 0.5) {
        video.addEventListener("loadedmetadata", function onMeta() {
          video.removeEventListener("loadedmetadata", onMeta);
          try { video.currentTime = resumePosition; } catch (e) {}
        });
      }
      return;
    }
    var idx = blobState.nextChunk;
    var offset = idx * blobState.chunkSize;
    var length = Math.min(blobState.chunkSize, manifest.fileSize - offset);
    var reqId = nextRequestId++;
    blobState.activeRequestId = reqId;
    post({
      type: "request-raw-chunk",
      requestId: reqId,
      offset: offset,
      length: length
    });
  }

  function handleInit(msg) {
    teardown();
    manifest = msg.manifest;
    resumePosition = typeof msg.resumePosition === "number" && msg.resumePosition > 0
      ? Math.min(msg.resumePosition, Math.max(0, manifest.duration - 1))
      : 0;

    setOverlay("loading", "Buffering stream…", manifest.fileName);
    setStatus("Connecting stream…");

    var msInfo = getMediaSourceCtor();
    var supportedMime = msInfo ? pickSupportedMime(msInfo.Ctor, manifest.mimeCodec) : null;

    if (msInfo && supportedMime) {
      startMsePlayback(manifest, msInfo, supportedMime);
    } else {
      startBlobFallback(manifest);
    }
  }

  function handleSegmentChunk(msg) {
    if (!inFlight || msg.requestId !== inFlight.requestId || inFlight.generation !== currentGeneration) {
      return;
    }
    inFlight.totalChunks = msg.totalChunks;
    inFlight.parts[msg.chunkIndex] = base64ToBytes(msg.base64);
    inFlight.received += 1;

    if (inFlight.received >= inFlight.totalChunks) {
      var segIdx = inFlight.segmentIndex;
      var gen = inFlight.generation;
      var bytes = inFlight.parts.length === 1 ? inFlight.parts[0] : concatBytes(inFlight.parts);
      inFlight = null;
      appendedSegments[segIdx] = true;
      enqueueSbOp({ kind: "append", bytes: bytes, generation: gen });
      updateStatusLine();
      pumpBuffer();
    }
  }

  function handleRawChunk(msg) {
    if (!blobState || msg.requestId !== blobState.activeRequestId || blobState.generation !== currentGeneration) {
      return;
    }
    blobState.parts[blobState.nextChunk] = base64ToBytes(msg.base64);
    blobState.nextChunk += 1;
    var pct = Math.round((blobState.nextChunk / blobState.totalChunks) * 100);
    setOverlay("loading", "Loading video…", pct + "%");
    setStatus("Loading… " + pct + "%");
    requestNextBlobChunk();
  }

  function handleRequestError(msg) {
    if (inFlight && msg.requestId === inFlight.requestId) {
      inFlight = null;
    }
    if (blobState && msg.requestId === blobState.activeRequestId) {
      blobState = null;
    }
    setOverlay("error", "Stream error", msg.message || "Failed to read video segment");
    setStatus("Error");
  }

  video.addEventListener("canplay", function () {
    setOverlay("hidden");
  });

  video.addEventListener("playing", function () {
    setOverlay("hidden");
  });

  video.addEventListener("waiting", function () {
    if (manifest && sourceBuffer && !isTimeBuffered(video.currentTime || 0)) {
      setOverlay("loading", "Buffering…", "");
      pumpBuffer();
    }
  });

  video.addEventListener("seeking", function () {
    if (!manifest || !sourceBuffer) return;
    var target = video.currentTime || 0;
    if (!isTimeBuffered(target)) {
      if (inFlight) {
        post({ type: "cancel-request", requestId: inFlight.requestId });
        inFlight = null;
      }
      setOverlay("loading", "Seeking…", "");
      pumpBuffer();
    }
  });

  video.addEventListener("timeupdate", function () {
    pumpBuffer();
    var now = Date.now();
    if (now - lastReportMs >= 1000) {
      lastReportMs = now;
      post({
        type: "playback-state",
        currentTime: video.currentTime || 0,
        duration: video.duration || (manifest ? manifest.duration : 0),
        paused: video.paused
      });
    }
  });

  video.addEventListener("error", function () {
    var err = video.error;
    var text = err ? ("Media error code " + err.code + (err.message ? ": " + err.message : "")) : "Unknown playback error";
    setOverlay("error", "Playback failed", text);
    setStatus("Playback error");
    post({ type: "player-error", message: text });
  });

  speedBtn.addEventListener("click", function () {
    speedIndex = (speedIndex + 1) % SPEEDS.length;
    var rate = SPEEDS[speedIndex];
    video.playbackRate = rate;
    speedBtn.textContent = rate + "×";
  });

  loopBtn.addEventListener("click", function () {
    video.loop = !video.loop;
    loopBtn.className = video.loop ? "pill active" : "pill";
  });

  window.addEventListener("message", function (event) {
    var msg = event && event.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "theme") {
      applyTheme(msg.colors);
    } else if (msg.type === "init") {
      if (msg.theme) applyTheme(msg.theme);
      handleInit(msg);
    } else if (msg.type === "segment-chunk") {
      handleSegmentChunk(msg);
    } else if (msg.type === "raw-chunk") {
      handleRawChunk(msg);
    } else if (msg.type === "request-error") {
      handleRequestError(msg);
    }
  });

  var msInfo = getMediaSourceCtor();
  post({
    type: "ready",
    capabilities: {
      mse: Boolean(msInfo && !msInfo.managed),
      managedMse: Boolean(msInfo && msInfo.managed)
    }
  });
})();
</script>
</body>
</html>`;
