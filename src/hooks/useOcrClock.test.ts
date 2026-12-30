import { act, renderHook } from '@testing-library/react';
import type { Worker } from 'tesseract.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OcrReading } from '../lib/ocr';
import { ensureOcrWorker, readClockFromVideo } from '../lib/ocr';
import { OCR_POLL_INTERVAL_MS, useOcrClock } from './useOcrClock';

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
const POLL = OCR_POLL_INTERVAL_MS;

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
  it('waits a poll interval between passes to leave CPU and GPU headroom', async () => {
    readMock.mockImplementation(async () => reading(336));
    renderHook(() => useOcrClock({ active: true, videoRef, roi, onReading: vi.fn() }));

    await advance(1);
    expect(readMock).toHaveBeenCalledTimes(1);
    await advance(POLL - 100);
    expect(readMock).toHaveBeenCalledTimes(1);
    await advance(101);
    expect(readMock).toHaveBeenCalledTimes(2);
  });

  it('holds the scheduler silent through pre-game countdown, then starts on the horn', async () => {
    const queue: Array<OcrReading | null> = [90, 89, 88, 0, 0, 1, 2, 3].map((seconds) =>
      reading(seconds),
    );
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

    await advance(POLL); // 89
    expect(result.current.status).toMatchObject({
      phase: 'pregame',
      message: '赛前倒计时 · 号角后自动计时',
      countdown: 89,
    });
    await advance(POLL); // 88
    expect(result.current.status.countdown).toBe(88);
    await advance(POLL); // 0
    expect(result.current.status.phase).toBe('pregame');
    await advance(POLL); // 0
    expect(result.current.status.phase).toBe('pregame');
    await advance(POLL); // 1 (horn begins)
    expect(result.current.status.phase).toBe('acquiring');
    expect(onGameStart).not.toHaveBeenCalled();

    await advance(POLL); // 2
    expect(result.current.status.phase).toBe('acquiring');
    await advance(POLL); // 3 -> confirmed

    expect(result.current.status).toMatchObject({
      phase: 'locked',
      message: '已锁定 · 本地 OCR',
    });
    expect(onGameStart).toHaveBeenCalledTimes(1);
    expect(onReading.mock.calls).toEqual([[null], [3]]);
  });

  it('reports missing clocks, keeps the last published value, and reacquires after resync', async () => {
    readMock.mockImplementation(async () => null);
    const onReading = vi.fn();
    const { result } = renderHook(() => useOcrClock({ active: true, videoRef, roi, onReading }));
    await advance(1);
    await advance(POLL);
    expect(result.current.status.phase).toBe('searching');
    expect(result.current.status.message).toContain('未找到时钟');
    expect(onReading.mock.calls).toEqual([[null]]);

    // A valid mid-game clock is presented after the user clicks "重新同步".
    const queue = [336, 336, 337, 337, 337, 337].map((seconds) => reading(seconds));
    readMock.mockImplementation(async () => queue.shift() ?? null);
    act(() => result.current.resync());
    await advance(1);
    await advance(POLL);
    await advance(POLL);

    expect(result.current.status).toMatchObject({
      phase: 'locked',
      message: '已锁定 · 本地 OCR',
    });
    expect(onReading).toHaveBeenLastCalledWith(337);
    expect(onReading.mock.calls.filter(([value]) => value !== null)).toEqual([[337]]);
  });

  it('does nothing while inactive', async () => {
    const onReading = vi.fn();
    const { result } = renderHook(() => useOcrClock({ active: false, videoRef, roi, onReading }));
    await advance(1000);
    expect(result.current.status.phase).toBe('idle');
    expect(readMock).not.toHaveBeenCalled();
    expect(onReading).not.toHaveBeenCalled();
  });

  it('waits until the video is ready before attempting OCR', async () => {
    const localVideo = {
      current: {
        readyState: 1,
        videoWidth: 1280,
        videoHeight: 720,
      } as unknown as HTMLVideoElement,
    };
    readMock.mockImplementation(async () => reading(336));
    const { result } = renderHook(() =>
      useOcrClock({ active: true, videoRef: localVideo, roi, onReading: vi.fn() }),
    );
    await advance(400);
    expect(readMock).not.toHaveBeenCalled();

    localVideo.current = {
      readyState: 2,
      videoWidth: 1280,
      videoHeight: 720,
    } as unknown as HTMLVideoElement;
    await advance(400);
    expect(readMock).toHaveBeenCalled();
    expect(result.current.status.phase).toBe('acquiring');
  });

  it('keeps a locked clock across a single failed frame and low-confidence samples', async () => {
    const queue: Array<OcrReading | null> = [
      reading(600),
      reading(600),
      reading(601),
      reading(601),
      null,
      reading(602, 10),
      reading(602),
    ];
    readMock.mockImplementation(async () => queue.shift() ?? null);
    const onReading = vi.fn();
    const { result } = renderHook(() => useOcrClock({ active: true, videoRef, roi, onReading }));
    await advance(1);
    await advance(POLL);
    await advance(POLL);
    await advance(POLL);
    expect(result.current.status.phase).toBe('locked');
    expect(onReading).toHaveBeenLastCalledWith(601);

    await advance(POLL); // one missing frame while healthy remains silent
    expect(result.current.status.phase).toBe('locked');
    await advance(POLL); // low confidence is ignored, not published
    expect(result.current.status.phase).toBe('locked');
    expect(onReading).toHaveBeenLastCalledWith(601);
    await advance(POLL); // valid frame continues normally
    expect(result.current.status.phase).toBe('locked');
    expect(onReading).toHaveBeenLastCalledWith(602);
  });

  it('reports sustained rejected jumps as an anomaly and recovers on a valid frame', async () => {
    const queue: Array<OcrReading | null> = [
      ...[600, 600, 601, 601, 601, 601].map((seconds) => reading(seconds)),
      ...Array.from({ length: 8 }, () => reading(700)),
      reading(602),
    ];
    readMock.mockImplementation(async () => queue.shift() ?? null);
    const onReading = vi.fn();
    const { result } = renderHook(() => useOcrClock({ active: true, videoRef, roi, onReading }));
    await advance(1);
    for (let index = 0; index < 5; index += 1) await advance(POLL);
    expect(result.current.status.phase).toBe('locked');

    for (let index = 0; index < 8; index += 1) await advance(POLL);
    expect(result.current.status).toMatchObject({ phase: 'searching' });
    expect(result.current.status.message).toContain('读数异常');
    expect(onReading).toHaveBeenLastCalledWith(601);

    await advance(POLL);
    expect(result.current.status.phase).toBe('locked');
    expect(onReading).toHaveBeenLastCalledWith(602);
  });

  it('clears a published clock when a new pre-game countdown is detected after a match', async () => {
    const queue: Array<OcrReading | null> = [
      ...[600, 600, 601, 601, 601, 601].map((seconds) => reading(seconds)),
      reading(90),
      reading(89),
    ];
    readMock.mockImplementation(async () => queue.shift() ?? null);
    const onReading = vi.fn();
    const onGameStart = vi.fn();
    const { result } = renderHook(() =>
      useOcrClock({ active: true, videoRef, roi, onReading, onGameStart }),
    );
    await advance(1);
    for (let index = 0; index < 5; index += 1) await advance(POLL);
    expect(result.current.status.phase).toBe('locked');

    await advance(POLL); // first low clock sample only starts the candidate
    expect(result.current.status.phase).toBe('locked');
    expect(onReading).toHaveBeenLastCalledWith(601);
    await advance(POLL); // second confirmation enters countdown
    expect(result.current.status).toMatchObject({ phase: 'pregame', countdown: 89 });
    expect(onReading).toHaveBeenLastCalledWith(null);
    expect(onGameStart).not.toHaveBeenCalled();
    expect(onReading.mock.calls.filter(([value]) => value !== null)).toEqual([
      [601],
      [601],
      [601],
      [601],
    ]);
  });

  it('surfaces an OCR engine error, retries, and locks once readings return', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const queue = [336, 336, 337, 337, 337, 337].map((seconds) => reading(seconds));
    readMock
      .mockRejectedValueOnce(new Error('ocr down'))
      .mockImplementation(async () => queue.shift() ?? null);
    const onReading = vi.fn();
    const { result } = renderHook(() => useOcrClock({ active: true, videoRef, roi, onReading }));
    await advance(1);
    await advance(1);
    expect(result.current.status.phase).toBe('error');
    expect(result.current.status.message).toContain('识别引擎出错');

    await advance(1600); // automatic retry begins
    await advance(POLL);
    await advance(POLL);
    expect(result.current.status.phase).toBe('locked');
    expect(onReading).toHaveBeenLastCalledWith(337);
  });

  it('keeps the countdown state intact when a low-confidence frame arrives during pregame', async () => {
    const queue = [reading(90), reading(89), reading(88, 10), reading(88), reading(87)];
    readMock.mockImplementation(async () => queue.shift() ?? null);
    const onReading = vi.fn();
    const { result } = renderHook(() => useOcrClock({ active: true, videoRef, roi, onReading }));
    await advance(1); // 90 -> acquiring
    await advance(POLL); // 89 -> pregame
    expect(result.current.status).toMatchObject({ phase: 'pregame', countdown: 89 });

    await advance(POLL); // low-confidence 88 must not erase the countdown
    expect(result.current.status).toMatchObject({ phase: 'pregame', countdown: 89 });
    expect(result.current.status.failedReads).toBe(1);
    expect(onReading).toHaveBeenLastCalledWith(null);

    await advance(POLL); // a valid 88 updates the countdown normally
    expect(result.current.status).toMatchObject({ phase: 'pregame', countdown: 88 });
    expect(onReading).toHaveBeenLastCalledWith(null);
  });

  it('resets fired-match state when a new countdown resumes after a long gap at the horn', async () => {
    const queue = [600, 600, 601, 601, 601, 601, 90, 89, 12, 13, 14, 15, 16, 17, 18, 19].map(
      (seconds) => reading(seconds),
    );
    readMock.mockImplementation(async () => queue.shift() ?? null);
    const onReading = vi.fn();
    const onGameStart = vi.fn();
    const { result } = renderHook(() =>
      useOcrClock({ active: true, videoRef, roi, onReading, onGameStart }),
    );
    await advance(1);
    for (let index = 0; index < 5; index += 1) await advance(POLL);
    expect(result.current.status.phase).toBe('locked');
    expect(onReading).toHaveBeenLastCalledWith(601);

    await advance(POLL); // 90: candidate
    expect(result.current.status.phase).toBe('locked');
    await advance(POLL); // 89: confirmed new countdown
    expect(result.current.status).toMatchObject({ phase: 'pregame', countdown: 89 });
    expect(onReading).toHaveBeenLastCalledWith(null);
    expect(onGameStart).not.toHaveBeenCalled();

    // OCR stalls through the horn; 0:12 looks like a lower countdown value,
    // then the following increases trigger recovery and a fresh lock.
    for (let index = 0; index < 8; index += 1) await advance(POLL);
    expect(result.current.status.phase).toBe('locked');
    expect(onGameStart).toHaveBeenCalledTimes(1);
    expect(onReading).toHaveBeenLastCalledWith(19);
    expect(onReading.mock.calls.filter(([value]) => value !== null)).toEqual([
      [601],
      [601],
      [601],
      [601],
      [16],
      [17],
      [18],
      [19],
    ]);
  });
});
