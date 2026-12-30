import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import express from 'express';
import { AI_PACK_PROMPT } from '../src/shared/aiPackPrompt.js';
import type { Board } from '../src/shared/types.js';

test('the JSON example copied in the AI prompt imports and exports without losing content', async () => {
  const scratch = fileURLToPath(new URL('../../.context/', import.meta.url));
  await mkdir(scratch, { recursive: true });
  const dataDir = await mkdtemp(path.join(scratch, 'ai-pack-test-'));
  process.env.DATA_DIR = dataDir;
  process.env.HOST_PASSCODE = 'isolated-ai-prompt-test';
  const { default: boardsRouter } = await import('../src/routes/boards.js');
  const { normalizeBoard } = await import('../src/storage/boardStorage.js');
  const { validateQuestionMedia } = await import('../src/validateQuestionMedia.js');
  const app = express();
  app.use(express.json());
  app.use('/api/boards', boardsRouter);
  const server = app.listen(0, '127.0.0.1');

  try {
    await new Promise<void>(resolve => server.once('listening', resolve));
    const address = server.address();
    assert(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api/boards`;
    // Parse the actual example at the end of the user-visible prompt, rather
    // than maintaining a second fixture that could drift from the clipboard.
    const example = JSON.parse(AI_PACK_PROMPT.slice(AI_PACK_PROMPT.indexOf('\n{\n') + 1));
    assert.equal(example.schemaVersion, 2);
    assert.equal(validateQuestionMedia(example), null);
    const canonical = JSON.parse(JSON.stringify(normalizeBoard(example)));
    assert.deepEqual(canonical, example);

    async function importBoard(data: unknown): Promise<Board> {
      const response = await fetch(base, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Passcode': process.env.HOST_PASSCODE! },
        body: JSON.stringify(data),
      });
      assert.equal(response.status, 201);
      return response.json();
    }
    const created = await importBoard(example);
    const exportedResponse = await fetch(`${base}/${created.id}?host=1`, {
      headers: { 'X-Host-Passcode': process.env.HOST_PASSCODE },
    });
    assert.equal(exportedResponse.status, 200);
    const exported: Board = await exportedResponse.json();
    assert.equal(exported.name, example.name);
    assert.deepEqual(exported.rounds, example.rounds);
    const question = exported.rounds[0].categories[0].questions[0];
    assert(question.content.length && question.answer.length);
    assert.equal(question.hints.length, 2);
    assert(question.hints.every(hint => hint.length > 0));
    const reimported = await importBoard(exported);
    assert.notEqual(reimported.id, exported.id);
    assert.deepEqual(reimported.rounds, exported.rounds);
    const saved = JSON.parse(await readFile(path.join(dataDir, 'boards', `${reimported.id}.json`), 'utf8'));
    assert.deepEqual(saved, reimported);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await rm(dataDir, { recursive: true, force: true });
  }
});