// Only these built-in, non-musical effects can be selected by a player.
export const BUZZ_SOUNDS = [
  { id: 'click', label: 'Щелчок' },
  { id: 'zap', label: 'Разряд' },
  { id: 'pop', label: 'Хлопок' },
  { id: 'static', label: 'Шорох' },
] as const;

export type BuzzSoundId = (typeof BUZZ_SOUNDS)[number]['id'];
export const DEFAULT_BUZZ_SOUND: BuzzSoundId = 'click';

export function isBuzzSoundId(value: unknown): value is BuzzSoundId {
  return typeof value === 'string' && BUZZ_SOUNDS.some(sound => sound.id === value);
}

export interface BuzzWinnerPayload {
  playerId: string;
  playerName: string;
  buzzSoundId: BuzzSoundId;
  timestamp: number;
}