import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { BUILTIN_RULES, DEFAULT_ALERT_SETTINGS } from './data/rules';
import { playAlertChime, speakAlert } from './lib/audio';
import type { AlertSettings, TimerRule } from './types';

vi.mock('./lib/audio', () => ({
  playAlertChime: vi.fn(),
  speakAlert: vi.fn(),
  stopSpeech: vi.fn(),
  unlockAudio: vi.fn(),
}));

const STORAGE_KEY = 'dota2-resonance:v1';
const chime = vi.mocked(playAlertChime);
const speech = vi.mocked(speakAlert);

interface MockNotice {
  title: string;
  options?: NotificationOptions;
  close: ReturnType<typeof vi.fn>;
  onclick: (() => void) | null;
}

function installNotification(permission: NotificationPermission): MockNotice[] {
  const instances: MockNotice[] = [];
  class MockNotification {
    static permission: NotificationPermission = permission;
    static requestPermission = vi.fn(async () => permission);
    title: string;
    options?: NotificationOptions;
    onclick: (() => void) | null = null;
    close = vi.fn();

    constructor(title: string, options?: NotificationOptions) {
      this.title = title;
      this.options = options;
      instances.push({ title, options, close: this.close, onclick: this.onclick });
    }
  }
  vi.stubGlobal('Notification', MockNotification);
  return instances;
}

function customRule(id: string, title: string, start = 35): TimerRule {
  return {
    id: `custom-${id}`,
    kind: 'custom',
    title,
    hint: `${title}提示`,
    detail: '',
    cadence: `单次 · 00:${start}`,
    enabled: true,
    schedule: { start, repeat: 0, offsets: [0] },
    accent: 'cyan',
    icon: 'timer',
    builtin: false,
  };
}

function seedState(customRules: TimerRule[], settings: Partial<AlertSettings> = {}) {
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      version: 1,
      disabledBuiltinIds: BUILTIN_RULES.map((rule) => rule.id),
      customRules,
      settings: { ...DEFAULT_ALERT_SETTINGS, ...settings },
    }),
  );
}

function openManualDashboard() {
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: /手动计时/ }));
}

function syncClock(value: string) {
  fireEvent.click(screen.getByRole('button', { name: '校准时钟' }));
  fireEvent.change(screen.getByLabelText(/当前游戏时间/), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: '同步时钟' }));
}

function toasts() {
  return Array.from(document.querySelectorAll('.toast'));
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('App settings reset', () => {
  it('restores the documented notification default even when permission is not granted', () => {
    openManualDashboard();
    fireEvent.click(screen.getByRole('button', { name: '打开提醒设置' }));
    expect(screen.getByRole('dialog', { name: '提醒设置' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch', { name: '合成提示音：已开启' }));
    expect(screen.getByRole('switch', { name: '合成提示音：已关闭' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /恢复默认选项/ }));

    expect(screen.getByRole('switch', { name: '合成提示音：已开启' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '系统通知：已开启' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '事件时刻再提醒一次：已关闭' })).toBeInTheDocument();
  });
});

describe('App alert dispatch', () => {
  it('groups simultaneous alerts, delivers one notification, and deduplicates each lead', () => {
    const notices = installNotification('granted');
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    seedState([customRule('a', '测试A'), customRule('b', '测试B')]);
    openManualDashboard();

    syncClock('00:15');
    expect(toasts()).toHaveLength(2);
    expect(screen.getByText('20 秒后 · 测试A')).toBeInTheDocument();
    expect(screen.getByText('20 秒后 · 测试B')).toBeInTheDocument();
    expect(chime).toHaveBeenCalledTimes(1);
    expect(chime).toHaveBeenCalledWith(20);
    expect(speech).toHaveBeenCalledTimes(1);
    expect(speech.mock.calls[0][0]).toBe('20秒后，测试A、测试B。');
    expect(notices).toHaveLength(1);
    expect(notices[0].title).toBe('⏰ 20 秒后 · 测试A / 测试B');
    expect(notices[0].options?.body).toContain('测试A提示');
    expect(notices[0].options?.body).toContain('测试B提示');

    // Still inside the 20-second tolerance window: nothing may fire twice.
    syncClock('00:16');
    expect(toasts()).toHaveLength(2);
    expect(chime).toHaveBeenCalledTimes(1);
    expect(speech).toHaveBeenCalledTimes(1);
    expect(notices).toHaveLength(1);
  });

  it('speaks the most urgent time group first with one prefix per group', () => {
    seedState([customRule('a', '测试A', 35), customRule('b', '测试B', 25)]);
    openManualDashboard();

    syncClock('00:15');
    expect(toasts()).toHaveLength(2);
    expect(chime).toHaveBeenCalledTimes(1);
    expect(chime).toHaveBeenCalledWith(10);
    expect(speech).toHaveBeenCalledTimes(1);
    expect(speech.mock.calls[0][0]).toBe('10秒后，测试B；20秒后，测试A。');
  });

  it('keeps toasts and audio while suppressing system notifications when permission is denied', () => {
    const notices = installNotification('denied');
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    seedState([customRule('only', '拒绝通知')]);
    openManualDashboard();

    syncClock('00:15');
    expect(toasts()).toHaveLength(1);
    expect(screen.getByText('20 秒后 · 拒绝通知')).toBeInTheDocument();
    expect(chime).toHaveBeenCalledTimes(1);
    expect(speech).toHaveBeenCalledTimes(1);
    expect(notices).toHaveLength(0);
  });

  it('does not build browser notifications while the app is focused', () => {
    const notices = installNotification('granted');
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    seedState([customRule('focused', '前台提醒')]);
    openManualDashboard();

    syncClock('00:15');
    expect(toasts()).toHaveLength(1);
    expect(chime).toHaveBeenCalledTimes(1);
    expect(notices).toHaveLength(0);
  });
});
