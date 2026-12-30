import {
  ACCENT_KEYS,
  BUILTIN_RULES,
  CUSTOM_ICONS,
  DEFAULT_ALERT_SETTINGS,
  mergeBuiltinState,
} from '../data/rules';
import type { AlertSettings, TimerRule } from '../types';

const STORAGE_KEY = 'dota2-resonance:v1';

interface PersistedShape {
  version: 1;
  disabledBuiltinIds: string[];
  customRules: TimerRule[];
  settings: AlertSettings;
}

export interface RestoredState {
  rules: TimerRule[];
  settings: AlertSettings;
}

function storageAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Only accepts custom rules that came from our own dialog. This keeps malformed
 * or hand-edited localStorage from scheduling thousands of alerts per second.
 */
function sanitizeCustomRule(value: unknown): TimerRule | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === 'string' ? value.id : '';
  const title = typeof value.title === 'string' ? value.title.trim().slice(0, 24) : '';
  const hint = typeof value.hint === 'string' ? value.hint.trim().slice(0, 80) : '';
  const schedule = isRecord(value.schedule) ? value.schedule : null;
  if (!id.startsWith('custom-') || !title || !schedule) return null;
  if (typeof schedule.start !== 'number' || !Number.isFinite(schedule.start)) return null;
  if (typeof schedule.repeat !== 'number' || !Number.isFinite(schedule.repeat)) return null;
  const start = Math.max(0, Math.min(24 * 60 * 60 - 1, Math.floor(schedule.start)));
  const repeat = Math.max(0, Math.floor(schedule.repeat));
  if (repeat > 0 && repeat < 10) return null;
  if (repeat === 0 && start <= 0) return null;
  const accent = ACCENT_KEYS.includes(value.accent as (typeof ACCENT_KEYS)[number])
    ? (value.accent as TimerRule['accent'])
    : 'cyan';
  const icon = CUSTOM_ICONS.includes(value.icon as TimerRule['icon'])
    ? (value.icon as TimerRule['icon'])
    : 'timer';
  const cadence =
    typeof value.cadence === 'string' && value.cadence.trim()
      ? value.cadence.trim().slice(0, 60)
      : '';
  return {
    id,
    kind: 'custom',
    title,
    hint: hint || '自定义提醒即将触发。',
    detail: '自定义提醒按设置的游戏时钟周期触发。',
    cadence,
    enabled: value.enabled !== false,
    schedule: { start, repeat, offsets: [0] },
    accent,
    icon,
    builtin: false,
  };
}

export function defaultState(): RestoredState {
  return {
    rules: BUILTIN_RULES.map((rule) => ({ ...rule, schedule: { ...rule.schedule } })),
    settings: { ...DEFAULT_ALERT_SETTINGS },
  };
}

export function loadState(): RestoredState {
  const fallback = defaultState();
  if (!storageAvailable()) return fallback;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== 1) return fallback;

    const disabled = Array.isArray(parsed.disabledBuiltinIds)
      ? parsed.disabledBuiltinIds.filter((id): id is string => typeof id === 'string')
      : [];
    const custom = Array.isArray(parsed.customRules)
      ? parsed.customRules
          .map(sanitizeCustomRule)
          .filter((rule): rule is TimerRule => rule !== null)
      : [];
    const seen = new Set<string>();
    const uniqueCustom = custom.filter((rule) => {
      if (seen.has(rule.id)) return false;
      seen.add(rule.id);
      return true;
    });
    const settings = isRecord(parsed.settings) ? parsed.settings : {};
    const restoredSettings: AlertSettings = {
      sound:
        typeof settings.sound === 'boolean'
          ? settings.sound
          : DEFAULT_ALERT_SETTINGS.sound,
      voice:
        typeof settings.voice === 'boolean'
          ? settings.voice
          : DEFAULT_ALERT_SETTINGS.voice,
      notifications:
        typeof settings.notifications === 'boolean'
          ? settings.notifications
          : DEFAULT_ALERT_SETTINGS.notifications,
      alertAtEvent:
        typeof settings.alertAtEvent === 'boolean'
          ? settings.alertAtEvent
          : DEFAULT_ALERT_SETTINGS.alertAtEvent,
    };
    return {
      rules: [...mergeBuiltinState(fallback.rules.filter((r) => r.builtin), disabled), ...uniqueCustom],
      settings: restoredSettings,
    };
  } catch {
    return fallback;
  }
}

export function saveState(rules: TimerRule[], settings: AlertSettings): void {
  if (!storageAvailable()) return;
  const state: PersistedShape = {
    version: 1,
    disabledBuiltinIds: rules
      .filter((rule) => rule.builtin && !rule.enabled)
      .map((rule) => rule.id),
    customRules: rules.filter((rule) => !rule.builtin),
    settings,
  };
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage can be unavailable in private mode / sandboxed frames; timers still work.
  }
}

export function clearSavedState(): void {
  if (!storageAvailable()) return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // no-op
  }
}
