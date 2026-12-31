import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import {
  CLOCK_PAUSE_STABLE_MS,
  CLOCK_SAMPLE_INTERVAL_MS,
  ClockFrameMonitor,
  readClockSignature,
} from '../lib/clockRegion';
import { ClockTracker } from '../lib/clockTracker';
import { emitDiagnostic } from '../lib/diagnostics';
import {
  type ClockOcrAttempt,
  ensureOcrWorker,
  type OcrProgress,
  readClockFromVideo,
  setOcrProgressListener,
} from '../lib/ocr';
import {
  type FrameTimestamp,
  OCR_DISPLAY_PHASE_CENTER_MS,
  pickVideoFrameTimestamp,
  resolveReadingTiming,
  type VideoFrameTimingMetadata,
} from '../lib/videoFrameTime';
import type { ClockStatus, Roi } from '../types';

type FrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (
    callback: (now: number, metadata: VideoFrameTimingMetadata) => void,
  ) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

const INITIAL_STATUS: ClockStatus = {
  phase: 'idle',
  message: '等待捕获画面…',
  successfulReads: 0,
  failedReads: 0,
};

/** Let OCR run roughly once per second so Tesseract leaves CPU/GPU headroom. */
export const OCR_POLL_INTERVAL_MS = 800;
/** While confirming a fresh series, poll faster so early match cues are not missed. */
export const OCR_CONFIRM_INTERVAL_MS = 350;
/** Tick the locally interpolated clock at sub-second resolution between OCR passes. */
export const OCR_TICK_INTERVAL_MS = 100;
/**
 * After the first lock (or first lock after a resync/next-match countdown),
 * let React commit the raw OCR reading and run the reminder effect before the
 * ticker catches up to "now". Without this, a slow locking pass can go
 * 00:07 -> 00:09 in one render and skip the 00:05 cue's 4s window.
 */
export const OCR_FIRST_CLOCK_SETTLE_MS = 1000;
/**
 * How long the locked clock may extrapolate from its last confirmed reading
 * while OCR keeps misreading the HUD. Real sessions showed 20-208s of
 * consecutive misreads; the game clock still advances in real time during
 * them. The cap only matters for a genuinely unavailable clock (pause/menu),
 * so keep it long enough to cover those gaps but still bounded.
 */
export const OCR_EXTRAPOLATION_LIMIT_MS = 240000;

/**
 * Runs the local OCR loop against the captured video element.
 *
 * The loop is strictly sequential (schedule the next pass after the previous
 * one finishes), so a slow device backs off naturally instead of piling up work.
 * Returning a new `resync` epoch restarts the loop and clears the clock tracker,
 * which is what the "重新同步" button and ROI re-selection use.
 *
 * While the tracker is acquiring/pregame it does NOT publish a clock; the
 * parent clock display stays empty and no reminder can fire from a countdown
 * or a single unconfirmed OCR reading. `onGameStart` fires once when a real
 * post-horn clock locks so callers can clear the previous match's fired keys.
 */
