import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import express from 'express';
import { AI_PACK_PROMPT, AI_PACK_TEXT_EXAMPLE_JSON, AI_PACK_ZIP_EXAMPLE_JSON } from '../src/shared/aiPackPrompt.js';
import type { Board } from '../src/shared/types.js';

test('ordinary and geo questions copied from the AI prompt survive JSON and ZIP import/export', async () => {
  const scratch = fileURLToPath(new URL('../../.context/', import.meta.url));
  await mkdir(scratch, { recursive: true });
  const dataDir = await mkdtemp(path.join(scratch, 'ai-pack-test-'));
  process.env.DATA_DIR = dataDir;
  process.env.HOST_PASSCODE = 'isolated-ai-prompt-test';
  const { default: boardsRouter } = await import('../src/routes/boards.js');
  const { normalizeBoard } = await import('../src/storage/boardStorage.js');
  const { validateQuestionMedia } = await import('../src/validateQuestionMedia.js');
  const { writeArchive } = await import('../src/portableArchive.js');
  const app = express();
  app.use(express.json());
  app.use('/api/boards', boardsRouter);
  const server = app.listen(0, '127.0.0.1');

  try {
    await new Promise<void>(resolve => server.once('listening', resolve));
    const address = server.address();
    assert(address && typeof address !== 'string');
    const base = `http://127.0.0.1:${address.port}/api/boards`;
    // Parse both actual code blocks copied in the prompt. The ZIP example's
    // relative media paths are resolved only by the archive importer.
    const examples = [...AI_PACK_PROMPT.matchAll(/^```json\n([\s\S]*?)\n```/gm)].map(match => JSON.parse(match[1]));
    assert.equal(examples.length, 2);
    assert.deepEqual(examples[0], JSON.parse(AI_PACK_ZIP_EXAMPLE_JSON));
    assert.deepEqual(examples[1], JSON.parse(AI_PACK_TEXT_EXAMPLE_JSON));
    assert.deepEqual(JSON.parse(JSON.stringify(normalizeBoard(examples[0]))), examples[0]);
    assert.notEqual(validateQuestionMedia(examples[0]), null, 'relative media paths require ZIP preprocessing');
    const example = examples[1];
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
    assert.equal(question.kind, undefined, 'legacy ordinary questions stay ordinary without an explicit kind');
    assert.equal(question.geo, undefined);
    assert(question.content.length && question.answer.length);
    assert.equal(question.hints.length, 2);
    assert(question.hints.every(hint => hint.length > 0));
    const reimported = await importBoard(exported);
    assert.notEqual(reimported.id, exported.id);
    assert.deepEqual(reimported.rounds, exported.rounds);
    const saved = JSON.parse(await readFile(path.join(dataDir, 'boards', `${reimported.id}.json`), 'utf8'));
    assert.deepEqual(saved, reimported);
    const geoQuestion = exported.rounds[0].categories[0].questions[1];
    assert.equal(geoQuestion.kind, 'geo');
    assert.deepEqual(geoQuestion.geo, { target: { lat: 0, lng: 0 } });

    // The text-only fallback is also a complete portable pack without media/.
    // Exercise the real multipart import and downloadable ZIP export routes.
    const archivePath = path.join(dataDir, 'prompt-example.zip');
    await writeArchive(Buffer.from(JSON.stringify(example)), new Map(), archivePath);
    async function importZip(bytes: Uint8Array): Promise<Board> {
      const body = new FormData();
      body.append('file', new Blob([new Uint8Array(bytes)], { type: 'application/zip' }), 'game.zip');
      const response = await fetch(`${base}/import-zip`, {
        method: 'POST', headers: { 'X-Host-Passcode': process.env.HOST_PASSCODE! }, body,
      });
      assert.equal(response.status, 201);
      return response.json();
    }
    const zipImported = await importZip(await readFile(archivePath));
    assert.deepEqual(zipImported.rounds, example.rounds);
    const zipExport = await fetch(`${base}/${zipImported.id}/export.zip`, {
      headers: { 'X-Host-Passcode': process.env.HOST_PASSCODE! },
    });
    assert.equal(zipExport.status, 200);
    const zipReimported = await importZip(new Uint8Array(await zipExport.arrayBuffer()));
    assert.notEqual(zipReimported.id, zipImported.id);
    assert.deepEqual(zipReimported.rounds, example.rounds);
    assert.deepEqual(zipReimported.finalJeopardy, example.finalJeopardy);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await rm(dataDir, { recursive: true, force: true });
  }
});