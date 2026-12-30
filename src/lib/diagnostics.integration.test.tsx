import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { type DiagnosticEvent, emitDiagnostic } from './diagnostics';

vi.mock('./audio', () => ({
  playAlertChime: vi.fn(),
  speakAlert: vi.fn(),
  stopSpeech: vi.fn(),
  unlockAudio: vi.fn(),
}));

beforeEach(() => {
  window.localStorage.clear();
});

describe('alert diagnostics', () => {
  it('emits the dispatched alerts with game clock, visibility and channel settings', () => {
    const events: DiagnosticEvent[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent<DiagnosticEvent>).detail);
    };
    window.addEventListener('resonance:diagnostic', listener);
    const { unmount } = render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /手动计时/ }));
    fireEvent.click(screen.getByRole('button', { name: '校准时钟' }));
    fireEvent.change(screen.getByLabelText(/当前游戏时间/), { target: { value: '00:07' } });
    fireEvent.click(screen.getByRole('button', { name: '同步时钟' }));

    const alertEvents = events.filter(
      (event): event is Extract<DiagnosticEvent, { type: 'alerts' }> => event.type === 'alerts',
    );
    expect(alertEvents.length).toBeGreaterThan(0);
    const alertEvent = alertEvents[alertEvents.length - 1];
    expect(alertEvent.gameClock).toBe(7);
    expect(alertEvent.hidden).toBe(false);
    expect(alertEvent.pipOpen).toBe(false);
    expect(alertEvent.channels).toMatchObject({
      sound: true,
      voice: true,
      notifications: true,
      alertAtEvent: false,
    });
    expect(alertEvent.alerts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: '拉野控兵线',
          lead: 10,
          remaining: 8,
          eventTime: 15,
          alertTime: 5,
        }),
      ]),
    );

    window.removeEventListener('resonance:diagnostic', listener);
    unmount();
    expect(() => emitDiagnostic({ type: 'ocr-worker-ready', at: 1, durationMs: 2 })).not.toThrow();
  });
});
