import { act, renderHook } from '@testing-library/react';
import type { Worker } from 'tesseract.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CLOCK_PAUSE_STABLE_MS,
  CLOCK_SAMPLE_INTERVAL_MS,
  type ClockFrameSignature,
  readClockSignature,
} from '../lib/clockRegion';
import type { DiagnosticEvent } from '../lib/diagnostics';
import type { OcrReading } from '../lib/ocr';
import { ensureOcrWorker, readClockFromVideo } from '../lib/ocr';
import {
  OCR_CONFIRM_INTERVAL_MS,
  OCR_EXTRAPOLATION_LIMIT_MS,
  OCR_POLL_INTERVAL_MS,
  useOcrClock,
} from './useOcrClock';

vi.mock('../lib/clockRegion', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/clockRegion')>();
  return { ...actual, readClockSignature: vi.fn(() => null) };
});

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
const signatureMock = vi.mocked(readClockSignature);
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

async function advanceUntil(condition: () => boolean, maxMs = 10000, stepMs = 50) {
  let elapsed = 0;
  while (!condition() && elapsed < maxMs) {
    await advance(stepMs);
    elapsed += stepMs;
  }
  expect(condition()).toBe(true);
  return elapsed;
}

/** Builds an OCR reader whose value advances with fake wall-clock time. */
function liveClock(baseSeconds: number) {
  const startedAt = performance.now();
  return () => reading(baseSeconds + Math.floor((performance.now() - startedAt) / 1000));
}

function publishedNumbers(onReading: ReturnType<typeof vi.fn>): number[] {
  return onReading.mock.calls
    .map((call) => call[0] as number | null)
    .filter((value): value is number => value !== null);
}

