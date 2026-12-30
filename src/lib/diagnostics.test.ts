import { afterEach, describe, expect, it, vi } from 'vitest';
import { type DiagnosticEvent, emitDiagnostic } from './diagnostics';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('diagnostics bridge', () => {
  it('dispatches a local CustomEvent with the metric payload', () => {
    const listener = vi.fn();
    window.addEventListener('resonance:diagnostic', listener);
    const event: DiagnosticEvent = {
      type: 'ocr-pass',
      at: 1234,
      durationMs: 321,
      hidden: false,
      found: true,
      seconds: 336,
      confidence: 95,
      variant: 'binary',
      rawText: '05:36',
      phase: 'locked',
      accepted: true,
      reason: 'accepted',
      rejectReason: null,
    };

    emitDiagnostic(event);

    expect(listener).toHaveBeenCalledTimes(1);
    const custom = listener.mock.calls[0][0] as CustomEvent<DiagnosticEvent>;
    expect(custom.type).toBe('resonance:diagnostic');
    expect(custom.detail).toEqual(event);
    window.removeEventListener('resonance:diagnostic', listener);
  });

  it('never breaks the app when dispatching fails', () => {
    vi.spyOn(window, 'dispatchEvent').mockImplementation(() => {
      throw new Error('listener failure');
    });
    expect(() =>
      emitDiagnostic({
        type: 'ocr-worker-ready',
        at: 1,
        durationMs: 10,
      }),
    ).not.toThrow();
  });
});
