let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioContext) {
    try {
      audioContext = new Ctor();
    } catch {
      return null;
    }
  }
  return audioContext;
}

/** Call from a click / key gesture so later alerts are allowed to make sound. */
export function unlockAudio(): void {
  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined);
  }
}

function tone(
  ctx: AudioContext,
  frequency: number,
  startAt: number,
  duration: number,
  peakGain: number,
  type: OscillatorType,
): void {
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, startAt);
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(peakGain, startAt + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
  oscillator.connect(gain);
  gain.connect(ctx.destination);
  oscillator.start(startAt);
  oscillator.stop(startAt + duration + 0.03);
}

export interface ChimeNote {
  frequency: number;
  offset: number;
  duration: number;
  peakGain: number;
  type: OscillatorType;
}

/**
 * 20 seconds: two-note "叮咚" (high then low).
 * 10 seconds: one clear "叮".
 * Event time: the existing three-note fanfare.
 */
export function getAlertChimePattern(lead: number): ChimeNote[] {
  if (lead >= 20) {
    return [
      { frequency: 987.77, offset: 0, duration: 0.18, peakGain: 0.16, type: 'triangle' },
      { frequency: 659.25, offset: 0.18, duration: 0.34, peakGain: 0.16, type: 'triangle' },
    ];
  }
  if (lead > 0) {
    return [{ frequency: 1174.66, offset: 0, duration: 0.26, peakGain: 0.18, type: 'triangle' }];
  }
  return [
    { frequency: 523.25, offset: 0, duration: 0.25, peakGain: 0.16, type: 'triangle' },
    { frequency: 783.99, offset: 0.11, duration: 0.25, peakGain: 0.16, type: 'triangle' },
    { frequency: 1046.5, offset: 0.22, duration: 0.42, peakGain: 0.16, type: 'triangle' },
  ];
}

/**
 * Synthesized chimes: no audio files, no network.
 * `lead` is the nominal alert lead (for example 20, 15, 10 or 0). When several
 * alerts arrive together, pass the smallest lead so urgent cues never hide
 * behind a lower one.
 */
export function playAlertChime(lead: number): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  const now = ctx.currentTime + 0.02;
  for (const note of getAlertChimePattern(lead)) {
    tone(ctx, note.frequency, now + note.offset, note.duration, note.peakGain, note.type);
  }
}

export function speakAlert(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'zh-CN';
    utterance.rate = 1.08;
    utterance.pitch = 1;
    utterance.volume = 1;
    const voices = window.speechSynthesis.getVoices();
    const chineseVoice = voices.find((voice) => /^zh/i.test(voice.lang));
    if (chineseVoice) utterance.voice = chineseVoice;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Speech synthesis is an enhancement; chimes and visuals still work.
  }
}

export function stopSpeech(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // no-op
    }
  }
}
