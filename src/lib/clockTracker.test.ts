import { describe, expect, it } from 'vitest';
import { ClockTracker } from './clockTracker';

/** Locks a tracker on an already-running clock by presenting a valid rising series. */
function lockAt(tracker: ClockTracker, seconds: number, startAt = 0) {
  tracker.push(seconds - 2, startAt, 100);
  tracker.push(seconds - 1, startAt + 600, 100);
  return tracker.push(seconds, startAt + 1250, 100);
}

describe('ClockTracker acquisition', () => {
  it('does not publish a clock until it has seen a stable rising series', () => {
    const tracker = new ClockTracker();
    expect(tracker.push(336, 0)).toMatchObject({
      accepted: false,
      seconds: null,
      previous: null,
      phase: 'acquiring',
      reason: 'acquiring',
    });
    expect(tracker.push(336, 600)).toMatchObject({
      accepted: false,
      seconds: null,
      phase: 'acquiring',
    });
    expect(tracker.push(337, 1250)).toMatchObject({
      accepted: true,
      seconds: 337,
      previous: null,
      phase: 'locked',
      reason: 'started',
      matchStarted: false,
    });
    expect(tracker.push(338, 1750)).toMatchObject({
      accepted: true,
      seconds: 338,
      previous: 337,
      phase: 'locked',
      reason: 'accepted',
    });
  });

  it('never locks on equal readings, even after the minimum time span', () => {
    const tracker = new ClockTracker();
    for (const [seconds, at] of [
      [336, 0],
      [336, 500],
      [336, 1300],
      [336, 3000],
    ] as const) {
      expect(tracker.push(seconds, at)).toMatchObject({
        accepted: false,
        phase: 'acquiring',
      });
    }
    // The paused clock must actually move before it can be trusted.
    expect(tracker.push(337, 3200)).toMatchObject({
      accepted: true,
      seconds: 337,
      phase: 'locked',
      matchStarted: false,
    });
  });

  it('restarts the candidate when an acquisition reading jumps implausibly', () => {
    const tracker = new ClockTracker();
    tracker.push(336, 0);
    expect(tracker.push(342, 400)).toMatchObject({
      accepted: false,
      seconds: null,
      phase: 'acquiring',
      reason: 'rejected',
      rejectReason: 'jump',
      jumpedBy: 6,
    });
    expect(tracker.push(343, 1000)).toMatchObject({
      accepted: false,
      phase: 'acquiring',
    });
    expect(tracker.push(344, 1700)).toMatchObject({
      accepted: true,
      seconds: 344,
      phase: 'locked',
      reason: 'started',
    });
  });
});

