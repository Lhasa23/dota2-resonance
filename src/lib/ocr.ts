import type { Block, Word, Worker } from 'tesseract.js';
import { createWorker, OEM, PSM } from 'tesseract.js';
import type { Roi } from '../types';
import { MIN_OCR_CONFIDENCE } from './clockTracker';
import { emitDiagnostic } from './diagnostics';
import { type ParsedClock, parseClockCandidate } from './time';

export type PreprocessVariant = 'binary' | 'gray';

export interface OcrToken {
  text: string;
  confidence: number;
  /** Horizontal centre of this word inside the cropped clock image, 0..1. */
  centerXRatio: number;
}

export interface RawClockRecognition {
  text: string;
  confidence: number;
  tokens?: readonly OcrToken[];
}

export interface ClockOcrAttempt {
  variant: PreprocessVariant;
  text: string;
  confidence: number;
}

export interface ClockRecognitionOptions {
  /**
   * Where the game clock should sit inside the cropped image. The Dota clock is
   * at the horizontal centre of the captured window, which is not necessarily
   * the centre of a hand-dragged ROI.
   */
  expectedCenterXRatio?: number;
  /** Receives the raw Tesseract text of every pass, including unparseable ones. */
  onAttempt?: (attempt: ClockOcrAttempt) => void;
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

const OCR_CONTENT_WIDTH = 720;
const OCR_HORIZONTAL_PADDING = 24;
const MAX_CLOCK_TOKEN_DISTANCE = 0.24;
const MAX_CLOCK_TOKEN_GROUP = 3;
const MAX_TOKEN_GROUP_SPAN = 0.34;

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

  const targetWidth = OCR_CONTENT_WIDTH;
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

