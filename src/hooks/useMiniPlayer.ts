import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ACCENT_HEX } from '../data/rules';
import { upcomingAlerts } from '../lib/schedule';
import { LIGHT_THEME } from '../lib/theme';
import { formatCountdown, formatGameClock } from '../lib/time';
import type { AlertInstance, AlertSettings, TimerRule } from '../types';

interface DocumentPictureInPictureApi {
  readonly window: Window | null;
  requestWindow(options?: {
    width?: number;
    height?: number;
    disallowReturnToOpener?: boolean;
    preferInitialWindowPlacement?: boolean;
  }): Promise<Window>;
}

function getPipApi(): DocumentPictureInPictureApi | null {
  if (typeof window === 'undefined') return null;
  return (
    (window as Window & { documentPictureInPicture?: DocumentPictureInPictureApi })
      .documentPictureInPicture ?? null
  );
}

const PIP_WINDOW_WIDTH = 382;
const PIP_WINDOW_HEIGHT = 330;

const PIP_STYLE = `
  :root {
    color-scheme: light;
    --pip-bg: ${LIGHT_THEME.background};
    --pip-surface: ${LIGHT_THEME.surface};
    --pip-raised: ${LIGHT_THEME.surfaceRaised};
    --pip-soft: ${LIGHT_THEME.surfaceSoft};
    --pip-line: ${LIGHT_THEME.line};
    --pip-line-strong: ${LIGHT_THEME.lineStrong};
    --pip-text: ${LIGHT_THEME.text};
    --pip-text-strong: ${LIGHT_THEME.textStrong};
    --pip-muted: ${LIGHT_THEME.muted};
    --pip-subtle: ${LIGHT_THEME.subtle};
    --pip-accent: ${LIGHT_THEME.accent};
    --pip-accent-soft: ${LIGHT_THEME.accentSoft};
    --pip-success: ${LIGHT_THEME.success};
    --pip-success-soft: ${LIGHT_THEME.successSoft};
    --pip-danger: ${LIGHT_THEME.danger};
    --pip-focus: ${LIGHT_THEME.focus};
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; width: 100%; height: 100%; overflow: hidden; background: var(--pip-bg); color: var(--pip-text); font-family: "Microsoft YaHei", "Noto Sans SC", "PingFang SC", system-ui, sans-serif; }
  body { border: 1px solid var(--pip-line-strong); }
  :focus-visible { outline: 3px solid var(--pip-focus); outline-offset: 2px; }
  .pip-root { height: 100%; padding: 12px 16px 11px; display: flex; flex-direction: column; background:
    radial-gradient(300px 170px at 100% 0%, color-mix(in srgb, var(--pip-accent) 13%, transparent), transparent 70%),
    radial-gradient(260px 170px at 0% 100%, color-mix(in srgb, var(--pip-success) 9%, transparent), transparent 70%),
    linear-gradient(155deg, var(--pip-raised), var(--pip-surface) 55%, var(--pip-bg)); }
  .pip-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .pip-brand { color: var(--pip-text-strong); font-size: 12px; font-weight: 700; letter-spacing: 0.07em; }
  .pip-live { display: inline-flex; align-items: center; gap: 5px; color: var(--pip-success); font-family: "Bahnschrift", "Segoe UI", sans-serif; font-size: 10px; font-weight: 600; letter-spacing: 0.12em; }
  .pip-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--pip-success); box-shadow: 0 0 0 3px var(--pip-success-soft); animation: pipBlink 1.5s ease-in-out infinite; }
  .pip-flash { display: none; margin-top: 8px; padding: 8px 10px; border-radius: 10px; border: 1px solid color-mix(in srgb, var(--pip-accent, var(--pip-accent)) 45%, var(--pip-line)); border-left: 4px solid var(--pip-accent); background: color-mix(in srgb, var(--pip-accent) 8%, var(--pip-surface)); }
  .pip-flash.is-on { display: block; animation: pipGlow 0.85s ease-in-out infinite alternate; }
  .pip-flash strong { display: block; font-size: 14px; line-height: 1.3; color: var(--pip-text-strong); }
  .pip-flash span { display: -webkit-box; margin-top: 2px; overflow: hidden; -webkit-line-clamp: 2; -webkit-box-orient: vertical; color: var(--pip-muted); font-size: 10.5px; line-height: 1.45; }
  .pip-clock-row { display: flex; align-items: flex-end; justify-content: space-between; gap: 10px; margin-top: 5px; }
  .pip-clock { flex: none; color: var(--pip-text-strong); font-family: "Bahnschrift", "Segoe UI", sans-serif; font-size: 60px; font-weight: 600; line-height: 1; letter-spacing: 0.005em; font-variant-numeric: tabular-nums; }
  .pip-next { min-width: 0; padding-bottom: 3px; text-align: right; }
  .pip-next-cd { display: block; color: var(--pip-accent); font-family: "Bahnschrift", "Segoe UI", sans-serif; font-size: 27px; font-weight: 600; line-height: 1.02; font-variant-numeric: tabular-nums; }
  .pip-next-title { display: block; max-width: 165px; margin-top: 2px; overflow: hidden; color: var(--pip-text); font-size: 12px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
  .pip-next-meta { display: block; max-width: 175px; margin-top: 2px; overflow: hidden; color: var(--pip-muted); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
  .pip-list { display: flex; flex-direction: column; gap: 5px; margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--pip-line); }
  .pip-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 15px; color: var(--pip-muted); font-size: 10.5px; }
  .pip-row-left { display: inline-flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pip-row-left i { flex: none; width: 6px; height: 6px; border-radius: 50%; }
  .pip-row-right { flex: none; color: var(--pip-text); font-family: "Bahnschrift", "Segoe UI", sans-serif; font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .pip-empty { padding: 3px 0; color: var(--pip-subtle); font-size: 10.5px; }
  @keyframes pipBlink { 0%, 100% { opacity: 1; } 50% { opacity: 0.35; } }
  @keyframes pipGlow { from { box-shadow: 0 0 0 transparent; } to { box-shadow: 0 0 18px color-mix(in srgb, var(--pip-accent) 38%, transparent); } }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { animation: none !important; transition: none !important; }
  }
`;

