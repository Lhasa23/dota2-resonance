export type ClockPhase = 'idle' | 'acquiring' | 'pregame' | 'locked';

export type ClockRejectReason = 'backward' | 'jump' | 'stale' | 'invalid' | 'low-confidence';

export type ClockPushReason =
  'acquiring' | 'countdown' | 'started' | 'accepted' | 'rejected' | 'ignored';

export interface ClockPushResult {
  /** True only when `seconds` should be published as the game clock. */
  accepted: boolean;
  /** Published clock value, or null while counting down / acquiring. */
  seconds: number | null;
  previous: number | null;
  phase: ClockPhase;
  reason: ClockPushReason;
  rejectReason?: ClockRejectReason;
  jumpedBy?: number;
  /** Current pre-game countdown reading while phase === 'pregame'. */
  countdown?: number;
  /**
   * True exactly once when a lock follows a real pre-game horn. Consumers use
   * this to clear already-fired reminder keys for the fresh match.
   */
  matchStarted?: boolean;
}

export const MIN_OCR_CONFIDENCE = 35;
/**
 * How far ahead of "last accepted value + real elapsed time" a reading may be.
 * Captured video frames can lag the game by a couple of seconds under load;
 * a perfectly valid reading a little ahead of a stale anchor must be accepted,
 * otherwise every later correct reading stays the same distance ahead and the
 * clock is locked out indefinitely. Real misreads (glued scores, 13:47, 25:05)
 * are far beyond this window and remain rejected as jumps.
 */
export const DEFAULT_CLOCK_SLACK_SECONDS = 3;
/**
 * Once locked, the game clock advances with real time. A reading that runs far
 * behind the elapsed-time expectation is a stale score/timer fragment, not the
 * game clock. A real game pause repeats the exact same frozen value, which is
 * confirmed separately so it can lag far behind real time safely.
 */
export const DEFAULT_CLOCK_STALE_SLACK_SECONDS = 3;
const PAUSE_CONFIRM_WINDOW_MS = 5000;

const ACQUIRE_MIN_SAMPLES = 3;
const ACQUIRE_MIN_SPAN_MS = 1200;
const ACQUIRE_SLACK_SECONDS = 1.5;

// Strategy time is at most ~90s today; allow headroom for custom modes.
const COUNTDOWN_MAX_SECONDS = 120;
const HORN_WINDOW_SECONDS = 5;
const HORN_MAX_FIRST_RISE = 10;
const PREGAME_RISE_RECOVERY_COUNT = 2;
const NEW_MATCH_MIN_PREVIOUS_SECONDS = 150;

interface TimedSample {
  seconds: number;
  at: number;
}

/**
 * Trust boundary for the noisy OCR game clock.
 *
 * The Dota HUD shows a descending pre-game countdown before the horn, then a
 * clock that only ever counts up. A naive monotonic tracker locks onto the
 * first countdown value and rejects every later (lower) reading, poisoning all
 * reminders for that match. This state machine therefore:
 *
 * - acquires only after a stable, actually rising series (never on equal
 *   countdown samples that happen to be polled several times before a tick);
 * - treats a descending series as pre-game countdown and publishes nothing;
 * - locks the scheduler only after the horn when near-zero readings start rising;
 * - filters low-confidence readings and restarting candidate series;
 * - keeps the normal monotonic / jump guards once a real clock is locked.
 */
export class ClockTracker {
  private phase: ClockPhase = 'idle';
  private current: number | null = null;
  private lastAcceptedAt = 0;
  private lastSample: TimedSample | null = null;
  private acquireSamples: TimedSample[] = [];
  private acquireSawIncrease = false;
  private pregameRiseSamples: TimedSample[] = [];
  private pregameCandidate: TimedSample | null = null;
  private frozenCandidate: TimedSample | null = null;
  private matchStartPending = false;

  get seconds(): number | null {
    return this.current;
  }

  reset(seconds: number | null = null, at = 0): void {
    const seeded =
      seconds !== null && Number.isFinite(seconds) && seconds >= 0 ? Math.floor(seconds) : null;
    this.phase = seeded === null ? 'idle' : 'locked';
    this.current = seeded;
    this.lastAcceptedAt = at;
    this.lastSample = seeded === null ? null : { seconds: seeded, at };
    this.acquireSamples = [];
    this.acquireSawIncrease = false;
    this.pregameRiseSamples = [];
    this.pregameCandidate = null;
    this.frozenCandidate = null;
    this.matchStartPending = false;
  }

