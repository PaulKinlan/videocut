// Primary engine: Mediabunny (demux/mux) + WebCodecs (decode/encode).
//
// "fast" mode copies encoded packets straight into the new container whenever the codec
// fits it, expanding the cut to the surrounding key frames: no decode, no encode, so a
// long clip trims in well under a second. When the source codec can't live in the chosen
// container (e.g. H.264 into WebM) Mediabunny transcodes that track via WebCodecs.
// "precise" mode always re-encodes, preferring the hardware encoder, for frame-accurate cuts.
import {
  BlobSource,
  BufferTarget,
  Conversion,
  ConversionCanceledError,
  Input,
  MATROSKA,
  MP4,
  Mp4OutputFormat,
  Output,
  QTFF,
  WEBM,
  WebMOutputFormat,
} from "mediabunny";
import { TrimCancelledError, TrimUnsupportedError } from "./trim-errors.js";

// Containers people actually trim (MP4/M4V, MOV, MKV, WebM). Listing them instead of
// ALL_FORMATS lets the bundler drop the HLS, MPEG-TS, Ogg and audio-only demuxers.
const INPUT_FORMATS = [MP4, QTFF, MATROSKA, WEBM];

export function createOutputFormat(format) {
  return format === "webm" ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: "in-memory" });
}

/**
 * @param {Blob} file
 * @param {{ start: number, end: number, format: "mp4"|"webm", mode?: "fast"|"precise",
 *           onProgress?: (fraction: number) => void, signal?: AbortSignal }} options
 * @returns {Promise<{ blob: Blob, mimeType: string, discarded: string[] }>}
 */
export async function trimWithWebCodecs(file, { start, end, format, mode = "fast", onProgress, signal }) {
  const input = new Input({ source: new BlobSource(file), formats: INPUT_FORMATS });
  const output = new Output({ format: createOutputFormat(format), target: new BufferTarget() });
  const precise = mode === "precise";
  let conversion;
  try {
    conversion = await Conversion.init({
      input,
      output,
      tracks: "primary",
      trim: { start, end },
      copy: precise ? false : { boundaryPolicy: "expand" },
      video: { hardwareAcceleration: precise ? "prefer-hardware" : "no-preference" },
      showWarnings: false,
    });
  } catch (error) {
    input.dispose?.();
    throw new TrimUnsupportedError(`This file can’t be read for fast trimming (${error.message}).`);
  }

  const discarded = conversion.discardedTracks.map(({ track, reason }) => `${track.type}: ${reason}`);
  const keptVideo = conversion.utilizedTracks.some((track) => track.type === "video");
  if (!conversion.isValid || !keptVideo) {
    input.dispose?.();
    throw new TrimUnsupportedError(`Fast trimming can’t handle this video (${discarded.join(", ") || "no usable video track"}).`);
  }

  const abort = () => { conversion.cancel(); };
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort, { once: true });
  conversion.onProgress = (progress) => onProgress?.(progress);
  try {
    await conversion.execute();
  } catch (error) {
    if (error instanceof ConversionCanceledError || signal?.aborted) throw new TrimCancelledError();
    throw error;
  } finally {
    signal?.removeEventListener("abort", abort);
    input.dispose?.();
  }
  const mimeType = output.format.mimeType;
  return { blob: new Blob([output.target.buffer], { type: mimeType }), mimeType, discarded };
}
