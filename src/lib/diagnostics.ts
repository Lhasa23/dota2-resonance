import type { AlertSettings } from '../types';

export type DiagnosticEvent =
  | {
      type: 'ocr-worker-ready';
      at: number;
      durationMs: number;
    }
  | {
      type: 'ocr-pass';
      at: number;
      durationMs: number;
      hidden: boolean;
      found: boolean;
      seconds: number | null;
      confidence: number | null;
      variant: string | null;
      rawText: string;
      /** Raw text returned by each preprocessing variant, even when parsing failed. */
      attempts?: Array<{
        variant: string;
        rawText: string;
        confidence: number;
      }>;
      /** How old the presented video frame was when this OCR pass started. */
      frameAgeMs?: number | null;
      /** Which video-frame clock supplied the reading's anchor. */
      frameSource?: 'capture' | 'presentation' | null;
      phase: string;
      accepted: boolean;
      reason: string;
      rejectReason: string | null;
    }
  | {
      type: 'ocr-error';
      at: number;
      durationMs: number;
      hidden: boolean;
      message: string;
    }
  | {
      type: 'alerts';
      at: number;
      gameClock: number;
      hidden: boolean;
      pipOpen: boolean;
      channels: AlertSettings;
      alerts: Array<{
        key: string;
        title: string;
        lead: number;
        remaining: number;
        eventTime: number;
        alertTime: number;
      }>;
    };

/**
 * Local, in-memory observation point for the M2 field recorder. It contains no
 * captured pixels and never sends anything over the network. A throwing
 * diagnostic listener must never interfere with OCR, reminders or PiP.
 */
export function emitDiagnostic(event: DiagnosticEvent): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(
      new CustomEvent<DiagnosticEvent>('resonance:diagnostic', { detail: event }),
    );
  } catch {
    // Diagnostics are best-effort and must never affect user-visible behavior.
  }
}
