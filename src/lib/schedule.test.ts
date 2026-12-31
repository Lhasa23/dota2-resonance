import { describe, expect, it } from 'vitest';
import { BUILTIN_RULES, DEFAULT_ALERT_SETTINGS, LEAD_TIMES } from '../data/rules';
import type { AlertInstance, TimerRule } from '../types';
import { DEMO_START_SECONDS, dueAlerts, eventTimesBetween, upcomingAlerts } from './schedule';

const rules = BUILTIN_RULES;
const options = { alertAtEvent: false, leadTimes: LEAD_TIMES };

function custom(partial: Partial<TimerRule>): TimerRule {
  return {
    id: 'custom-test',
    kind: 'custom',
    title: '测试事件',
    hint: '测试提示',
    detail: '',
    cadence: '',
    enabled: true,
    schedule: { start: 75, repeat: 0, offsets: [0] },
    accent: 'cyan',
    icon: 'timer',
    builtin: false,
    ...partial,
  };
}

describe('eventTimesBetween', () => {
  it('generates stack targets at xx:55 and pull targets at xx:15 / xx:45', () => {
    // Stacking is timed from the minute before the camp refresh. Pull alerts
    // start with the first real camp at 1:00, so 0:15 / 0:45 must not fire.
    expect(eventTimesBetween(rules[0], 0, 200)).toEqual([115, 175]);
    expect(eventTimesBetween(rules[2], 300, 900)).toEqual([360, 480, 600, 720, 840]);
    expect(eventTimesBetween(rules[3], 0, 1500)).toEqual([420, 840, 1260]);
    expect(eventTimesBetween(rules[4], 0, 600)).toEqual([180, 360, 540]);
    expect(eventTimesBetween(rules[1], 0, 200)).toEqual([75, 105, 135, 165, 195]);
  });

  it('respects the lower bound and starts the same sequence regardless of window', () => {
    expect(eventTimesBetween(rules[2], 480, 850)).toEqual([480, 600, 720, 840]);
    expect(eventTimesBetween(rules[1], 100, 150)).toEqual([105, 135]);
    expect(eventTimesBetween(rules[0], 0, 59)).toEqual([]);
  });

  it('handles one-shot and periodic custom rules', () => {
    expect(eventTimesBetween(custom({}), 0, 500)).toEqual([75]);
    expect(
      eventTimesBetween(custom({ schedule: { start: 75, repeat: 90, offsets: [0] } }), 0, 400),
    ).toEqual([75, 165, 255, 345]);
  });
});

