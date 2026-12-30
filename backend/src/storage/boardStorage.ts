import fs from 'fs/promises';
import path from 'path';
import { randomUUID as uuidv4 } from 'crypto';
import type { Board, Round } from '../types.js';
import { normalizeContent } from '../shared/content.js';

const DATA_DIR = process.env.DATA_DIR ?? './data';
const BOARDS_DIR = path.join(DATA_DIR, 'boards');

async function ensureDir() {
  await fs.mkdir(BOARDS_DIR, { recursive: true });
}

async function writeBoard(board: Board) {
  const temporary = path.join(BOARDS_DIR, `.${board.id}.${uuidv4()}.tmp`);
  try {
    await fs.writeFile(temporary, JSON.stringify(board, null, 2), { mode: 0o600 });
    await fs.rename(temporary, path.join(BOARDS_DIR, `${board.id}.json`));
  } finally { await fs.unlink(temporary).catch(() => undefined); }
}

// Migrates a legacy single-round board (top-level categories/pointValues) into
// the rounds[] shape. Idempotent — a board that already has rounds passes through.
export function normalizeBoard(raw: any): Board {
  const rounds: Round[] = Array.isArray(raw.rounds) ? raw.rounds : [{
    id: `${raw.id ?? 'legacy'}-round`, name: 'Раунд', categories: raw.categories ?? [],
    pointValues: raw.pointValues ?? [200, 400, 600, 800, 1000],
  }];
  const { categories, pointValues, ...rest } = raw;
  return {
    ...rest, schemaVersion: 2,
    rounds: rounds.map(round => ({ ...round, categories: round.categories.map(category => ({
      ...category, questions: category.questions.map(question => ({
        id: question.id, value: question.value, isDailyDouble: question.isDailyDouble,
        ...(question.kind !== undefined ? { kind: question.kind } : {}),
        ...(question.geo !== undefined ? { geo: { target: { lat: question.geo?.target?.lat, lng: question.geo?.target?.lng } } } : {}),
        ...normalizeContent(question, question.id),
      })),
    })) })),
    finalJeopardy: raw.finalJeopardy ? {
      category: raw.finalJeopardy.category, timerSeconds: raw.finalJeopardy.timerSeconds,
      ...normalizeContent(raw.finalJeopardy, 'final'),
    } : undefined,
  } as Board;
}

export function isRoundComplete(board: Board, answeredQuestions: string[], roundIndex: number): boolean {
  const round = board.rounds[roundIndex];
  if (!round) return true;
  const answered = new Set(answeredQuestions);
  return round.categories.every(c => c.questions.every(q => answered.has(q.id)));
}

export async function listBoards(): Promise<{ id: string; name: string; roundCount: number; hasFinal: boolean; createdAt: string; updatedAt: string }[]> {
  await ensureDir();
  const files = await fs.readdir(BOARDS_DIR).catch(() => [] as string[]);
  const boards: { id: string; name: string; roundCount: number; hasFinal: boolean; createdAt: string; updatedAt: string }[] = [];
  for (const file of files.filter(f => f.endsWith('.json'))) {
    try {
      const raw = await fs.readFile(path.join(BOARDS_DIR, file), 'utf-8');
      const board = normalizeBoard(JSON.parse(raw));
      boards.push({
        id: board.id,
        name: board.name,
        roundCount: board.rounds.length,
        hasFinal: !!board.finalJeopardy,
        createdAt: board.createdAt,
        updatedAt: board.updatedAt,
      });
    } catch {}
  }
  return boards.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getBoard(id: string): Promise<Board | null> {
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) return null;
  await ensureDir();
  try {
    const raw = await fs.readFile(path.join(BOARDS_DIR, `${id}.json`), 'utf-8');
    return normalizeBoard(JSON.parse(raw));
  } catch {
    return null;
  }
}

export async function createBoard(data: Record<string, any>): Promise<Board> {
  await ensureDir();
  const now = new Date().toISOString();
  const normalized = normalizeBoard({ ...data, id: undefined });
  const board: Board = {
    schemaVersion: 2,
    id: uuidv4(),
    name: data.name ?? 'New Board',
    rounds: normalized.rounds?.length ? normalized.rounds : [{ id: uuidv4(), name: 'Jeopardy!', categories: [], pointValues: [200, 400, 600, 800, 1000] }],
    createdAt: now,
    updatedAt: now,
    finalJeopardy: normalized.finalJeopardy,
  };
  await writeBoard(board);
  return board;
}

export async function updateBoard(id: string, data: Partial<Board> & { categories?: any; pointValues?: any }): Promise<Board | null> {
  const existing = await getBoard(id);
  if (!existing) return null;
  const merged = normalizeBoard({ ...existing, ...data, id,
    ...(Array.isArray(data.categories) && !Array.isArray(data.rounds) ? { rounds: undefined } : {}),
  });
  const updated: Board = { ...merged, id, updatedAt: new Date().toISOString() };
  await writeBoard(updated);
  return updated;
}

export async function deleteBoard(id: string): Promise<boolean> {
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(id)) return false;
  try {
    await fs.unlink(path.join(BOARDS_DIR, `${id}.json`));
    return true;
  } catch {
    return false;
  }
}
