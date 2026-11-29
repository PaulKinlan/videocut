import {
  DEFAULT_FORMAT, FORMATS, clampRange, detectCapabilities, formatSize, formatTime,
  outputFileName, pickVideoFile, isVideoFile, selectEngine, validateTrim,
} from "./trim-core.js";
import { TrimCancelledError, TrimUnsupportedError } from "./trim-errors.js";
import { trimWithRecorder } from "./recorder-trim.js";

const $ = (selector) => document.querySelector(selector);
const els = {
  file: $("#video-file"), drop: $("#drop-zone"), fileError: $("#file-error"),
  editor: $("#editor"), video: $("#video"), fileName: $("#file-name"), fileDetails: $("#file-details"),
  startRange: $("#start-range"), endRange: $("#end-range"), startTime: $("#start-time"), endTime: $("#end-time"),
  selectedRange: $("#selected-range"), summary: $("#clip-summary"), setStart: $("#set-start"), setEnd: $("#set-end"),
  mode: $("#mode"), engineNote: $("#engine-note"),
  preview: $("#preview"), trim: $("#trim"), editorError: $("#editor-error"),
  progressPanel: $("#progress-panel"), progress: $("#progress"), progressStatus: $("#progress-status"), cancel: $("#cancel"),
  result: $("#result"), resultTitle: $("#result-title"), output: $("#output-video"), download: $("#download"), startOver: $("#start-over"),
  outDuration: $("#out-duration"), outSize: $("#out-size"), outFormat: $("#out-format"), outTime: $("#out-time"),
};

const caps = detectCapabilities();
let sourceUrl = "";
let outputUrl = "";
let currentFile = null;
let abortController = null;
let stopPreview = null;

const showError = (el, message = "") => { el.textContent = message; el.hidden = !message; };
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const selectedFormat = () => document.querySelector('input[name="format"]:checked')?.value ?? DEFAULT_FORMAT;
const values = () => ({ start: Number(els.startTime.value), end: Number(els.endTime.value), duration: els.video.duration });

function describeEngine() {
  const choice = selectEngine(caps, { format: selectedFormat() });
  if (choice.engine === "webcodecs") {
    els.engineNote.textContent = els.mode.value === "fast"
      ? "Fast cuts copy the original video without re-encoding, so the clip may start a moment early at the nearest key frame."
      : "Precise cuts re-encode every frame with your device’s video encoder. Slower, but frame-accurate.";
  } else if (choice.engine === "mediarecorder") {
    els.engineNote.textContent = "This browser doesn’t support WebCodecs, so VideoCut records the selection in real time as WebM. Timing is close, but not frame-perfect.";
  } else {
    els.engineNote.textContent = "This browser can’t create video files. Try a current version of Chrome, Edge, Firefox, or Safari.";
  }
  for (const radio of document.querySelectorAll('input[name="format"]')) radio.disabled = choice.engine !== "webcodecs" && radio.value !== "webm";
  els.mode.disabled = choice.engine !== "webcodecs";
  return choice;
}

function setRange(start, end) {
  els.startRange.value = els.startTime.value = start.toFixed(3);
  els.endRange.value = els.endTime.value = end.toFixed(3);
  syncRange();
}

function syncRange() {
  const { start, end, duration } = values();
  const left = duration ? start / duration * 100 : 0;
  const right = duration ? end / duration * 100 : 100;
  els.selectedRange.style.insetInlineStart = `${left}%`;
  els.selectedRange.style.inlineSize = `${Math.max(0, right - left)}%`;
  els.summary.textContent = `${formatTime(start)}–${formatTime(end)} · ${formatTime(Math.max(0, end - start))} selected`;
  els.startRange.setAttribute("aria-valuetext", `Start ${formatTime(start)}`);
  els.endRange.setAttribute("aria-valuetext", `End ${formatTime(end)}`);
  const check = validateTrim({ start, end, duration });
  const busy = Boolean(abortController);
  els.trim.disabled = !check.valid || busy || !describeEngine().engine;
  els.preview.disabled = !check.valid || busy;
  showError(els.editorError, check.valid ? "" : check.reason);
}

function update(changed, source) {
  const raw = source === "range"
    ? { start: Number(els.startRange.value), end: Number(els.endRange.value) }
    : { start: Number(els.startTime.value), end: Number(els.endTime.value) };
  const { start, end } = clampRange({ ...raw, duration: els.video.duration, changed });
  setRange(start, end);
  if (els.video.readyState) els.video.currentTime = changed === "start" ? start : end;
}

