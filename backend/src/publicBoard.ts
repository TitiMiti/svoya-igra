import type { Board } from './types.js';

// Build by allowlist, so new author-only fields cannot accidentally become public.
export function publicBoard(board: Board): Board {
  return {
    schemaVersion: 2,
    id: board.id, name: board.name, createdAt: board.createdAt, updatedAt: board.updatedAt,
    rounds: board.rounds.map(round => ({
      id: round.id, name: round.name, pointValues: [...round.pointValues],
      categories: round.categories.map(category => ({
        id: category.id, name: category.name,
        questions: category.questions.map(question => ({
          id: question.id, value: question.value, content: [], answer: [], hints: [],
          ...(question.kind !== undefined ? { kind: question.kind } : {}),
        })),
      })),
    })),
    finalJeopardy: board.finalJeopardy ? { category: '', content: [], answer: [], hints: [] } : undefined,
  };
}