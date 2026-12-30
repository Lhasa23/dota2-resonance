import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUILTIN_RULES, DEFAULT_ALERT_SETTINGS } from '../data/rules';
import { LIGHT_THEME } from '../lib/theme';
import type { AlertInstance, AlertSettings, TimerRule } from '../types';
import { useMiniPlayer } from './useMiniPlayer';

interface HookProps {
  clockSeconds: number | null;
  rules: TimerRule[];
  settings: AlertSettings;
}

const defaultProps: HookProps = {
  clockSeconds: 340,
  rules: BUILTIN_RULES,
  settings: DEFAULT_ALERT_SETTINGS,
};

function testAlert(overrides: Partial<AlertInstance> = {}): AlertInstance {
  return {
    key: `alert-${overrides.title ?? '测试'}-${overrides.lead ?? 20}-${overrides.remaining ?? 20}`,
    ruleId: 'custom-a',
    title: '测试事件',
    hint: '测试提示',
    kind: 'custom',
    accent: 'cyan',
    icon: 'timer',
    eventTime: 1000,
    alertTime: 980,
    lead: 20,
    remaining: 20,
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makePipWindow() {
  const doc = document.implementation.createHTMLDocument('pip');
  const listeners = new Map<string, EventListener>();
  const close = vi.fn();
  const win = {
    document: doc,
    close,
    addEventListener: vi.fn((type: string, listener: EventListener) => {
      listeners.set(type, listener);
    }),
  } as unknown as Window;
  return {
    win,
    doc,
    close,
    fire(type: string) {
      listeners.get(type)?.(new Event(type));
    },
  };
}

function installPip(requestWindow: () => Promise<Window>) {
  Object.defineProperty(window, 'documentPictureInPicture', {
    configurable: true,
    value: { window: null, requestWindow },
  });
}

async function openPlayer(props: HookProps = defaultProps) {
  const pip = makePipWindow();
  const requestWindow = vi.fn(async () => pip.win);
  installPip(requestWindow);
  const hook = renderHook((initial: HookProps) => useMiniPlayer(initial), {
    initialProps: props,
  });
  await act(async () => {
    await hook.result.current.toggle();
  });
  return { ...hook, pip, requestWindow };
}

afterEach(() => {
  vi.useRealTimers();
  delete (window as unknown as Record<string, unknown>).documentPictureInPicture;
});

describe('useMiniPlayer async safety', () => {
  it('ignores a second toggle while the PiP window is still opening', async () => {
    const pending = deferred<Window>();
    const requestWindow = vi.fn(() => pending.promise);
    installPip(requestWindow);
    const { result } = renderHook(() => useMiniPlayer(defaultProps));

    let first!: Promise<void>;
    let second!: Promise<void>;
    act(() => {
      first = result.current.toggle();
      second = result.current.toggle();
    });
    const pip = makePipWindow();
    await act(async () => {
      pending.resolve(pip.win);
      await Promise.all([first, second]);
    });

    expect(requestWindow).toHaveBeenCalledTimes(1);
    expect(result.current.open).toBe(true);
    expect(pip.doc.getElementById('pip-clock')?.textContent).toBe('05:40');
  });

  it('closes a PiP window that finishes opening after the session already closed', async () => {
    const pending = deferred<Window>();
    const requestWindow = vi.fn(() => pending.promise);
    installPip(requestWindow);
    const { result } = renderHook(() => useMiniPlayer(defaultProps));

    let opening!: Promise<void>;
    act(() => {
      opening = result.current.toggle();
    });
    act(() => {
      result.current.close();
    });
    const pip = makePipWindow();
    await act(async () => {
      pending.resolve(pip.win);
      await opening;
    });

    expect(pip.close).toHaveBeenCalledTimes(1);
    expect(result.current.open).toBe(false);
  });

  it('reports unsupported environments and request failures without opening', async () => {
    const unsupported = renderHook(() => useMiniPlayer(defaultProps));
    expect(unsupported.result.current.supported).toBe(false);
    await act(async () => {
      await unsupported.result.current.toggle();
    });
    expect(unsupported.result.current.error).toContain('不支持置顶小窗');

    installPip(vi.fn().mockRejectedValue(new Error('blocked')));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failing = renderHook(() => useMiniPlayer(defaultProps));
    await act(async () => {
      await failing.result.current.toggle();
    });
    expect(failing.result.current.open).toBe(false);
    expect(failing.result.current.error).toContain('无法打开置顶小窗');
    expect(consoleError).toHaveBeenCalled();
    act(() => failing.result.current.dismissError());
    expect(failing.result.current.error).toBeNull();
  });

  it('toggles an open window closed, survives close errors, and closes on unmount', async () => {
    const { result, pip, unmount } = await openPlayer();
    await act(async () => {
      await result.current.toggle();
    });
    expect(result.current.open).toBe(false);
    expect(pip.close).toHaveBeenCalledTimes(1);
    unmount();

    const reopened = await openPlayer();
    reopened.pip.close.mockImplementationOnce(() => {
      throw new Error('already gone');
    });
    act(() => reopened.result.current.close());
    expect(reopened.result.current.open).toBe(false);

    const unmounting = await openPlayer();
    unmounting.unmount();
    expect(unmounting.pip.close).toHaveBeenCalledTimes(1);
  });

  it('clears its state when the browser closes the PiP window (pagehide)', async () => {
    const { result, pip } = await openPlayer({ ...defaultProps, clockSeconds: 340 });
    act(() => {
      result.current.flash([testAlert()]);
    });
    expect(pip.doc.getElementById('pip-flash')?.classList.contains('is-on')).toBe(true);
    act(() => pip.fire('pagehide'));
    expect(result.current.open).toBe(false);
  });
});

describe('useMiniPlayer rendering', () => {
  it('injects a light PiP stylesheet that respects reduced motion and avoids dark leftovers', async () => {
    const { pip } = await openPlayer();
    const style = pip.doc.head.querySelector('style')?.textContent ?? '';
    expect(style).toMatch(/color-scheme:\s*light/);
    expect(style).not.toMatch(/color-scheme:\s*dark/);
    expect(style).toContain('@media (prefers-reduced-motion: reduce)');
    for (const legacy of ['#0f0a19', '#100b1b', '#fff9ee', '#f2bd6b', '#f5eddf']) {
      expect(style).not.toContain(legacy);
    }
    for (const token of [
      LIGHT_THEME.background,
      LIGHT_THEME.surface,
      LIGHT_THEME.text,
      LIGHT_THEME.muted,
      LIGHT_THEME.accent,
      LIGHT_THEME.danger,
      LIGHT_THEME.focus,
    ]) {
      expect(style).toContain(token);
    }
  });

  it('renders waiting, all-disabled and no-upcoming states', async () => {
    const { result, rerender, pip } = await openPlayer({ ...defaultProps, clockSeconds: null });
    const doc = pip.doc;
    expect(doc.getElementById('pip-clock')?.textContent).toBe('--:--');
    expect(doc.getElementById('pip-next-title')?.textContent).toBe('等待游戏时钟');
    expect(doc.querySelectorAll('.pip-row')).toHaveLength(0);

    const disabled = BUILTIN_RULES.map((rule) => ({ ...rule, enabled: false }));
    rerender({ ...defaultProps, clockSeconds: 100, rules: disabled });
    expect(doc.getElementById('pip-next-title')?.textContent).toBe('所有提醒均已关闭');
    expect(doc.querySelector('.pip-empty')).not.toBeNull();
    expect(doc.getElementById('pip-flash')?.classList.contains('is-on')).toBe(false);

    rerender({ ...defaultProps, clockSeconds: 90_000, rules: BUILTIN_RULES });
    expect(doc.getElementById('pip-next-title')?.textContent).toBe('近期没有待触发提醒');
    expect(result.current.open).toBe(true);
  });

  it('renders regular next alerts plus event-time rows', async () => {
    const { pip } = await openPlayer({
      ...defaultProps,
      clockSeconds: 350,
      settings: { ...DEFAULT_ALERT_SETTINGS, alertAtEvent: true },
    });
    const doc = pip.doc;
    expect(doc.getElementById('pip-next-title')?.textContent).toBe('拉野控兵线');
    expect(doc.getElementById('pip-next-meta')?.textContent).toBe('提前 20 秒 · 05:55');
    const rows = Array.from(doc.querySelectorAll('.pip-row'));
    expect(rows).toHaveLength(3);
    expect(rows.some((row) => row.textContent?.includes('现在'))).toBe(true);
    expect(rows.some((row) => row.textContent?.includes('提前 20 秒'))).toBe(false);
  });

  it('renders an event-time next alert for a one-shot custom event', async () => {
    const custom: TimerRule = {
      id: 'custom-once',
      kind: 'custom',
      title: '肉山',
      hint: '集合',
      detail: '',
      cadence: '单次 · 01:40',
      enabled: true,
      schedule: { start: 100, repeat: 0, offsets: [0] },
      accent: 'rose',
      icon: 'skull',
      builtin: false,
    };
    const { pip } = await openPlayer({
      clockSeconds: 90,
      rules: [custom],
      settings: { ...DEFAULT_ALERT_SETTINGS, alertAtEvent: true },
    });
    const doc = pip.doc;
    expect(doc.getElementById('pip-next-title')?.textContent).toBe('肉山');
    expect(doc.getElementById('pip-next-meta')?.textContent).toBe('事件时刻 · 01:40');
    expect(doc.getElementById('pip-next-cd')?.textContent).toBe('00:10');
    expect(doc.querySelector('.pip-empty')).not.toBeNull();
  });
});

describe('useMiniPlayer flash lifecycle', () => {
  it('ignores flashes while closed or empty and formats single/multiple countdowns', async () => {
    vi.useFakeTimers();
    const pip = makePipWindow();
    installPip(vi.fn(async () => pip.win));
    const { result } = renderHook((props: HookProps) => useMiniPlayer(props), {
      initialProps: defaultProps,
    });
    const doc = pip.doc;
    const flash = () => doc.getElementById('pip-flash');
    const title = () => doc.getElementById('pip-flash-title')?.textContent;

    act(() => result.current.flash([testAlert()]));
    await act(async () => {
      await result.current.toggle();
    });
    act(() => result.current.flash([]));
    expect(flash()?.classList.contains('is-on')).toBe(false);

    act(() => result.current.flash([testAlert({ title: '神符', remaining: 20, lead: 20 })]));
    expect(title()).toBe('20 秒后 · 神符');
    expect(flash()?.classList.contains('is-on')).toBe(true);

    act(() => result.current.flash([testAlert({ title: '现在事件', remaining: 0, lead: 0 })]));
    expect(title()).toBe('现在 · 现在事件');

    act(() =>
      result.current.flash([
        testAlert({ title: '甲', remaining: 0, lead: 10 }),
        testAlert({ title: '乙', remaining: 0, lead: 10 }),
      ]),
    );
    expect(title()).toBe('现在 · 甲 等 2 项');

    act(() =>
      result.current.flash([
        testAlert({ title: '甲', remaining: 10, lead: 10 }),
        testAlert({ title: '乙', remaining: 8, lead: 10 }),
      ]),
    );
    expect(title()).toBe('8 秒后 · 甲 等 2 项');

    act(() => {
      vi.advanceTimersByTime(8000);
    });
    expect(flash()?.classList.contains('is-on')).toBe(false);
  });
});
