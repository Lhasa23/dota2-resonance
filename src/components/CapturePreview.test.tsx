import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ClockStatus } from '../types';
import { CapturePreview } from './CapturePreview';

const roi = { x: 0.43, y: 0, w: 0.14, h: 0.05 };

function renderPreview(status: ClockStatus) {
  return render(
    <CapturePreview
      mode="capture"
      videoRef={{ current: null }}
      aspect={16 / 9}
      roi={roi}
      onRoiChange={vi.fn()}
      onRoiCommit={vi.fn()}
      status={status}
      onResync={vi.fn()}
      onResetRoi={vi.fn()}
    />,
  );
}

describe('CapturePreview live region', () => {
  it('keeps the rapidly changing OCR readout outside the polite status region', () => {
    renderPreview({
      phase: 'locked',
      message: '已锁定 · 本地 OCR',
      rawText: '05:36',
      confidence: 94,
      successfulReads: 10,
      failedReads: 0,
    });

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('已锁定 · 本地 OCR');
    expect(status).not.toHaveTextContent('05:36');
    expect(status).not.toHaveTextContent('94%');
    expect(screen.getByTestId('ocr-volatile')).toHaveTextContent('最近读数');
    expect(screen.getByTestId('ocr-volatile')).toHaveTextContent('05:36');
  });

  it('shows the pre-game countdown outside the live region while waiting for the horn', () => {
    renderPreview({
      phase: 'pregame',
      message: '赛前倒计时 · 号角后自动计时',
      countdown: 89,
      successfulReads: 0,
      failedReads: 0,
    });

    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('赛前倒计时');
    expect(status).not.toHaveTextContent('01:29');
    expect(screen.getByTestId('ocr-volatile')).toHaveTextContent('01:29');
  });
});
