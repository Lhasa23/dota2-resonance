import { act, renderHook } from '@testing-library/react';
import type { Worker } from 'tesseract.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiagnosticEvent } from '../lib/diagnostics';
import type { OcrReading } from '../lib/ocr';
import { ensureOcrWorker, readClockFromVideo } from '../lib/ocr';
import { useOcrClock } from './useOcrClock';

vi.mock('../lib/ocr', () => ({
  ensureOcrWorker: vi.fn(async () => ({}) as Worker),
  readClockFromVideo: vi.fn(),
  setOcrProgressListener: vi.fn(),
}));

const readMock = vi.mocked(readClockFromVideo);
const workerMock = vi.mocked(ensureOcrWorker);
const videoRef = {
  current: { readyState: 2, videoWidth: 1280, videoHeight: 720 } as unknown as HTMLVideoElement,
};
const roi = { x: 0.43, y: 0, w: 0.14, h: 0.05 };

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'],
  });
  readMock.mockReset();
  workerMock.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useOcrClock diagnostics', () => {
  it('emits per-pass timing and tracker outcome without changing clock publication', async () => {
    const reading: OcrReading = {
      seconds: 336,
      rawText: '05:36',
      confidence: 95,
      variant: 'binary',
    };
    readMock.mockResolvedValueOnce(reading);
    const events: DiagnosticEvent[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent<DiagnosticEvent>).detail);
    };
    window.addEventListener('resonance:diagnostic', listener);
    const onReading = vi.fn();

    renderHook(() => useOcrClock({ active: true, videoRef, roi, onReading }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });

    const pass = events.find((event) => event.type === 'ocr-pass');
    expect(pass).toMatchObject({
      type: 'ocr-pass',
      found: true,
      seconds: 336,
      confidence: 95,
      rawText: '05:36',
      phase: 'acquiring',
      accepted: false,
      reason: 'acquiring',
      rejectReason: null,
    });
    expect(pass?.durationMs).toBeGreaterThanOrEqual(0);
    expect(onReading).toHaveBeenLastCalledWith(null);
    window.removeEventListener('resonance:diagnostic', listener);
  });
});
