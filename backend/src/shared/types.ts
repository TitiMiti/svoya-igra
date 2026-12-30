// Canonical shared type definitions for the Jeopardy game, used by both the
// backend (imports directly) and the frontend (imports via the @shared alias,
// see frontend/vite.config.ts and frontend/tsconfig.json).
//
// This file lives inside backend/src so the backend's existing tsc build
// config (rootDir: "src", outDir: "dist") requires no changes. Do not import
// anything backend-specific from here — it must stay safely importable from
// the frontend too.
import type { BuzzSoundId } from './buzzSounds.js';

export type ContentBlock =
  | { id: string; type: 'text'; text: string }
  | { id: string; type: 'image' | 'video' | 'audio' | 'youtube'; url: string; caption?: string };
export type Content = ContentBlock[];

export interface QuestionContent {
  content: Content;
  answer: Content;
  hints: Content[];
}

export interface Question extends QuestionContent {
  id: string;
  value: number;
  isDailyDouble?: boolean;
  kind?: 'standard' | 'geo';
  // Author-only. Public questions carry kind but never this target field.
  geo?: { target: GeoPoint };
}

export interface GeoPoint { lat: number; lng: number }
export interface GeoContestant {
  playerId: string;
  playerName: string;
  color: string;
  hasGuessed: boolean;
  withdrawn: boolean;
}
export interface GeoResult {
  playerId: string;
  point: GeoPoint | null;
  distanceMeters: number | null;
  winner: boolean;
  awardedPoints: number;
}
export interface GeoPublicState {
  questionId: string;
  stage: 'collecting' | 'revealed';
  contestants: GeoContestant[];
  target: GeoPoint | null;
  results: GeoResult[];
  winnerIds: string[];
  awardedValue: number;
  tieToleranceMeters: number;
}

export interface Category {
  id: string;
  name: string;
  questions: Question[];
}

export interface FinalJeopardyBoard extends QuestionContent {
  category: string;
  timerSeconds?: number;
}

export interface Round {
  id: string;
  name?: string;
  categories: Category[];
  pointValues: number[];
}
export interface Board {
  schemaVersion: 2;
  id: string;
  name: string;
  rounds: Round[];
  createdAt: string;
  updatedAt: string;
  finalJeopardy?: FinalJeopardyBoard;
}

export interface PlayerStats {
  correct: number;
  wrong: number;
  buzzes: number;
  earlyBuzzes: number;
}

export interface Player {
  id: string;
  name: string;
  score: number;
  color: string;
  buzzSoundId: BuzzSoundId;
  stats?: PlayerStats;
}

export type FinalStage = 'intro' | 'wagering' | 'clue' | 'answering' | 'locked' | 'reveal' | 'response' | 'final';
export type FinalRevealStep = 'name' | 'wager' | 'answer' | 'judged';

export interface FinalContestant {
  playerId: string;
  playerName: string;
  maxWager: number;
  hasWagered: boolean;
  hasAnswered: boolean;
  preScore: number;
}

export interface FinalRevealEntry {
  wager: number;
  answer: string;
  correct: boolean | null;
}

// Public Final Jeopardy state — broadcast to every client via game:state.
// Secrets (wagers/answers before reveal, timers) live server-side only, in finalJeopardy.ts.
export interface FinalPublicState {
  stage: FinalStage;
  category: string | null;
  content: Content;
  answer: Content;
  revealedHints: Content[];
  revealedHintCount: number;
  deadline: number | null;
  serverNow: number;
  contestants: FinalContestant[];
  revealIndex: number;
  revealStep: FinalRevealStep;
  currentReveal: { wager: number; answer: string } | null;
  revealed: Record<string, FinalRevealEntry>;
}

export interface DailyDoubleState {
  stage: 'picking' | 'wagering' | 'ready';
  playerId: string | null;
  maxWager: number;
  boardHighValue: number;
  wager: number | null;
  hasDevice: boolean;
  submittedByPlayer: boolean;
}

export interface BuzzEntry {
  playerId: string;
  playerName: string;
  reactionMs: number;
  attemptedAnswer: boolean;
}

// Sentinel value used in GameState.buzzLockouts to mark a player as
// permanently locked out of buzzing for the current question (as opposed to
// a timed lockout, which stores a future timestamp).
export const PERMANENT_LOCKOUT = Number.MAX_SAFE_INTEGER;

export interface GameState {
  boardId: string;
  roomCode: string;
  players: Player[];
  answeredQuestions: string[];
  activeQuestionId: string | null;
  // Only the visible question/answer and revealed hints belong in public state.
  activeQuestion: Question | null;
  revealedHintCount: number;
  revealedHints: Content[];
  buzzerState: 'idle' | 'open' | 'locked';
  buzzedPlayerId: string | null;
  buzzedPlayerName: string | null;
  buzzTimestamp: number | null;
  phase: 'lobby' | 'playing' | 'finished';
  dailyDoubleRevealed: boolean;  // false until host clicks "Reveal Question"
  responseVisible: boolean;       // true after host clicks "Show Answer"
  finalJeopardy: FinalPublicState | null;
  dailyDouble: DailyDoubleState | null;
  geo: GeoPublicState | null;
  lastCorrectPlayerId: string | null;
  buzzLockouts: Record<string, number>;
  buzzQueue: BuzzEntry[];
  settings: {
    lockoutMs: number;
    autoLockEnabled: boolean;
    autoLockTimeoutS: number;
  };
  currentRoundIndex: number;
}
