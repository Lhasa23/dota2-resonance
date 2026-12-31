import type { Roi } from '../types';

/** Low-resolution clock-region picture used to detect freezes/ticks. */
export interface ClockFrameSignature {
  width: number;
  height: number;
  data: Uint8Array;
}

export const CLOCK_SIGNATURE_WIDTH = 96;
export const CLOCK_PAUSE_STABLE_MS = 1500;
export const CLOCK_SAMPLE_INTERVAL_MS = 250;

const PIXEL_CHANGE_DELTA = 32;
const MIN_CHANGED_PIXEL_RATIO = 0.005;

/**
 * True when two clock-region signatures differ enough to be a real change
 * (normally a game-clock digit tick). Small compression/lighting noise is
 * ignored so a frozen screen stays frozen.
 */
export function signaturesDiffer(
  previous: ClockFrameSignature,
  current: ClockFrameSignature,
): boolean {
  if (
    previous.width !== current.width ||
    previous.height !== current.height ||
    previous.data.length !== current.data.length
  ) {
    return true;
  }
  let changedPixels = 0;
  for (let index = 0; index < previous.data.length; index += 1) {
    if (Math.abs(previous.data[index] - current.data[index]) > PIXEL_CHANGE_DELTA) {
      changedPixels += 1;
    }
  }
  return changedPixels >= Math.max(12, Math.round(previous.data.length * MIN_CHANGED_PIXEL_RATIO));
}

/**
 * Tracks when the clock picture last changed. The OCR hook combines this with
 * "no accepted reading recently": a static picture while OCR is extrapolating
 * is a game pause/frozen capture, while a changing picture with OCR errors is a
 * misread and should keep the long extrapolation behavior.
 */
export class ClockFrameMonitor {
  private previous: ClockFrameSignature | null = null;
  private lastChangedAt = 0;

  update(
    signature: ClockFrameSignature,
    now: number,
  ): { changed: boolean; stableMs: number; initialized: boolean } {
    if (!this.previous) {
      this.previous = signature;
      this.lastChangedAt = now;
      return { changed: false, stableMs: 0, initialized: false };
    }
    const changed = signaturesDiffer(this.previous, signature);
    this.previous = signature;
    if (changed) this.lastChangedAt = now;
    return {
      changed,
      stableMs: Math.max(0, now - this.lastChangedAt),
      initialized: true,
    };
  }

  reset(): void {
    this.previous = null;
    this.lastChangedAt = 0;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Grabs a tiny luminance copy of the OCR region directly from the captured
 * video. It touches only a low-resolution canvas and never stores pixels.
 */
export function readClockSignature(
  video: HTMLVideoElement,
  roi: Roi,
  canvas: HTMLCanvasElement,
): ClockFrameSignature | null {
  if (typeof HTMLVideoElement === 'undefined' || !(video instanceof HTMLVideoElement)) {
    return null;
  }
  const sourceWidth = video.videoWidth;
  const sourceHeight = video.videoHeight;
  if (!sourceWidth || !sourceHeight || video.readyState < 2) return null;
  const x = clamp(roi.x, 0, 1);
  const y = clamp(roi.y, 0, 1);
  const w = Math.min(Math.max(roi.w, 0.005), 1 - x);
  const h = Math.min(Math.max(roi.h, 0.005), 1 - y);
  const sx = Math.max(0, Math.floor(x * sourceWidth));
  const sy = Math.max(0, Math.floor(y * sourceHeight));
  const sw = Math.max(1, Math.floor(w * sourceWidth));
  const sh = Math.max(1, Math.floor(h * sourceHeight));
  if (sw < 4 || sh < 4) return null;

  const width = CLOCK_SIGNATURE_WIDTH;
  const height = Math.max(8, Math.min(48, Math.round((width * sh) / sw)));
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.drawImage(video, sx, sy, sw, sh, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height).data;
    const data = new Uint8Array(width * height);
    for (let index = 0, pixel = 0; index < pixels.length; index += 4, pixel += 1) {
      data[pixel] = Math.round(
        0.299 * pixels[index] + 0.587 * pixels[index + 1] + 0.114 * pixels[index + 2],
      );
    }
    return { width, height, data };
  } catch {
    return null;
  }
}