// Native range inputs are already keyboard operable; this adds coarser steps and keeps
// the two handles from crossing, matching what pointer drags do.
function onScrubKey(event, changed) {
  const steps = { ArrowLeft: -0.1, ArrowDown: -0.1, ArrowRight: 0.1, ArrowUp: 0.1, PageDown: -5, PageUp: 5 };
  if (!(event.key in steps) && event.key !== "Home" && event.key !== "End") return;
  event.preventDefault();
  const input = changed === "start" ? els.startRange : els.endRange;
  const duration = els.video.duration || 0;
  let next = Number(input.value) + (steps[event.key] ?? 0) * (event.shiftKey && event.key.startsWith("Arrow") ? 10 : 1);
  if (event.key === "Home") next = 0;
  if (event.key === "End") next = duration;
  input.value = String(next);
  update(changed, "range");
}

function setFromPlayhead(changed) {
  (changed === "start" ? els.startTime : els.endTime).value = els.video.currentTime.toFixed(3);
  update(changed, "time");
}

async function loadVideo(file) {
  showError(els.fileError);
  if (!isVideoFile(file)) {
    showError(els.fileError, "That doesn’t look like a video. Choose an MP4, WebM, MOV, or another playable video file.");
    return;
  }
  abortController?.abort();
  currentFile = file;
  if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  sourceUrl = URL.createObjectURL(file);
  els.fileName.textContent = file.name || "Pasted video";
  els.fileDetails.textContent = formatSize(file.size);
  els.editor.hidden = false;
  els.result.hidden = true;
  els.progressPanel.hidden = true;
  try {
    await new Promise((resolve, reject) => {
      els.video.onloadedmetadata = resolve;
      els.video.onerror = () => reject(new Error("This browser can’t play that video format, so it can’t be previewed."));
      els.video.src = sourceUrl;
    });
    const duration = els.video.duration;
    for (const input of [els.startRange, els.endRange, els.startTime, els.endTime]) input.max = String(duration);
    setRange(0, duration);
    els.fileDetails.textContent = `${formatTime(duration)} · ${formatSize(file.size)}`;
    els.editor.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
  } catch (error) {
    els.editor.hidden = true;
    showError(els.fileError, error.message);
  }
}

async function previewSelection() {
  stopPreview?.();
  const { start, end } = values();
  els.video.currentTime = start;
  try {
    await els.video.play();
  } catch {
    showError(els.editorError, "Playback was blocked. Press play once, then preview the selection again.");
    return;
  }
  const check = () => { if (els.video.currentTime >= end) { els.video.pause(); cleanup(); } };
  const cleanup = () => { els.video.removeEventListener("timeupdate", check); stopPreview = null; };
  stopPreview = cleanup;
  els.video.addEventListener("timeupdate", check);
}

function setProgress(fraction, label) {
  const pct = Math.round(Math.min(1, Math.max(0, fraction)) * 100);
  els.progress.value = pct;
  els.progress.textContent = `${pct}%`;
  if (label) els.progressStatus.textContent = label;
}

async function runEngine(choice, { start, end, mode, signal }) {
  if (choice.engine === "webcodecs") {
    try {
      // Lazy-loaded so the first paint doesn't wait on the muxer/demuxer.
      const { trimWithWebCodecs } = await import("./webcodecs-trim.js");
      setProgress(0, mode === "fast" ? "Copying the selected section…" : "Re-encoding the selected section…");
      return { ...await trimWithWebCodecs(currentFile, {
        start, end, format: choice.format, mode, signal,
        onProgress: (p) => setProgress(p, `${mode === "fast" ? "Copying" : "Encoding"}… ${Math.round(p * 100)}%`),
      }), engine: "webcodecs", format: choice.format };
    } catch (error) {
      if (!(error instanceof TrimUnsupportedError)) throw error;
      const fallback = selectEngine(caps, { preferFallback: true });
      if (!fallback.engine) throw error;
      choice = fallback;
      setProgress(0, `${error.message} Recording in real time instead…`);
    }
  }
  setProgress(0, "Recording the selected section in real time…");
  const result = await trimWithRecorder(els.video, {
    start, end, signal, onProgress: (p) => setProgress(p, `Recording in real time… ${Math.round(p * 100)}%`),
  });
  return { ...result, engine: "mediarecorder", format: "webm" };
}

