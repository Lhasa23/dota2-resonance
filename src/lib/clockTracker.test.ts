import { describe, expect, it } from 'vitest';
import { ClockTracker } from './clockTracker';

describe('ClockTracker', () => {
  it('accepts the first reading and normal forward ticks', () => {
    const tracker = new ClockTracker();
    expect(tracker.push(336, 1000)).toMatchObject({ accepted: true, seconds: 336, reason: 'first' });
    expect(tracker.push(337, 1350)).toMatchObject({ accepted: true, seconds: 337 });
    expect(tracker.push(337, 1700)).toMatchObject({ accepted: true, seconds: 337 });
    expect(tracker.seconds).toBe(337);
  });

  it('rejects backward or stale OCR readings', () => {
    const tracker = new ClockTracker();
    tracker.push(336, 1000);
    const backward = tracker.push(335, 1400);
    expect(backward).toMatchObject({ accepted: false, reason: 'rejected', rejectReason: 'backward', seconds: 336 });
    expect(tracker.seconds).toBe(336);
  });

  it('rejects forward jumps that outpace real elapsed time', () => {
    const tracker = new ClockTracker();
    tracker.push(336, 1000);
    const jump = tracker.push(347, 1400);
    expect(jump).toMatchObject({ accepted: false, rejectReason: 'jump', jumpedBy: 11, seconds: 336 });
    // Repeated misreads are still rejected: only an explicit rebase can jump.
    expect(tracker.push(347, 1800).accepted).toBe(false);
    expect(tracker.push(347, 2200).accepted).toBe(false);
    // Once enough real time has elapsed, the same reading becomes plausible.
    expect(tracker.push(341, 4000)).toMatchObject({ accepted: true, seconds: 341 });
  });

  it('accepts a large catch-up after a long OCR or tab stall', () => {
    const tracker = new ClockTracker();
    tracker.push(100, 0);
    expect(tracker.push(150, 50_000)).toMatchObject({ accepted: true, seconds: 150 });
  });

  it('treats a paused game clock as valid and keeps the tracker anchored', () => {
    const tracker = new ClockTracker();
    tracker.push(400, 0);
    expect(tracker.push(400, 1000).accepted).toBe(true);
    expect(tracker.push(400, 3000).accepted).toBe(true);
    // The first tick after unpausing must still be within elapsed + slack.
    expect(tracker.push(401, 3500).accepted).toBe(true);
  });

  it('supports explicit rebase/reset for resync and new matches', () => {
    const tracker = new ClockTracker();
    tracker.push(336, 0);
    expect(tracker.rebase(1800, 500)).toBe(1800);
    expect(tracker.seconds).toBe(1800);
    tracker.reset();
    expect(tracker.seconds).toBeNull();
    expect(tracker.push(360, 600).reason).toBe('first');
  });

  it('rejects invalid readings', () => {
    const tracker = new ClockTracker();
    expect(tracker.push(Number.NaN, 0)).toMatchObject({ accepted: false, rejectReason: 'invalid' });
    expect(tracker.push(-1, 0)).toMatchObject({ accepted: false, rejectReason: 'invalid' });
    expect(tracker.seconds).toBeNull();
  });
});