describe('ClockTracker pre-game countdown (I-01)', () => {
  it('treats a descending countdown as pregame and starts only after the horn', () => {
    const tracker = new ClockTracker();
    expect(tracker.push(90, 0)).toMatchObject({
      accepted: false,
      seconds: null,
      phase: 'acquiring',
    });
    expect(tracker.push(89, 500)).toMatchObject({
      accepted: false,
      seconds: null,
      previous: null,
      phase: 'pregame',
      reason: 'countdown',
      countdown: 89,
    });
    expect(tracker.push(88, 1500)).toMatchObject({
      accepted: false,
      seconds: null,
      phase: 'pregame',
      countdown: 88,
    });
    expect(tracker.push(0, 9000)).toMatchObject({
      accepted: false,
      seconds: null,
      phase: 'pregame',
      countdown: 0,
    });
    expect(tracker.push(0, 9600)).toMatchObject({
      accepted: false,
      seconds: null,
      phase: 'pregame',
      countdown: 0,
    });
    // Horn: count-up samples begin. Three stable rising samples are required.
    expect(tracker.push(1, 10_000)).toMatchObject({
      accepted: false,
      seconds: null,
      phase: 'acquiring',
    });
    expect(tracker.push(2, 10_500)).toMatchObject({
      accepted: false,
      seconds: null,
      phase: 'acquiring',
    });
    expect(tracker.push(3, 11_250)).toMatchObject({
      accepted: true,
      seconds: 3,
      previous: null,
      phase: 'locked',
      reason: 'started',
      matchStarted: true,
    });
  });

  it('does not lock on repeated equal countdown readings before a tick', () => {
    const tracker = new ClockTracker();
    expect(tracker.push(90, 0)).toMatchObject({ accepted: false, phase: 'acquiring' });
    expect(tracker.push(90, 500)).toMatchObject({ accepted: false, phase: 'acquiring' });
    expect(tracker.push(90, 1000)).toMatchObject({ accepted: false, phase: 'acquiring' });
    expect(tracker.push(90, 1300)).toMatchObject({ accepted: false, phase: 'acquiring' });
    expect(tracker.push(89, 1500)).toMatchObject({
      accepted: false,
      phase: 'pregame',
      reason: 'countdown',
      countdown: 89,
    });
  });

  it('recovers from a false countdown reading when a real low clock keeps rising', () => {
    const tracker = new ClockTracker();
    tracker.push(60, 0);
    tracker.push(59, 500); // Misread as a countdown.
    expect(tracker.push(60, 1500)).toMatchObject({
      accepted: false,
      phase: 'pregame',
      seconds: null,
    });
    // A second rise well above the horn window proves this is a running clock.
    expect(tracker.push(61, 2000)).toMatchObject({
      accepted: false,
      phase: 'acquiring',
      seconds: null,
    });
    expect(tracker.push(62, 2600)).toMatchObject({
      accepted: false,
      phase: 'acquiring',
    });
    expect(tracker.push(63, 3250)).toMatchObject({
      accepted: true,
      seconds: 63,
      phase: 'locked',
      reason: 'started',
      matchStarted: false,
    });
  });
});

describe('ClockTracker confidence and invalid input', () => {
  it('ignores low-confidence samples without changing state in any phase', () => {
    const tracker = new ClockTracker();
    expect(tracker.push(336, 0, 10)).toMatchObject({
      accepted: false,
      seconds: null,
      phase: 'idle',
      reason: 'ignored',
      rejectReason: 'low-confidence',
    });
    expect(lockAt(tracker, 336)).toMatchObject({ accepted: true, seconds: 336 });

    expect(tracker.push(337, 1750, 20)).toMatchObject({
      accepted: false,
      seconds: 336,
      previous: 336,
      phase: 'locked',
      reason: 'ignored',
      rejectReason: 'low-confidence',
    });
    expect(tracker.push(337, 1800, 80)).toMatchObject({
      accepted: true,
      seconds: 337,
      phase: 'locked',
    });
  });

  it('ignores invalid readings and leaves idle/acquisition state intact', () => {
    const tracker = new ClockTracker();
    expect(tracker.push(Number.NaN, 0)).toMatchObject({
      accepted: false,
      seconds: null,
      phase: 'idle',
      reason: 'rejected',
      rejectReason: 'invalid',
    });
    expect(tracker.push(-1, 50)).toMatchObject({
      accepted: false,
      phase: 'idle',
      rejectReason: 'invalid',
    });
    tracker.push(336, 100);
    tracker.push(337, 700);
    expect(tracker.push(Number.NaN, 800)).toMatchObject({
      phase: 'acquiring',
      accepted: false,
      rejectReason: 'invalid',
    });
    expect(tracker.push(338, 1350)).toMatchObject({
      accepted: true,
      phase: 'locked',
      seconds: 338,
    });
  });
});

