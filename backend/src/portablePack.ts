import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { TextDecoder } from 'node:util';
import type { Board, ContentBlock, QuestionContent } from './types.js';
import { normalizeBoard, createBoard } from './storage/boardStorage.js';
import { validateQuestionMedia } from './validateQuestionMedia.js';
import { PackError, isPortableMediaPath, readArchive, writeArchive } from './portableArchive.js';
import { inspectMedia } from './portableMedia.js';
import { PACK_ZIP_LIMITS as L } from './shared/portablePack.js';

const DATA_DIR = process.env.DATA_DIR ?? './data';
const MEDIA_DIR = path.join(DATA_DIR, 'media');
export const PACK_STAGING_DIR = path.join(DATA_DIR, '.pack-staging');

async function stagingDirectory(): Promise<string> {
  await fs.mkdir(PACK_STAGING_DIR, { recursive: true, mode: 0o700 });
  return fs.mkdtemp(path.join(PACK_STAGING_DIR, 'pack-'));
}

export function mediaBlocks(board: Board): Exclude<ContentBlock, { type: 'text' }>[] {
  const containers: QuestionContent[] = board.rounds.flatMap(round => round.categories.flatMap(category => category.questions));
  if (board.finalJeopardy) containers.push(board.finalJeopardy);
  return containers.flatMap(container => [container.content, container.answer, ...container.hints].flat())
    .filter((block): block is Exclude<ContentBlock, { type: 'text' }> => block.type !== 'text');
}

function normalizePack(raw: any): Board {
  const error = validateQuestionMedia(raw, { portable: true });
  if (error) throw new PackError(`Некорректный game.json: ${error}`);
  if (!raw || typeof raw.name !== 'string' || (!Array.isArray(raw.rounds) && !Array.isArray(raw.categories))) {
    throw new PackError('В game.json нужны название name и раунды rounds (или темы categories старого формата).');
  }
  if (raw.schemaVersion !== undefined && ![1, 2].includes(raw.schemaVersion)) throw new PackError('Эта версия game.json не поддерживается.');
  let board: Board;
  try { board = normalizeBoard(raw); } catch { throw new PackError('Некорректная структура раундов или вопросов в game.json.'); }
  if (!board.rounds.length || board.rounds.length > 20) throw new PackError('В game.json должно быть от 1 до 20 раундов.');
  const roundIds = new Set<string>();
  const questionIds = new Set<string>();
  let questions = 0;
  const checkId = (id: unknown, ids: Set<string>) => {
    if (typeof id !== 'string' || !id || id.length > 100 || ids.has(id)) throw new PackError('У раундов, тем и вопросов в game.json должны быть уникальные непустые id.');
    ids.add(id);
  };
  for (const round of board.rounds) {
    checkId(round.id, roundIds);
    if (round.name !== undefined && typeof round.name !== 'string') throw new PackError('Название раунда name должно быть строкой.');
    if (!Array.isArray(round.pointValues) || !round.pointValues.length || round.pointValues.length > 100 ||
        round.pointValues.some(value => !Number.isSafeInteger(value) || value <= 0) || new Set(round.pointValues).size !== round.pointValues.length) {
      throw new PackError('В pointValues нужны разные положительные целые цены вопросов.');
    }
    if (round.categories.length > 50) throw new PackError('В одном раунде допускается до 50 тем.');
    const categoryIds = new Set<string>();
    for (const category of round.categories) {
      checkId(category.id, categoryIds);
      if (typeof category.name !== 'string') throw new PackError('У каждой темы в game.json нужно строковое название name.');
      const values = new Set<number>();
      for (const question of category.questions) {
        checkId(question.id, questionIds); questions++;
        if (question.isDailyDouble !== undefined && typeof question.isDailyDouble !== 'boolean') throw new PackError('isDailyDouble должно быть true или false.');
        if (!round.pointValues.includes(question.value) || values.has(question.value)) throw new PackError('Цена вопроса value должна встречаться в pointValues и не повторяться внутри темы.');
        values.add(question.value);
      }
    }
  }
  if (questions > 5000) throw new PackError('В пакете допускается до 5000 вопросов.');
  if (board.finalJeopardy && (typeof board.finalJeopardy.category !== 'string' ||
      (board.finalJeopardy.timerSeconds !== undefined && (!Number.isSafeInteger(board.finalJeopardy.timerSeconds) || board.finalJeopardy.timerSeconds < 1 || board.finalJeopardy.timerSeconds > 3600)))) {
    throw new PackError('Проверьте тему финала category и timerSeconds (1–3600 секунд).');
  }
  return board;
}

