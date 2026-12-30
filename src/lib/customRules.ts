import { ACCENT_KEYS, CUSTOM_ICONS } from '../data/rules';
import type { TimerRule } from '../types';
import { formatDuration, formatGameClock, parseDurationInput } from './time';

export const CUSTOM_TITLE_MAX = 20;
export const CUSTOM_HINT_MAX = 60;
export const CUSTOM_MIN_REPEAT_SECONDS = 10;
export const MAX_GAME_CLOCK_SECONDS = 24 * 60 * 60 - 1;
export const DEFAULT_CUSTOM_HINT = '自定义提醒即将触发。';

export type CustomRepeatMode = 'once' | 'repeat';

export interface CustomDraftInput {
  title: string;
  hint: string;
  startInput: string;
  repeatMode: CustomRepeatMode;
  intervalInput: string;
}

export interface CustomDraftValues {
  title: string;
  hint: string;
  start: number;
  repeat: number;
  cadence: string;
}

export type CustomDraftValidation =
  | { ok: true; values: CustomDraftValues }
  | { ok: false; error: string };

export function formatCustomCadence(schedule: { start: number; repeat: number }): string {
  return schedule.repeat === 0
    ? `单次 · ${formatGameClock(schedule.start)}`
    : `每 ${formatDuration(schedule.repeat)} · ${formatGameClock(schedule.start)} 起`;
}

/**
 * Single source of truth for the custom-event form. Title/hint limits, clock
 * parsing and cadence generation live here so the persisted-data sanitizer and
 * the dialog can never drift apart.
 */
export function validateCustomDraft(input: CustomDraftInput): CustomDraftValidation {
  const title = input.title.trim();
  if (!title) return { ok: false, error: '请给事件起一个名字。' };

  const start = parseDurationInput(input.startInput);
  if (start === null || start < 0) {
    return { ok: false, error: '首次触发时间无效。请使用 分:秒 格式（例如 20:00）。' };
  }
  if (input.repeatMode === 'once' && start === 0) {
    return {
      ok: false,
      error: '单次事件需要晚于 00:00；如果想从 00:00 开始循环，请选择“按间隔循环”。',
    };
  }
  if (start > MAX_GAME_CLOCK_SECONDS) {
    return { ok: false, error: '首次触发时间不能超过 23:59:59。' };
  }

  let repeat = 0;
  if (input.repeatMode === 'repeat') {
    const parsed = parseDurationInput(input.intervalInput);
    if (parsed === null || parsed < CUSTOM_MIN_REPEAT_SECONDS) {
      return {
        ok: false,
        error: '重复间隔至少为 10 秒，请使用 分:秒 格式（例如 03:00）。',
      };
    }
    repeat = parsed;
  }

  return {
    ok: true,
    values: {
      title: title.slice(0, CUSTOM_TITLE_MAX),
      hint: input.hint.trim().slice(0, CUSTOM_HINT_MAX) || DEFAULT_CUSTOM_HINT,
      start,
      repeat,
      cadence: formatCustomCadence({ start, repeat }),
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/**
 * Validates custom-event records loaded from localStorage with the same limits
 * as the form. Display fields such as cadence are derived, never trusted.
 */
export function sanitizeCustomRule(value: unknown): TimerRule | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === 'string' ? value.id : '';
  const rawTitle = typeof value.title === 'string' ? value.title.trim() : '';
  const schedule = isRecord(value.schedule) ? value.schedule : null;
  if (!id.startsWith('custom-') || !rawTitle || !schedule) return null;
  if (typeof schedule.start !== 'number' || !Number.isFinite(schedule.start)) return null;
  if (typeof schedule.repeat !== 'number' || !Number.isFinite(schedule.repeat)) return null;

  const start = Math.max(
    0,
    Math.min(MAX_GAME_CLOCK_SECONDS, Math.floor(schedule.start)),
  );
  const repeat = Math.max(0, Math.floor(schedule.repeat));
  if (repeat > 0 && repeat < CUSTOM_MIN_REPEAT_SECONDS) return null;
  if (repeat === 0 && start <= 0) return null;

  const rawHint = typeof value.hint === 'string' ? value.hint.trim() : '';
  const accent = ACCENT_KEYS.includes(value.accent as (typeof ACCENT_KEYS)[number])
    ? (value.accent as TimerRule['accent'])
    : 'cyan';
  const icon = CUSTOM_ICONS.includes(value.icon as TimerRule['icon'])
    ? (value.icon as TimerRule['icon'])
    : 'timer';

  return {
    id,
    kind: 'custom',
    title: rawTitle.slice(0, CUSTOM_TITLE_MAX),
    hint: rawHint.slice(0, CUSTOM_HINT_MAX) || DEFAULT_CUSTOM_HINT,
    detail: '自定义提醒按设置的游戏时钟周期触发。',
    cadence: formatCustomCadence({ start, repeat }),
    enabled: value.enabled !== false,
    schedule: { start, repeat, offsets: [0] },
    accent,
    icon,
    builtin: false,
  };
}
