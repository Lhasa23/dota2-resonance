import type { Worker } from 'tesseract.js';
import { createWorker, OEM, PSM } from 'tesseract.js';
import type { Roi } from '../types';
import { MIN_OCR_CONFIDENCE } from './clockTracker';
import { emitDiagnostic } from './diagnostics';
import { parseClockCandidate } from './time';

export type PreprocessVariant = 'binary' | 'gray';

export interface RawClockRecognition {
  text: string;
  confidence: number;
}

export interface OcrProgress {
  status: string;
  progress: number;
}

export interface OcrReading {
  seconds: number;
  rawText: string;
  confidence: number;
  variant: PreprocessVariant;
}

let workerPromise: Promise<Worker> | null = null;
let progressListener: ((event: OcrProgress) => void) | null = null;

function assetUrl(path: string): string {
  return new URL(path, document.baseURI).href;
}

async function createOcrWorker(): Promise<Worker> {
  const worker = await createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: assetUrl('vendor/worker.min.js'),
    corePath: assetUrl('vendor/'),
    langPath: assetUrl('tessdata/'),
    gzip: true,
    workerBlobURL: false,
    logger: (message) => {
      progressListener?.({
        status: typeof message.status === 'string' ? message.status : 'loading',
        progress: typeof message.progress === 'number' ? message.progress : 0,
      });
    },
    errorHandler: (error) => {
      console.error('[resonance/ocr]', error);
    },
  });

  await worker.setParameters({
    // Sparse text is essential for real Dota HUD crops: the clock shares the
    // crop with team scores, the day/night icon and carved panel ornaments.
    // SINGLE_LINE would often stop after the first ornament or score digit.
    tessedit_pageseg_mode: PSM.SPARSE_TEXT,
    tessedit_char_whitelist: '0123456789:',
    preserve_interword_spaces: '0',
    user_defined_dpi: '300',
  });
  return worker;
}

/**
 * Loads the locally bundled Tesseract worker, WASM core and English model.
 * Nothing is fetched from a CDN. The first load takes a few seconds; later
 * calls reuse the warm worker.
 */
export function ensureOcrWorker(listener?: (event: OcrProgress) => void): Promise<Worker> {
  if (listener) progressListener = listener;
  if (!workerPromise) {
    const startedAt = performance.now();
    workerPromise = createOcrWorker()
      .then((worker) => {
        emitDiagnostic({
          type: 'ocr-worker-ready',
          at: Date.now(),
          durationMs: Math.max(0, Math.round(performance.now() - startedAt)),
        });
        return worker;
      })
      .catch((error) => {
        workerPromise = null;
        throw error;
      });
  }
  return workerPromise;
}

export function setOcrProgressListener(listener: ((event: OcrProgress) => void) | null): void {
  progressListener = listener;
}

/** Otsu threshold for an 8-bit luminance histogram. */
export function otsuThreshold(histogram: Uint32Array): number {
  let total = 0;
  let sum = 0;
  for (let i = 0; i < 256; i += 1) {
    total += histogram[i];
    sum += i * histogram[i];
  }
  if (total === 0) return 127;

  let sumBackground = 0;
  let weightBackground = 0;
  let bestVariance = -1;
  let threshold = 127;
  for (let i = 0; i < 256; i += 1) {
    weightBackground += histogram[i];
    if (weightBackground === 0) continue;
    const weightForeground = total - weightBackground;
    if (weightForeground === 0) break;
    sumBackground += i * histogram[i];
    const meanBackground = sumBackground / weightBackground;
    const meanForeground = (sum - sumBackground) / weightForeground;
    const variance =
      weightBackground *
      weightForeground *
      (meanBackground - meanForeground) *
      (meanBackground - meanForeground);
    if (variance > bestVariance) {
      bestVariance = variance;
      threshold = i;
    }
  }
  return threshold;
}

function clampRoi(roi: Roi, maxWidth: number, maxHeight: number) {
  const x = Math.min(Math.max(roi.x, 0), 1);
  const y = Math.min(Math.max(roi.y, 0), 1);
  const w = Math.min(Math.max(roi.w, 0.005), 1 - x);
  const h = Math.min(Math.max(roi.h, 0.005), 1 - y);
  return {
    sx: Math.max(0, Math.floor(x * maxWidth)),
    sy: Math.max(0, Math.floor(y * maxHeight)),
    sw: Math.max(1, Math.floor(w * maxWidth)),
    sh: Math.max(1, Math.floor(h * maxHeight)),
  };
}

/**
 * Crops the clock region, upscales it, converts to black-on-white text and
 * places it on a white canvas with padding. The returned canvas is what
 * Tesseract sees. `gray` keeps grayscale gradation as a fallback for layouts
 * where hard thresholding breaks thin strokes.
 */
