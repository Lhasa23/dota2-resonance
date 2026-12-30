import { describe, expect, it } from 'vitest';
import { sanitizeCustomRule, validateCustomDraft } from './customRules';

const draft = {
  title: '肉山',
  hint: '叫队友一起打',
  startInput: '20:00',
  repeatMode: 'once' as const,
  intervalInput: '03:00',
};

const persisted = {
  id: 'custom-abc',
  title: '  肉山  ',
  hint: '  叫队友一起打  ',
  detail: '旧值',
  cadence: '伪造节奏',
  enabled: true,
  schedule: { start: 1200, repeat: 0, offsets: [0, 5] },
  accent: 'crimson',
  icon: 'skull',
  builtin: false,
};

describe('validateCustomDraft', () => {
  it('builds a single-event rule from trimmed input', () => {
    expect(
      validateCustomDraft({
        ...draft,
        title: '  肉山  ',
        hint: '  叫队友一起打  ',
      }),
    ).toEqual({
      ok: true,
      values: {
        title: '肉山',
        hint: '叫队友一起打',
        start: 1200,
        repeat: 0,
        cadence: '单次 · 20:00',
      },
    });
  });

  it('supports a repeating event starting at 00:00 and derives its cadence', () => {
    expect(
      validateCustomDraft({
        ...draft,
        title: '赏金符',
        hint: '',
        startInput: '00:00',
        repeatMode: 'repeat',
        intervalInput: '04:00',
      }),
    ).toEqual({
      ok: true,
      values: {
        title: '赏金符',
        hint: '自定义提醒即将触发。',
        start: 0,
        repeat: 240,
        cadence: '每 04:00 · 00:00 起',
      },
    });
  });

  it('truncates title and hint to the shared limits', () => {
    const result = validateCustomDraft({
      ...draft,
      title: '甲'.repeat(25),
      hint: '乙'.repeat(75),
    });
    expect(result).toMatchObject({
      ok: true,
      values: {
        title: '甲'.repeat(20),
        hint: '乙'.repeat(60),
      },
    });
  });

  it.each([
    [{ title: '   ' }, '请给事件起一个名字。'],
    [{ startInput: 'abc' }, '首次触发时间无效'],
    [{ startInput: '00:00', repeatMode: 'once' as const }, '单次事件需要晚于 00:00'],
    [{ startInput: '24:00:00' }, '首次触发时间不能超过 23:59:59'],
    [
      { startInput: '10:00', repeatMode: 'repeat' as const, intervalInput: '00:05' },
      '重复间隔至少为 10 秒',
    ],
    [
      { startInput: '10:00', repeatMode: 'repeat' as const, intervalInput: 'abc' },
      '重复间隔至少为 10 秒',
    ],
  ])('rejects invalid draft %o', (patch, expectedError) => {
    const result = validateCustomDraft({ ...draft, ...patch });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain(expectedError);
  });
});

describe('sanitizeCustomRule', () => {
  it('normalizes persisted data and recomputes cadence rather than trusting storage', () => {
    expect(sanitizeCustomRule(persisted)).toMatchObject({
      id: 'custom-abc',
      kind: 'custom',
      title: '肉山',
      hint: '叫队友一起打',
      cadence: '单次 · 20:00',
      enabled: true,
      schedule: { start: 1200, repeat: 0, offsets: [0] },
      accent: 'crimson',
      icon: 'skull',
      builtin: false,
    });
  });

  it('applies the same limits and safe fallbacks as the form', () => {
    expect(
      sanitizeCustomRule({
        ...persisted,
        title: '甲'.repeat(25),
        hint: '乙'.repeat(75),
        cadence: '伪造',
        schedule: { start: 0, repeat: 240, offsets: [99] },
        accent: 'neon',
        icon: 'nope',
        enabled: false,
      }),
    ).toMatchObject({
      title: '甲'.repeat(20),
      hint: '乙'.repeat(60),
      cadence: '每 04:00 · 00:00 起',
      schedule: { start: 0, repeat: 240, offsets: [0] },
      accent: 'cyan',
      icon: 'timer',
      enabled: false,
    });
  });

  it.each([
    [null],
    [42],
    [{ ...persisted, id: 'builtin-stack' }],
    [{ ...persisted, title: '   ' }],
    [{ ...persisted, schedule: null }],
    [{ ...persisted, schedule: { start: Number.NaN, repeat: 0 } }],
    [{ ...persisted, schedule: { start: 1200, repeat: Number.POSITIVE_INFINITY } }],
    [{ ...persisted, schedule: { start: 60, repeat: 9 } }],
    [{ ...persisted, schedule: { start: 0, repeat: 0 } }],
  ])('rejects invalid persisted rule %#', (value) => {
    expect(sanitizeCustomRule(value)).toBeNull();
  });
});
