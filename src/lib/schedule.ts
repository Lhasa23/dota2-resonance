import { ALERT_TOLERANCE_SECONDS, LEAD_TIMES } from '../data/rules';
import type { AlertInstance, RuleKind, TimerRule } from '../types';

const MAX_GAME_SECONDS = 24 * 60 * 60;

const KIND_PRIORITY: Record<RuleKind, number> = {
  power: 6,
  shrine: 5,
  lotus: 4,
  stack: 3,
  pull: 2,
  custom: 1,
};

/**
 * All scheduled occurrence times in the inclusive [from, to] window.
 * A cycle n starts at `start + n * repeat`; offsets shift the event inside it.
 */
export function eventTimesBetween(rule: TimerRule, from: number, to: number): number[] {
  const { start, repeat, offsets } = rule.schedule;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return [];
  const rangeStart = Math.max(0, Math.floor(from));
  const rangeEnd = Math.min(MAX_GAME_SECONDS, Math.floor(to));
  if (rangeEnd < rangeStart) return [];

  if (repeat <= 0) {
    return start >= rangeStart && start <= rangeEnd ? [start] : [];
  }
  if (repeat < 1) return [];

  const cleanOffsets = Array.from(new Set(offsets.length > 0 ? offsets : [0]))
    .map((offset) => Math.max(0, Math.floor(offset)))
    .sort((a, b) => a - b);

  const times = new Set<number>();
  for (const offset of cleanOffsets) {
    const anchor = Math.max(0, start) + offset;
    const firstIndex = Math.max(0, Math.ceil((rangeStart - anchor) / repeat));
    for (let t = anchor + firstIndex * repeat; t <= rangeEnd; t += repeat) {
      if (t >= 0) times.add(t);
    }
  }
  return Array.from(times).sort((a, b) => a - b);
}

export interface AlertComputationOptions {
  alertAtEvent?: boolean;
  tolerance?: number;
  leadTimes?: readonly number[];
}

function effectiveLeads(options: AlertComputationOptions, rule?: TimerRule): number[] {
  const leads = new Set<number>(rule?.leadTimes ?? options.leadTimes ?? LEAD_TIMES);
  if (options.alertAtEvent) leads.add(0);
  return Array.from(leads)
    .filter((lead) => Number.isFinite(lead) && lead >= 0)
    .sort((a, b) => b - a);
}

function makeAlert(
  rule: TimerRule,
  eventTime: number,
  alertTime: number,
  lead: number,
  now: number,
): AlertInstance {
  return {
    key: `${rule.id}:${eventTime}:${lead}`,
    ruleId: rule.id,
    title: rule.alertTitle?.trim() || rule.title,
    hint: rule.hint,
    kind: rule.kind,
    accent: rule.accent,
    icon: rule.icon,
    eventTime,
    alertTime,
    lead,
    remaining: Math.max(0, eventTime - now),
  };
}

/**
 * Alerts that have become due at `now`.
 *
 * A reminder is due when `now` is inside [alertTime, alertTime + tolerance).
 * This absorbs OCR cadence / single skipped seconds while keeping each
 * configured lead in its own window. Built-in rules can override the default
 * 20s/10s pair (for example, the pull rule only uses a single 15s lead).
 */
export function dueAlerts(
  rules: TimerRule[],
  now: number,
  options: AlertComputationOptions = {},
): AlertInstance[] {
  if (!Number.isFinite(now) || now < 0) return [];
  const tolerance = Math.max(1, options.tolerance ?? ALERT_TOLERANCE_SECONDS);
  const alerts: AlertInstance[] = [];
  for (const rule of rules) {
    if (!rule.enabled) continue;
    const leads = effectiveLeads(options, rule);
    if (leads.length === 0) continue;
    const maxLead = leads[0];
    const from = Math.max(0, now - tolerance - maxLead);
    const events = eventTimesBetween(rule, from, now + maxLead);
    for (const eventTime of events) {
      for (const lead of leads) {
        const alertTime = eventTime - lead;
        if (alertTime < 0) continue;
        if (now >= alertTime && now < alertTime + tolerance) {
          alerts.push(makeAlert(rule, eventTime, alertTime, lead, now));
        }
      }
    }
  }
  return sortAlerts(alerts);
}

/** Future alerts strictly after `now`, sorted chronologically. */
export function upcomingAlerts(
  rules: TimerRule[],
  now: number | null,
  options: AlertComputationOptions & { limit?: number } = {},
): AlertInstance[] {
  if (now === null || !Number.isFinite(now)) return [];
  const limit = Math.max(0, Math.floor(options.limit ?? 8));
  if (limit === 0) return [];

  const alerts: AlertInstance[] = [];
  for (const rule of rules) {
    if (!rule.enabled) continue;
    const leads = effectiveLeads(options, rule);
    for (const lead of leads) {
      // Each (rule, lead) is its own sorted stream of future alerts. Take at
      // most `limit` entries from each stream so a single far-future or
      // high-frequency rule can fill the requested list without scanning a
      // global time window (and without ever treating 1h as a magic cutoff).
      let cursor = Math.max(0, now + lead + 1);
      for (let taken = 0; taken < limit; taken += 1) {
        const [eventTime] = eventTimesBetween(rule, cursor, MAX_GAME_SECONDS);
        if (eventTime === undefined) break;
        const alertTime = eventTime - lead;
        if (alertTime > now && alertTime >= 0) {
          alerts.push(makeAlert(rule, eventTime, alertTime, lead, now));
        }
        cursor = eventTime + 1;
      }
    }
  }
  alerts.sort((a, b) => {
    if (a.alertTime !== b.alertTime) return a.alertTime - b.alertTime;
    const priority = KIND_PRIORITY[b.kind] - KIND_PRIORITY[a.kind];
    if (priority !== 0) return priority;
    return a.key.localeCompare(b.key);
  });
  return alerts.slice(0, limit);
}

function sortAlerts(alerts: AlertInstance[]): AlertInstance[] {
  // Higher leads sort first for alerts due at the same instant; power rune and
  // shrine outrank routine jungle cues, matching how players triage calls.
  return [...alerts].sort((a, b) => {
    const byLead = b.lead - a.lead;
    if (byLead !== 0) return byLead;
    const byPriority = KIND_PRIORITY[b.kind] - KIND_PRIORITY[a.kind];
    if (byPriority !== 0) return byPriority;
    return a.key.localeCompare(b.key);
  });
}

/** Default game time at which the built-in demo starts (05:30). */
export const DEMO_START_SECONDS = 5 * 60 + 30;
