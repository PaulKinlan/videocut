import { describe, expect, it } from "vitest";
import {
  MIN_CLIP, buildPrecacheList, clampRange, detectCapabilities, formatSize, formatTime,
  isVideoFile, outputFileName, pickVideoFile, selectEngine, validateTrim,
} from "../scripts/trim-core.js";

describe("clampRange", () => {
  it("keeps a valid range untouched", () => {
    expect(clampRange({ start: 1, end: 4, duration: 10 })).toEqual({ start: 1, end: 4 });
  });
  it("clamps to [0, duration]", () => {
    expect(clampRange({ start: -3, end: 99, duration: 10 })).toEqual({ start: 0, end: 10 });
  });
  it("moves the end when the end handle crosses the start", () => {
    expect(clampRange({ start: 5, end: 2, duration: 10, changed: "end" })).toEqual({ start: 5, end: 5 + MIN_CLIP });
  });
  it("moves the start when the start handle crosses the end", () => {
    expect(clampRange({ start: 8, end: 6, duration: 10, changed: "start" })).toEqual({ start: 6 - MIN_CLIP, end: 6 });
  });
  it("never pushes past the end of the video", () => {
    expect(clampRange({ start: 10, end: 10, duration: 10, changed: "end" })).toEqual({ start: 10 - MIN_CLIP, end: 10 });
    expect(clampRange({ start: 0, end: 0, duration: 10, changed: "start" })).toEqual({ start: 0, end: MIN_CLIP });
  });
  it("treats NaN as the full range and survives an unknown duration", () => {
    expect(clampRange({ start: NaN, end: NaN, duration: 10 })).toEqual({ start: 0, end: 10 });
    expect(clampRange({ start: 1, end: 2, duration: NaN })).toEqual({ start: 0, end: 0 });
  });
});

describe("validateTrim", () => {
  it("accepts a normal range", () => expect(validateTrim({ start: 1, end: 2, duration: 10 })).toEqual({ valid: true }));
  it("accepts the end within float tolerance of the duration", () => expect(validateTrim({ start: 0, end: 10.0005, duration: 10 }).valid).toBe(true));
  it.each([
    [{ start: 0, end: 1, duration: NaN }, /duration/],
    [{ start: NaN, end: 1, duration: 10 }, /numbers/],
    [{ start: -1, end: 1, duration: 10 }, /before the beginning/],
    [{ start: 0, end: 11, duration: 10 }, /past the end/],
    [{ start: 3, end: 3, duration: 10 }, /after the start/],
    [{ start: 3, end: 2, duration: 10 }, /after the start/],
    [{ start: 3, end: 3.01, duration: 10 }, /at least/],
  ])("rejects %o", (input, reason) => {
    const result = validateTrim(input);
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(reason);
  });
});

describe("engine selection", () => {
  const full = { webCodecs: true, mediaRecorder: true, captureStream: true };
  it("prefers WebCodecs and honours the requested format (MP4 default)", () => {
    expect(selectEngine(full)).toEqual({ engine: "webcodecs", format: "mp4" });
    expect(selectEngine(full, { format: "webm" })).toEqual({ engine: "webcodecs", format: "webm" });
    expect(selectEngine(full, { format: "avi" })).toEqual({ engine: "webcodecs", format: "mp4" });
  });
  it("falls back to MediaRecorder WebM without WebCodecs", () => {
    expect(selectEngine({ ...full, webCodecs: false })).toEqual({ engine: "mediarecorder", format: "webm", downgraded: true });
    expect(selectEngine({ ...full, webCodecs: false }, { format: "webm" })).toEqual({ engine: "mediarecorder", format: "webm", downgraded: false });
  });
  it("falls back on request (fast engine couldn't read the file)", () => {
    expect(selectEngine(full, { preferFallback: true }).engine).toBe("mediarecorder");
  });
  it("needs captureStream for the fallback", () => {
    expect(selectEngine({ webCodecs: false, mediaRecorder: true, captureStream: false })).toEqual({ engine: null, format: null });
  });
  it("detects capabilities from an injected environment", () => {
    class F {}
    const HTMLMediaElement = function () {};
    HTMLMediaElement.prototype.captureStream = () => {};
    expect(detectCapabilities({ VideoEncoder: F, VideoDecoder: F, MediaRecorder: F, HTMLMediaElement })).toEqual(full);
    expect(detectCapabilities({ VideoEncoder: F })).toEqual({ webCodecs: false, mediaRecorder: false, captureStream: false });
  });
});

describe("files and formatting", () => {
  it("recognises videos by MIME type or extension", () => {
    expect(isVideoFile({ type: "video/mp4", name: "a" })).toBe(true);
    expect(isVideoFile({ type: "", name: "clip.MKV" })).toBe(true);
    expect(isVideoFile({ type: "image/png", name: "a.png" })).toBe(false);
    expect(isVideoFile(null)).toBe(false);
  });
  it("picks the first video from a drop or paste", () => {
    const png = { type: "image/png", name: "a.png" };
    const mov = { type: "video/quicktime", name: "b.mov" };
    expect(pickVideoFile({ files: [png, mov] })).toBe(mov);
    expect(pickVideoFile({ files: [], items: [{ kind: "string" }, { kind: "file", getAsFile: () => mov }] })).toBe(mov);
    expect(pickVideoFile({ files: [png] })).toBeNull();
  });
  it("names the output after the input", () => {
    expect(outputFileName("holiday.final.mov", "mp4")).toBe("holiday.final-trimmed.mp4");
    expect(outputFileName("", "webm")).toBe("video-trimmed.webm");
    expect(outputFileName("a/b:c.mp4", "webm")).toBe("a-b-c-trimmed.webm");
  });
  it("formats time and size", () => {
    expect(formatTime(0)).toBe("0:00.00");
    expect(formatTime(75.5)).toBe("1:15.50");
    expect(formatTime(NaN)).toBe("0:00.00");
    expect(formatSize(512)).toBe("512 B");
    expect(formatSize(2048)).toBe("2.0 KB");
    expect(formatSize(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatSize(250 * 1024 * 1024)).toBe("250 MB");
  });
});

describe("service worker asset cache list", () => {
  it("lists every built file relative to the scope, plus the start URL", () => {
    expect(buildPrecacheList(["index.html", "assets/index-abc.js", "assets/webcodecs-trim-def.js", "css/x.css", "manifest.json"]))
      .toEqual(["./", "./assets/index-abc.js", "./assets/webcodecs-trim-def.js", "./css/x.css", "./index.html", "./manifest.json"]);
  });
  it("excludes the worker itself, source maps, host config and dotfiles; normalises separators", () => {
    expect(buildPrecacheList(["sw.js", "a.js.map", "_headers", ".assetsignore", ".well-known/x", "assets\\win.js", "./b.js"]))
      .toEqual(["./", "./assets/win.js", "./b.js"]);
  });
});