const PIP_TEMPLATE = [
  '<div class="pip-root" id="pip-root">',
  '  <div class="pip-head"><span class="pip-brand">遗迹回响 · RESONANCE</span><span class="pip-live"><span class="pip-dot"></span>LIVE</span></div>',
  '  <div class="pip-flash" id="pip-flash"><strong id="pip-flash-title"></strong><span id="pip-flash-hint"></span></div>',
  '  <div class="pip-clock-row">',
  '    <div class="pip-clock" id="pip-clock">--:--</div>',
  '    <div class="pip-next"><span class="pip-next-cd" id="pip-next-cd">--:--</span><span class="pip-next-title" id="pip-next-title">等待游戏时钟</span><span class="pip-next-meta" id="pip-next-meta"></span></div>',
  '  </div>',
  '  <div class="pip-list" id="pip-list"></div>',
  '</div>',
].join('\n');

interface PipRefs {
  root: HTMLElement;
  flash: HTMLElement;
  flashTitle: HTMLElement;
  flashHint: HTMLElement;
  clock: HTMLElement;
  nextCd: HTMLElement;
  nextTitle: HTMLElement;
  nextMeta: HTMLElement;
  list: HTMLElement;
}

export interface MiniPlayerController {
  supported: boolean;
  open: boolean;
  error: string | null;
  toggle: () => Promise<void>;
  close: () => void;
  flash: (alerts: AlertInstance[]) => void;
  dismissError: () => void;
}

