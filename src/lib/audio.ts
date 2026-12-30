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

/**
 * Synthesized chimes: no audio files, no network.
 * `lead` is the nominal alert lead (20, 10 or 0). When several alerts arrive
 * together, pass the smallest lead so urgent cues never hide behind a lower one.
 */
export function playAlertChime(lead: number): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  const now = ctx.currentTime + 0.02;

  if (lead >= 20) {
    // Calm two-note "prepare" cue.
    tone(ctx, 659.25, now, 0.22, 0.15, 'triangle');
    tone(ctx, 987.77, now + 0.2, 0.35, 0.15, 'triangle');
    tone(ctx, 1975.53, now + 0.2, 0.28, 0.035, 'sine');
  } else if (lead > 0) {
    // More urgent three-note cue for 10 seconds.
    tone(ctx, 880, now, 0.13, 0.17, 'square');
    tone(ctx, 1174.66, now + 0.16, 0.13, 0.17, 'square');
    tone(ctx, 1567.98, now + 0.32, 0.28, 0.14, 'triangle');
  } else {
    // Event-time fanfare.
    tone(ctx, 523.25, now, 0.25, 0.16, 'triangle');
    tone(ctx, 783.99, now + 0.11, 0.25, 0.16, 'triangle');
    tone(ctx, 1046.5, now + 0.22, 0.42, 0.16, 'triangle');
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