describe('dueAlerts', () => {
  it('fires at 20s and 10s before each xx:55 stacking target', () => {
    expect(dueAlerts(rules, 94, options)).toEqual([]);
    const at20 = dueAlerts(rules, 95, options);
    expect(at20.map((a) => [a.ruleId, a.lead, a.remaining])).toEqual([['builtin-stack', 20, 20]]);
    // The 20s window lasts for the OCR tolerance, then closes before the 10s cue.
    expect(dueAlerts(rules, 98, options).map((a) => a.lead)).toEqual([20]);
    expect(dueAlerts(rules, 99, options)).toEqual([]);
    expect(dueAlerts(rules, 104, options)).toEqual([]);
    const at10 = dueAlerts(rules, 105, options);
    expect(at10.map((a) => [a.ruleId, a.lead, a.remaining])).toEqual([['builtin-stack', 10, 10]]);
    expect(dueAlerts(rules, 109, options)).toEqual([]);
    expect(dueAlerts(rules, 115, options)).toEqual([]);
  });

  it('reports the true remaining time if OCR lands late inside the window', () => {
    const [alert] = dueAlerts(rules, 97, options);
    expect(alert.lead).toBe(20);
    expect(alert.remaining).toBe(18);
    expect(alert.alertTime).toBe(95);
    expect(alert.eventTime).toBe(115);
  });

  it('uses stable keys and never re-labels the same occurrence', () => {
    const a = dueAlerts(rules, 95, options)[0];
    const b = dueAlerts(rules, 96, options)[0];
    expect(a.key).toBe('builtin-stack:115:20');
    expect(b.key).toBe(a.key);
  });

  it('schedules power rune from 6:00 every two minutes', () => {
    expect(dueAlerts(rules, 339, options)).toEqual([]);
    expect(
      dueAlerts(rules, 340, options)
        .filter((a) => a.ruleId === 'builtin-power')
        .map((a) => a.lead),
    ).toEqual([20]);
    expect(
      dueAlerts(rules, 350, options)
        .filter((a) => a.ruleId === 'builtin-power')
        .map((a) => a.lead),
    ).toEqual([10]);
    expect(dueAlerts(rules, 360, options).filter((a) => a.ruleId === 'builtin-power')).toEqual([]);
    expect(
      dueAlerts(rules, 360, { ...options, alertAtEvent: true })
        .filter((a) => a.ruleId === 'builtin-power')
        .map((a) => a.lead),
    ).toEqual([0]);
  });

  it('schedules shrine at 7:00 and lotus at 3:00', () => {
    expect(dueAlerts(rules, 400, options).map((a) => a.ruleId)).toContain('builtin-shrine');
    expect(dueAlerts(rules, 410, options).map((a) => a.ruleId)).toContain('builtin-shrine');
    expect(dueAlerts(rules, 160, options).map((a) => a.ruleId)).toContain('builtin-lotus');
    expect(dueAlerts(rules, 170, options).map((a) => a.ruleId)).toContain('builtin-lotus');
  });

  it('fires one 15s pull cue from 1:15 onward, never the old 20s/10s pair', () => {
    expect(dueAlerts(rules, 59, options).filter((a) => a.ruleId === 'builtin-pull')).toEqual([]);
    expect(
      dueAlerts(rules, 60, options)
        .filter((a) => a.ruleId === 'builtin-pull')
        .map((a) => [a.lead, a.eventTime, a.remaining]),
    ).toEqual([[15, 75, 15]]);
    // The 15s window closes after the 4s tolerance; no 10s or 20s follow-up.
    expect(dueAlerts(rules, 63, options).filter((a) => a.ruleId === 'builtin-pull')).toHaveLength(
      1,
    );
    for (const now of [64, 70, 74, 75, 95]) {
      expect(dueAlerts(rules, now, options).filter((a) => a.ruleId === 'builtin-pull')).toEqual([]);
    }
    expect(
      dueAlerts(rules, 90, { ...options, alertAtEvent: true })
        .filter((a) => a.ruleId === 'builtin-pull')
        .map((a) => [a.lead, a.eventTime]),
    ).toEqual([[15, 105]]);
    expect(
      dueAlerts(rules, 105, { ...options, alertAtEvent: true })
        .filter((a) => a.ruleId === 'builtin-pull')
        .map((a) => [a.lead, a.eventTime]),
    ).toEqual([[0, 105]]);
  });

  it('handles overlapping events with priority order and distinct keys', () => {
    // At 05:40 and 05:50 the 06:00 power rune and lotus pool share a batch.
    const alerts = dueAlerts(rules, 350, options);
    const atSix = alerts.filter((a) => a.eventTime === 360);
    expect(atSix.map((a) => a.ruleId)).toEqual(['builtin-power', 'builtin-lotus']);
    expect(new Set(atSix.map((a) => a.key)).size).toBe(2);
    expect(
      dueAlerts(rules, 340, options)
        .filter((a) => a.eventTime === 360)
        .map((a) => a.ruleId),
    ).toEqual(['builtin-power', 'builtin-lotus']);
    // Stacking's target is 05:55, so its 10s cue is earlier than the 06:00 batch.
    expect(
      dueAlerts(rules, 345, options)
        .filter((a) => a.ruleId === 'builtin-stack')
        .map((a) => [a.eventTime, a.lead]),
    ).toEqual([[355, 10]]);
  });

  it('skips disabled rules and disabled event-time alerts', () => {
    const onlyPower = rules.map((rule) => ({ ...rule, enabled: rule.kind === 'power' }));
    expect(dueAlerts(onlyPower, 350, options).map((a) => a.ruleId)).toEqual(['builtin-power']);
    expect(dueAlerts(onlyPower, 360, options)).toEqual([]);
    expect(
      dueAlerts(onlyPower, 360, { ...options, alertAtEvent: true }).map((a) => a.lead),
    ).toEqual([0]);
  });

  it('uses a rule-specific lead list instead of the global 20s/10s defaults', () => {
    const pullLike = custom({
      id: 'custom-pull',
      schedule: { start: 75, repeat: 60, offsets: [0] },
      leadTimes: [15],
    });
    expect(dueAlerts([pullLike], 60, options).map((a) => a.lead)).toEqual([15]);
    expect(dueAlerts([pullLike], 65, options)).toEqual([]);
    expect(dueAlerts([pullLike], 70, options)).toEqual([]);
    expect(
      dueAlerts([pullLike], 75, { ...options, alertAtEvent: true }).map((a) => a.lead),
    ).toEqual([0]);
    // A rule-level override still beats an explicit global lead list.
    expect(dueAlerts([pullLike], 65, { ...options, leadTimes: [20, 10] })).toEqual([]);
  });

  it('respects one-shot and repeat rules', () => {
    const oneShot = custom({});
    expect(dueAlerts([oneShot], 54, options).map((a) => a.lead)).toEqual([]);
    expect(dueAlerts([oneShot], 55, options).map((a) => a.lead)).toEqual([20]);
    expect(dueAlerts([oneShot], 65, options).map((a) => a.lead)).toEqual([10]);
    expect(dueAlerts([oneShot], 75, options)).toEqual([]);
    expect(dueAlerts([oneShot], 76, options)).toEqual([]);
    const periodic = custom({ schedule: { start: 75, repeat: 60, offsets: [0] } });
    expect(dueAlerts([periodic], 115, options).map((a) => [a.eventTime, a.lead])).toEqual([
      [135, 20],
    ]);
  });
});

