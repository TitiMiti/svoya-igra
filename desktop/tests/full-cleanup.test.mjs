import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { initializeData } from '../lib/data.mjs';
import { takeCleanupFailure, cleanupFailureName } from '../lib/full-cleanup.mjs';

const moduleUrl = new URL('../lib/full-cleanup.mjs', import.meta.url).href;
await fs.mkdir('.context', { recursive: true });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) { if (await check()) return; await pause(50); }
  assert.fail('Cleanup helper did not finish within the test bound');
}
async function exists(file) { try { await fs.access(file); return true; } catch { return false; } }
async function controller(directory, mode = 'commit') {
  const source = `
    import fs from 'node:fs/promises';
    import path from 'node:path';
    import { prepareFullCleanup } from ${JSON.stringify(moduleUrl)};
    try {
      const helper = await prepareFullCleanup(${JSON.stringify(directory)});
      console.log(JSON.stringify({ ready: true, pid: helper.pid }));
      if (${JSON.stringify(mode)} === 'blocked') await fs.chmod(path.join(${JSON.stringify(directory)}, 'desktop-profile'), 0);
      if (${JSON.stringify(mode)} !== 'abort') await helper.commit();
      // The helper must leave all data intact while this parent is alive.
      await new Promise(resolve => setTimeout(resolve, 300));
      if (!await fs.stat(path.join(${JSON.stringify(directory)}, 'desktop-profile')).catch(() => null)) process.exit(2);
      process.exit(0);
    } catch { console.log(JSON.stringify({ ready: false })); process.exit(0); }
  `;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', source], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', errors = '';
    child.stdout.on('data', data => output += data); child.stderr.on('data', data => errors += data);
    const timer = setTimeout(() => { child.kill(); reject(new Error('Cleanup controller timed out')); }, 15000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('exit', code => { clearTimeout(timer); code === 0 ? resolve(JSON.parse(output.trim())) : reject(new Error(`Controller exited ${code}: ${errors}`)); });
  });
}
async function fixture() {
  const directory = await fs.mkdtemp(path.resolve('.context/full cleanup with spaces '));
  await initializeData(directory);
  for (const name of ['boards', 'media', 'desktop-profile']) { await fs.mkdir(path.join(directory, name)); await fs.writeFile(path.join(directory, name, 'owned.txt'), 'owned'); }
  await fs.writeFile(path.join(directory, 'host-access.txt'), 'private fixture code');
  return directory;
}

test('full cleanup waits for its real parent, removes only fixed owned data, and preserves foreign files and symlink targets', { timeout: 20000 }, async () => {
  const directory = await fixture();
  const outside = await fs.mkdtemp(path.resolve('.context/outside cleanup sentinel '));
  try {
    await fs.writeFile(path.join(directory, 'keep.txt'), 'foreign root file');
    await fs.writeFile(path.join(outside, 'keep.txt'), 'outside sentinel');
    if (process.platform !== 'win32') await fs.symlink(outside, path.join(directory, 'foreign-link'));
    assert((await controller(directory)).ready);
    await until(async () => !await exists(path.join(directory, '.svoya-desktop-cleanup.json')));
    assert.deepEqual((await fs.readdir(directory)).sort(), process.platform === 'win32' ? ['keep.txt'] : ['foreign-link', 'keep.txt']);
    assert.equal(await fs.readFile(path.join(directory, 'keep.txt'), 'utf8'), 'foreign root file');
    assert.equal(await fs.readFile(path.join(outside, 'keep.txt'), 'utf8'), 'outside sentinel');
  } finally { await fs.rm(directory, { recursive: true, force: true }); await fs.rm(outside, { recursive: true, force: true }); }
});

test('full cleanup refuses symlink roots before any deletion; aborted preparation is retryable', { timeout: 20000 }, async () => {
  const directory = await fixture();
  const outside = await fs.mkdtemp(path.resolve('.context/keep cleanup target '));
  try {
    const aborted = await controller(directory, 'abort'); assert(aborted.ready);
    await until(async () => !await exists(path.join(directory, '.svoya-desktop-cleanup.json')));
    await initializeData(directory);
    assert(await exists(path.join(directory, 'host-access.txt')));
    if (process.platform !== 'win32') {
      await fs.rm(path.join(directory, 'media'), { recursive: true });
      await fs.writeFile(path.join(outside, 'keep.txt'), 'safe');
      await fs.symlink(outside, path.join(directory, 'media'));
      assert.equal((await controller(directory)).ready, false);
      assert(await exists(path.join(directory, 'desktop-profile')));
      assert(await exists(path.join(directory, '.svoya-desktop-owned.json')));
      assert.equal(await fs.readFile(path.join(outside, 'keep.txt'), 'utf8'), 'safe');
    }
  } finally { await fs.rm(directory, { recursive: true, force: true }); await fs.rm(outside, { recursive: true, force: true }); }
});

test('a failed post-quit cleanup preserves ownership, releases its lock and reports a retryable failure', { timeout: 20000, skip: process.platform === 'win32' || process.getuid?.() === 0 }, async () => {
  const directory = await fixture();
  try {
    assert((await controller(directory, 'blocked')).ready);
    await until(async () => !await exists(path.join(directory, '.svoya-desktop-cleanup.json')));
    assert(await exists(path.join(directory, '.svoya-desktop-owned.json')));
    assert(await exists(path.join(directory, cleanupFailureName)));
    await initializeData(directory);
    assert(await takeCleanupFailure(directory));
    assert.equal(await takeCleanupFailure(directory), false);
    await fs.chmod(path.join(directory, 'desktop-profile'), 0o700);
    assert((await controller(directory)).ready);
    await until(async () => !await exists(directory));
  } finally { await fs.chmod(path.join(directory, 'desktop-profile'), 0o700).catch(() => {}); await fs.rm(directory, { recursive: true, force: true }); }
});

test('initialization refuses an active cleanup and recovers only a validated dead-helper lock', async () => {
  const directory = await fixture();
  const file = path.join(directory, '.svoya-desktop-cleanup.json');
  try {
    const lock = { kind: 'svoya-igra-desktop-cleanup-v1', path: directory, pid: process.pid, token: '12345678-1234-1234-1234-123456789012' };
    await fs.writeFile(file, JSON.stringify(lock));
    await assert.rejects(initializeData(directory), /выполняется/);
    assert(await exists(file));
    const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
    await new Promise(resolve => child.once('exit', resolve));
    await fs.writeFile(file, JSON.stringify({ ...lock, pid: child.pid }));
    await initializeData(directory);
    assert(!await exists(file));
    await fs.writeFile(file, 'foreign file');
    await assert.rejects(initializeData(directory));
    assert.equal(await fs.readFile(file, 'utf8'), 'foreign file');
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});