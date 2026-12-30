export type ClockRejectReason = 'backward' | 'jump' | 'invalid';

export interface ClockPushResult {
  accepted: boolean;
  seconds: number | null;
  previous: number | null;
  reason: 'first' | 'accepted' | 'rejected' | 'ignored';
  rejectReason?: ClockRejectReason;
  jumpedBy?: number;
}

/**
 * Keeps a monotonic game clock from noisy OCR samples.
 *
 * The Dota clock never runs backwards, so stale or misread lower values are
 * discarded. A forward jump larger than real elapsed time + slack is also
 * discarded: it is almost always an OCR error, and the user can explicitly
 * resync when they genuinely switch matches.
 */
export class ClockTracker {
  private current: number | null = null;
  private lastAcceptedAt = 0;

  get seconds(): number | null {
    return this.current;
  }

  reset(seconds: number | null = null, at = 0): void {
    this.current =
      seconds !== null && Number.isFinite(seconds) && seconds >= 0
        ? Math.floor(seconds)
        : null;
    this.lastAcceptedAt = at;
  }

  /** Explicit override that may move the clock either direction. */
  rebase(seconds: number, at: number): number {
    const safe = Math.max(0, Math.floor(seconds));
    this.current = safe;
    this.lastAcceptedAt = at;
    return safe;
  }

  push(seconds: number, now: number, slackSeconds = 2.5): ClockPushResult {
    if (!Number.isFinite(seconds) || seconds < 0) {
      return {
        accepted: false,
        seconds: this.current,
        previous: this.current,
        reason: 'rejected',
        rejectReason: 'invalid',
      };
    }
    const next = Math.floor(seconds);
    if (this.current === null) {
      this.current = next;
      this.lastAcceptedAt = now;
      return {
        accepted: true,
        seconds: next,
        previous: null,
        reason: 'first',
      };
    }
    const previous = this.current;
    if (next < previous) {
      return {
        accepted: false,
        seconds: previous,
        previous,
        reason: 'rejected',
        rejectReason: 'backward',
      };
    }
    const elapsed = Math.max(0, (now - this.lastAcceptedAt) / 1000);
    const maxAdvance = elapsed + slackSeconds;
    if (next > previous + maxAdvance) {
      return {
        accepted: false,
        seconds: previous,
        previous,
        reason: 'rejected',
        rejectReason: 'jump',
        jumpedBy: next - previous,
      };
    }
    this.current = next;
    this.lastAcceptedAt = now;
    return {
      accepted: true,
      seconds: next,
      previous,
      reason: 'accepted',
    };
  }
}
