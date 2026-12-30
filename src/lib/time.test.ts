import { describe, expect, it } from 'vitest';
import {
  formatCountdown,
  formatDuration,
  formatGameClock,
  gamePhaseLabel,
  parseClockCandidate,
  parseClockText,
  parseDurationInput,
} from './time';

describe('formatGameClock', () => {
  it('formats zero, minute boundaries and clocks beyond one hour', () => {
    expect(formatGameClock(0)).toBe('00:00');
    expect(formatGameClock(59)).toBe('00:59');
    expect(formatGameClock(60)).toBe('01:00');
    expect(formatGameClock(65 * 60 + 9)).toBe('65:09');
    expect(formatGameClock(-3)).toBe('00:00');
  });

  it('keeps countdown and duration helpers consistent', () => {
    expect(formatCountdown(9)).toBe('00:09');
    expect(formatDuration(420)).toBe('07:00');
    expect(formatDuration(3723)).toBe('1:02:03');
  });
});

describe('parseClockText', () => {
  it.each([
    ['05:36', 336],
    ['5:36', 336],
    [' 05 ： 36 ', 336],
    ['31.49', 1909],
    ['1:05:36', 3936],
    ['12 05:36 7', 336],
    ['05 36', 336],
    ['0536', 336],
    ['536', 336],
    ['6036', 3636],
    ['O5:36', 336],
    ['05;36', 336],
  ])('accepts %j', (input, expected) => {
    expect(parseClockText(input)).toBe(expected);
  });

  it.each([
    '',
    'abc',
    '05:76',
    '1:99:00',
    '12345',
    '1:70:00',
    '05:3',
    '99999',
    '17 0 0',
    '0 5 0 3',
    '5 0 9',
  ])('rejects %j', (input) => {
    expect(parseClockText(input)).toBeNull();
  });
});

describe('parseClockCandidate', () => {
  it('can reject ambiguous spaced digit groups for OCR while keeping manual input flexible', () => {
    expect(parseClockCandidate('05 36')).toMatchObject({ seconds: 336 });
    expect(parseClockCandidate('2 20')).toMatchObject({ seconds: 140, explicitSeparator: false });

    expect(parseClockCandidate('05 36', { allowSpacedGroups: false })).toBeNull();
    expect(parseClockCandidate('2 20', { allowSpacedGroups: false })).toBeNull();
    expect(parseClockCandidate('0536', { allowSpacedGroups: false })).toMatchObject({
      seconds: 336,
      explicitSeparator: false,
    });
  });
});

describe('parseDurationInput', () => {
  it('reads colon durations and bare minutes', () => {
    expect(parseDurationInput('07:00')).toBe(420);
    expect(parseDurationInput('90')).toBe(5400);
    expect(parseDurationInput('1:02:03')).toBe(3723);
    expect(parseDurationInput('00:09')).toBe(9);
    expect(parseDurationInput('0:00')).toBe(0);
  });

  it('rejects invalid values', () => {
    expect(parseDurationInput('1:70')).toBeNull();
    expect(parseDurationInput('1:2:3')).toBeNull();
    expect(parseDurationInput('abc')).toBeNull();
    expect(parseDurationInput('1::2')).toBeNull();
  });
});

describe('gamePhaseLabel', () => {
  it('uses sensible phase boundaries', () => {
    expect(gamePhaseLabel(0)).toBe('对线期');
    expect(gamePhaseLabel(9 * 60 + 59)).toBe('对线期');
    expect(gamePhaseLabel(10 * 60)).toBe('游走期');
    expect(gamePhaseLabel(20 * 60)).toBe('中期');
    expect(gamePhaseLabel(35 * 60)).toBe('后期');
  });
});
