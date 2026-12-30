/** Format seconds as an unbounded MM:SS game clock (e.g. 65:09). */
export function formatGameClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/** Compact countdown label, e.g. 1:05 or 00:09. Always MM:SS. */
export function formatCountdown(totalSeconds: number): string {
  return formatGameClock(totalSeconds);
}

/** Duration used by the custom-event form, e.g. 07:00 or 1:30:00. */
export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

export interface ParsedClock {
  seconds: number;
  /** True when the clock was matched through an explicit separator. */
  explicitSeparator: boolean;
}

export interface ParseClockOptions {
  /**
   * Accept two space-separated digit groups such as "05 36" without a colon.
   * Manual input keeps this enabled. OCR disables it because HUD scores and
   * other timers can produce the same shape (e.g. "2 20").
   */
  allowSpacedGroups?: boolean;
}

/**
 * Parse a flexible clock string and report whether an explicit separator was
 * present. Explicit forms are much less ambiguous on a busy game HUD; the
 * caller can trust them even when Tesseract's confidence is unreliable.
 */
export function parseClockCandidate(
  input: string,
  options: ParseClockOptions = {},
): ParsedClock | null {
  if (!input) return null;
  const text = input
    .replace(/[：﹕]/g, ':')
    .replace(/[。·•]/g, '.')
    .replace(/[Oo]/g, '0')
    .replace(/[Il]/g, '1')
    .replace(/\|/g, ':')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;

  // Prefer a digit-bounded token containing separators. Spaces around separators
  // are tolerated, but score digits before/after the clock stay separated, so
  // "12 05:36 7" reads as 05:36 rather than being glued into "1205:36".
  const separated = text.match(/(?<!\d)(\d{1,3})\s*[:;.-]\s*(\d{2})(?:\s*[:;.-]\s*(\d{2}))?(?!\d)/);
  if (separated) {
    if (separated[3] !== undefined) {
      const hours = Number(separated[1]);
      const minutes = Number(separated[2]);
      const seconds = Number(separated[3]);
      if (minutes > 59 || seconds > 59 || hours > 24) return null;
      return { seconds: hours * 3600 + minutes * 60 + seconds, explicitSeparator: true };
    }
    const minutes = Number(separated[1]);
    const seconds = Number(separated[2]);
    if (seconds > 59 || minutes > 24 * 60) return null;
    return { seconds: minutes * 60 + seconds, explicitSeparator: true };
  }

  // If the colon was lost, only trust a single compact 3–4 digit clock or
  // (for manual input) exactly two digit groups such as "05 36". Multi-group
  // OCR fragments like "17 0 0" (scores plus clock) or "0 5 0 3" are too
  // ambiguous. OCR disables the spaced-group form entirely.
  const compact = text.replace(/ /g, '');
  const compactShape =
    /^\d{3,4}$/.test(text) || ((options.allowSpacedGroups ?? true) && /^\d{1,3} \d{2}$/.test(text));
  if (compactShape && /^\d{3,4}$/.test(compact)) {
    const seconds = Number(compact.slice(-2));
    const minutes = Number(compact.slice(0, -2));
    if (seconds > 59) return null;
    return { seconds: minutes * 60 + seconds, explicitSeparator: false };
  }
  return null;
}

/**
 * Parse a flexible clock string. Accepts:
 *   "05:36", "5.36", "05 36", "1:05:36", "0536", "536", "05：36"
 * Falls back to null when the result is not a valid clock.
 */
export function parseClockText(input: string): number | null {
  return parseClockCandidate(input)?.seconds ?? null;
}

/** Parse user-entered durations for the custom-event form. */
export function parseDurationInput(input: string): number | null {
  const normalized = input.trim().replace(/[：]/g, ':');
  if (!normalized) return null;
  if (/^\d+$/.test(normalized)) {
    // A bare number is interpreted as minutes, matching the form hint.
    return Number(normalized) * 60;
  }
  if (/^\d{1,3}:\d{2}$/.test(normalized)) {
    const [minutes, seconds] = normalized.split(':').map(Number);
    if (seconds > 59) return null;
    return minutes * 60 + seconds;
  }
  if (/^\d{1,3}:\d{2}:\d{2}$/.test(normalized)) {
    const [hours, minutes, seconds] = normalized.split(':').map(Number);
    if (minutes > 59 || seconds > 59) return null;
    return hours * 3600 + minutes * 60 + seconds;
  }
  return null;
}

export function gamePhaseLabel(totalSeconds: number): string {
  const minutes = totalSeconds / 60;
  if (minutes < 10) return '对线期';
  if (minutes < 20) return '游走期';
  if (minutes < 35) return '中期';
  return '后期';
}
