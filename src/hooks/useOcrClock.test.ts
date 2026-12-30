import { act, renderHook } from '@testing-library/react';
import type { Worker } from 'tesseract.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ensureOcrWorker, readClockFromVideo } from '../lib/ocr';
import type { OcrReading } from '../lib/ocr';
import { useOcrClock } from './useOcrClock';

vi.mock('../lib/ocr', () => ({
  ensureOcrWorker: vi.fn(
    async (listener?: (event: { status: string; progress: number }) => void) => {
      listener?.({ status: 'loading language', progress: 1 });
      return {} as Worker;
    },
  ),
  readClockFromVideo: vi.fn(),
  setOcrProgressListener: vi.fn(),
}));

const readMock = vi.mocked(readClockFromVideo);
const workerMock = vi.mocked(ensureOcrWorker);

function reading(seconds: number, confidence = 95): OcrReading {
  return { seconds, rawText: '00:00', confidence, variant: 'binary' };
}

const videoRef = {
  current: { readyState: 2, videoWidth: 1280, videoHeight: 720 } as unknown as HTMLVideoElement,
};
const roi = { x: 0.43, y: 0, w: 0.14, h: 0.05 };

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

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

describe('useOcrClock', () => {
  it('holds the scheduler silent through pre-game countdown, then starts on the horn', async () => {
    const queue: Array<OcrReading | null> = [
      90, 89, 88, 0, 0, 1, 2, 3, 4, 5, 6,
    ].map((seconds) => reading(seconds));
    readMock.mockImplementation(async () => queue.shift() ?? null);
    const onReading = vi.fn();
    const onGameStart = vi.fn();

    const { result } = renderHook(() =>
      useOcrClock({
        active: true,
        videoRef,
        roi,
        onReading,
        onGameStart,
      }),
    );
    await advance(1);
    expect(onReading).toHaveBeenLastCalledWith(null);
    expect(result.current.status.phase).toBe('acquiring');

    await advance(250); // 89
    expect(result.current.status).toMatchObject({
      phase: 'pregame',
      message: '赛前倒计时 · 号角后自动计时',
      countdown: 89,
    });
    await advance(250); // 88
    expect(result.current.status.countdown).toBe(88);
    await advance(250); // 0
    expect(result.current.status.phase).toBe('pregame');
    await advance(250); // 0
    expect(result.current.status.phase).toBe('pregame');
    await advance(250); // 1 (horn begins)
    expect(result.current.status.phase).toBe('acquiring');
    expect(onGameStart).not.toHaveBeenCalled();

    await advance(250); // 2
    await advance(250); // 3
    await advance(250); // 4
    await advance(250); // 5
    expect(result.current.status.phase).toBe('acquiring');
    await advance(250); // 6 -> confirmed

    expect(result.current.status).toMatchObject({
      phase: 'locked',
      message: '已锁定 · 本地 OCR',
    });
    expect(onGameStart).toHaveBeenCalledTimes(1);
    expect(onReading.mock.calls).toEqual([[null], [6]]);
  });

  it('reports missing clocks, keeps the last published value, and reacquires after resync', async () => {
    readMock.mockImplementation(async () => null);
    const onReading = vi.fn();
    const { result } = renderHook(() =>
      useOcrClock({ active: true, videoRef, roi, onReading }),
    );
    await advance(1);
    await advance(250);
    await advance(250);
    expect(result.current.status.phase).toBe('searching');
    expect(result.current.status.message).toContain('未找到时钟');
    expect(onReading.mock.calls).toEqual([[null]]);

    // A valid mid-game clock is presented after the user clicks "重新同步".
    const queue = [336, 336, 337, 337, 337, 337].map((seconds) => reading(seconds));
    readMock.mockImplementation(async () => queue.shift() ?? null);
    act(() => result.current.resync());
    await advance(1);
    for (let index = 0; index < 5; index += 1) await advance(250);

    expect(result.current.status).toMatchObject({
      phase: 'locked',
      message: '已锁定 · 本地 OCR',
    });
    expect(onReading).toHaveBeenLastCalledWith(337);
    expect(onReading.mock.calls.filter(([value]) => value !== null)).toEqual([[337]]);
  });

  it('does nothing while inactive', async () => {
    const onReading = vi.fn();
    const { result } = renderHook(() =>
      useOcrClock({ active: false, videoRef, roi, onReading }),
    );
    await advance(1000);
    expect(result.current.status.phase).toBe('idle');
    expect(readMock).not.toHaveBeenCalled();
    expect(onReading).not.toHaveBeenCalled();
  });
});
