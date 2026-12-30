import type { AlertSettings, AccentKey, IconKey, TimerRule } from '../types';

export const RULES_PATCH = '7.42a';
export const LEAD_TIMES = [20, 10] as const;
export const ALERT_TOLERANCE_SECONDS = 4;

export const DEFAULT_ALERT_SETTINGS: AlertSettings = {
  sound: true,
  voice: true,
  notifications: true,
  alertAtEvent: false,
};

export const ACCENT_KEYS: AccentKey[] = [
  'cyan',
  'sky',
  'amber',
  'jade',
  'violet',
  'rose',
  'crimson',
  'gold',
];

export const CUSTOM_ICONS: IconKey[] = [
  'timer',
  'flag',
  'skull',
  'shield',
  'gem',
  'crown',
  'star',
  'sparkles',
];

export const ICON_LABELS: Record<IconKey, string> = {
  layers: '野区',
  route: '兵线',
  sparkles: '神符',
  landmark: '神龛',
  flower: '莲花',
  timer: '计时',
  flag: '标记',
  skull: '首领',
  shield: '防御',
  gem: '宝石',
  crown: '王冠',
  star: '星星',
};

export const ACCENT_LABELS: Record<AccentKey, string> = {
  amber: '琥珀',
  jade: '翡翠',
  violet: '星紫',
  gold: '鎏金',
  rose: '绯红',
  cyan: '青色',
  sky: '天蓝',
  crimson: '赤焰',
};

export const ACCENT_HEX: Record<AccentKey, string> = {
  amber: '#efb45f',
  jade: '#58c9a3',
  violet: '#a78bfa',
  gold: '#e8c36c',
  rose: '#e684ac',
  cyan: '#5ad4e6',
  sky: '#6cb6ff',
  crimson: '#e66767',
};

/**
 * Standard-mode rules verified against patch 7.42a (2026-12-29).
 * Weekly/dynamic objectives such as Roshan cannot be scheduled from the clock
 * alone and are intentionally left to custom one-shot timers.
 */
export const BUILTIN_RULES: TimerRule[] = [
  {
    id: 'builtin-stack',
    kind: 'stack',
    title: '野怪堆叠',
    hint: '准备拉野：xx:53–xx:55 开始，整点前把野怪拉出刷新范围。',
    detail:
      '标准模式中野怪营地在 1:00 首次刷新，之后每分钟整点刷新一次；刷新范围内有单位或守卫时不会生成。',
    cadence: '每分钟 · 1:00 起',
    enabled: true,
    schedule: { start: 60, repeat: 60, offsets: [0] },
    accent: 'amber',
    icon: 'layers',
    builtin: true,
  },
  {
    id: 'builtin-pull',
    kind: 'pull',
    title: '拉野控兵线',
    hint: '常规小野拉线：优先 xx:15，其次 xx:45；点位与时机以当前地图实测为准。',
    detail:
      '兵线每 30 秒生成。常见小野拉线时机为每分的 :15 或 :45；:15 更稳，因为野怪通常能在整点前清完并重新刷新。此处为通用提醒，不判断兵线位置。',
    cadence: '每分钟 · :15 / :45',
    enabled: true,
    schedule: { start: 0, repeat: 60, offsets: [15, 45] },
    accent: 'jade',
    icon: 'route',
    builtin: true,
  },
  {
    id: 'builtin-power',
    kind: 'power',
    title: '强化神符',
    hint: '神符将在河道两处随机一侧出现，提前布控视野并规划路线。',
    detail:
      '标准模式中 6:00 出现第一枚强化神符，之后每 2 分钟刷新一次，在河道上下两处之一生成。',
    cadence: '每 2 分钟 · 6:00 起',
    enabled: true,
    schedule: { start: 360, repeat: 120, offsets: [0] },
    accent: 'violet',
    icon: 'sparkles',
    builtin: true,
  },
  {
    id: 'builtin-shrine',
    kind: 'shrine',
    title: '智慧神龛',
    hint: '经验神龛即将充满：站在范围内占领 3 秒，注意敌方争夺。',
    detail:
      '7.38 起智慧神龛取代智慧神符。两座神龛在 7:00 首次充满，之后每 7 分钟充满一次；敌方英雄进入范围会让占领进度倒退。',
    cadence: '每 7 分钟 · 7:00 起',
    enabled: true,
    schedule: { start: 420, repeat: 420, offsets: [0] },
    accent: 'gold',
    icon: 'landmark',
    builtin: true,
  },
  {
    id: 'builtin-lotus',
    kind: 'lotus',
    title: '莲花池',
    hint: '莲花池将新增 1 朵莲花；每池最多储存 6 朵，别让池子一直满着。',
    detail:
      '两处莲花池在 3:00 首次生成 1 朵，之后每 3 分钟生成 1 朵，每池最多储存 6 朵；采集不会改变下一次整点生成节奏。',
    cadence: '每 3 分钟 · 3:00 起',
    enabled: true,
    schedule: { start: 180, repeat: 180, offsets: [0] },
    accent: 'rose',
    icon: 'flower',
    builtin: true,
  },
];

export const BUILTIN_IDS = new Set(BUILTIN_RULES.map((rule) => rule.id));

export function mergeBuiltinState(
  baseRules: TimerRule[],
  disabledBuiltinIds: Iterable<string>,
): TimerRule[] {
  const disabled = new Set(disabledBuiltinIds);
  return baseRules.map((rule) => ({ ...rule, enabled: !disabled.has(rule.id) }));
}

export function describeSchedule(rule: TimerRule): string {
  if (!rule.builtin) return rule.cadence;
  return rule.cadence;
}
