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

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('App settings reset', () => {
  it('restores the documented sound and event-time defaults', () => {
    openManualDashboard();
    fireEvent.click(screen.getByRole('button', { name: '打开提醒设置' }));
    expect(screen.getByRole('dialog', { name: '提醒设置' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch', { name: '合成提示音：已开启' }));
    expect(screen.getByRole('switch', { name: '合成提示音：已关闭' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: '事件时刻再提醒一次：已关闭' }));
    expect(screen.getByRole('switch', { name: '事件时刻再提醒一次：已开启' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /恢复默认选项/ }));

    expect(screen.getByRole('switch', { name: '合成提示音：已开启' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '中文语音播报：已开启' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '事件时刻再提醒一次：已关闭' })).toBeInTheDocument();
  });
});

describe('App alert dispatch', () => {
  it('groups simultaneous alerts into one chime and one speech sentence, and deduplicates each lead', () => {
    seedState([customRule('a', '测试A'), customRule('b', '测试B')]);
    openManualDashboard();

    syncClock('00:15');
    expect(chime).toHaveBeenCalledTimes(1);
    expect(chime).toHaveBeenCalledWith(20);
    expect(speech).toHaveBeenCalledTimes(1);
    expect(speech.mock.calls[0][0]).toBe('20秒后，测试A、测试B。');
    expect(document.querySelectorAll('.toast')).toHaveLength(0);

    // Still inside the 20-second tolerance window: nothing may fire twice.
    syncClock('00:16');
    expect(chime).toHaveBeenCalledTimes(1);
    expect(speech).toHaveBeenCalledTimes(1);
  });

  it('speaks the most urgent time group first with one prefix per group', () => {
    seedState([customRule('a', '测试A', 35), customRule('b', '测试B', 25)]);
    openManualDashboard();

    syncClock('00:15');
    expect(chime).toHaveBeenCalledTimes(1);
    expect(chime).toHaveBeenCalledWith(10);
    expect(speech).toHaveBeenCalledTimes(1);
    expect(speech.mock.calls[0][0]).toBe('10秒后，测试B；20秒后，测试A。');
  });
});
