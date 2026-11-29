// Fallback engine: replay the selection in a <video> element and capture it with
// MediaRecorder. Real time and WebM only, but works where WebCodecs doesn't.
import { TrimCancelledError } from "./trim-errors.js";

export function recorderMimeType(Recorder = globalThis.MediaRecorder) {
  return ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
    .find((type) => Recorder?.isTypeSupported?.(type)) || "";
}

const once = (target, event, timeoutMs) => new Promise((resolve) => {
  target.addEventListener(event, resolve, { once: true });
  if (timeoutMs) setTimeout(resolve, timeoutMs);
});

/**
 * @param {HTMLVideoElement} video  a video element already playing the source file
 * @param {{ start: number, end: number, onProgress?: (fraction: number) => void, signal?: AbortSignal }} options
 */
export async function trimWithRecorder(video, { start, end, onProgress, signal }) {
  const capture = video.captureStream || video.mozCaptureStream;
  if (!capture || typeof MediaRecorder !== "function") throw new Error("This browser can’t record a video element.");
  const mimeType = recorderMimeType();
  const chunks = [];
  video.pause();
  video.currentTime = start;
  // A paused element with little buffered data can sit in `seeking` indefinitely in some
  // engines; play() below completes the seek, so don't wait on it forever.
  if (video.seeking) await once(video, "seeked", 2000);
  if (signal?.aborted) throw new TrimCancelledError();
  const recorder = new MediaRecorder(capture.call(video), mimeType ? { mimeType } : undefined);
  recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
  const stopped = new Promise((resolve, reject) => {
    recorder.onstop = resolve;
    recorder.onerror = () => reject(recorder.error || new Error("Recording failed."));
  });
  const stop = () => { video.pause(); if (recorder.state !== "inactive") recorder.stop(); };
  signal?.addEventListener("abort", stop, { once: true });
  try {
    recorder.start(250);
    await video.play();
    await new Promise((resolve) => {
      const tick = () => {
        if (!video.seeking) onProgress?.(Math.min(1, Math.max(0, video.currentTime - start) / (end - start)));
        if (signal?.aborted || (!video.seeking && video.currentTime >= end) || video.ended) resolve();
        else requestAnimationFrame(tick);
      };
      tick();
    });
    stop();
    await stopped;
  } finally {
    signal?.removeEventListener("abort", stop);
  }
  if (signal?.aborted) throw new TrimCancelledError();
  if (!chunks.length) throw new Error("The browser did not produce any video data.");
  const type = recorder.mimeType || "video/webm";
  return { blob: new Blob(chunks, { type }), mimeType: type, discarded: [] };
}
