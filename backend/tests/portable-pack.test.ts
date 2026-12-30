import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import express from 'express';
import yazl from 'yazl';
import type { Board, Content } from '../src/shared/types.js';

type Entry = { name: string; data: Buffer; compress?: boolean };
async function zip(entries: Entry[]): Promise<Buffer> {
  const archive = new yazl.ZipFile();
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    archive.outputStream.on('data', chunk => chunks.push(chunk));
    archive.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
    archive.outputStream.on('error', reject); archive.on('error', reject);
  });
  entries.forEach(entry => archive.addBuffer(entry.data, entry.name, { compress: entry.compress ?? false }));
  archive.end(); return done;
}
function patchCentral(source: Buffer, edit: (buffer: Buffer, offset: number, name: string) => void): Buffer {
  const buffer = Buffer.from(source);
  for (let offset = 0; offset < buffer.length - 46; offset++) if (buffer.readUInt32LE(offset) === 0x02014b50) {
    const length = buffer.readUInt16LE(offset + 28);
    edit(buffer, offset, buffer.subarray(offset + 46, offset + 46 + length).toString());
  }
  return buffer;
}

test('portable ZIP moves original media across all content roles and finals; failures leave no partial writes', async t => {
  const scratch = fileURLToPath(new URL('../../.context/', import.meta.url));
  await fs.mkdir(scratch, { recursive: true });
  const root = await fs.mkdtemp(path.join(scratch, 'portable-pack-test-'));
  const data = path.join(root, 'data');
  process.env.DATA_DIR = data;
  process.env.HOST_PASSCODE = 'zip-import-test-only';
  const { default: router } = await import('../src/routes/boards.js');
  const { mediaBlocks } = await import('../src/portablePack.js');
  const app = express(); app.use(express.json({ limit: '10mb' })); app.use('/api/boards', router);
  app.use('/media', express.static(path.join(data, 'media')));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); assert(address && typeof address !== 'string');
  const base = `http://127.0.0.1:${address.port}`;
  let remoteReads = 0;
  const remote = createServer((_req, res) => { remoteReads++; res.end('must never be fetched'); }).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => remote.once('listening', resolve));
  const remoteAddress = remote.address(); assert(remoteAddress && typeof remoteAddress !== 'string');
  const remoteUrl = `http://127.0.0.1:${remoteAddress.port}/remote.mp3`;
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await new Promise<void>(resolve => remote.close(() => resolve()));
    await fs.rm(root, { recursive: true, force: true });
  });
  const image = path.join(root, 'shape.png'), video = path.join(root, 'shape.mp4');
  // Own still and silent clip, no downloaded assets or music.
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=teal:s=32x32', '-frames:v', '1', '-threads', '1', image]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=teal:s=32x32:r=10', '-t', '0.2', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '1', video]);
  const wav = Buffer.alloc(44 + 1600); wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(1600, 40);
  const media: Entry[] = [{ name: 'media/shape.png', data: await fs.readFile(image) },
    { name: 'media/pause.wav', data: wav }, { name: 'media/sub/shape.mp4', data: await fs.readFile(video) }];
  const content = (prefix: string): Content => [
    { id: prefix + '-text', type: 'text', text: prefix + ' text' },
    { id: prefix + '-image', type: 'image', url: media[0].name, caption: prefix + ' image' },
    { id: prefix + '-audio', type: 'audio', url: media[1].name, caption: prefix + ' audio' },
    { id: prefix + '-video', type: 'video', url: media[2].name, caption: prefix + ' video' },
  ];
  const pack = {
    schemaVersion: 2, id: 'existing-id-must-not-be-overwritten', name: 'Portable test',
    rounds: [{ id: 'r1', name: 'Round', pointValues: [100, 200], categories: [{ id: 'c1', name: 'Topic',
      questions: [100, 200].map(value => ({ id: 'q' + value, value, content: content('q' + value), answer: content('a' + value), hints: [content('h' + value + '-1'), content('h' + value + '-2')] })),
    }] }],
    finalJeopardy: { category: 'Final', timerSeconds: 15, content: content('fq'), answer: content('fa'), hints: [content('fh')] },
  };
  pack.rounds[0].categories[0].questions[0].content.push({ id: 'external', type: 'audio', url: remoteUrl });
  const makePack = (value: unknown = pack, files = media) => zip([{ name: 'game.json', data: Buffer.from(JSON.stringify(value)) }, ...files]);
  async function upload(bytes: Buffer, authenticated = true) {
    const form = new FormData(); form.append('file', new Blob([new Uint8Array(bytes)]), 'game.zip');
    return fetch(base + '/api/boards/import-zip', { method: 'POST', headers: authenticated ? { 'X-Host-Passcode': process.env.HOST_PASSCODE! } : {}, body: form });
  }
  async function snapshot() {
    const result: Record<string, string> = {};
    for (const dir of ['boards', 'media']) for (const name of await fs.readdir(path.join(data, dir)).catch(() => [])) {
      result[dir + '/' + name] = (await fs.readFile(path.join(data, dir, name))).toString('base64');
    }
    return result;
  }
  let initial: Board;
  await t.test('host authentication and complete canonical import preserve blocks and shared file bytes', async () => {
    assert.equal((await upload(await makePack(), false)).status, 401);
    const response = await upload(await makePack()); assert.equal(response.status, 201, await response.clone().text());
    initial = await response.json(); assert.notEqual(initial.id, pack.id);
    const urls = new Set(mediaBlocks(initial).filter(block => block.url.startsWith('/media/')).map(block => block.url));
    assert.equal(urls.size, 3, 'shared media should only be installed once');
    assert.equal((await fs.readdir(path.join(data, 'media'))).length, 3);
    const restored = structuredClone(initial);
    const originalBlocks = mediaBlocks(pack as unknown as Board);
    for (const [index, block] of mediaBlocks(restored).entries()) {
      const original = originalBlocks[index];
      if (original.url === remoteUrl) { assert.equal(block.url, remoteUrl); continue; }
      assert.match(block.url, /^\/media\/[\da-f-]+\.(png|wav|mp4)$/);
      const response = await fetch(base + block.url);
      assert.equal(response.status, 200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), media.find(file => file.name === original.url)!.data);
      block.url = original.url;
    }
    assert.deepEqual(restored.rounds, pack.rounds); assert.deepEqual(restored.finalJeopardy, pack.finalJeopardy);
    assert.equal(remoteReads, 0);
  });
  await t.test('ZIP export then import with original board and all source media deleted is self-contained', async () => {
    assert.equal((await fetch(`${base}/api/boards/${initial.id}/export.zip`)).status, 401);
    const response = await fetch(`${base}/api/boards/${initial.id}/export.zip`, { headers: { 'X-Host-Passcode': process.env.HOST_PASSCODE! } });
    assert.equal(response.status, 200, await response.clone().text());
    const exported = Buffer.from(await response.arrayBuffer());
    const oldUrls = mediaBlocks(initial).map(block => block.url).filter(url => url.startsWith('/media/'));
    await fs.rm(path.join(data, 'boards', initial.id + '.json'));
    for (const name of await fs.readdir(path.join(data, 'media'))) await fs.unlink(path.join(data, 'media', name));
    assert.deepEqual(await snapshot(), {});
    const imported = await upload(exported); assert.equal(imported.status, 201, await imported.clone().text());
    const fresh: Board = await imported.json(); assert.notEqual(fresh.id, initial.id);
    const freshBlocks = mediaBlocks(fresh), beforeBlocks = mediaBlocks(initial);
    const copies = structuredClone(fresh);
    for (const [index, block] of mediaBlocks(copies).entries()) {
      if (block.url === remoteUrl) continue;
      assert(!oldUrls.includes(block.url), 'old server URLs must never survive portable import');
      assert.deepEqual(await fs.readFile(path.join(data, block.url)), media.find(file => file.name === mediaBlocks(pack as unknown as Board)[index].url)!.data);
      block.url = beforeBlocks[index].url;
    }
    assert.deepEqual(copies.rounds, initial.rounds); assert.deepEqual(copies.finalJeopardy, initial.finalJeopardy);
    assert.equal(new Set(freshBlocks.filter(block => block.url.startsWith('/media/')).map(block => block.url)).size, 3);
    assert.equal(remoteReads, 0);
  });
  await t.test('missing JSON, missing media, unsafe paths, symlinks, duplicate names, invalid media and archive bombs roll back', async () => {
    const before = await snapshot();
    const valid = await makePack();
    const invalid: [string, Buffer][] = [
      ['missing game.json', await zip(media)],
      ['bad JSON', await zip([{ name: 'game.json', data: Buffer.from('{broken') }])],
      ['not an archive', Buffer.from('not a zip')],
      ['missing media', await makePack(pack, media.slice(0, 2))],
      ['unsupported type', await makePack(pack, [...media, { name: 'media/readme.txt', data: Buffer.from('text') }])],
      ['fake PNG', await makePack(pack, media.map((file, index) => index ? file : { ...file, data: Buffer.from('not an image') }))],
      ['nested ZIP disguised as PNG', await makePack(pack, media.map((file, index) => index ? file : { ...file, data: valid }))],
      ['duplicate file', await makePack(pack, [...media, media[0]])],
      ['case alias', await makePack(pack, [...media, { ...media[0], name: 'media/SHAPE.png' }])],
      ['parent traversal', patchCentral(valid, (buffer, offset, name) => { if (name === 'media/shape.png') Buffer.from('../xx/shape.png').copy(buffer, offset + 46); })],
      ['absolute path', patchCentral(valid, (buffer, offset, name) => { if (name === 'media/shape.png') buffer[offset + 46] = '/'.charCodeAt(0); })],
      ['backslash', patchCentral(valid, (buffer, offset, name) => { if (name === 'media/shape.png') buffer[offset + 51] = '\\'.charCodeAt(0); })],
      ['symlink', patchCentral(valid, (buffer, offset, name) => { if (name === 'media/shape.png') buffer.writeUInt32LE(0xa1ff0000, offset + 38); })],
      ['encrypted entry', patchCentral(valid, (buffer, offset, name) => { if (name === 'media/shape.png') buffer.writeUInt16LE(buffer.readUInt16LE(offset + 8) | 1, offset + 8); })],
      ['CRC mismatch', patchCentral(valid, (buffer, offset, name) => { if (name === 'game.json') buffer.writeUInt32LE(0, offset + 16); })],
      ['actual decompression exceeds declared size', patchCentral(await zip([{ name: 'game.json', data: Buffer.alloc(10000, 32), compress: true }]), (buffer, offset) => buffer.writeUInt32LE(10, offset + 24))],
      ['ratio bomb', await makePack(pack, [...media, { name: 'media/bomb.wav', data: Buffer.alloc(2 * 1024 * 1024), compress: true }])],
      ['too many entries', await zip(Array.from({ length: 257 }, (_, index) => ({ name: `media/${index}.png`, data: Buffer.alloc(1) })))],
      ['oversize JSON', await zip([{ name: 'game.json', data: Buffer.alloc(5 * 1024 * 1024 + 1), compress: true }])],
    ];
    for (const [label, bytes] of invalid) {
      const response = await upload(bytes);
      assert(response.status >= 400 && response.status < 500, `${label}: ${response.status} ${await response.clone().text()}`);
      const error = await response.json(); assert.equal(typeof error.error, 'string', label);
      assert.deepEqual(await snapshot(), before, label);
    }
    assert.equal(remoteReads, 0);
  });
  await t.test('a failure during board commit removes only the newly installed media', async () => {
    const before = await snapshot();
    await fs.rename(path.join(data, 'boards'), path.join(root, 'saved-boards'));
    await fs.writeFile(path.join(data, 'boards'), 'deliberately block mkdir');
    try { assert.equal((await upload(await makePack())).status, 500); }
    finally { await fs.unlink(path.join(data, 'boards')); await fs.rename(path.join(root, 'saved-boards'), path.join(data, 'boards')); }
    assert.deepEqual(await snapshot(), before);
  });
  await t.test('legacy JSON remains usable and legacy content in ZIP is normalized before remapping', async () => {
    const legacy = { name: 'Legacy', pointValues: [100], categories: [{ id: 'legacy-c', name: 'Legacy', questions: [{ id: 'legacy-q', value: 100, clue: 'Question', response: 'Answer', hints: ['Hint'] }] }] };
    const response = await fetch(base + '/api/boards', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Host-Passcode': process.env.HOST_PASSCODE! }, body: JSON.stringify(legacy) });
    assert.equal(response.status, 201); const plain: Board = await response.json(); assert.equal(plain.schemaVersion, 2);
    const portable = structuredClone(legacy) as any;
    portable.categories[0].questions[0].mediaType = 'image'; portable.categories[0].questions[0].mediaUrl = media[0].name;
    const zipped = await upload(await makePack(portable, [media[0]])); assert.equal(zipped.status, 201, await zipped.clone().text());
    const imported: Board = await zipped.json();
    assert.equal(imported.rounds[0].categories[0].questions[0].content[0].type, 'image');
    assert.deepEqual(imported.rounds[0].categories[0].questions[0].hints, plain.rounds[0].categories[0].questions[0].hints);
    // Container IDs are scoped as in the editor: category IDs may repeat in
    // different rounds, while question IDs remain unique across the board.
    const scopedIds = structuredClone(pack);
    scopedIds.rounds.push({ ...structuredClone(scopedIds.rounds[0]), id: 'r2', categories: [{
      ...structuredClone(scopedIds.rounds[0].categories[0]), questions: scopedIds.rounds[0].categories[0].questions.map(question => ({ ...structuredClone(question), id: 'r2-' + question.id })),
    }] });
    const scoped = await upload(await makePack(scopedIds));
    assert.equal(scoped.status, 201, await scoped.clone().text());
  });
});