  const padding = OCR_HORIZONTAL_PADDING;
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

interface ClockTokenCandidate {
  candidate: ParsedClock;
  rawText: string;
  confidence: number;
  centerDistance: number;
}

function isCentredClockCandidate(candidate: ClockTokenCandidate): boolean {
  return candidate.centerDistance <= MAX_CLOCK_TOKEN_DISTANCE;
}

function pickBestTokenCandidate(candidates: ClockTokenCandidate[]): ClockTokenCandidate | null {
  return candidates.reduce<ClockTokenCandidate | null>((best, current) => {
    if (!best) return current;
    if (current.centerDistance !== best.centerDistance) {
      return current.centerDistance < best.centerDistance ? current : best;
    }
    if (current.confidence !== best.confidence) {
      return current.confidence > best.confidence ? current : best;
    }
    return current.candidate.explicitSeparator && !best.candidate.explicitSeparator
      ? current
      : best;
  }, null);
}

/**
 * Reconstructs a clock from Tesseract word boxes when the colon was lost.
 *
 * The HUD shares the crop with team scores, so the whole-text string can look
 * like "4 1 42 9" or "3 0 9". Tokens nearest the captured window's horizontal
 * centre win; far-away score digits are ignored. Individual tokens are tried
 * first so a valid "4:54" is never glued to an adjacent score. Only when no
 * single token parses are adjacent tokens joined, e.g. "4" + "54" -> "454".
 */
export function clockCandidateFromTokens(
  tokens: readonly OcrToken[],
  expectedCenterXRatio = 0.5,
): ClockTokenCandidate | null {
  const usable = tokens
    .map((token) => ({ ...token, text: token.text.trim() }))
    .filter(
      (token) =>
        token.text.length > 0 &&
        /[0-9OoIl]/.test(token.text) &&
        /^[0-9OoIl:;.,|：﹕。·•-]+$/.test(token.text),
    )
    .sort((a, b) => a.centerXRatio - b.centerXRatio);
  if (usable.length === 0) return null;

  const distance = (token: OcrToken) => Math.abs(token.centerXRatio - expectedCenterXRatio);
  const individuals: ClockTokenCandidate[] = [];
  for (const token of usable) {
    const candidate = parseClockCandidate(token.text, { allowSpacedGroups: false });
    if (!candidate) continue;
    const item: ClockTokenCandidate = {
      candidate,
      rawText: token.text,
      confidence: token.confidence,
      centerDistance: distance(token),
    };
    if (isCentredClockCandidate(item)) individuals.push(item);
  }
  if (individuals.length > 0) return pickBestTokenCandidate(individuals);

  const groups: ClockTokenCandidate[] = [];
  for (let start = 0; start < usable.length; start += 1) {
    for (let size = 2; size <= MAX_CLOCK_TOKEN_GROUP && start + size <= usable.length; size += 1) {
      const group = usable.slice(start, start + size);
      const span = group[group.length - 1].centerXRatio - group[0].centerXRatio;
      if (span > MAX_TOKEN_GROUP_SPAN) continue;
      const rawText = group.map((token) => token.text).join('');
      const candidate = parseClockCandidate(rawText, { allowSpacedGroups: false });
      if (!candidate) continue;
      const item: ClockTokenCandidate = {
        candidate,
        rawText,
        confidence: Math.min(...group.map((token) => token.confidence)),
        centerDistance: group.reduce((total, token) => total + distance(token), 0) / group.length,
      };
      if (isCentredClockCandidate(item)) groups.push(item);
    }
  }
  return pickBestTokenCandidate(groups);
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
  options: ClockRecognitionOptions = {},
): Promise<OcrReading | null> {
  let best: OcrReading | null = null;
  const expectedCenterXRatio = options.expectedCenterXRatio ?? 0.5;
  for (const variant of variants) {
    const canvas = render(variant);
    if (!canvas) break;
    const raw = await recognize(canvas);
    const rawText = String(raw.text ?? '').trim();
    const confidence = Number(raw.confidence ?? 0);
    options.onAttempt?.({ variant, text: rawText, confidence });
    const tokenCandidate = raw.tokens?.length
      ? clockCandidateFromTokens(raw.tokens, expectedCenterXRatio)
      : null;
    // Whole-text fallback is deliberately strict: a spaced pair such as
    // "2 20" is usually a score plus another timer, not a clock missing its
    // colon. Tokenised reads above can still reconstruct "4" + "54".
    const candidate =
      tokenCandidate?.candidate ?? parseClockCandidate(rawText, { allowSpacedGroups: false });
    if (!candidate) continue;
    const candidateText = tokenCandidate?.rawText ?? rawText;
    const candidateConfidence = tokenCandidate?.confidence ?? confidence;
    // Tesseract often reports 0 confidence for small HUD text even when it
    // read a complete M:SS clock. An explicit separator is an unambiguous
    // parse, so do not let that numeric confidence discard the reading.
    const effectiveConfidence = candidate.explicitSeparator
      ? Math.max(candidateConfidence, minConfidence)
      : candidateConfidence;
    const reading: OcrReading = {
      seconds: candidate.seconds,
      rawText: candidateText,
      confidence: effectiveConfidence,
      variant,
    };
    if (!best || effectiveConfidence > best.confidence) best = reading;
    if (best.confidence >= minConfidence) return best;
  }
  return best;
}

function collectWords(blocks: Block[] | null | undefined): Word[] {
  const words: Word[] = [];
  for (const block of blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        for (const word of line.words ?? []) words.push(word);
      }
    }
  }
  return words;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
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
  onAttempt?: (attempt: ClockOcrAttempt) => void,
): Promise<OcrReading | null> {
  const worker = await ensureOcrWorker();
  const expectedCenterXRatio = clamp01((0.5 - roi.x) / Math.max(roi.w, 0.005));
  return recognizeClockVariants(
    ['binary', 'gray'],
    (variant) => preprocessClockRegion(video, roi, cropCanvas, outCanvas, variant),
    async (canvas) => {
      const result = await worker.recognize(canvas, {}, { text: true, blocks: true });
      const contentWidth = Math.max(1, canvas.width - OCR_HORIZONTAL_PADDING * 2);
      return {
        text: String(result.data.text ?? ''),
        confidence: Number(result.data.confidence ?? 0),
        tokens: collectWords(result.data.blocks).map((word) => ({
          text: String(word.text ?? ''),
          confidence: Number(word.confidence ?? 0),
          centerXRatio: clamp01(
            ((word.bbox.x0 + word.bbox.x1) / 2 - OCR_HORIZONTAL_PADDING) / contentWidth,
          ),
        })),
      };
    },
    MIN_OCR_CONFIDENCE,
    { expectedCenterXRatio, onAttempt },
  );
}