describe('ClockTracker locked clock', () => {
  it('accepts normal forward ticks and pauses (equal readings)', () => {
    const tracker = new ClockTracker();
    lockAt(tracker, 336);
    expect(tracker.push(337, 1750)).toMatchObject({ accepted: true, seconds: 337 });
    expect(tracker.push(337, 2750)).toMatchObject({
      accepted: true,
      seconds: 337,
      reason: 'accepted',
    });
    expect(tracker.push(338, 3000)).toMatchObject({ accepted: true, seconds: 338 });
  });

  it('rejects backward readings and implausibly large forward jumps', () => {
    const tracker = new ClockTracker();
    lockAt(tracker, 336);
    expect(tracker.push(335, 1650)).toMatchObject({
      accepted: false,
      seconds: 336,
      previous: 336,
      phase: 'locked',
      reason: 'rejected',
      rejectReason: 'backward',
    });
    expect(tracker.push(347, 1750)).toMatchObject({
      accepted: false,
      seconds: 336,
      previous: 336,
      phase: 'locked',
      rejectReason: 'jump',
      jumpedBy: 11,
    });
    expect(tracker.push(347, 2150).accepted).toBe(false);
    // After enough real time has elapsed, a modest forward value is plausible.
    expect(tracker.push(340, 5250)).toMatchObject({ accepted: true, seconds: 340 });
  });

  it('rejects a forward reading that is stale against elapsed real time instead of poisoning the lock', () => {
    const tracker = new ClockTracker();
    lockAt(tracker, 104);
    const at = 1250 + 141_000;
    // At this point the game clock should be around 245s (4:05). "2 20" (140s)
    // is a score/timer fragment, not a valid clock.
    expect(tracker.push(140, at)).toMatchObject({
      accepted: false,
      seconds: 104,
      previous: 104,
      phase: 'locked',
      reason: 'rejected',
      rejectReason: 'stale',
    });
    expect(tracker.push(246, at + 1000)).toMatchObject({
      accepted: true,
      seconds: 246,
      phase: 'locked',
    });
  });

  it('accepts a repeated identical frozen reading as a game pause and then resumes', () => {
    const tracker = new ClockTracker();
    lockAt(tracker, 336);
    expect(tracker.push(336, 1250 + 30_000)).toMatchObject({
      accepted: false,
      rejectReason: 'stale',
    });
    expect(tracker.push(336, 1250 + 31_000)).toMatchObject({
      accepted: true,
      seconds: 336,
      phase: 'locked',
    });
    expect(tracker.push(337, 1250 + 32_000)).toMatchObject({
      accepted: true,
      seconds: 337,
    });
  });

  it('keeps rejecting a stale counter that changes instead of freezing', () => {
    const tracker = new ClockTracker();
    lockAt(tracker, 104);
    let at = 1250 + 141_000;
    expect(tracker.push(140, at).accepted).toBe(false);
    at += 1000;
    expect(tracker.push(141, at)).toMatchObject({
      accepted: false,
      rejectReason: 'stale',
    });
    at += 1000;
    expect(tracker.push(142, at)).toMatchObject({
      accepted: false,
      rejectReason: 'stale',
    });
    at += 1000;
    expect(tracker.push(248, at)).toMatchObject({
      accepted: true,
      seconds: 248,
    });
  });

  it('accepts a large catch-up after a long OCR or tab stall', () => {
    const tracker = new ClockTracker();
    lockAt(tracker, 100);
    expect(tracker.push(150, 51_250)).toMatchObject({ accepted: true, seconds: 150 });
  });

  it('accepts a small forward offset from a stale frame without locking out later correct readings', () => {
    const tracker = new ClockTracker();
    lockAt(tracker, 223);
    // 0.87s later a fresh frame reads 3:46 while the previous frame said 3:43.
    expect(tracker.push(226, 1250 + 870)).toMatchObject({
      accepted: true,
      seconds: 226,
      phase: 'locked',
    });
    // Once the slightly-ahead reading is accepted, normal readings continue.
    expect(tracker.push(231, 1250 + 4990)).toMatchObject({
      accepted: true,
      seconds: 231,
    });
    // A glued-score misread (e.g. 13:47 -> 347s or 25:05 -> 1505s) is still a jump.
    expect(tracker.push(347, 1250 + 5990)).toMatchObject({
      accepted: false,
      rejectReason: 'jump',
    });
  });

  it('enters pregame for a new countdown after a completed match, with two confirmations', () => {
    const tracker = new ClockTracker();
    lockAt(tracker, 600);
    const at = 1250;
    expect(tracker.push(90, at + 400)).toMatchObject({
      accepted: false,
      seconds: 600,
      previous: 600,
      phase: 'locked',
      reason: 'rejected',
      rejectReason: 'backward',
    });
    expect(tracker.push(89, at + 800)).toMatchObject({
      accepted: false,
      seconds: null,
      previous: 600,
      phase: 'pregame',
      reason: 'countdown',
      countdown: 89,
    });
    expect(tracker.push(0, at + 90_000)).toMatchObject({
      accepted: false,
      phase: 'pregame',
      countdown: 0,
    });
    expect(tracker.push(1, at + 90_400)).toMatchObject({
      accepted: false,
      phase: 'acquiring',
    });
    expect(tracker.push(2, at + 90_800)).toMatchObject({ accepted: false, phase: 'acquiring' });
    expect(tracker.push(3, at + 91_700)).toMatchObject({
      accepted: true,
      seconds: 3,
      previous: null,
      phase: 'locked',
      matchStarted: true,
    });
  });

  it('does not enter pregame on a single backward OCR sample', () => {
    const tracker = new ClockTracker();
    lockAt(tracker, 600);
    const at = 1250;
    expect(tracker.push(90, at + 400)).toMatchObject({
      phase: 'locked',
      rejectReason: 'backward',
    });
    expect(tracker.push(600, at + 800)).toMatchObject({
      accepted: true,
      phase: 'locked',
      seconds: 600,
    });
    expect(tracker.push(89, at + 1200)).toMatchObject({
      phase: 'locked',
      rejectReason: 'backward',
    });
  });
});