export async function importPortablePack(archive: string): Promise<Board> {
  const staging = await stagingDirectory();
  const installed: string[] = [];
  try {
    const files = await readArchive(archive, staging);
    let raw;
    try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await fs.readFile(files.get('game.json')!.path)).replace(/^\uFEFF/, '')); }
    catch { throw new PackError('game.json должен содержать корректный JSON в UTF-8.'); }
    const board = normalizePack(raw);
    const references = new Map<string, ReturnType<typeof mediaBlocks>>();
    for (const block of mediaBlocks(board)) {
      if (!block.url || /^https?:\/\//i.test(block.url)) continue;
      if (block.type === 'youtube' || !isPortableMediaPath(block.url)) {
        throw new PackError('В ZIP укажите относительный путь media/имя-файла или полную HTTP(S)-ссылку.');
      }
      const name = block.url.normalize('NFC');
      if (!files.has(name)) throw new PackError(`В ZIP нет файла ${name}, указанного в game.json.`);
      references.set(name, [...(references.get(name) ?? []), block]);
    }
    const prepared: { source: string; filename: string }[] = [];
    for (const [name, file] of files) {
      if (name === 'game.json') continue;
      const media = await inspectMedia(file.path, name);
      const blocks = references.get(name);
      if (!blocks) continue; // Valid but unused media never becomes an orphan upload.
      if (blocks.some(block => block.type !== media.kind)) throw new PackError(`Тип блока в game.json не соответствует файлу ${name}.`);
      const filename = `${randomUUID()}${media.extension}`;
      blocks.forEach(block => { block.url = `/media/${filename}`; });
      prepared.push({ source: file.path, filename });
    }
    const validation = validateQuestionMedia(board);
    if (validation) throw new PackError(`Некорректный game.json: ${validation}`);
    // Nothing enters the live media/boards directories until every archive,
    // JSON, reference and media check above has passed. link() never overwrites.
    await fs.mkdir(MEDIA_DIR, { recursive: true });
    for (const item of prepared) {
      const destination = path.join(MEDIA_DIR, item.filename);
      await fs.link(item.source, destination);
      installed.push(destination);
    }
    return await createBoard(board);
  } catch (error) {
    await Promise.all(installed.map(file => fs.unlink(file)));
    throw error;
  } finally { await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined); }
}

export async function exportPortablePack(source: Board): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const staging = await stagingDirectory();
  const cleanup = () => fs.rm(staging, { recursive: true, force: true }).catch(() => undefined);
  try {
    const board = normalizePack(structuredClone(source));
    const files = new Map<string, string>();
    const kinds = new Map<string, string>();
    let total = 0;
    for (const block of mediaBlocks(board)) {
      if (!block.url || /^https?:\/\//i.test(block.url)) continue;
      const match = /^\/media\/([A-Za-z0-9][A-Za-z0-9._-]{0,200})$/.exec(block.url);
      if (!match || match[1].includes('..') || block.type === 'youtube') throw new PackError('Не удалось включить локальную ссылку в ZIP. Используйте файлы из загрузок или полные HTTP(S)-ссылки.');
      const name = `media/${match[1]}`;
      const file = path.join(MEDIA_DIR, match[1]);
      if (!files.has(name)) {
        let stat;
        try { stat = await fs.lstat(file); } catch { throw new PackError(`Локальный файл ${name} не найден. Добавьте его заново или скачайте JSON.`); }
        if (!stat.isFile() || stat.isSymbolicLink()) throw new PackError(`Локальный файл ${name} недоступен.`);
        total += stat.size;
        if (stat.size > L.FILE_BYTES || total > L.UNPACKED_BYTES) throw new PackError('Медиа слишком большие для переносимого ZIP.', 413);
        const media = await inspectMedia(file, name);
        kinds.set(name, media.kind);
        files.set(name, file);
      }
      if (kinds.get(name) !== block.type) throw new PackError(`Тип медиа не соответствует локальному файлу ${name}.`);
      block.url = name;
    }
    const destination = path.join(staging, 'package.zip');
    await writeArchive(Buffer.from(JSON.stringify(board, null, 2)), files, destination);
    return { path: destination, cleanup };
  } catch (error) { await cleanup(); throw error; }
}