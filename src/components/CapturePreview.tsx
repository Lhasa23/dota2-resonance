import { LockKeyhole, RotateCcw, ScanLine } from 'lucide-react';
import { type PointerEvent as ReactPointerEvent, type RefObject, useRef, useState } from 'react';
import { formatGameClock } from '../lib/time';
import { type ClockStatus, MIN_ROI_SIZE, type Roi, type SessionMode } from '../types';

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function normalizeRect(startX: number, startY: number, endX: number, endY: number): Roi {
  const minX = clamp01(Math.min(startX, endX));
  const minY = clamp01(Math.min(startY, endY));
  const maxX = clamp01(Math.max(startX, endX));
  const maxY = clamp01(Math.max(startY, endY));
  // Grow tiny selections from their top-left corner up to the minimum size.
  const w = Math.min(1 - minX, Math.max(MIN_ROI_SIZE, maxX - minX));
  const h = Math.min(1 - minY, Math.max(MIN_ROI_SIZE, maxY - minY));
  return {
    x: Number(minX.toFixed(4)),
    y: Number(minY.toFixed(4)),
    w: Number(w.toFixed(4)),
    h: Number(h.toFixed(4)),
  };
}

function statusTone(status: ClockStatus): string {
  if (status.phase === 'locked') return 'is-locked';
  if (status.phase === 'error') return 'is-error';
  if (
    status.phase === 'loading' ||
    status.phase === 'searching' ||
    status.phase === 'acquiring' ||
    status.phase === 'pregame'
  ) {
    return 'is-searching';
  }
  return 'is-idle';
}

/**
 * Video preview with the draggable OCR ROI. During a drag the draft rectangle
 * is local so OCR keeps using the previous region; on release we commit once,
 * and Dashboard resets the clock tracker via `onRoiCommit`.
 */
export function CapturePreview({
  mode,
  videoRef,
  aspect,
  roi,
  onRoiChange,
  onRoiCommit,
  status,
  onResync,
  onResetRoi,
}: {
  mode: SessionMode;
  videoRef: RefObject<HTMLVideoElement | null>;
  aspect: number;
  roi: Roi;
  onRoiChange: (roi: Roi) => void;
  onRoiCommit: () => void;
  status: ClockStatus;
  onResync: () => void;
  onResetRoi: () => void;
}) {
  const [draft, setDraft] = useState<Roi | null>(null);
  const draftRef = useRef<Roi | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);

  const shown = draft ?? roi;
  const interactive = mode === 'capture' || mode === 'demo';

  const setDraftBoth = (next: Roi | null) => {
    draftRef.current = next;
    setDraft(next);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!interactive || event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = clamp01((event.clientX - rect.left) / rect.width);
    const y = clamp01((event.clientY - rect.top) / rect.height);
    dragRef.current = { pointerId: event.pointerId, startX: x, startY: y, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraftBoth(normalizeRect(x, y, x, y));
    event.preventDefault();
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = clamp01((event.clientX - rect.left) / rect.width);
    const y = clamp01((event.clientY - rect.top) / rect.height);
    if (Math.abs(x - drag.startX) > 0.004 || Math.abs(y - drag.startY) > 0.004) {
      drag.moved = true;
    }
    setDraftBoth(normalizeRect(drag.startX, drag.startY, x, y));
  };

  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    const candidate = draftRef.current;
    setDraftBoth(null);
    if (cancelled || !drag.moved || !candidate) return;
    onRoiChange(candidate);
    onRoiCommit();
  };

  const volatileText =
    status.phase === 'locked' && status.rawText
      ? `最近读数 “${status.rawText}”${status.confidence ? ` · ${status.confidence}%` : ''}`
      : status.phase === 'pregame' && status.countdown !== undefined
        ? `倒计时 ${formatGameClock(status.countdown)}`
        : '';

  return (
    <section className="capture-card card">
      <header className="capture-head">
        <div className="capture-title">
          <h2>{mode === 'demo' ? '合成演示画面' : '捕获预览'}</h2>
          <span className={`mode-badge mode-${mode}`}>
            {mode === 'demo' ? 'DEMO · 非真实游戏' : 'LIVE · 窗口捕获'}
          </span>
        </div>
        <span className="privacy-note">
          <LockKeyhole size={13} />
          画面只在本机内存中处理
        </span>
      </header>

      <div
        className={`video-frame ${draft ? 'is-dragging' : ''}`}
        style={{ aspectRatio: `${aspect}` }}
      >
        <video ref={videoRef} className="capture-video" muted playsInline />
        {/* biome-ignore lint/a11y/useSemanticElements: the ROI overlay is an interactive pointer surface, not a form group */}
        <div
          className="roi-layer"
          role="group"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(event) => finishDrag(event, false)}
          onPointerCancel={(event) => finishDrag(event, true)}
          aria-label="拖拽框选游戏时钟区域"
        >
          <div
            className={`roi-box ${status.phase === 'loading' || status.phase === 'searching' || status.phase === 'acquiring' ? 'is-scanning' : ''}`}
            style={{
              left: `${shown.x * 100}%`,
              top: `${shown.y * 100}%`,
              width: `${shown.w * 100}%`,
              height: `${shown.h * 100}%`,
            }}
          >
            <span className="roi-corner corner-tl" />
            <span className="roi-corner corner-tr" />
            <span className="roi-corner corner-bl" />
            <span className="roi-corner corner-br" />
            <span className="roi-label">OCR · 游戏时钟</span>
            {(status.phase === 'loading' ||
              status.phase === 'searching' ||
              status.phase === 'acquiring') && <span className="roi-scan-line" />}
          </div>
          <div className="roi-hint">拖拽框选顶部中央的游戏时钟</div>
        </div>
      </div>

      <div className="capture-status">
        <div className={`ocr-state ${statusTone(status)}`}>
          <span className="ocr-dot" />
          <span className="ocr-message" role="status" aria-live="polite" data-testid="ocr-message">
            {status.message}
          </span>
          {volatileText && (
            <span className="ocr-read" data-testid="ocr-volatile">
              {volatileText}
            </span>
          )}
        </div>
        <div className="capture-tools">
          <button type="button" className="chip-btn" onClick={onResync}>
            <RotateCcw size={13} />
            重新同步
          </button>
          <button type="button" className="chip-btn" onClick={onResetRoi}>
            <ScanLine size={13} />
            重置区域
          </button>
        </div>
      </div>
    </section>
  );
}
