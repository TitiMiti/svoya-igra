import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ffprobeExecutable, inspectMedia } from '../src/portableMedia.js';

test('bundled ffprobe uses an explicit absolute executable, strict probing and unchanged legacy fallback', async () => {
  const previous = process.env.FFPROBE_PATH;
  const scratch = fileURLToPath(new URL('../../.context/', import.meta.url));
  await mkdir(scratch, { recursive: true });
  const data = await mkdtemp(path.join(scratch, 'desktop-ffprobe-'));
  try {
    delete process.env.FFPROBE_PATH;
    assert.equal(ffprobeExecutable(), 'ffprobe');
    for (const configured of ['', 'ffprobe', '../bin/ffprobe']) { process.env.FFPROBE_PATH = configured; assert.throws(ffprobeExecutable, /абсолютным/); }
    const buffer = Buffer.alloc(48);
    buffer.write('RIFF', 0); buffer.writeUInt32LE(40, 4); buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(8000, 24); buffer.writeUInt32LE(16000, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34); buffer.write('data', 36); buffer.writeUInt32LE(4, 40);
    const media = path.join(data, 'synthetic.wav'); await writeFile(media, buffer);
    let onPath: string | undefined;
    try { onPath = execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', ['ffprobe'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim().split(/\r?\n/)[0]; } catch { /* A desktop build may provide only its bundled executable. */ }
    if (onPath) {
      delete process.env.FFPROBE_PATH;
      assert.deepEqual(await inspectMedia(media, 'synthetic.wav'), { kind: 'audio', extension: '.wav' });
    }
    const installed = previous || onPath;
    assert(installed, 'Tests require either FFPROBE_PATH or ffprobe on PATH');
    // Keep Windows DLLs next to their original executable; native packaged
    // tests cover installed Windows paths. POSIX proves spaces and shell
    // metacharacters are passed as a literal executable path.
    const bundled = process.platform === 'win32' ? installed : path.join(data, 'probe with spaces;not-a-shell');
    if (bundled !== installed) await copyFile(installed, bundled);
    process.env.FFPROBE_PATH = bundled;
    assert.deepEqual(await inspectMedia(media, 'synthetic.wav'), { kind: 'audio', extension: '.wav' });
    process.env.FFPROBE_PATH = path.join(data, 'missing-executable');
    await assert.rejects(inspectMedia(media, 'synthetic.wav'), (error: any) => error.status === 503);
  } finally {
    if (previous === undefined) delete process.env.FFPROBE_PATH; else process.env.FFPROBE_PATH = previous;
    await rm(data, { recursive: true, force: true });
  }
});