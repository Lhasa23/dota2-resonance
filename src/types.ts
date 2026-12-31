export type RuleKind = 'stack' | 'pull' | 'power' | 'shrine' | 'lotus' | 'custom';

export type AccentKey = 'amber' | 'jade' | 'violet' | 'gold' | 'rose' | 'cyan' | 'sky' | 'crimson';

export type IconKey =
  | 'layers'
  | 'route'
  | 'sparkles'
  | 'landmark'
  | 'flower'
  | 'timer'
  | 'flag'
  | 'skull'
  | 'shield'
  | 'gem'
  | 'crown'
  | 'star';

export interface RuleSchedule {
  /** First event cycle anchor, in game seconds. */
  start: number;
  /** Recurrence in seconds. Zero means a single event at `start`. */
  repeat: number;
  /** Offsets inside each cycle, in seconds. Sorted, deduplicated by the engine. */
  offsets: number[];
}

export interface TimerRule {
  id: string;
  kind: RuleKind;
  title: string;
  /** One-line actionable cue shown in alert details. */
  hint: string;
  detail: string;
  /** Human-readable schedule description for the rule card. */
  cadence: string;
  enabled: boolean;
  schedule: RuleSchedule;
  accent: AccentKey;
  icon: IconKey;
  builtin: boolean;
  /** Optional per-rule reminder leads; overrides the global default list. */
  leadTimes?: number[];
  /** Optional override for the single-line alert title. */
  alertTitle?: string;
}

export interface AlertInstance {
  /** Stable identity: rule + occurrence + lead. Used for deduplication. */
  key: string;
  ruleId: string;
  title: string;
  hint: string;
  kind: RuleKind;
  accent: AccentKey;
  icon: IconKey;
  eventTime: number;
  alertTime: number;
  /** Seconds before the event, or 0 for an "event happening now" alert. */
  lead: number;
  remaining: number;
}

export interface AlertSettings {
  sound: boolean;
  voice: boolean;
  /** Alert again when the event actually fires. Default off. */
  alertAtEvent: boolean;
}

export type SessionMode = 'capture' | 'demo' | 'manual';

export interface Roi {
  /** Fractions of the source video, 0..1. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ClockStatus {
  phase: 'idle' | 'loading' | 'searching' | 'acquiring' | 'pregame' | 'locked' | 'error';
  message: string;
  rawText?: string;
  confidence?: number;
  lastReadingAt?: number;
  /** Current countdown value while OCR sees the pre-game countdown. */
  countdown?: number;
  successfulReads: number;
  failedReads: number;
}

export const DEFAULT_ROI: Roi = { x: 0.455, y: 0, w: 0.09, h: 0.05 };

export const MIN_ROI_SIZE = 0.025;
