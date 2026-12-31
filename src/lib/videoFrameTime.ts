export interface VideoFrameTimingMetadata {
  captureTime?: number;
  presentationTime?: number;
}

export type FrameTimeSource = 'capture' | 'presentation';

export interface FrameTimestamp {
  time: number;
  source: FrameTimeSource;
}

export interface ReadingTiming {
  /** Time used for tracker acceptance/elapsed checks. */
  trackerTime: number;
  /** Time used for the displayed interpolation clock. */
  displayAnchorTime: number;
  frameAgeMs: number | null;
  frameSource: FrameTimeSource | null;
}

/** How far ahead of the capture timestamp the whole-second display is centered. */
export const OCR_DISPLAY_PHASE_CENTER_MS = 500;
/** A frame timestamp older than this is not trusted for extrapolation. */
export const OCR_MAX_FRAME_AGE_MS = 5000;

/**
 * Picks the best available time for the frame that is currently presented.
 * Screen-capture streams expose captureTime; canvas/demo streams only expose
 * presentationTime. Invalid/zero/future values are ignored.
 */
export function pickVideoFrameTimestamp(
  metadata: VideoFrameTimingMetadata,
  now: number,
): FrameTimestamp | null {
  const candidates: Array<[FrameTimeSource, number | undefined]> = [
    ['capture', metadata.captureTime],
    ['presentation', metadata.presentationTime],
  ];
  for (const [source, value] of candidates) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= now + 100) {
      return { time: value, source };
    }
  }
  return null;
}

/**
 * Resolves how a reading sampled at OCR pass start relates to real time.
 * A captured frame can be noticeably older than the pass start; anchoring to
 * its own timestamp removes the capture/presentation pipeline lag. The display
 * anchor is then shifted forward by half a second to center the uncertainty of
 * the game's whole-second display floor without biasing alerts late.
 */
export function resolveReadingTiming(
  passStartedAt: number,
  frame: FrameTimestamp | null,
  options: { phaseCenterMs?: number; maxFrameAgeMs?: number } = {},
): ReadingTiming {
  const phaseCenterMs = options.phaseCenterMs ?? OCR_DISPLAY_PHASE_CENTER_MS;
  const maxFrameAgeMs = options.maxFrameAgeMs ?? OCR_MAX_FRAME_AGE_MS;
  if (
    frame &&
    Number.isFinite(frame.time) &&
    frame.time > 0 &&
    frame.time <= passStartedAt + 100 &&
    passStartedAt - frame.time <= maxFrameAgeMs
  ) {
    return {
      trackerTime: frame.time,
      displayAnchorTime: frame.time - phaseCenterMs,
      frameAgeMs: Math.max(0, passStartedAt - frame.time),
      frameSource: frame.source,
    };
  }
  return {
    trackerTime: passStartedAt,
    displayAnchorTime: passStartedAt,
    frameAgeMs: null,
    frameSource: null,
  };
}
