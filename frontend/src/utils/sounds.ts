import { DEFAULT_BUZZ_SOUND, isBuzzSoundId, type BuzzSoundId } from '@shared/buzzSounds';

// Every cue is one short noise burst or continuous frequency sweep. No music,
// note sequences, external samples, or delayed playback after audio unlock.
let ctx: AudioContext | null = null;
let output: GainNode | null = null;
let unlocked = false;

function readSetting(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

const storedVolume = readSetting('jeopardy:sound-volume');
let volume = storedVolume !== null && Number.isFinite(Number(storedVolume))
  ? Math.max(0, Math.min(1, Number(storedVolume))) : 0.6;
let muted = readSetting('jeopardy:sound-muted') === 'true';

export function getSoundSettings() { return { volume, muted }; }

export function setSoundSettings(settings: { volume?: number; muted?: boolean }) {
  if (settings.volume !== undefined && Number.isFinite(settings.volume)) volume = Math.max(0, Math.min(1, settings.volume));
  if (settings.muted !== undefined) muted = settings.muted;
  if (ctx && output) output.gain.setValueAtTime(muted ? 0 : volume, ctx.currentTime);
  try {
    localStorage.setItem('jeopardy:sound-volume', String(volume));
    localStorage.setItem('jeopardy:sound-muted', String(muted));
  } catch { /* Sound remains usable when browser storage is disabled. */ }
}

// Call directly from a click/tap. Socket events never resume suspended audio.
export async function unlockSounds(): Promise<boolean> {
  try {
    if (!ctx || ctx.state === 'closed') {
      ctx = new AudioContext();
      output = ctx.createGain();
      output.gain.value = muted ? 0 : volume;
      output.connect(ctx.destination);
    }
    await ctx.resume();
    unlocked = ctx.state === 'running';
    return unlocked;
  } catch {
    unlocked = false;
    return false;
  }
}

export function soundsReady(): boolean {
  return unlocked && ctx?.state === 'running';
}

function sweep(start: number, end: number, duration: number, type: OscillatorType, gain: number) {
  if (!ctx || !output || !soundsReady() || muted || volume === 0) return;
  const c = ctx;
  const oscillator = c.createOscillator();
  const envelope = c.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(start, c.currentTime);
  oscillator.frequency.exponentialRampToValueAtTime(end, c.currentTime + duration);
  envelope.gain.setValueAtTime(0, c.currentTime);
  envelope.gain.linearRampToValueAtTime(gain, c.currentTime + 0.004);
  envelope.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + duration);
  oscillator.connect(envelope);
  envelope.connect(output);
  oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  oscillator.start();
  oscillator.stop(c.currentTime + duration);
}

function noise(duration: number, frequency: number, gain: number, type: BiquadFilterType = 'bandpass') {
  if (!ctx || !output || !soundsReady() || muted || volume === 0) return;
  const c = ctx;
  const buffer = c.createBuffer(1, Math.ceil(c.sampleRate * duration), c.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  const source = c.createBufferSource();
  const filter = c.createBiquadFilter();
  const envelope = c.createGain();
  source.buffer = buffer;
  filter.type = type;
  filter.frequency.value = frequency;
  filter.Q.value = 0.7;
  envelope.gain.setValueAtTime(0, c.currentTime);
  envelope.gain.linearRampToValueAtTime(gain, c.currentTime + 0.003);
  envelope.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + duration);
  source.connect(filter);
  filter.connect(envelope);
  envelope.connect(output);
  source.onended = () => { source.disconnect(); filter.disconnect(); envelope.disconnect(); };
  source.start();
  source.stop(c.currentTime + duration);
}

export function playBuzzIn(soundId: BuzzSoundId = DEFAULT_BUZZ_SOUND) {
  // Defensive fallback also handles older servers without a preset payload.
  const preset = isBuzzSoundId(soundId) ? soundId : DEFAULT_BUZZ_SOUND;
  switch (preset) {
    case 'click': noise(0.055, 2400, 0.8, 'highpass'); break;
    case 'zap': sweep(750, 90, 0.2, 'sawtooth', 0.35); break;
    case 'pop': sweep(180, 45, 0.14, 'sine', 0.8); break;
    case 'static': noise(0.2, 1100, 0.8); break;
  }
}

export function playDailyDouble() { noise(0.25, 650, 0.5); }
export function playBuzzerReady() { noise(0.045, 1800, 0.3); }
export function playCorrect() { sweep(250, 950, 0.17, 'sine', 0.35); }
export function playWrong() { sweep(180, 55, 0.24, 'sawtooth', 0.3); }
export function playQuestionOpen() { noise(0.1, 1200, 0.2); }
export function playFinalJeopardy() { noise(0.3, 500, 0.5); }
export function playTick() { noise(0.025, 2800, 0.2, 'highpass'); }
export function playTimesUp() { sweep(140, 45, 0.3, 'sawtooth', 0.4); }
export function playReveal() { noise(0.09, 2000, 0.35); }
export function playWinnerFanfare() { noise(0.3, 1500, 0.5); }
// Preserve callers without adding a repeating musical/ambient background.
export function playThinkingPulse() {}
export function stopThinkingPulse() {}