  push(
    seconds: number,
    now: number,
    confidence = 100,
    slackSeconds = DEFAULT_CLOCK_SLACK_SECONDS,
  ): ClockPushResult {
    const published = this.phase === 'locked' ? this.current : null;
    if (!Number.isFinite(seconds) || seconds < 0) {
      return {
        accepted: false,
        seconds: published,
        previous: this.current,
        phase: this.phase,
        reason: 'rejected',
        rejectReason: 'invalid',
      };
    }
    if (!Number.isFinite(confidence) || confidence < MIN_OCR_CONFIDENCE) {
      return {
        accepted: false,
        seconds: published,
        previous: this.current,
        phase: this.phase,
        reason: 'ignored',
        rejectReason: 'low-confidence',
      };
    }

    const next = Math.floor(seconds);
    switch (this.phase) {
      case 'idle':
        this.beginAcquire(next, now);
        return {
          accepted: false,
          seconds: null,
          previous: null,
          phase: 'acquiring',
          reason: 'acquiring',
        };
      case 'acquiring':
        return this.pushAcquiring(next, now);
      case 'pregame':
        return this.pushPregame(next, now);
      case 'locked':
        return this.pushLocked(next, now, slackSeconds);
    }
  }

  private beginAcquire(seconds: number, at: number): void {
    this.phase = 'acquiring';
    this.current = null;
    this.lastSample = { seconds, at };
    this.acquireSamples = [{ seconds, at }];
    this.acquireSawIncrease = false;
    this.pregameRiseSamples = [];
    this.pregameCandidate = null;
    this.frozenCandidate = null;
  }

  private enterPregame(seconds: number, at: number, previous: number | null): ClockPushResult {
    this.phase = 'pregame';
    this.current = null;
    this.lastSample = { seconds, at };
    this.acquireSamples = [];
    this.acquireSawIncrease = false;
    this.pregameRiseSamples = [];
    this.pregameCandidate = null;
    this.frozenCandidate = null;
    // A confirmed countdown entered from an already-locked clock is a fresh
    // match. Keep that pending even if OCR misses the near-zero horn window.
    if (previous !== null) this.matchStartPending = true;
    return {
      accepted: false,
      seconds: null,
      previous,
      phase: 'pregame',
      reason: 'countdown',
      countdown: seconds,
    };
  }

  private pushAcquiring(next: number, now: number): ClockPushResult {
    const last = this.lastSample;
    if (!last) {
      this.beginAcquire(next, now);
      return {
        accepted: false,
        seconds: null,
        previous: null,
        phase: 'acquiring',
        reason: 'acquiring',
      };
    }

    if (next < last.seconds) {
      if (last.seconds <= COUNTDOWN_MAX_SECONDS) {
        return this.enterPregame(next, now, null);
      }
      // Mid-game OCR noise: drop the old series and start a fresh candidate.
      this.beginAcquire(next, now);
      return {
        accepted: false,
        seconds: null,
        previous: null,
        phase: 'acquiring',
        reason: 'rejected',
        rejectReason: 'backward',
      };
    }

    const elapsed = Math.max(0, (now - last.at) / 1000);
    if (next > last.seconds + elapsed + ACQUIRE_SLACK_SECONDS) {
      const jumpedBy = next - last.seconds;
      this.beginAcquire(next, now);
      return {
        accepted: false,
        seconds: null,
        previous: null,
        phase: 'acquiring',
        reason: 'rejected',
        rejectReason: 'jump',
        jumpedBy,
      };
    }

    if (next > last.seconds) this.acquireSawIncrease = true;
    this.acquireSamples.push({ seconds: next, at: now });
    this.lastSample = { seconds: next, at: now };

    const first = this.acquireSamples[0];
    const span = now - first.at;
    if (
      this.acquireSamples.length >= ACQUIRE_MIN_SAMPLES &&
      span >= ACQUIRE_MIN_SPAN_MS &&
      this.acquireSawIncrease
    ) {
      const matchStarted = this.matchStartPending;
      this.phase = 'locked';
      this.current = next;
      this.lastAcceptedAt = now;
      this.matchStartPending = false;
      this.pregameRiseSamples = [];
      return {
        accepted: true,
        seconds: next,
        previous: null,
        phase: 'locked',
        reason: 'started',
        matchStarted,
      };
    }
    return {
      accepted: false,
      seconds: null,
      previous: null,
      phase: 'acquiring',
      reason: 'acquiring',
    };
  }

