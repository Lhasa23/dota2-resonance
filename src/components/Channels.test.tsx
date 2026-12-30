import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { speakAlert } from '../lib/audio';

vi.mock('../lib/audio', () => ({
  playAlertChime: vi.fn(),
  speakAlert: vi.fn(),
  stopSpeech: vi.fn(),
  unlockAudio: vi.fn(),
}));

const speech = vi.mocked(speakAlert);

function openManualDashboard() {
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: /手动计时/ }));
}

function syncClock(value: string) {
  fireEvent.click(screen.getByRole('button', { name: '校准时钟' }));
  fireEvent.change(screen.getByLabelText(/当前游戏时间/), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: '同步时钟' }));
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('removed visual and system notification channels', () => {
  it('does not render page Toast cards, while voice still fires', () => {
    openManualDashboard();
    syncClock('00:05');

    expect(document.querySelectorAll('.toast')).toHaveLength(0);
    expect(speech).toHaveBeenCalledTimes(1);
    expect(speech).toHaveBeenCalledWith('10秒后，拉野。');
  });

  it('does not construct browser Notifications even when focus is elsewhere', () => {
    const notifications: unknown[] = [];
    class MockNotification {
      static permission: NotificationPermission = 'granted';
      static requestPermission = vi.fn(async () => 'granted' as NotificationPermission);
      constructor(...args: unknown[]) {
        notifications.push(args);
      }
    }
    vi.stubGlobal('Notification', MockNotification);
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);

    openManualDashboard();
    syncClock('00:05');

    expect(notifications).toEqual([]);
    expect(speech).toHaveBeenCalledTimes(1);
  });

  it('no longer exposes a system notification setting', () => {
    openManualDashboard();
    fireEvent.click(screen.getByRole('button', { name: '打开提醒设置' }));
    expect(screen.getByRole('dialog', { name: '提醒设置' })).toBeInTheDocument();

    expect(screen.queryByRole('switch', { name: /系统通知/ })).toBeNull();
    expect(screen.queryByText(/系统通知/)).toBeNull();
  });
});
