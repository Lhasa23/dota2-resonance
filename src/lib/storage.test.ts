import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILTIN_RULES, DEFAULT_ALERT_SETTINGS, LEAD_TIMES } from '../data/rules';
import type { TimerRule } from '../types';
import { loadState, saveState } from './storage';

const KEY = 'dota2-resonance:v1';

const customRule: TimerRule = {
  id: 'custom-roadmap',
  kind: 'custom',
  title: '肉山',
  hint: '叫队友',
  detail: '',
  cadence: '单次 · 20:00',
  enabled: true,
  schedule: { start: 1200, repeat: 0, offsets: [0] },
  accent: 'crimson',
  icon: 'skull',
  builtin: false,
};

beforeEach(() => {
  window.localStorage.clear();
});

describe('loadState', () => {
  it('returns the built-in defaults when nothing is stored', () => {
    const state = loadState();
    expect(state.rules).toHaveLength(BUILTIN_RULES.length);
    expect(state.rules.every((rule) => rule.builtin)).toBe(true);
    expect(state.rules.every((rule) => rule.enabled)).toBe(true);
    expect(state.settings).toEqual(DEFAULT_ALERT_SETTINGS);
  });

  it('restores disabled built-ins, custom rules and valid settings while ignoring legacy notifications', () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify({
        version: 1,
        disabledBuiltinIds: ['builtin-stack', 'builtin-pull'],
        customRules: [customRule],
        settings: { sound: false, voice: false, notifications: false, alertAtEvent: true },
      }),
    );
    const state = loadState();
    expect(state.rules.find((rule) => rule.id === 'builtin-stack')?.enabled).toBe(false);
    expect(state.rules.find((rule) => rule.id === 'builtin-pull')?.enabled).toBe(false);
    expect(state.rules.find((rule) => rule.id === 'builtin-lotus')?.enabled).toBe(true);
    expect(state.rules.find((rule) => rule.id === 'custom-roadmap')).toMatchObject({
      title: '肉山',
      builtin: false,
    });
    expect(state.settings).toEqual({
      sound: false,
      voice: false,
      alertAtEvent: true,
    });
    expect(state.settings).not.toHaveProperty('notifications');
  });

  it('falls back field-by-field for malformed settings and ignores unknown ids', () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify({
        version: 1,
        disabledBuiltinIds: ['builtin-power', 'builtin-unknown', 7],
        customRules: [],
        settings: { sound: 'no', voice: true, alertAtEvent: 1 },
      }),
    );
    const state = loadState();
    expect(state.rules.find((rule) => rule.id === 'builtin-power')?.enabled).toBe(false);
    expect(state.settings).toEqual({
      ...DEFAULT_ALERT_SETTINGS,
      voice: true,
    });
  });

  it('keeps only the first of duplicate custom ids and drops invalid custom rules', () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify({
        version: 1,
        disabledBuiltinIds: [],
        customRules: [
          customRule,
          { ...customRule, title: '重复项' },
          {
            ...customRule,
            id: 'custom-bad-repeat',
            schedule: { start: 60, repeat: 5, offsets: [0] },
          },
        ],
        settings: DEFAULT_ALERT_SETTINGS,
      }),
    );
    const state = loadState();
    const customs = state.rules.filter((rule) => !rule.builtin);
    expect(customs).toHaveLength(1);
    expect(customs[0].title).toBe('肉山');
  });

  it.each([
    ['not json', '{'],
    ['wrong version', JSON.stringify({ version: 2, customRules: [] })],
    ['array root', JSON.stringify([])],
  ])('falls back to defaults for %s', (_name, raw) => {
    window.localStorage.setItem(KEY, raw);
    expect(loadState()).toEqual({
      rules: expect.arrayContaining([
        expect.objectContaining({ id: 'builtin-stack', enabled: true }),
      ]),
      settings: DEFAULT_ALERT_SETTINGS,
    });
    expect(loadState().rules).toHaveLength(BUILTIN_RULES.length);
  });

  it('falls back to defaults when storage access throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const state = loadState();
    expect(state.rules).toHaveLength(BUILTIN_RULES.length);
    expect(state.settings).toEqual(DEFAULT_ALERT_SETTINGS);
  });
});

describe('saveState', () => {
  it('round-trips disabled events, custom events and settings', () => {
    const rules = BUILTIN_RULES.map((rule) => ({
      ...rule,
      enabled: rule.id !== 'builtin-stack' && rule.id !== 'builtin-lotus',
    }));
    rules.push({ ...customRule, enabled: false });
    saveState(rules, { ...DEFAULT_ALERT_SETTINGS, sound: false, alertAtEvent: true });

    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? '{}');
    expect(raw.version).toBe(1);
    expect(raw.disabledBuiltinIds).toEqual(['builtin-stack', 'builtin-lotus']);
    expect(raw.customRules).toHaveLength(1);
    expect(raw.customRules[0].enabled).toBe(false);
    expect(raw.settings).not.toHaveProperty('notifications');

    const restored = loadState();
    expect(restored.rules.find((rule) => rule.id === 'builtin-stack')?.enabled).toBe(false);
    expect(restored.rules.find((rule) => rule.id === 'builtin-lotus')?.enabled).toBe(false);
    expect(restored.rules.find((rule) => rule.id === 'custom-roadmap')?.enabled).toBe(false);
    expect(restored.settings).toMatchObject({ sound: false, alertAtEvent: true });
    // lead times are fixed by code, not persisted user data.
    expect(LEAD_TIMES).toEqual([20, 10]);
  });

  it('does not throw when writing is unavailable', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(() => saveState(BUILTIN_RULES, DEFAULT_ALERT_SETTINGS)).not.toThrow();
  });
});

describe('storage container and environment edge cases', () => {
  it('falls back per field when top-level containers have the wrong types', () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify({
        version: 1,
        disabledBuiltinIds: 'not-an-array',
        customRules: { nope: true },
        settings: 'not-an-object',
      }),
    );
    const state = loadState();
    expect(state.rules).toHaveLength(BUILTIN_RULES.length);
    expect(state.rules.every((rule) => rule.builtin && rule.enabled)).toBe(true);
    expect(state.settings).toEqual(DEFAULT_ALERT_SETTINGS);
  });

  it('does not touch storage when window is unavailable', () => {
    vi.stubGlobal('window', undefined);
    try {
      expect(loadState()).toEqual({
        rules: expect.arrayContaining([expect.objectContaining({ id: 'builtin-stack' })]),
        settings: DEFAULT_ALERT_SETTINGS,
      });
      expect(() => saveState(BUILTIN_RULES, DEFAULT_ALERT_SETTINGS)).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