  private pushPregame(next: number, now: number): ClockPushResult {
    const last = this.lastSample;
    if (!last) {
      this.beginAcquire(next, now);
      return {
        accepted: false,
        seconds: null,
        previous: null,
        phase: 'acquiring',
        reason: 'acquiring',
      };
    }

    if (next <= last.seconds) {
      this.lastSample = { seconds: next, at: now };
      this.pregameRiseSamples = [];
      return {
        accepted: false,
        seconds: null,
        previous: null,
        phase: 'pregame',
        reason: 'countdown',
        countdown: next,
      };
    }

    // A rise next to zero is the real horn. Preserve the pending reset flag so
    // the first locked value after acquisition clears the previous match's keys.
    if (last.seconds <= HORN_WINDOW_SECONDS && next <= HORN_MAX_FIRST_RISE) {
      this.matchStartPending = true;
      this.pregameRiseSamples = [];
      this.beginAcquire(next, now);
      return {
        accepted: false,
        seconds: null,
        previous: null,
        phase: 'acquiring',
        reason: 'acquiring',
      };
    }

    // Defensive recovery: a low clock that was misclassified as pregame but
    // keeps rising well above zero must not stay stuck in countdown forever.
    const previousRise = this.pregameRiseSamples[this.pregameRiseSamples.length - 1];
    if (previousRise && next >= previousRise.seconds) {
      this.pregameRiseSamples.push({ seconds: next, at: now });
    } else {
      this.pregameRiseSamples = [{ seconds: next, at: now }];
    }
    if (this.pregameRiseSamples.length >= PREGAME_RISE_RECOVERY_COUNT) {
      this.pregameRiseSamples = [];
      this.beginAcquire(next, now);
      return {
        accepted: false,
        seconds: null,
        previous: null,
        phase: 'acquiring',
        reason: 'acquiring',
      };
    }
    return {
      accepted: false,
      seconds: null,
      previous: null,
      phase: 'pregame',
      reason: 'ignored',
    };
  }

  private pushLocked(next: number, now: number, slackSeconds: number): ClockPushResult {
    const previous = this.current;
    if (previous === null) {
      this.beginAcquire(next, now);
      return {
        accepted: false,
        seconds: null,
        previous: null,
        phase: 'acquiring',
        reason: 'acquiring',
      };
    }

    if (next < previous) {
      this.frozenCandidate = null;
      if (previous >= NEW_MATCH_MIN_PREVIOUS_SECONDS && next <= COUNTDOWN_MAX_SECONDS) {
        const candidate = this.pregameCandidate;
        const confirmed =
          candidate !== null && now - candidate.at <= 3000 && next <= candidate.seconds + 1;
        if (confirmed) {
          return this.enterPregame(next, now, previous);
        }
        this.pregameCandidate = { seconds: next, at: now };
      } else {
        this.pregameCandidate = null;
      }
      return {
        accepted: false,
        seconds: previous,
        previous,
        phase: 'locked',
        reason: 'rejected',
        rejectReason: 'backward',
      };
    }

    this.pregameCandidate = null;
    const elapsed = Math.max(0, (now - this.lastAcceptedAt) / 1000);
    if (next > previous + elapsed + slackSeconds) {
      this.frozenCandidate = null;
      return {
        accepted: false,
        seconds: previous,
        previous,
        phase: 'locked',
        reason: 'rejected',
        rejectReason: 'jump',
        jumpedBy: next - previous,
      };
    }

    if (next < previous + elapsed - DEFAULT_CLOCK_STALE_SLACK_SECONDS) {
      const candidate = this.frozenCandidate;
      const frozen =
        candidate !== null &&
        now - candidate.at <= PAUSE_CONFIRM_WINDOW_MS &&
        next === candidate.seconds;
      if (frozen) {
        // Repeated identical readings far behind real time mean the game is
        // paused. Re-anchor to the frozen value so the clock resumes cleanly.
        this.frozenCandidate = null;
        this.current = next;
        this.lastAcceptedAt = now;
        this.lastSample = { seconds: next, at: now };
        return {
          accepted: true,
          seconds: next,
          previous,
          phase: 'locked',
          reason: 'accepted',
          matchStarted: false,
        };
      }
      this.frozenCandidate = { seconds: next, at: now };
      return {
        accepted: false,
        seconds: previous,
        previous,
        phase: 'locked',
        reason: 'rejected',
        rejectReason: 'stale',
      };
    }

    this.frozenCandidate = null;
    this.current = next;
    this.lastAcceptedAt = now;
    this.lastSample = { seconds: next, at: now };
    return {
      accepted: true,
      seconds: next,
      previous,
      phase: 'locked',
      reason: 'accepted',
      matchStarted: false,
    };
  }
}