export function useOcrClock({
  active,
  videoRef,
  roi,
  onReading,
  onGameStart,
}: {
  active: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  roi: Roi;
  onReading: (seconds: number | null) => void;
  onGameStart?: () => void;
}): { status: ClockStatus; resync: () => void } {
  const trackerRef = useRef(new ClockTracker());
  const roiRef = useRef(roi);
  roiRef.current = roi;
  const onReadingRef = useRef(onReading);
  onReadingRef.current = onReading;
  const onGameStartRef = useRef(onGameStart);
  onGameStartRef.current = onGameStart;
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
    // Never leave the previous value visible while a restarted/re-synced
    // tracker is still acquiring. The app clock effect ignores null readings.
    onReadingRef.current(null);

    let cancelled = false;
    let timer = 0;
    let failedStreak = 0;
    let lastSuccessAt = 0;
    let lastProgress = -1;
    let engineReady = false;
    let failedReads = 0;
    let successfulReads = 0;
    // True while the tracker is acquiring a fresh clock (after the horn, a
    // resync or a pause). It must survive a failed OCR pass so one empty frame
    // does not drop the confirm cadence back to the steady poll interval.
    let acquiringFast = false;
    const cropCanvas = document.createElement('canvas');
    const outCanvas = document.createElement('canvas');
    let anchorSeconds: number | null = null;
    let anchorAt = 0;
    let lastPublished: number | null = null;
    let holdTickerUntil = 0;
    let clockRegionPaused = false;
    let lastAcceptedObservedAt = performance.now();
    const frameMonitor = new ClockFrameMonitor();
    const signatureCanvas = document.createElement('canvas');
    let latestFrame: FrameTimestamp | null = null;
    let frameCallbackHandle: number | null = null;
    const frameVideo = videoRef.current as FrameCallbackVideo | null;
    const registerVideoFrame = () => {
      if (cancelled || !frameVideo?.requestVideoFrameCallback) return;
      frameCallbackHandle = frameVideo.requestVideoFrameCallback((now, metadata) => {
        const timestamp = pickVideoFrameTimestamp(metadata, now);
        if (timestamp) latestFrame = timestamp;
        registerVideoFrame();
      });
    };
    registerVideoFrame();

    const publish = (seconds: number | null) => {
      if (seconds === lastPublished) return;
      lastPublished = seconds;
      onReadingRef.current(seconds);
    };

    // OCR runs about once per second. Between confirmed readings the clock
    // keeps advancing locally, so a slow pass cannot jump over a 4s reminder
    // window. The extrapolation is capped so a blind OCR loop never drifts
    // indefinitely from the last confirmed game clock.
    const ticker = window.setInterval(() => {
      const now = performance.now();
      if (now < holdTickerUntil) return;
      if (anchorSeconds === null) return;
      const elapsedMs = now - anchorAt;
      if (elapsedMs > OCR_EXTRAPOLATION_LIMIT_MS) return;
      publish(anchorSeconds + Math.floor(elapsedMs / 1000));
    }, OCR_TICK_INTERVAL_MS);

    const sampleClockPicture = () => {
      if (cancelled) return;
      const video = videoRef.current;
      if (!video) return;
      const now = performance.now();
      const signature = readClockSignature(video, roiRef.current, signatureCanvas);
      if (!signature) return;
      const picture = frameMonitor.update(signature, now);
      if (clockRegionPaused) {
        if (picture.changed) {
          clockRegionPaused = false;
          setStatus((previous) =>
            previous.phase === 'searching'
              ? { ...previous, message: '检测到时钟画面恢复变化 · 正在重新确认时钟…' }
              : previous,
          );
        }
        return;
      }
      if (
        anchorSeconds !== null &&
        picture.initialized &&
        picture.stableMs >= CLOCK_PAUSE_STABLE_MS &&
        now - lastAcceptedObservedAt >= CLOCK_PAUSE_STABLE_MS
      ) {
        clockRegionPaused = true;
        acquiringFast = false;
        failedStreak = 0;
        trackerRef.current.reset(null, now);
        anchorSeconds = null;
        publish(null);
        setStatus({
          phase: 'searching',
          message: '时钟画面未变化 · 可能已暂停，恢复后会自动重新确认',
          successfulReads,
          failedReads,
        });
      }
    };
    const monitorTimer = window.setInterval(sampleClockPicture, CLOCK_SAMPLE_INTERVAL_MS);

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
        // A single failed frame while otherwise healthy should not flash a warning.
        setStatus((previous) => ({ ...previous, failedReads }));
        return;
      }
      if (failedStreak >= 2) {
        setStatus((previous) => ({
          ...previous,
          phase: 'searching',
          message,
          failedReads,
          countdown: undefined,
        }));
      } else {
        setStatus((previous) => ({ ...previous, failedReads }));
      }
    };

    const run = async () => {
      if (cancelled) return;
      if (clockRegionPaused) {
        schedule(CLOCK_SAMPLE_INTERVAL_MS);
        return;
      }
      const video = videoRef.current;
      if (!video || video.readyState < 2) {
        schedule(350);
        return;
      }
      let passStartedAt = performance.now();
      let confirming = false;
      try {
        await ensureOcrWorker(onProgress);
        if (cancelled) return;
        if (clockRegionPaused) {
          schedule(CLOCK_SAMPLE_INTERVAL_MS);
          return;
        }
        if (!engineReady) {
          engineReady = true;
          setStatus((previous) =>
            previous.phase === 'loading'
              ? { ...previous, phase: 'searching', message: '识别中 · 正在寻找游戏时钟' }
              : previous,
          );
        }

        passStartedAt = performance.now();
        const frameAtRead = latestFrame;
        const attempts: ClockOcrAttempt[] = [];
        const reading = await readClockFromVideo(
          video,
          roiRef.current,
          cropCanvas,
          outCanvas,
          (attempt) => attempts.push(attempt),
        );
        if (cancelled) return;
        if (clockRegionPaused) {
          schedule(CLOCK_SAMPLE_INTERVAL_MS);
          return;
        }
        const completedAt = performance.now();
        const durationMs = Math.max(0, Math.round(completedAt - passStartedAt));
        const hidden = document.hidden;
        const timing = resolveReadingTiming(passStartedAt, frameAtRead, {
          phaseCenterMs: OCR_DISPLAY_PHASE_CENTER_MS,
        });
        const attemptDiagnostics = attempts.map((attempt) => ({
          variant: attempt.variant,
          rawText: attempt.text.replace(/\s+/g, ' ').trim().slice(0, 120),
          confidence: Math.round(attempt.confidence),
        }));
        const attemptText = attemptDiagnostics
          .map((attempt) => attempt.rawText)
          .filter(Boolean)
          .join(' | ')
          .slice(0, 160);

        if (!reading) {
          noteFailure('未找到时钟 · 请框选顶部中央的时钟区域');
          emitDiagnostic({
            type: 'ocr-pass',
            at: Date.now(),
            durationMs,
            hidden,
            found: false,
            seconds: null,
            confidence: null,
            variant: null,
            rawText: attemptText,
            attempts: attemptDiagnostics,
            frameAgeMs: timing.frameAgeMs,
            frameSource: timing.frameSource,
            phase: 'no-reading',
            accepted: false,
            reason: 'no-reading',
            rejectReason: null,
          });
        } else {
          const result = trackerRef.current.push(
            reading.seconds,
            // Prefer the presented frame's own timestamp: captured video can
            // lag real time even before OCR starts. Falling back to pass start
            // keeps the previous behavior when the browser exposes no timing.
            timing.trackerTime,
            reading.confidence,
          );
          const rawText = reading.rawText.replace(/\s+/g, ' ').trim().slice(0, 28);
          emitDiagnostic({
            type: 'ocr-pass',
            at: Date.now(),
            durationMs,
            hidden,
            found: true,
            seconds: reading.seconds,
            confidence: Math.round(reading.confidence),
            variant: reading.variant,
            rawText,
            attempts: attemptDiagnostics,
            frameAgeMs: timing.frameAgeMs,
            frameSource: timing.frameSource,
            phase: result.phase,
            accepted: result.accepted,
            reason: result.reason,
            rejectReason: result.rejectReason ?? null,
          });

          if (result.accepted && result.phase === 'locked' && result.seconds !== null) {
            if (result.matchStarted) onGameStartRef.current?.();
            acquiringFast = false;
            failedStreak = 0;
            lastSuccessAt = Date.now();
            lastAcceptedObservedAt = completedAt;
            successfulReads += 1;
            anchorSeconds = result.seconds;
            // While OCR was busy the game clock kept moving. Keep the reading
            // itself for the first publication so a slow locking pass cannot
            // jump straight over an early 4s reminder window (e.g. 00:05);
            // the interpolation ticker catches up to "now" once that reading
            // has had a chance to render and dispatch its reminders.
            const firstPublication = lastPublished === null;
            if (firstPublication) {
              anchorAt = timing.trackerTime;
              holdTickerUntil = completedAt + OCR_FIRST_CLOCK_SETTLE_MS;
              publish(result.seconds);
            } else {
              // Anchor subsequent readings at the presented frame time minus a
              // half-second phase center: this removes capture/presentation
              // latency and centers the unknown sub-second phase of the game's
              // whole-second display, so alerts stop systematically trailing.
              anchorAt = timing.displayAnchorTime;
              publish(
                result.seconds +
                  Math.floor(Math.max(0, completedAt - timing.displayAnchorTime) / 1000),
              );
            }
            setStatus({
              phase: 'locked',
              message: '已锁定 · 本地 OCR',
              rawText,
              confidence: Math.round(reading.confidence),
              lastReadingAt: Date.now(),
              successfulReads,
              failedReads,
            });
          } else if (result.rejectReason === 'low-confidence') {
            noteFailure('时钟读数置信度不足 · 等待更清晰的画面');
          } else if (result.reason === 'rejected') {
            noteFailure('时钟读数异常 · 可点击「重新同步」');
          } else if (result.phase === 'pregame') {
            acquiringFast = false;
            failedStreak = 0;
            lastSuccessAt = Date.now();
            anchorSeconds = null;
            publish(null);
            setStatus({
              phase: 'pregame',
              message: '赛前倒计时 · 号角后自动计时',
              countdown: result.countdown,
              rawText,
              confidence: Math.round(reading.confidence),
              lastReadingAt: Date.now(),
              successfulReads,
              failedReads,
            });
          } else if (result.phase === 'acquiring') {
            acquiringFast = true;
            failedStreak = 0;
            lastSuccessAt = Date.now();
            confirming = true;
            setStatus({
              phase: 'acquiring',
              message: '正在确认时钟…',
              confidence: Math.round(reading.confidence),
              lastReadingAt: Date.now(),
              successfulReads,
              failedReads,
            });
          } else {
            noteFailure('未找到时钟 · 请框选顶部中央的时钟区域');
          }
        }
      } catch (error) {
        console.error('[resonance] OCR failure', error);
        engineReady = false;
        emitDiagnostic({
          type: 'ocr-error',
          at: Date.now(),
          durationMs: Math.max(0, Math.round(performance.now() - passStartedAt)),
          hidden: document.hidden,
          message: String(error),
        });
        if (!cancelled) {
          setStatus((previous) => ({
            ...previous,
            phase: 'error',
            message: '识别引擎出错 · 稍后自动重试，或点击重新同步',
            failedReads,
            countdown: undefined,
          }));
        }
        schedule(1600);
        return;
      }
      schedule(confirming || acquiringFast ? OCR_CONFIRM_INTERVAL_MS : OCR_POLL_INTERVAL_MS);
    };

    void run();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.clearInterval(ticker);
      window.clearInterval(monitorTimer);
      if (frameCallbackHandle !== null && frameVideo?.cancelVideoFrameCallback) {
        frameVideo.cancelVideoFrameCallback(frameCallbackHandle);
      }
      setOcrProgressListener(null);
    };
  }, [active, epoch, videoRef]);

  return { status, resync };
}
