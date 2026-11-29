// Pure, DOM-free helpers shared by the UI, the trimming engines and the tests.

/** Smallest clip VideoCut will create, in seconds. */
export const MIN_CLIP = 0.05;

export const FORMATS = Object.freeze({
  mp4: { id: "mp4", label: "MP4", extension: "mp4", mimeType: "video/mp4" },
  webm: { id: "webm", label: "WebM", extension: "webm", mimeType: "video/webm" },
});

export const DEFAULT_FORMAT = "mp4";

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/**
 * Normalises a requested range so it always lies inside [0, duration] and is at least
 * MIN_CLIP long. `changed` says which handle the user moved, so the *other* handle is
 * the one that yields when the two would cross.
 */
export function clampRange({ start, end, duration, changed = "end" }) {
  const max = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const gap = Math.min(MIN_CLIP, max);
  let s = clamp(Number.isFinite(start) ? start : 0, 0, max);
  let e = clamp(Number.isFinite(end) ? end : max, 0, max);
  if (e - s < gap) {
    if (changed === "start") {
      s = clamp(Math.min(s, e - gap), 0, max - gap);
      e = Math.max(e, s + gap);
    } else {
      e = clamp(Math.max(e, s + gap), gap, max);
      s = Math.min(s, e - gap);
    }
  }
  return { start: round3(s), end: round3(e) };
}

const round3 = (n) => Math.round(n * 1000) / 1000;

/**
 * Validates a trim request before it is handed to an engine.
 * Returns `{ valid: true }` or `{ valid: false, reason }` with a human-readable reason.
 */
export function validateTrim({ start, end, duration }) {
  if (!Number.isFinite(duration) || duration <= 0) return { valid: false, reason: "The video has no readable duration yet." };
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { valid: false, reason: "Enter start and end times as numbers of seconds." };
  if (start < 0) return { valid: false, reason: "The start time can’t be before the beginning of the video." };
  if (end > duration + 0.001) return { valid: false, reason: "The end time is past the end of the video." };
  if (end <= start) return { valid: false, reason: "Choose an end time after the start." };
  if (end - start < MIN_CLIP - 1e-9) return { valid: false, reason: `Clips must be at least ${MIN_CLIP} seconds long.` };
  return { valid: true };
}

/**
 * Detects which trimming engine the environment supports.
 * `env` is injectable so the selection logic can be tested without a browser.
 */
export function detectCapabilities(env = globalThis) {
  const proto = env.HTMLMediaElement?.prototype;
  return {
    webCodecs: typeof env.VideoEncoder === "function" && typeof env.VideoDecoder === "function",
    mediaRecorder: typeof env.MediaRecorder === "function",
    captureStream: Boolean(proto && ("captureStream" in proto || "mozCaptureStream" in proto)),
  };
}

/**
 * Chooses the trimming engine.
 * - `webcodecs`: Mediabunny + WebCodecs, fast keyframe copy or hardware re-encode, MP4 or WebM.
 * - `mediarecorder`: real-time capture of the <video> element, WebM only.
 * - `null`: nothing usable.
 */
export function selectEngine(caps, { format = DEFAULT_FORMAT, preferFallback = false } = {}) {
  const recorderOk = Boolean(caps.mediaRecorder && caps.captureStream);
  if (caps.webCodecs && !preferFallback) return { engine: "webcodecs", format: FORMATS[format] ? format : DEFAULT_FORMAT };
  if (recorderOk) return { engine: "mediarecorder", format: "webm", downgraded: format !== "webm" };
  return { engine: null, format: null };
}

export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00.00";
  const mins = Math.floor(seconds / 60);
  const secs = seconds - mins * 60;
  return `${mins}:${secs.toFixed(2).padStart(5, "0")}`;
}

export function formatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  const mb = bytes / 1024 / 1024;
  return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
}

export function outputFileName(inputName, format) {
  const base = String(inputName || "video").replace(/\.[^./\\]+$/, "").replace(/[\\/:*?"<>|]+/g, "-") || "video";
  return `${base}-trimmed.${FORMATS[format]?.extension ?? "webm"}`;
}

const VIDEO_EXT = /\.(mp4|m4v|webm|mov|mkv|ogv|ogg|3gp)$/i;

export function isVideoFile(file) {
  return Boolean(file && ((file.type || "").startsWith("video/") || VIDEO_EXT.test(file.name || "")));
}

/** Picks the first video from a DataTransfer-like `{ files, items }` (drop or paste). */
export function pickVideoFile(transfer) {
  if (!transfer) return null;
  const files = [...(transfer.files || [])];
  if (!files.length && transfer.items) {
    for (const item of transfer.items) {
      if (item.kind === "file") {
        const file = item.getAsFile?.();
        if (file) files.push(file);
      }
    }
  }
  return files.find(isVideoFile) ?? null;
}

/**
 * Builds the service-worker precache list from the files in a build output directory.
 * Paths are relative to the worker's scope so the app works under any base path
 * (GitHub Pages sub-path or Workers root).
 */
export const PRECACHE_EXCLUDED = new Set(["sw.js", "_headers", "_redirects", ".assetsignore"]);

export function buildPrecacheList(files) {
  const list = new Set(["./"]);
  for (const raw of files) {
    const file = String(raw).replace(/\\/g, "/").replace(/^\.?\//, "");
    if (!file || PRECACHE_EXCLUDED.has(file) || file.endsWith(".map") || file.split("/").some((p) => p.startsWith("."))) continue;
    list.add(`./${file}`);
  }
  return [...list].sort();
}
