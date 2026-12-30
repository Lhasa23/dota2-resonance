import { describe, expect, it } from 'vitest';
import { getAlertChimePattern } from './audio';

describe('alert chime patterns', () => {
  it('uses the two-tone 叮咚 pattern for a 20 second alert', () => {
    const pattern = getAlertChimePattern(20);
    expect(pattern).toHaveLength(2);
    expect(pattern[0].offset).toBe(0);
    expect(pattern[1].offset).toBeGreaterThanOrEqual(pattern[0].duration);
    expect(pattern[0].frequency).not.toBe(pattern[1].frequency);
  });

  it('uses one 叮 note for a 10 second alert', () => {
    const pattern = getAlertChimePattern(10);
    expect(pattern).toHaveLength(1);
    expect(pattern[0].offset).toBe(0);
    expect(pattern[0].duration).toBeGreaterThan(0);
  });

  it('keeps the event-time fanfare distinct from both preparation cues', () => {
    expect(getAlertChimePattern(0)).toHaveLength(3);
  });
});
