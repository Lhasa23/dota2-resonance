import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUILTIN_RULES } from '../data/rules';
import { useMiniPlayer } from './useMiniPlayer';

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
  return { win, doc, close };
}

function installPip(requestWindow: () => Promise<Window>) {
  Object.defineProperty(window, 'documentPictureInPicture', {
    configurable: true,
    value: { window: null, requestWindow },
  });
}

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).documentPictureInPicture;
});

describe('useMiniPlayer async safety', () => {
  it('ignores a second toggle while the PiP window is still opening', async () => {
    const pending = deferred<Window>();
    const requestWindow = vi.fn(() => pending.promise);
    installPip(requestWindow);
    const { result } = renderHook(() =>
      useMiniPlayer({
        clockSeconds: 100,
        rules: BUILTIN_RULES,
        settings: { sound: true, voice: true, notifications: true, alertAtEvent: false },
      }),
    );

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
    expect(pip.doc.getElementById('pip-clock')?.textContent).toBe('01:40');
  });

  it('closes a PiP window that finishes opening after the session already closed', async () => {
    const pending = deferred<Window>();
    const requestWindow = vi.fn(() => pending.promise);
    installPip(requestWindow);
    const { result } = renderHook(() =>
      useMiniPlayer({
        clockSeconds: 100,
        rules: BUILTIN_RULES,
        settings: { sound: true, voice: true, notifications: true, alertAtEvent: false },
      }),
    );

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
});
