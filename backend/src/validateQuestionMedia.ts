import { LIMITS } from './shared/limits.js';
import { isPortableMediaPath } from './portableArchive.js';
import { isGeoPoint } from './shared/geo.js';

const mediaTypes = ['image', 'video', 'audio', 'youtube'];
interface ValidationOptions { portable?: boolean }
function safeUrl(value: unknown, options: ValidationOptions): boolean {
  if (typeof value !== 'string' || value.length > 2048) return false;
  if (value === '') return true; // An unfinished author draft is valid.
  if (options.portable && isPortableMediaPath(value)) return true;
  if (value.startsWith('/') && !value.startsWith('//') && !value.includes('..')) return true;
  try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch { return false; }
}
function validateBlocks(blocks: unknown, options: ValidationOptions): string | null {
  if (!Array.isArray(blocks) || blocks.length > LIMITS.CONTENT_BLOCKS_MAX) return 'Слишком много блоков или неверный список блоков';
  const ids = new Set<string>();
  for (const block of blocks) {
    if (!block || typeof block !== 'object' || typeof block.id !== 'string' || !block.id || block.id.length > 100 || ids.has(block.id)) return 'У каждого блока должен быть свой идентификатор';
    ids.add(block.id);
    if (block.type === 'text') {
      if (typeof block.text !== 'string' || block.text.length > LIMITS.CONTENT_TEXT_MAX) return 'Слишком длинный текст блока';
    } else if (mediaTypes.includes(block.type)) {
      if (!safeUrl(block.url, options) || (block.caption !== undefined && (typeof block.caption !== 'string' || block.caption.length > 1000))) return 'Неверная ссылка или подпись медиа';
    } else return 'Неизвестный тип блока';
  }
  return null;
}
function validateQuestion(question: any, options: ValidationOptions): string | null {
  if (!question || typeof question !== 'object') return 'Invalid question';
  if (question.kind !== undefined && !['standard', 'geo'].includes(question.kind)) return 'Неизвестный тип вопроса';
  if (question.kind === 'geo') {
    if (!isGeoPoint(question.geo?.target)) return 'Выберите правильную точку геовопроса: широта от −90 до 90, долгота от −180 до 180';
    if (question.isDailyDouble) return 'Геовопрос нельзя совместить с котом в мешке';
    if (!Number.isSafeInteger(question.value) || question.value <= 0) return 'Цена геовопроса должна быть положительным целым числом';
  } else if (question.geo !== undefined) return 'Координаты geo допустимы только у геовопроса';
  for (const name of ['content', 'answer']) if (question[name] !== undefined) {
    const error = validateBlocks(question[name], options); if (error) return error;
  }
  // Legacy imports remain accepted; all writes are normalized to blocks.
  for (const name of ['clue', 'response']) if (question[name] !== undefined && typeof question[name] !== 'string') return 'Invalid legacy text';
  if (question.mediaType !== undefined && !mediaTypes.includes(question.mediaType)) return 'Unsupported media type';
  if (question.mediaUrl !== undefined && !safeUrl(question.mediaUrl, options)) return 'Invalid media URL';
  if (question.hints !== undefined) {
    if (!Array.isArray(question.hints) || question.hints.length > LIMITS.HINT_COUNT_MAX) return 'Слишком много подсказок';
    for (const hint of question.hints) {
      if (typeof hint === 'string') {
        if (!hint.trim() || hint.length > LIMITS.HINT_LENGTH_MAX) return 'Invalid legacy hint';
      } else {
        const error = validateBlocks(hint, options); if (error) return error;
      }
    }
  }
  return null;
}
export function validateQuestionMedia(data: unknown, options: ValidationOptions = {}): string | null {
  if (!data || typeof data !== 'object') return 'Invalid board';
  const raw = data as Record<string, any>;
  const rounds = raw.rounds ?? (raw.categories ? [{ categories: raw.categories }] : []);
  if (!Array.isArray(rounds)) return 'Invalid rounds';
  for (const round of rounds) {
    if (!Array.isArray(round?.categories)) return 'Invalid categories';
    for (const category of round.categories) {
      if (!Array.isArray(category?.questions)) return 'Invalid questions';
      for (const question of category.questions) { const error = validateQuestion(question, options); if (error) return error; }
    }
  }
  if (raw.finalJeopardy?.kind === 'geo' || raw.finalJeopardy?.geo !== undefined) return 'Геовопрос доступен в обычных раундах, но не в финале';
  return raw.finalJeopardy ? validateQuestion(raw.finalJeopardy, options) : null;
}