/**
 * Always-on-top mini window built on Document Picture-in-Picture. It mirrors
 * the game clock, the next reminder and a short upcoming list, and flashes a
 * high-contrast banner when an alert fires. Falls back gracefully when the API
 * is unavailable (Firefox/Safari) by reporting `supported: false`.
 */
export function useMiniPlayer({
  clockSeconds,
  rules,
  settings,
}: {
  clockSeconds: number | null;
  rules: TimerRule[];
  settings: AlertSettings;
}): MiniPlayerController {
  const [supported] = useState(() => getPipApi() !== null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flashData, setFlashData] = useState<AlertInstance[]>([]);
  const pipWinRef = useRef<Window | null>(null);
  const pipRefs = useRef<PipRefs | null>(null);
  const flashTimerRef = useRef(0);
  const generationRef = useRef(0);
  const openingRef = useRef<Promise<void> | null>(null);

  const upcoming = useMemo(
    () =>
      upcomingAlerts(rules, clockSeconds ?? -1, {
        alertAtEvent: settings.alertAtEvent,
        limit: 4,
      }),
    [rules, clockSeconds, settings.alertAtEvent],
  );

  const close = useCallback(() => {
    generationRef.current += 1;
    window.clearTimeout(flashTimerRef.current);
    const win = pipWinRef.current;
    pipWinRef.current = null;
    pipRefs.current = null;
    openingRef.current = null;
    setOpen(false);
    setFlashData([]);
    if (win) {
      try {
        win.close();
      } catch {
        // The window may already be closing.
      }
    }
  }, []);

  const toggle = useCallback(async () => {
    if (pipWinRef.current) {
      close();
      return;
    }
    if (openingRef.current) {
      return openingRef.current;
    }
    const api = getPipApi();
    if (!api) {
      setError('当前浏览器不支持置顶小窗，请使用最新版 Chrome 或 Edge。');
      return;
    }
    const generation = generationRef.current;
    const opening = (async () => {
      try {
        const win = await api.requestWindow({
          width: PIP_WINDOW_WIDTH,
          height: PIP_WINDOW_HEIGHT,
          disallowReturnToOpener: true,
        });
        if (generation !== generationRef.current) {
          // The session ended or the user closed the mini window while the
          // browser was still creating it. Never leak an orphan PiP window.
          try {
            win.close();
          } catch {
            // The browser may already have discarded the pending window.
          }
          return;
        }
        const doc = win.document;
        doc.title = '遗迹回响 · 实时提醒';
        const meta = doc.createElement('meta');
        meta.setAttribute('charset', 'utf-8');
        doc.head.appendChild(meta);
        const style = doc.createElement('style');
        style.textContent = PIP_STYLE;
        doc.head.appendChild(style);
        doc.body.innerHTML = PIP_TEMPLATE;
        doc.documentElement.lang = 'zh-CN';

        const byId = (id: string) => doc.getElementById(id) as HTMLElement;
        pipRefs.current = {
          root: byId('pip-root'),
          flash: byId('pip-flash'),
          flashTitle: byId('pip-flash-title'),
          flashHint: byId('pip-flash-hint'),
          clock: byId('pip-clock'),
          nextCd: byId('pip-next-cd'),
          nextTitle: byId('pip-next-title'),
          nextMeta: byId('pip-next-meta'),
          list: byId('pip-list'),
        };
        pipWinRef.current = win;
        setError(null);
        setOpen(true);
        win.addEventListener('pagehide', () => {
          if (pipWinRef.current === win) {
            window.clearTimeout(flashTimerRef.current);
            pipWinRef.current = null;
            pipRefs.current = null;
            setOpen(false);
            setFlashData([]);
          }
        });
      } catch (caught) {
        if (generation === generationRef.current) {
          console.error('[resonance] PiP failed', caught);
          setError('无法打开置顶小窗；你的浏览器或系统可能暂时不允许 PiP。');
        }
      } finally {
        if (generation === generationRef.current) openingRef.current = null;
      }
    })();
    openingRef.current = opening;
    return opening;
  }, [close]);

  const flash = useCallback((alerts: AlertInstance[]) => {
    if (!pipWinRef.current || alerts.length === 0) return;
    window.clearTimeout(flashTimerRef.current);
    setFlashData(alerts);
    flashTimerRef.current = window.setTimeout(() => {
      setFlashData([]);
    }, 8000);
  }, []);

  useEffect(() => {
    if (!open) return;
    const refs = pipRefs.current;
    const win = pipWinRef.current;
    if (!refs || !win) return;
    const doc = win.document;

    refs.clock.textContent = clockSeconds === null ? '--:--' : formatGameClock(clockSeconds);

    const next = upcoming[0];
    if (next && clockSeconds !== null) {
      const countdown = Math.max(0, next.alertTime - clockSeconds);
      refs.nextCd.textContent = formatCountdown(countdown);
      refs.nextCd.style.color = ACCENT_HEX[next.accent];
      refs.nextTitle.textContent = next.title;
      refs.nextMeta.textContent =
        next.lead === 0
          ? `事件时刻 · ${formatGameClock(next.alertTime)}`
          : `提前 ${next.lead} 秒 · ${formatGameClock(next.alertTime)}`;
    } else {
      const allOff = !rules.some((rule) => rule.enabled);
      refs.nextCd.textContent = '--:--';
      refs.nextCd.style.color = LIGHT_THEME.accent;
      refs.nextTitle.textContent =
        clockSeconds === null ? '等待游戏时钟' : allOff ? '所有提醒均已关闭' : '近期没有待触发提醒';
      refs.nextMeta.textContent = '';
    }

    const rows = next ? upcoming.slice(1) : upcoming;
    refs.list.replaceChildren();
    if (rows.length === 0) {
      const empty = doc.createElement('div');
      empty.className = 'pip-empty';
      empty.textContent = '提示音、语音与系统通知会在这里同步触发。';
      refs.list.appendChild(empty);
    } else {
      for (const alert of rows.slice(0, 4)) {
        const row = doc.createElement('div');
        row.className = 'pip-row';
        const left = doc.createElement('span');
        left.className = 'pip-row-left';
        const dot = doc.createElement('i');
        dot.style.background = ACCENT_HEX[alert.accent];
        dot.style.color = ACCENT_HEX[alert.accent];
        left.append(dot, ` ${formatGameClock(alert.alertTime)} · ${alert.title}`);
        const right = doc.createElement('span');
        right.className = 'pip-row-right';
        right.textContent = alert.lead === 0 ? '现在' : `提前 ${alert.lead} 秒`;
        row.append(left, right);
        refs.list.appendChild(row);
      }
    }

    if (flashData.length > 0 && clockSeconds !== null) {
      const first = flashData[0];
      const minRemaining = Math.min(...flashData.map((alert) => alert.remaining));
      const headline =
        flashData.length === 1
          ? first.lead === 0
            ? `现在 · ${first.title}`
            : `${first.remaining} 秒后 · ${first.title}`
          : minRemaining <= 0
            ? `现在 · ${first.title} 等 ${flashData.length} 项`
            : `${minRemaining} 秒后 · ${first.title} 等 ${flashData.length} 项`;
      refs.flashTitle.textContent = headline;
      refs.flashHint.textContent = flashData.map((alert) => alert.hint).join(' ');
      refs.flash.style.setProperty('--pip-accent', ACCENT_HEX[first.accent]);
      refs.flash.classList.add('is-on');
    } else {
      refs.flash.classList.remove('is-on');
    }
  }, [open, clockSeconds, upcoming, flashData, rules]);

  useEffect(
    () => () => {
      generationRef.current += 1;
      openingRef.current = null;
      window.clearTimeout(flashTimerRef.current);
      pipWinRef.current?.close();
    },
    [],
  );

  const dismissError = useCallback(() => setError(null), []);

  return { supported, open, error, toggle, close, flash, dismissError };
}