async function createClip() {
  showError(els.editorError);
  stopPreview?.();
  const { start, end, duration } = values();
  const check = validateTrim({ start, end, duration });
  if (!check.valid) { showError(els.editorError, check.reason); return; }
  const choice = selectEngine(caps, { format: selectedFormat() });
  if (!choice.engine) { showError(els.editorError, "This browser can’t create video files. Try current Chrome, Edge, Firefox, or Safari."); return; }

  abortController = new AbortController();
  const { signal } = abortController;
  els.progressPanel.hidden = false;
  els.result.hidden = true;
  syncRange();
  setProgress(0, "Preparing…");
  els.progressPanel.scrollIntoView({ block: "nearest" });
  const began = performance.now();
  try {
    const result = await runEngine(choice, { start, end, mode: els.mode.value, signal });
    const took = (performance.now() - began) / 1000;
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    outputUrl = URL.createObjectURL(result.blob);
    els.output.onloadedmetadata = () => {
      // MediaRecorder WebM has no duration header; seeking far ahead makes the browser compute it.
      if (!Number.isFinite(els.output.duration)) {
        els.output.ontimeupdate = () => { els.output.ontimeupdate = null; els.output.currentTime = 0; showStats(); };
        els.output.currentTime = 1e101;
      } else showStats();
    };
    const showStats = () => {
      const d = els.output.duration;
      els.outDuration.textContent = formatTime(Number.isFinite(d) ? d : end - start);
    };
    els.output.src = outputUrl;
    els.outDuration.textContent = formatTime(end - start);
    els.outSize.textContent = formatSize(result.blob.size);
    els.outFormat.textContent = `${FORMATS[result.format].label}${result.engine === "mediarecorder" ? " (real-time recording)" : els.mode.value === "fast" ? " (fast)" : " (re-encoded)"}`;
    els.outTime.textContent = took < 0.1 ? "under 0.1 s" : `${took < 10 ? took.toFixed(1) : Math.round(took)} s`;
    els.download.href = outputUrl;
    els.download.download = outputFileName(currentFile.name, result.format);
    els.download.textContent = `Download ${FORMATS[result.format].label}`;
    setProgress(1, "Done.");
    els.progressPanel.hidden = true;
    els.result.hidden = false;
    els.result.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
    els.resultTitle.focus({ preventScroll: true });
  } catch (error) {
    els.progressPanel.hidden = true;
    if (!(error instanceof TrimCancelledError)) showError(els.editorError, `Couldn’t create the clip: ${error.message}`);
  } finally {
    abortController = null;
    syncRange();
  }
}

// --- Input: picker, drag and drop anywhere on the page, and clipboard paste -------------
els.file.addEventListener("change", () => loadVideo(els.file.files[0]));
let dragDepth = 0;
document.addEventListener("dragenter", (e) => {
  if (![...(e.dataTransfer?.types || [])].includes("Files")) return;
  e.preventDefault();
  dragDepth++;
  els.drop.classList.add("is-dragging");
});
document.addEventListener("dragover", (e) => { if ([...(e.dataTransfer?.types || [])].includes("Files")) e.preventDefault(); });
document.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; els.drop.classList.remove("is-dragging"); } });
document.addEventListener("drop", (e) => {
  dragDepth = 0;
  els.drop.classList.remove("is-dragging");
  if (!e.dataTransfer?.files?.length) return;
  e.preventDefault();
  const file = pickVideoFile(e.dataTransfer);
  if (file) loadVideo(file);
  else showError(els.fileError, "That doesn’t look like a video. Drop an MP4, WebM, MOV, or another playable video file.");
});
document.addEventListener("paste", (e) => {
  const file = pickVideoFile(e.clipboardData);
  if (!file) return;
  e.preventDefault();
  loadVideo(file);
});
// Installed PWA: "Open with VideoCut" from the OS file manager.
if ("launchQueue" in window) {
  window.launchQueue.setConsumer(async ({ files }) => {
    if (files?.length) loadVideo(await files[0].getFile());
  });
}

// --- Trim controls -----------------------------------------------------------------------
els.startRange.addEventListener("input", () => update("start", "range"));
els.endRange.addEventListener("input", () => update("end", "range"));
els.startRange.addEventListener("keydown", (e) => onScrubKey(e, "start"));
els.endRange.addEventListener("keydown", (e) => onScrubKey(e, "end"));
els.startTime.addEventListener("change", () => update("start", "time"));
els.endTime.addEventListener("change", () => update("end", "time"));
els.setStart.addEventListener("click", () => setFromPlayhead("start"));
els.setEnd.addEventListener("click", () => setFromPlayhead("end"));
document.addEventListener("keydown", (e) => {
  if (els.editor.hidden || e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.("input:not([type=range]), select, textarea")) return;
  if (e.key === "i" || e.key === "I") { e.preventDefault(); setFromPlayhead("start"); }
  if (e.key === "o" || e.key === "O") { e.preventDefault(); setFromPlayhead("end"); }
});
for (const radio of document.querySelectorAll('input[name="format"]')) radio.addEventListener("change", describeEngine);
els.mode.addEventListener("change", describeEngine);
els.preview.addEventListener("click", previewSelection);
els.trim.addEventListener("click", createClip);
els.cancel.addEventListener("click", () => { abortController?.abort(); els.video.pause(); });
els.startOver.addEventListener("click", () => { els.result.hidden = true; els.editor.scrollIntoView({ block: "start" }); els.startRange.focus(); });
window.addEventListener("pagehide", (e) => {
  if (e.persisted) return; // kept in the back/forward cache: keep the object URLs alive
  abortController?.abort();
  if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  if (outputUrl) URL.revokeObjectURL(outputUrl);
});

describeEngine();
if (import.meta.env.PROD && "serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
