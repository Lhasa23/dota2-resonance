import { describe, expect, it } from 'vitest';
import type { AlertInstance, RuleKind } from '../types';
import { buildSpeechText } from './speech';

function makeAlert(
  kind: RuleKind,
  title: string,
  remaining: number,
  lead = remaining,
): AlertInstance {
  return {
    key: `${kind}-${title}-${remaining}`,
    ruleId: `rule-${kind}`,
    title,
    hint: '提示',
    kind,
    accent: 'cyan',
    icon: 'timer',
    eventTime: 1000,
    alertTime: 1000 - lead,
    lead,
    remaining,
  };
}

describe('buildSpeechText', () => {
  it('uses one time prefix and built-in short names for a same-time group', () => {
    const speech = buildSpeechText([
      makeAlert('power', '强化神符', 20),
      makeAlert('pull', '拉野控兵线', 20),
      makeAlert('stack', '野怪堆叠', 20),
    ]);
    expect(speech).toBe('20秒后，神符、拉野、堆野。');
  });

  it('maps all five built-in kinds to their spoken aliases', () => {
    const speech = buildSpeechText([
      makeAlert('stack', '野怪堆叠', 20),
      makeAlert('pull', '拉野控兵线', 20),
      makeAlert('power', '强化神符', 20),
      makeAlert('shrine', '智慧神龛', 20),
      makeAlert('lotus', '莲花池', 20),
    ]);
    expect(speech).toBe('20秒后，堆野、拉野、神符、神龛、莲花。');
  });

  it('orders mixed time groups by urgency instead of input order', () => {
    const speech = buildSpeechText([
      makeAlert('pull', '拉野控兵线', 20, 20),
      makeAlert('power', '强化神符', 10, 10),
    ]);
    expect(speech).toBe('10秒后，神符；20秒后，拉野。');
  });

  it('uses 现在 for event-time alerts and deduplicates labels in one group', () => {
    const speech = buildSpeechText([
      makeAlert('power', '强化神符', 0, 0),
      makeAlert('power', '强化神符', 0, 0),
      makeAlert('lotus', '莲花池', 0, 0),
    ]);
    expect(speech).toBe('现在，神符、莲花。');
  });

  it('keeps custom event titles and reports the actual remaining seconds', () => {
    expect(
      buildSpeechText([makeAlert('custom', '肉山', 18, 20), makeAlert('custom', '赏金符', 18, 20)]),
    ).toBe('18秒后，肉山、赏金符。');
  });

  it('caps speech at two time groups and six events per group', () => {
    const alerts = [
      ...Array.from({ length: 8 }, (_, index) => makeAlert('custom', `甲${index + 1}`, 0, 0)),
      ...Array.from({ length: 8 }, (_, index) => makeAlert('custom', `乙${index + 1}`, 10, 10)),
      makeAlert('custom', '丙1', 20, 20),
      makeAlert('custom', '丁1', 30, 30),
    ];
    expect(buildSpeechText(alerts)).toBe(
      '现在，甲1、甲2、甲3、甲4、甲5、甲6；10秒后，乙1、乙2、乙3、乙4、乙5、乙6。',
    );
  });

  it('returns an empty string when there is nothing to speak', () => {
    expect(buildSpeechText([])).toBe('');
  });
});
