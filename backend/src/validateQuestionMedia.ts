import { LIMITS } from './shared/limits.js';

// Validate additions on both new round-based boards and legacy single-round imports.
export function validateQuestionMedia(data: unknown): string | null {
  if (!data || typeof data !== 'object') return 'Invalid board';
  const raw = data as Record<string, any>;
  const rounds = raw.rounds ?? (raw.categories ? [{ categories: raw.categories }] : []);
  if (!Array.isArray(rounds)) return 'Invalid rounds';
  for (const round of rounds) {
    if (!Array.isArray(round?.categories)) return 'Invalid categories';
    for (const category of round.categories) {
      if (!Array.isArray(category?.questions)) return 'Invalid questions';
      for (const question of category.questions) {
        const error = validateQuestion(question, true);
        if (error) return error;
      }
    }
  }
  return raw.finalJeopardy ? validateQuestion(raw.finalJeopardy, false) : null;
}

function validateQuestion(question: any, allowHints: boolean): string | null {
  if (!question || typeof question !== 'object') return 'Invalid question';
  if (question.mediaType !== undefined && !['image', 'video', 'youtube', 'audio'].includes(question.mediaType)) return 'Unsupported media type';
  if (question.mediaUrl !== undefined && typeof question.mediaUrl !== 'string') return 'Invalid media URL';
  if (allowHints && question.hints !== undefined) {
    if (!Array.isArray(question.hints) || question.hints.length > LIMITS.HINT_COUNT_MAX ||
      question.hints.some((hint: unknown) => typeof hint !== 'string' || !hint.trim() || hint.length > LIMITS.HINT_LENGTH_MAX)) {
      return `Hints must contain up to ${LIMITS.HINT_COUNT_MAX} non-empty texts of up to ${LIMITS.HINT_LENGTH_MAX} characters`;
    }
  }
  return null;
}