export function preprocessClockRegion(
  video: HTMLVideoElement,
  roi: Roi,
  cropCanvas: HTMLCanvasElement,
  outCanvas: HTMLCanvasElement,
  variant: PreprocessVariant = 'binary',
): HTMLCanvasElement | null {
  const sourceWidth = video.videoWidth;
  const sourceHeight = video.videoHeight;
  if (!sourceWidth || !sourceHeight || video.readyState < 2) return null;
  const { sx, sy, sw, sh } = clampRoi(roi, sourceWidth, sourceHeight);
  if (sw < 4 || sh < 4) return null;

  const targetWidth = 720;
  const targetHeight = Math.max(36, Math.min(360, Math.round((targetWidth * sh) / sw)));

  cropCanvas.width = targetWidth;
  cropCanvas.height = targetHeight;
  const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });
  if (!cropCtx) return null;
  cropCtx.imageSmoothingEnabled = true;
  cropCtx.imageSmoothingQuality = 'high';
  cropCtx.drawImage(video, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);
  const image = cropCtx.getImageData(0, 0, targetWidth, targetHeight);
  const data = image.data;

  const luminance = new Uint8Array(targetWidth * targetHeight);
  const histogram = new Uint32Array(256);
  let totalLuminance = 0;
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    luminance[p] = lum;
    histogram[lum] += 1;
    totalLuminance += lum;
  }
  const mean = totalLuminance / Math.max(1, luminance.length);
  const darkBackdrop = mean < 128;
  const threshold = otsuThreshold(histogram);

  const padding = 24;
  outCanvas.width = targetWidth + padding * 2;
  outCanvas.height = targetHeight + padding * 2;
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!outCtx) return null;
  const output = outCtx.createImageData(outCanvas.width, outCanvas.height);
  output.data.fill(255);

  for (let y = 0; y < targetHeight; y += 1) {
    for (let x = 0; x < targetWidth; x += 1) {
      const lum = luminance[y * targetWidth + x];
      let shade: number;
      if (variant === 'binary') {
        const isText = darkBackdrop ? lum > threshold : lum <= threshold;
        shade = isText ? 0 : 255;
      } else {
        // Invert dark scenes so text is dark-on-light, then gently stretch contrast.
        const stretched = Math.min(255, Math.max(0, (lum - 24) * 1.18));
        shade = Math.round(darkBackdrop ? 255 - stretched : stretched);
      }
      const offset = ((y + padding) * outCanvas.width + (x + padding)) * 4;
      output.data[offset] = shade;
      output.data[offset + 1] = shade;
      output.data[offset + 2] = shade;
      output.data[offset + 3] = 255;
    }
  }
  outCtx.putImageData(output, 0, 0);
  return outCanvas;
}

/**
 * Tries HUD preprocessing variants in order. A parseable reading below the
 * confidence threshold is kept as a fallback but does NOT short-circuit the
 * loop: the grayscale pass may still produce a more trustworthy reading.
 */
export async function recognizeClockVariants(
  variants: readonly PreprocessVariant[],
  render: (variant: PreprocessVariant) => HTMLCanvasElement | null,
  recognize: (canvas: HTMLCanvasElement) => Promise<RawClockRecognition>,
  minConfidence = MIN_OCR_CONFIDENCE,
): Promise<OcrReading | null> {
  let best: OcrReading | null = null;
  for (const variant of variants) {
    const canvas = render(variant);
    if (!canvas) break;
    const raw = await recognize(canvas);
    const rawText = String(raw.text ?? '').trim();
    const confidence = Number(raw.confidence ?? 0);
    const candidate = parseClockCandidate(rawText);
    if (!candidate) continue;
    // Tesseract often reports 0 confidence for small HUD text even when it
    // read a complete M:SS clock. An explicit separator is an unambiguous
    // parse, so do not let that numeric confidence discard the reading.
    const effectiveConfidence = candidate.explicitSeparator
      ? Math.max(confidence, minConfidence)
      : confidence;
    const reading: OcrReading = {
      seconds: candidate.seconds,
      rawText,
      confidence: effectiveConfidence,
      variant,
    };
    if (!best || confidence > best.confidence) best = reading;
    if (best.confidence >= minConfidence) return best;
  }
  return best;
}

/**
 * Runs OCR on one video frame. It tries hard binarization first, then grayscale
 * fallback when the first pass yields no valid clock or only a low-confidence
 * reading.
 */
export async function readClockFromVideo(
  video: HTMLVideoElement,
  roi: Roi,
  cropCanvas: HTMLCanvasElement,
  outCanvas: HTMLCanvasElement,
): Promise<OcrReading | null> {
  const worker = await ensureOcrWorker();
  return recognizeClockVariants(
    ['binary', 'gray'],
    (variant) => preprocessClockRegion(video, roi, cropCanvas, outCanvas, variant),
    async (canvas) => {
      const result = await worker.recognize(canvas);
      return {
        text: String(result.data.text ?? ''),
        confidence: Number(result.data.confidence ?? 0),
      };
    },
  );
}
