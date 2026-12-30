import type { Content, QuestionContent } from './types.js';

// Pure and deterministic: old packs are readable without changing a file or
// inventing new IDs on every fetch. Only canonical content is written back.
export function normalizeContent(raw: Record<string, any>, prefix: string): QuestionContent {
  const clean = (blocks: any[]): Content => blocks.map(block => block.type === 'text'
    ? { id: block.id, type: 'text', text: block.text }
    : { id: block.id, type: block.type, url: block.url, ...(block.caption ? { caption: block.caption } : {}) });
  const content: Content = Array.isArray(raw.content) ? clean(raw.content) : [];
  if (!Array.isArray(raw.content)) {
    if (raw.mediaType && raw.mediaUrl) content.push({ id: `${prefix}-media`, type: raw.mediaType, url: raw.mediaUrl });
    if (typeof raw.clue === 'string' && raw.clue) content.push({ id: `${prefix}-text`, type: 'text', text: raw.clue });
  }
  const answer: Content = Array.isArray(raw.answer) ? clean(raw.answer)
    : typeof raw.response === 'string' && raw.response ? [{ id: `${prefix}-answer`, type: 'text', text: raw.response }] : [];
  const hints: Content[] = Array.isArray(raw.hints) ? raw.hints.map((hint, index) =>
    typeof hint === 'string' ? [{ id: `${prefix}-hint-${index}`, type: 'text', text: hint }] : clean(hint),
  ) : [];
  return { content, answer, hints };
}

export function contentHasValue(content: Content): boolean {
  return content.some(block => block.type === 'text' ? !!block.text.trim() : !!block.url);
}