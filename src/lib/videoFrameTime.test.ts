import { describe, expect, it } from 'vitest';
import {
  OCR_DISPLAY_PHASE_CENTER_MS,
  pickVideoFrameTimestamp,
  resolveReadingTiming,
} from './videoFrameTime';

describe('pickVideoFrameTimestamp', () => {
  it('prefers the screen-capture timestamp when available', () => {
    expect(pickVideoFrameTimestamp({ captureTime: 1900, presentationTime: 1980 }, 2000)).toEqual({
      time: 1900,
      source: 'capture',
    });
  });

  it('falls back to presentationTime for canvas/demo streams', () => {
    expect(pickVideoFrameTimestamp({ captureTime: -1, presentationTime: 1980 }, 2000)).toEqual({
      time: 1980,
      source: 'presentation',
    });
    expect(pickVideoFrameTimestamp({ presentationTime: 0 }, 2000)).toBeNull();
  });

  it('rejects future or non-finite timestamps', () => {
    expect(pickVideoFrameTimestamp({ captureTime: 2500 }, 2000)).toBeNull();
    expect(
      pickVideoFrameTimestamp({ captureTime: Number.NaN, presentationTime: -1 }, 2000),
    ).toBeNull();
  });
});

describe('resolveReadingTiming', () => {
  it('uses the frame capture time to remove pipeline latency', () => {
    const timing = resolveReadingTiming(5000, { time: 3000, source: 'capture' });
    expect(timing).toMatchObject({
      trackerTime: 3000,
      frameAgeMs: 2000,
      frameSource: 'capture',
    });
    expect(timing.displayAnchorTime).toBe(3000 - OCR_DISPLAY_PHASE_CENTER_MS);
  });

  it('falls back to pass start when there is no trustworthy frame time', () => {
    expect(resolveReadingTiming(5000, null)).toEqual({
      trackerTime: 5000,
      displayAnchorTime: 5000,
      frameAgeMs: null,
      frameSource: null,
    });
    expect(resolveReadingTiming(5000, { time: 0, source: 'capture' })).toMatchObject({
      trackerTime: 5000,
      frameAgeMs: null,
    });
    expect(resolveReadingTiming(5000, { time: -5000, source: 'capture' })).toMatchObject({
      trackerTime: 5000,
      frameAgeMs: null,
    });
  });
});