describe('ClockTracker reset', () => {
  it('clears state so a new session must reacquire and never publishes the old clock', () => {
    const tracker = new ClockTracker();
    lockAt(tracker, 336);
    tracker.reset();
    expect(tracker.seconds).toBeNull();
    expect(tracker.push(1800, 2000)).toMatchObject({
      accepted: false,
      phase: 'acquiring',
      seconds: null,
    });
  });

  it('can be seeded at an explicit locked clock for deterministic use', () => {
    const tracker = new ClockTracker();
    tracker.reset(500, 1000);
    expect(tracker.push(501, 1500)).toMatchObject({
      accepted: true,
      phase: 'locked',
      seconds: 501,
    });
  });
});

describe('ClockTracker across a long OCR gap around the horn', () => {
  it('still marks the next lock as a new match when countdown jumps straight to a post-horn clock', () => {
    const tracker = new ClockTracker();
    lockAt(tracker, 600);
    const at = 1250;

    expect(tracker.push(90, at + 400)).toMatchObject({
      phase: 'locked',
      rejectReason: 'backward',
    });
    expect(tracker.push(89, at + 800)).toMatchObject({
      phase: 'pregame',
      countdown: 89,
    });

    // OCR stalls through the horn. The next readable frame is already 0:12 in
    // the new match: it looks like an even lower countdown value at first.
    expect(tracker.push(12, at + 20_000)).toMatchObject({
      accepted: false,
      phase: 'pregame',
      countdown: 12,
    });
    expect(tracker.push(13, at + 20_400)).toMatchObject({
      accepted: false,
      phase: 'pregame',
    });
    // Two consecutive rises above the low-clock window trigger recovery.
    expect(tracker.push(14, at + 21_000)).toMatchObject({
      accepted: false,
      phase: 'acquiring',
    });
    expect(tracker.push(15, at + 21_700)).toMatchObject({
      accepted: false,
      phase: 'acquiring',
    });
    expect(tracker.push(16, at + 22_400)).toMatchObject({
      accepted: true,
      seconds: 16,
      phase: 'locked',
      matchStarted: true,
    });
  });
});