function frameSignature(fill: number): ClockFrameSignature {
  return { width: 16, height: 8, data: new Uint8Array(128).fill(fill) };
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
  });
  readMock.mockReset();
  signatureMock.mockReset();
  signatureMock.mockReturnValue(null);
  workerMock.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useOcrClock', () => {
  it('confirms a fresh clock faster than the steady-state poll interval, then backs off', async () => {
    const live = liveClock(600);
    readMock.mockImplementation(async () => live());
    const { result } = renderHook(() =>
      useOcrClock({ active: true, videoRef, roi, onReading: vi.fn() }),
    );

    await advance(1);
    expect(readMock).toHaveBeenCalledTimes(1);
    expect(result.current.status.phase).toBe('acquiring');

    await advance(200);
    expect(readMock).toHaveBeenCalledTimes(1);
    await advance(250);
    expect(readMock).toHaveBeenCalledTimes(2);

    await advanceUntil(() => result.current.status.phase === 'locked');
    const callsAtLock = readMock.mock.calls.length;
    await advance(POLL - 100);
    expect(readMock).toHaveBeenCalledTimes(callsAtLock);
    await advance(101);
    expect(readMock).toHaveBeenCalledTimes(callsAtLock + 1);
  });

  it('keeps the fast confirmation cadence after a failed OCR pass while acquiring', async () => {
    const live = liveClock(600);
    let calls = 0;
    readMock.mockImplementation(async () => {
      calls += 1;
      return calls === 2 ? null : live();
    });
    const { result } = renderHook(() =>
      useOcrClock({ active: true, videoRef, roi, onReading: vi.fn() }),
    );

    await advance(1);
    expect(result.current.status.phase).toBe('acquiring');
    await advance(349);
    await advance(1);
    expect(readMock).toHaveBeenCalledTimes(2);

    await advance(OCR_CONFIRM_INTERVAL_MS);
    expect(readMock).toHaveBeenCalledTimes(3);
  });

  it('holds the scheduler silent through pre-game countdown, then starts on the horn', async () => {
    const queue: Array<OcrReading | null> = [90, 89, 88, 0, 0, 1, 1, 2, 2, 3, 3, 4].map((seconds) =>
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

    await advance(350); // 89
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

    await advanceUntil(() => result.current.status.phase === 'locked');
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
    await advanceUntil(() => result.current.status.phase === 'locked');

    expect(result.current.status).toMatchObject({
      phase: 'locked',
      message: '已锁定 · 本地 OCR',
    });
    expect(onReading).toHaveBeenLastCalledWith(337);
    expect(publishedNumbers(onReading)).toEqual([337]);
    expect(onReading.mock.calls.filter(([value]) => value === null)).toHaveLength(2);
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
    const live = liveClock(600);
    let mode: 'ok' | 'missing' | 'low' = 'ok';
    readMock.mockImplementation(async () => {
      if (mode === 'missing') return null;
      if (mode === 'low') return reading(live().seconds, 10);
      return live();
    });
    const onReading = vi.fn();
    const { result } = renderHook(() => useOcrClock({ active: true, videoRef, roi, onReading }));
    await advanceUntil(() => result.current.status.phase === 'locked');
    expect(result.current.status.phase).toBe('locked');
    const atLock = onReading.mock.calls.at(-1)?.[0] as number;

    mode = 'missing';
    await advance(POLL);
    expect(result.current.status.phase).toBe('locked');

    mode = 'low';
    await advance(POLL);
    expect(result.current.status.phase).toBe('locked');
    expect(result.current.status.message).toBe('已锁定 · 本地 OCR');

    mode = 'ok';
    await advance(POLL);
    expect(result.current.status.phase).toBe('locked');
    expect(onReading.mock.calls.at(-1)?.[0]).toBe(live().seconds);
    expect(publishedNumbers(onReading).every((value) => value >= atLock)).toBe(true);
  });

  it('reports sustained rejected jumps as an anomaly and recovers on a valid frame', async () => {
    const live = liveClock(600);
    let jumping = false;
    readMock.mockImplementation(async () => {
      const value = live();
      return jumping ? reading(value.seconds + 600) : value;
    });
    const onReading = vi.fn();
    const { result } = renderHook(() => useOcrClock({ active: true, videoRef, roi, onReading }));
    await advanceUntil(() => result.current.status.phase === 'locked');

    jumping = true;
    await advance(POLL * 4);
    expect(result.current.status).toMatchObject({ phase: 'searching' });
    expect(result.current.status.message).toContain('读数异常');

    jumping = false;
    await advance(POLL);
    expect(result.current.status.phase).toBe('locked');
    expect(onReading.mock.calls.at(-1)?.[0]).toBe(live().seconds);
  });

  it('clears a published clock when a new pre-game countdown is detected after a match', async () => {
    const live = liveClock(600);
    let countdown: number | null = null;
    readMock.mockImplementation(async () => {
      if (countdown !== null) return reading(countdown--);
      return live();
    });
    const onReading = vi.fn();
    const onGameStart = vi.fn();
    const { result } = renderHook(() =>
      useOcrClock({ active: true, videoRef, roi, onReading, onGameStart }),
    );
    await advanceUntil(() => result.current.status.phase === 'locked');
    const atLock = onReading.mock.calls.at(-1)?.[0] as number;

    countdown = 90;
    await advance(POLL); // first low clock sample only starts the candidate
    expect(result.current.status.phase).toBe('locked');
    await advance(POLL); // second confirmation enters countdown
    expect(result.current.status).toMatchObject({ phase: 'pregame', countdown: 89 });
    expect(onReading).toHaveBeenLastCalledWith(null);
    expect(onGameStart).not.toHaveBeenCalled();
    expect(publishedNumbers(onReading).every((value) => value >= atLock)).toBe(true);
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
    await advanceUntil(() => result.current.status.phase === 'locked');
    expect(result.current.status.phase).toBe('locked');
    expect(onReading).toHaveBeenLastCalledWith(337);
  });

  it('keeps the countdown state intact when a low-confidence frame arrives during pregame', async () => {
    const queue = [reading(90), reading(89), reading(88, 10), reading(88), reading(87)];
    readMock.mockImplementation(async () => queue.shift() ?? null);
    const onReading = vi.fn();
    const { result } = renderHook(() => useOcrClock({ active: true, videoRef, roi, onReading }));
    await advance(1); // 90 -> acquiring
    await advance(350); // 89 -> pregame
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
    const live = liveClock(600);
    let afterGap = false;
    const queue = [90, 89, 12, 13, 14, 15, 16, 17, 18, 19, 20].map((seconds) => reading(seconds));
    readMock.mockImplementation(async () => (afterGap ? (queue.shift() ?? null) : live()));
    const onReading = vi.fn();
    const onGameStart = vi.fn();
    const { result } = renderHook(() =>
      useOcrClock({ active: true, videoRef, roi, onReading, onGameStart }),
    );
    await advanceUntil(() => result.current.status.phase === 'locked');

    afterGap = true;
    await advanceUntil(() => result.current.status.phase === 'pregame');
    expect(onReading).toHaveBeenLastCalledWith(null);
    expect(onGameStart).not.toHaveBeenCalled();

    // OCR stalls through the horn; 0:12 looks like a lower countdown value,
    // then the following increases trigger recovery and a fresh lock.
    await advanceUntil(() => result.current.status.phase === 'locked');
    expect(onGameStart).toHaveBeenCalledTimes(1);
    expect(onReading.mock.calls.at(-1)?.[0] as number).toBeGreaterThanOrEqual(15);
  });

  it('keeps the clock advancing between OCR passes, but stops extrapolating when readings stay missing', async () => {
    const live = liveClock(600);
    readMock.mockImplementation(async () => live());
    const onReading = vi.fn();
    const { result } = renderHook(() => useOcrClock({ active: true, videoRef, roi, onReading }));
    await advanceUntil(() => result.current.status.phase === 'locked');
    const lockedAt = onReading.mock.calls.at(-1)?.[0] as number;

    readMock.mockImplementation(async () => null);
    await advance(2000);
    expect(publishedNumbers(onReading).at(-1)).toBeGreaterThanOrEqual(lockedAt + 1);

    await advance(120000);
    expect(publishedNumbers(onReading).at(-1)).toBeGreaterThanOrEqual(lockedAt + 60);

    await advance(OCR_EXTRAPOLATION_LIMIT_MS);
    const finalValue = publishedNumbers(onReading).at(-1) ?? lockedAt;
    expect(result.current.status.phase).toBe('searching');
    expect(finalValue).toBeLessThanOrEqual(lockedAt + Math.ceil(OCR_EXTRAPOLATION_LIMIT_MS / 1000));
    expect(finalValue).toBeGreaterThanOrEqual(lockedAt + 60);
  });

  it('timestamps readings when OCR starts so variable OCR duration cannot trigger false jumps', async () => {
    let calls = 0;
    readMock.mockImplementation(async () => {
      const startedAt = performance.now();
      const value = 600 + Math.floor(startedAt / 1000);
      calls += 1;
      if (calls === 1) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 2500);
        });
      }
      return reading(value);
    });
    const events: DiagnosticEvent[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent<DiagnosticEvent>).detail);
    };
    window.addEventListener('resonance:diagnostic', listener);
    const { result } = renderHook(() =>
      useOcrClock({ active: true, videoRef, roi, onReading: vi.fn() }),
    );

    await advanceUntil(() => result.current.status.phase === 'locked', 10000);
    const passes = events.filter(
      (event): event is Extract<DiagnosticEvent, { type: 'ocr-pass' }> => event.type === 'ocr-pass',
    );
    expect(passes.length).toBeGreaterThanOrEqual(3);
    expect(passes.filter((event) => event.rejectReason === 'jump')).toEqual([]);
    window.removeEventListener('resonance:diagnostic', listener);
  });

  it('publishes the first locked reading itself so a slow locking pass cannot skip an early cue window', async () => {
    const values = [600, 601, 602];
    const delays = [0, 1500, 3000];
    let call = 0;
    readMock.mockImplementation(async () => {
      const value = values[call] ?? 603;
      const delay = delays[call] ?? 0;
      call += 1;
      if (delay > 0) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, delay);
        });
      }
      return reading(value);
    });
    const onReading = vi.fn();
    const { result } = renderHook(() => useOcrClock({ active: true, videoRef, roi, onReading }));

    await advanceUntil(() => result.current.status.phase === 'locked', 10000);
    expect(publishedNumbers(onReading)[0]).toBe(602);
  });

  it('gives the first locked reading time to render before the ticker catches up', async () => {
    const values = [600, 601, 602];
    const delays = [0, 1500, 3000];
    let call = 0;
    readMock.mockImplementation(async () => {
      const value = values[call] ?? 603;
      const delay = delays[call] ?? 0;
      call += 1;
      if (delay > 0) {
        await new Promise<void>((resolve) => {
          setTimeout(resolve, delay);
        });
      }
      return reading(value);
    });
    const onReading = vi.fn();
    const { result } = renderHook(() => useOcrClock({ active: true, videoRef, roi, onReading }));

    await advanceUntil(() => result.current.status.phase === 'locked', 10000);
    expect(onReading.mock.calls.at(-1)?.[0]).toBe(602);
    readMock.mockImplementation(async () => null);
    const callsAtLock = onReading.mock.calls.length;
    await advance(500);
    expect(onReading.mock.calls.length).toBe(callsAtLock);
    await advance(1000);
    expect(onReading.mock.calls.at(-1)?.[0] as number).toBeGreaterThanOrEqual(605);
  });

  it('clears the clock while the clock picture is frozen and reacquires after it resumes', async () => {
    const live = liveClock(600);
    readMock.mockImplementation(async () => live());
    let signatureMode: 'static' | 'changing' = 'static';
    let changingCount = 0;
    const still = frameSignature(100);
    signatureMock.mockImplementation(() => {
      if (signatureMode === 'static') return still;
      changingCount += 1;
      return frameSignature(10 + (changingCount % 6) * 40);
    });
    const onReading = vi.fn();
    const { result } = renderHook(() => useOcrClock({ active: true, videoRef, roi, onReading }));
    await advanceUntil(() => result.current.status.phase === 'locked', 10000);

    readMock.mockImplementation(async () => null);
    await advance(CLOCK_PAUSE_STABLE_MS + CLOCK_SAMPLE_INTERVAL_MS * 3);
    expect(result.current.status.phase).toBe('searching');
    expect(result.current.status.message).toContain('暂停');
    expect(onReading).toHaveBeenLastCalledWith(null);

    // Even if OCR could still produce a plausible frozen reading, a paused
    // clock picture must stay silent until it changes again.
    const callsAtPause = onReading.mock.calls.length;
    readMock.mockResolvedValue(reading(604));
    await advance(2000);
    expect(onReading.mock.calls.length).toBe(callsAtPause);
    expect(result.current.status.phase).toBe('searching');

    signatureMode = 'changing';
    const resumed = liveClock(700);
    readMock.mockImplementation(async () => resumed());
    await advance(CLOCK_SAMPLE_INTERVAL_MS + 50);
    await advanceUntil(() => result.current.status.phase === 'locked', 5000);
    expect(result.current.status.phase).toBe('locked');
    expect(onReading.mock.calls.at(-1)?.[0] as number).toBeGreaterThanOrEqual(700);
  });

  it('keeps extrapolating when OCR fails but the clock picture is still changing', async () => {
    const live = liveClock(600);
    readMock.mockImplementation(async () => live());
    let count = 0;
    signatureMock.mockImplementation(() => {
      count += 1;
      return frameSignature(10 + (count % 6) * 40);
    });
    const onReading = vi.fn();
    const { result } = renderHook(() => useOcrClock({ active: true, videoRef, roi, onReading }));
    await advanceUntil(() => result.current.status.phase === 'locked', 10000);
    const lockedAt = onReading.mock.calls.at(-1)?.[0] as number;

    readMock.mockImplementation(async () => null);
    await advance(CLOCK_PAUSE_STABLE_MS + 1000);
    expect(result.current.status.message).not.toContain('暂停');
    expect(onReading.mock.calls.at(-1)?.[0] as number).toBeGreaterThan(lockedAt);
    expect(onReading.mock.calls.at(-1)?.[0]).not.toBeNull();
  });

  it('drops an OCR pass that finishes after the clock picture has frozen', async () => {
    const live = liveClock(600);
    readMock.mockImplementation(async () => live());
    signatureMock.mockReturnValue(frameSignature(100));
    const onReading = vi.fn();
    const { result } = renderHook(() => useOcrClock({ active: true, videoRef, roi, onReading }));
    await advanceUntil(() => result.current.status.phase === 'locked', 10000);

    const pendingRead: { finish: ((value: OcrReading) => void) | null } = { finish: null };
    readMock.mockImplementation(
      () =>
        new Promise<OcrReading>((resolve) => {
          pendingRead.finish = resolve;
        }),
    );
    await advance(900);
    await advance(700);
    expect(pendingRead.finish).not.toBeNull();
    expect(result.current.status.message).toContain('暂停');
    const callsAtPause = onReading.mock.calls.length;

    pendingRead.finish?.(reading(604));
    await advance(1);
    expect(onReading).toHaveBeenLastCalledWith(null);
    expect(onReading.mock.calls.length).toBe(callsAtPause);
    expect(result.current.status.phase).toBe('searching');
  });

  it('uses the presented frame capture timestamp to compensate for capture latency', async () => {
    await advance(3000);
    let firstFrame = true;
    const requestVideoFrameCallback = vi.fn((callback: (now: number, metadata: object) => void) => {
      if (firstFrame) {
        firstFrame = false;
        callback(performance.now(), {
          captureTime: performance.now() - 2000,
          presentationTime: performance.now() - 1000,
        });
      }
      return 1;
    });
    const frameVideo = {
      readyState: 2,
      videoWidth: 1280,
      videoHeight: 720,
      requestVideoFrameCallback,
      cancelVideoFrameCallback: vi.fn(),
    } as unknown as HTMLVideoElement;
    const frameVideoRef = { current: frameVideo };
    readMock.mockResolvedValueOnce(reading(600));
    const events: DiagnosticEvent[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent<DiagnosticEvent>).detail);
    };
    window.addEventListener('resonance:diagnostic', listener);

    renderHook(() =>
      useOcrClock({ active: true, videoRef: frameVideoRef, roi, onReading: vi.fn() }),
    );
    await advance(1);
    const pass = events.find((event) => event.type === 'ocr-pass');
    expect(pass).toMatchObject({
      type: 'ocr-pass',
      found: true,
      frameAgeMs: 2000,
      frameSource: 'capture',
    });
    window.removeEventListener('resonance:diagnostic', listener);
  });

  it('uses the presented frame timestamp to advance the displayed clock promptly', async () => {
    let nextReading = 600;
    readMock.mockImplementation(async () => reading(nextReading++));
    let deliverFrame: ((captureTime: number) => void) | null = null;
    const requestVideoFrameCallback = vi.fn(
      (
        callback: (
          now: number,
          metadata: { captureTime?: number; presentationTime?: number },
        ) => void,
      ) => {
        deliverFrame = (captureTime) => callback(performance.now(), { captureTime });
        return 1;
      },
    );
    const frameVideo = {
      readyState: 2,
      videoWidth: 1280,
      videoHeight: 720,
      requestVideoFrameCallback,
      cancelVideoFrameCallback: vi.fn(),
    } as unknown as HTMLVideoElement;
    const onReading = vi.fn();
    const frameVideoRef = { current: frameVideo };
    const { result } = renderHook(() =>
      useOcrClock({
        active: true,
        videoRef: frameVideoRef,
        roi,
        onReading,
      }),
    );

    await advanceUntil(() => result.current.status.phase === 'locked', 10000);
    expect(onReading.mock.calls.at(-1)?.[0]).toBe(604);

    // A frame captured half a second before it is presented, then read by an
    // OCR pass 800ms after the lock, must be compensated at once. The ticker
    // is still inside its first-lock render grace, so only the reading's frame
    // timestamp can advance the clock to 606 here.
    window.setTimeout(() => deliverFrame?.(performance.now() - 500), 700);
    await advance(900);

    expect(result.current.status.phase).toBe('locked');
    expect(onReading.mock.calls.at(-1)?.[0]).toBe(606);
  });
});