describe('upcomingAlerts', () => {
  it('returns future alerts in chronological order', () => {
    const upcoming = upcomingAlerts(rules, 0, { ...options, limit: 6 });
    expect(upcoming.map((a) => [a.ruleId, a.alertTime, a.lead])).toEqual([
      ['builtin-pull', 60, 15],
      ['builtin-pull', 90, 15],
      ['builtin-stack', 95, 20],
      ['builtin-stack', 105, 10],
      ['builtin-pull', 120, 15],
      ['builtin-pull', 150, 15],
    ]);
    for (let i = 1; i < upcoming.length; i += 1) {
      expect(upcoming[i].alertTime).toBeGreaterThanOrEqual(upcoming[i - 1].alertTime);
    }
  });

  it('excludes alerts at or before now and supports event-time cues', () => {
    const upcoming = upcomingAlerts(rules, 346, { ...options, alertAtEvent: true, limit: 6 });
    expect(upcoming[0]).toMatchObject({ alertTime: 350, eventTime: 360, lead: 10 });
    expect(upcoming.some((a) => a.lead === 0 && a.alertTime === 360)).toBe(true);
    expect(upcoming.every((a) => a.alertTime > 346)).toBe(true);
  });

  it('uses the 05:30 demo start and produces the next stack cue within five seconds', () => {
    const [next] = upcomingAlerts(rules, DEMO_START_SECONDS, { ...options, limit: 1 });
    expect(next).toMatchObject({
      ruleId: 'builtin-stack',
      alertTime: 335,
      eventTime: 355,
      lead: 20,
    });
  });

  it('returns an empty list when every rule is disabled', () => {
    const none = rules.map((rule) => ({ ...rule, enabled: false }));
    expect(upcomingAlerts(none, 100, options)).toEqual([]);
    expect(dueAlerts(none, 340, options)).toEqual([]);
  });

  it('shows a single enabled event that starts hours from now', () => {
    const farFuture = custom({
      schedule: { start: 2 * 60 * 60, repeat: 0, offsets: [0] },
    });
    const upcoming = upcomingAlerts([farFuture], 2, { ...options, limit: 4 });
    expect(upcoming.map((alert) => [alert.eventTime, alert.alertTime, alert.lead])).toEqual([
      [7200, 7180, 20],
      [7200, 7190, 10],
    ]);
  });

  it('fills the requested list from one recurring rule whose first trigger is hours away', () => {
    const periodicFar = custom({
      schedule: { start: 7200, repeat: 60, offsets: [0] },
    });
    const upcoming = upcomingAlerts([periodicFar], 0, { ...options, limit: 4 });
    expect(upcoming.map((alert) => [alert.eventTime, alert.alertTime, alert.lead])).toEqual([
      [7200, 7180, 20],
      [7200, 7190, 10],
      [7260, 7240, 20],
      [7260, 7250, 10],
    ]);
  });
});

