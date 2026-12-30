import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';

export async function runSmoke({ runtime, options, resources, appPath, packaged }) {
  runtime.smokeStage = 'packaged-resources';
  assert(packaged, 'Smoke must run the packaged application');
  const require = createRequire(path.join(resources, 'backend', 'package.json'));
  const { ZipFile } = require('yazl');
  const ffprobe = path.join(resources, 'bin', process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
  const version = spawnSync(ffprobe, ['-version'], { encoding: 'utf8', windowsHide: true });
  assert.equal(version.status, 0); assert.match(version.stdout, /ffprobe version 9\.0\.3/);
  assert(!version.stdout.includes('--enable-gpl')); assert(!version.stdout.includes('--enable-nonfree'));
  runtime.smokeStage = 'backend-start';
  await runtime.start({ preferredPort: options.port, network: null });
  const actualPort = runtime.port;
  const origin = runtime.snapshot().localOrigin;
  const secret = runtime.passcode;
  runtime.smokeStage = 'host-auth-and-origin';
  assert.equal((await fetch(origin + '/api/health')).status, 200);
  assert.equal((await fetch(origin + '/api/host/access')).status, 401);
  assert.equal((await fetch(origin + '/api/host/access', { headers: { 'X-Host-Passcode': secret } })).status, 200);
  assert.equal((await fetch(origin + '/api/health', { headers: { Origin: 'https://not-our-game.invalid' } })).status, 403);
  const headers = { 'X-Host-Passcode': secret, 'Content-Type': 'application/json' };
  runtime.smokeStage = 'save-board';
  const board = { formatVersion: 2, name: 'Desktop smoke', rounds: [{ id: 'r', name: 'R', pointValues: [100], categories: [{ id: 'c', name: 'C', questions: [{ id: 'q', value: 100, content: [{ id: 'text', type: 'text', text: 'Question' }], answer: [{ id: 'answer', type: 'text', text: 'PRIVATE DESKTOP ANSWER' }], hints: [[{ id: 'hint', type: 'text', text: 'PRIVATE DESKTOP HINT' }]] }] }] }] };
  const response = await fetch(origin + '/api/boards', { method: 'POST', headers, body: JSON.stringify(board) });
  assert.equal(response.status, 201); const saved = await response.json();
  const publicBoard = await (await fetch(origin + '/api/boards/' + saved.id)).text();
  runtime.smokeStage = 'public-secrecy';
  assert(!publicBoard.includes('PRIVATE DESKTOP'));
  // Genuine original silent PCM WAV, validated by the bundled ffprobe through
  // the normal ZIP import route. No external PATH dependency is involved.
  const wav = Buffer.alloc(44 + 1600); wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(1600, 40);
  const portable = structuredClone(board); portable.rounds[0].categories[0].questions[0].content.push({ id: 'audio', type: 'audio', url: 'media/silence.wav' });
  runtime.smokeStage = 'bundled-ffprobe-zip-import';
  const zip = new ZipFile(); zip.addBuffer(Buffer.from(JSON.stringify(portable)), 'game.json'); zip.addBuffer(wav, 'media/silence.wav', { compress: false }); zip.end();
  const chunks = []; for await (const chunk of zip.outputStream) chunks.push(chunk);
  const form = new FormData(); form.append('file', new Blob([Buffer.concat(chunks)], { type: 'application/zip' }), 'desktop-smoke.zip');
  const imported = await fetch(origin + '/api/boards/import-zip', { method: 'POST', headers: { 'X-Host-Passcode': secret }, body: form });
  assert.equal(imported.status, 201, 'ZIP import must work with bundled ffprobe');
  runtime.smokeStage = 'stop-and-restart';
  await runtime.stop();
  await assert.rejects(fetch(origin + '/api/health', { signal: AbortSignal.timeout(1000) }));
  await runtime.start({ preferredPort: actualPort, network: null });
  assert.equal(runtime.passcode, secret, 'Code persists privately across restart');
  const restored = await fetch(runtime.snapshot().localOrigin + '/api/boards/' + saved.id + '?host=1', { headers: { 'X-Host-Passcode': secret } });
  assert.equal(restored.status, 200);
  assert(!JSON.stringify(runtime.snapshot()).includes(secret));
  await runtime.stop();
  return {
    ok: true, packaged, appPath, resources, dataDir: options.dataDir, actualPort,
    checks: { bundledRuntime: true, bundledFfprobe: true, mediaZip: true, hostAuth: true, originRejection: true, publicSecrecy: true, restartPersistence: true, stopClosesPort: true },
    ffprobeSha256: createHash('sha256').update(await fs.readFile(ffprobe)).digest('hex'),
    build: JSON.parse(await fs.readFile(path.join(resources, 'notices', 'BUILD.json'), 'utf8')),
    platform: process.platform, arch: process.arch,
  };
}