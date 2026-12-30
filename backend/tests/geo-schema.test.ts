import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { ZipFile } from 'yazl';
import { isGeoPoint, geoDistanceMeters } from '../src/shared/geo.js';

test('geography coordinates use strict WGS84 numbers; great-circle distances handle date line, poles and antipodes', () => {
  for (const point of [{ lat: 90, lng: 180 }, { lat: -90, lng: -180 }, { lat: 0, lng: 0 }]) assert(isGeoPoint(point));
  for (const point of [null, [], { lat: '1', lng: 2 }, { lat: NaN, lng: 0 }, { lat: 0, lng: Infinity }, { lat: 91, lng: 0 }, { lat: 0, lng: -181 }]) assert(!isGeoPoint(point));
  assert.equal(geoDistanceMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 0 }), 0);
  assert(Math.abs(geoDistanceMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 1 }) - 111195.0802) < 0.001);
  assert(Math.abs(geoDistanceMeters({ lat: 0, lng: 179.9 }, { lat: 0, lng: -179.9 }) - 22239.016) < 0.1);
  assert(geoDistanceMeters({ lat: 90, lng: 0 }, { lat: 90, lng: 130 }) < 0.000001);
  assert(Math.abs(geoDistanceMeters({ lat: 0, lng: 0 }, { lat: 0, lng: 180 }) - 20015114.442) < 0.01);
});

test('geo JSON and ZIP preserve target/ordinary content only for hosts; malformed geo never creates a board', async () => {
  const scratch = fileURLToPath(new URL('../../.context/', import.meta.url));
  await mkdir(scratch, { recursive: true });
  const data = await mkdtemp(path.join(scratch, 'geo-schema-'));
  process.env.DATA_DIR = data;
  process.env.HOST_PASSCODE = 'geo-schema-test-only';
  const { default: router } = await import('../src/routes/boards.js');
  const { normalizeBoard, listBoards } = await import('../src/storage/boardStorage.js');
  const { importPortablePack, exportPortablePack } = await import('../src/portablePack.js');
  const { validateQuestionMedia } = await import('../src/validateQuestionMedia.js');
  const app = express(); app.use(express.json()); app.use('/api/boards', router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}/api/boards`;
  const headers = { 'Content-Type': 'application/json', 'X-Host-Passcode': process.env.HOST_PASSCODE };
  const raw = { schemaVersion: 2, name: 'Synthetic geometry', rounds: [{ id: 'r', name: '', pointValues: [100, 200], categories: [{ id: 'c', name: 'QA', questions: [
    { id: 'geo', value: 100, kind: 'geo', geo: { target: { lat: 12.3456789, lng: 98.7654321 } }, content: [{ id: 'clue', type: 'text', text: 'Synthetic map question' }], answer: [{ id: 'secret-answer', type: 'text', text: 'Hidden geometry answer' }], hints: [[{ id: 'hint', type: 'text', text: 'Synthetic hint' }]] },
    { id: 'ordinary', value: 200, clue: 'Legacy ordinary text', response: 'Ordinary answer' },
  ] }] }] };
  async function zip(value: unknown) {
    const archive = new ZipFile(); archive.addBuffer(Buffer.from(JSON.stringify(value)), 'game.json'); archive.end();
    const chunks: Buffer[] = []; for await (const chunk of archive.outputStream) chunks.push(chunk);
    const filename = path.join(data, 'fixture.zip'); await writeFile(filename, Buffer.concat(chunks)); return filename;
  }
  try {
    assert.equal(validateQuestionMedia(raw), null);
    const response = await fetch(base, { method: 'POST', headers, body: JSON.stringify(raw) });
    assert.equal(response.status, 201); const board = await response.json();
    const geo = board.rounds[0].categories[0].questions[0];
    assert.deepEqual(geo.geo.target, raw.rounds[0].categories[0].questions[0].geo!.target);
    assert.equal(board.rounds[0].categories[0].questions[1].kind, undefined);
    const publicResponse = await fetch(base + '/' + board.id);
    const publicText = await publicResponse.text();
    for (const secret of ['12.3456789', '98.7654321', 'Hidden geometry answer', 'Synthetic hint']) assert(!publicText.includes(secret));
    const publicGeo = JSON.parse(publicText).rounds[0].categories[0].questions[0];
    assert.equal(publicGeo.kind, 'geo'); assert.equal(publicGeo.geo, undefined);
    const author = await (await fetch(base + '/' + board.id + '?host=1', { headers })).json();
    assert.deepEqual(author.rounds, board.rounds);
    assert.equal((await fetch(base + '/' + board.id + '/export.zip')).status, 401);
    const imported = await importPortablePack(await zip(raw));
    assert.deepEqual(imported.rounds, normalizeBoard(raw).rounds);
    const exported = await exportPortablePack(imported);
    try { assert.deepEqual((await importPortablePack(exported.path)).rounds, imported.rounds); } finally { await exported.cleanup(); }
    const before = (await listBoards()).length;
    const invalids: any[] = [
      { kind: 'geo', geo: undefined }, { kind: 'geo', geo: { target: { lat: '0', lng: 0 } } },
      { kind: 'geo', geo: { target: { lat: 90.01, lng: 0 } } }, { kind: 'geo', geo: { target: { lat: 0, lng: 181 } } },
      { kind: 'geo', value: 0 }, { kind: 'geo', isDailyDouble: true }, { kind: 'standard' }, { kind: 'unknown' },
    ];
    for (const change of invalids) {
      const bad: any = structuredClone(raw); Object.assign(bad.rounds[0].categories[0].questions[0], change);
      assert.equal((await fetch(base, { method: 'POST', headers, body: JSON.stringify(bad) })).status, 400);
      await assert.rejects(importPortablePack(await zip(bad)));
    }
    const finalBad: any = structuredClone(raw); finalBad.finalJeopardy = { ...geo, category: 'Final' };
    assert.equal((await fetch(base, { method: 'POST', headers, body: JSON.stringify(finalBad) })).status, 400);
    assert.equal((await listBoards()).length, before);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); await rm(data, { recursive: true, force: true }); }
});