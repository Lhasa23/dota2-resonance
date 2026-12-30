import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { ClockTracker } from '../lib/clockTracker';
import {
  ensureOcrWorker,
  readClockFromVideo,
  setOcrProgressListener,
  type OcrProgress,
} from '../lib/ocr';
import type { ClockStatus, Roi } from '../types';

const INITIAL_STATUS: ClockStatus = {
  phase: 'idle',
  message: '等待捕获画面…',
  successfulReads: 0,
  failedReads: 0,
};

/**
 * Runs the local OCR loop against the captured video element.
 *
 * The loop is strictly sequential (schedule the next pass after the previous
 * one finishes), so a slow device backs off naturally instead of piling up work.
 * Returning a new `resync` epoch restarts the loop and clears the clock tracker,
 * which is what the "重新同步" button and ROI re-selection use.
 */
export function useOcrClock({
  active,
  videoRef,
  roi,
  onReading,
}: {
  active: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  roi: Roi;
  onReading: (seconds: number) => void;
}): { status: ClockStatus; resync: () => void } {
  const trackerRef = useRef(new ClockTracker());
  const roiRef = useRef(roi);
  roiRef.current = roi;
  const onReadingRef = useRef(onReading);
  onReadingRef.current = onReading;
  const [epoch, setEpoch] = useState(0);
  const [status, setStatus] = useState<ClockStatus>(INITIAL_STATUS);

  const resync = useCallback(() => {
    setEpoch((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!active) {
      setStatus((previous) => ({
        ...previous,
        phase: 'idle',
        message: '等待捕获画面…',
      }));
      return undefined;
    }

    trackerRef.current.reset(null, performance.now());
    let cancelled = false;
    let timer = 0;
    let failedStreak = 0;
    let lastSuccessAt = 0;
    let lastProgress = -1;
    let engineReady = false;
    let failedReads = 0;
    let successfulReads = 0;
    const cropCanvas = document.createElement('canvas');
    const outCanvas = document.createElement('canvas');

    setStatus({
      phase: 'loading',
      message: '正在加载本地识别引擎…',
      successfulReads: 0,
      failedReads: 0,
    });

    const schedule = (delay: number) => {
      if (!cancelled) {
        timer = window.setTimeout(() => {
          void run();
        }, delay);
      }
    };

    const onProgress = (event: OcrProgress) => {
      if (cancelled || engineReady) return;
      const pct = Math.min(100, Math.max(0, Math.round(event.progress * 100)));
      if (pct === lastProgress) return;
      lastProgress = pct;
      setStatus((previous) =>
        previous.phase === 'loading'
          ? { ...previous, message: `正在加载本地识别引擎… ${pct}%` }
          : previous,
      );
    };
    setOcrProgressListener(onProgress);

    const noteFailure = (message: string) => {
      failedReads += 1;
      failedStreak += 1;
      if (lastSuccessAt > 0 && Date.now() - lastSuccessAt < 1800) {
        // A single failed frame while otherwise locked should not flash a warning.
        setStatus((previous) => ({ ...previous, failedReads }));
        return;
      }
      if (failedStreak >= 2) {
        setStatus((previous) => ({
          ...previous,
          phase: 'searching',
          message,
          failedReads,
        }));
      } else {
        setStatus((previous) => ({ ...previous, failedReads }));
      }
    };

    const run = async () => {
      if (cancelled) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2) {
        schedule(350);
        return;
      }
      try {
        await ensureOcrWorker(onProgress);
        if (cancelled) return;
        if (!engineReady) {
          engineReady = true;
          setStatus((previous) =>
            previous.phase === 'loading'
              ? { ...previous, phase: 'searching', message: '识别中 · 正在寻找游戏时钟' }
              : previous,
          );
        }

        const reading = await readClockFromVideo(
          video,
          roiRef.current,
          cropCanvas,
          outCanvas,
        );
        if (cancelled) return;

        if (reading) {
          const result = trackerRef.current.push(reading.seconds, performance.now());
          if (result.accepted && result.seconds !== null) {
            failedStreak = 0;
            lastSuccessAt = Date.now();
            successfulReads += 1;
            onReadingRef.current(result.seconds);
            setStatus({
              phase: 'locked',
              message: '已锁定 · 本地 OCR',
              rawText: reading.rawText.replace(/\s+/g, ' ').trim().slice(0, 28),
              confidence: Math.round(reading.confidence),
              lastReadingAt: Date.now(),
              successfulReads,
              failedReads,
            });
          } else {
            noteFailure('时钟读数异常 · 可点击「重新同步」');
          }
        } else {
          noteFailure('未找到时钟 · 请框选顶部中央的时钟区域');
        }
      } catch (error) {
        console.error('[resonance] OCR failure', error);
        engineReady = false;
        if (!cancelled) {
          setStatus((previous) => ({
            ...previous,
            phase: 'error',
            message: '识别引擎出错 · 稍后自动重试，或点击重新同步',
            failedReads,
          }));
        }
        schedule(1600);
        return;
      }
      schedule(240);
    };

    void run();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      setOcrProgressListener(null);
    };
  }, [active, epoch, videoRef]);

  return { status, resync };
}
