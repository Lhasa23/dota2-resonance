import type { AlertInstance, RuleKind } from '../types';

const BUILTIN_SPEECH_NAMES: Partial<Record<RuleKind, string>> = {
  stack: '堆野',
  pull: '拉野',
  power: '神符',
  shrine: '神龛',
  lotus: '莲花',
};

export const SPEECH_MAX_GROUPS = 2;
export const SPEECH_MAX_EVENTS_PER_GROUP = 6;

function speechLabel(alert: AlertInstance): string {
  const alias = alert.kind === 'custom' ? undefined : BUILTIN_SPEECH_NAMES[alert.kind];
  return (alias ?? alert.title).trim();
}

/**
 * Builds the short spoken summary for a batch of alerts. All alerts that share
 * the same remaining time use one time prefix; more urgent groups come first.
 * The cap keeps TTS short enough that the next reminder does not have to wait
 * for a long sentence. Detailed information stays in the visual channels.
 */
export function buildSpeechText(alerts: readonly AlertInstance[]): string {
  const groups = new Map<number, string[]>();
  for (const alert of alerts) {
    const remaining = Number.isFinite(alert.remaining)
      ? Math.max(0, Math.floor(alert.remaining))
      : 0;
    let labels = groups.get(remaining);
    if (!labels) {
      labels = [];
      groups.set(remaining, labels);
    }
    if (labels.length >= SPEECH_MAX_EVENTS_PER_GROUP) continue;
    const label = speechLabel(alert);
    if (!label || labels.includes(label)) continue;
    labels.push(label);
  }

  const parts = Array.from(groups.entries())
    .filter(([, labels]) => labels.length > 0)
    .sort(([firstRemaining], [secondRemaining]) => firstRemaining - secondRemaining)
    .slice(0, SPEECH_MAX_GROUPS)
    .map(([remaining, labels]) => {
      const prefix = remaining === 0 ? '现在' : `${remaining}秒后`;
      return `${prefix}，${labels.join('、')}`;
    });
  return parts.length > 0 ? `${parts.join('；')}。` : '';
}