describe('alert instance shape', () => {
  it('carries all fields needed by the UI and notification bridge', () => {
    const [alert]: AlertInstance[] = dueAlerts(rules, 340, options);
    expect(alert).toMatchObject({
      ruleId: 'builtin-power',
      title: '强化神符',
      kind: 'power',
      accent: 'violet',
      icon: 'sparkles',
      lead: 20,
      eventTime: 360,
      alertTime: 340,
      remaining: 20,
    });
    expect(alert.hint).toContain('河道');
    expect(alert.key).toBe('builtin-power:360:20');
    expect(DEFAULT_ALERT_SETTINGS.alertAtEvent).toBe(false);
  });
});

describe('schedule edge cases', () => {
  it('rejects non-finite/inverted windows and handles fractional or empty offsets', () => {
    expect(eventTimesBetween(rules[0], Number.NaN, 100)).toEqual([]);
    expect(eventTimesBetween(rules[0], 0, Number.POSITIVE_INFINITY)).toEqual([]);
    expect(eventTimesBetween(rules[0], 100, 50)).toEqual([]);
    expect(eventTimesBetween(rules[0], 0, -5)).toEqual([]);
    expect(
      eventTimesBetween(custom({ schedule: { start: 0, repeat: 0.5, offsets: [0] } }), 0, 10),
    ).toEqual([]);
    expect(
      eventTimesBetween(
        custom({ schedule: { start: -10, repeat: 60, offsets: [-5, 0, 0.9, 0] } }),
        0,
        130,
      ),
    ).toEqual([0, 60, 120]);
    expect(
      eventTimesBetween(custom({ schedule: { start: 5, repeat: 60, offsets: [] } }), 0, 10),
    ).toEqual([5]);
    expect(eventTimesBetween(custom({}), 0, 70)).toEqual([]);
  });

  it('filters invalid leads and uses the documented deterministic tie-breakers', () => {
    const leadTarget = custom({ schedule: { start: 75, repeat: 0, offsets: [0] } });
    expect(dueAlerts([leadTarget], 55, { leadTimes: [20], tolerance: 0 })).toHaveLength(1);
    expect(dueAlerts([leadTarget], 56, { leadTimes: [20], tolerance: 0 })).toEqual([]);
    expect(dueAlerts([leadTarget], 55, { leadTimes: [Number.NaN, -1] })).toEqual([]);

    const first = custom({
      id: 'custom-a',
      title: 'A',
      schedule: { start: 60, repeat: 0, offsets: [0] },
    });
    const second = custom({
      id: 'custom-b',
      title: 'B',
      schedule: { start: 60, repeat: 0, offsets: [0] },
    });
    expect(dueAlerts([second, first], 40, { leadTimes: [20] }).map((a) => a.ruleId)).toEqual([
      'custom-a',
      'custom-b',
    ]);
    expect(
      upcomingAlerts([second, first], 0, { leadTimes: [20], limit: 2 }).map((a) => a.ruleId),
    ).toEqual(['custom-a', 'custom-b']);
  });
});
