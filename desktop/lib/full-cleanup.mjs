import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

export const cleanupFailureName = '.svoya-desktop-cleanup-error.txt';
const failureMessage = 'Svoya Igra desktop data cleanup did not complete. Retry from the application.\n';

export async function takeCleanupFailure(directory) {
  const file = path.join(directory, cleanupFailureName);
  try {
    const info = await fs.lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size !== Buffer.byteLength(failureMessage)) return false;
    if (await fs.readFile(file, 'utf8') !== failureMessage) return false;
    await fs.unlink(file); return true;
  } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

// The helper is sent as source, not a file in the app or data directory. All
// builtins are loaded before its ready acknowledgement, so an AppImage can
// unmount after the parent exits. No runtime download or shell is involved.
export function prepareFullCleanup(directory, executable = process.execPath) {
  const env = { ELECTRON_RUN_AS_NODE: '1' };
  for (const name of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'LANG', 'LC_ALL']) {
    if (process.env[name] !== undefined) env[name] = process.env[name];
  }
  const child = spawn(executable, ['--input-type=commonjs', '-e', `(${cleanupWorker.toString()})()`], { env, detached: true, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => fail(), 10000);
    const fail = () => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (child.connected) child.disconnect();
      reject(new Error('Не удалось подготовить удаление данных. Данные сохранены.'));
    };
    child.once('error', fail); child.once('exit', fail);
    child.on('message', message => {
      if (settled || message?.type !== 'svoya:cleanup-ready') return;
      settled = true; clearTimeout(timer);
      resolve({
        pid: child.pid,
        commit: () => new Promise((done, failed) => {
          child.send({ type: 'svoya:cleanup-commit' }, error => {
            if (error) { if (child.connected) child.disconnect(); failed(new Error('Удаление не начато. Повторите попытку.')); return; }
            if (child.connected) child.disconnect();
            child.unref(); done();
          });
        }),
      });
    });
    child.send({ type: 'svoya:cleanup-prepare', directory }, error => { if (error) fail(); });
  });
}

function cleanupWorker() {
  const fs = require('node:fs/promises');
  const path = require('node:path');
  const os = require('node:os');
  const { randomUUID } = require('node:crypto');
  const parent = process.ppid;
  const markerName = '.svoya-desktop-owned.json';
  const lockName = '.svoya-desktop-cleanup.json';
  const failureName = '.svoya-desktop-cleanup-error.txt';
  const failureText = 'Svoya Igra desktop data cleanup did not complete. Retry from the application.\n';
  const markerKind = 'svoya-igra-desktop-data-v1';
  const lockKind = 'svoya-igra-desktop-cleanup-v1';
  const names = ['boards', 'media', 'host-access.txt', 'desktop-profile', failureName];
  const token = randomUUID();
  let directory, ownsLock = false, committed = false, markerRemoved = false;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const parentAlive = () => { try { process.kill(parent, 0); return true; } catch (error) { return error.code !== 'ESRCH'; } };
  async function regular(file) {
    const info = await fs.lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw new Error('Unsafe file');
    return info;
  }
  async function verifyRoot(withMarker = true) {
    const info = await fs.lstat(directory);
    const home = path.resolve(os.homedir());
    if (!path.isAbsolute(directory) || path.resolve(directory) !== directory || directory === path.parse(directory).root || directory === home || directory === path.dirname(home)) throw new Error('Unsafe directory');
    if (!info.isDirectory() || info.isSymbolicLink() || (process.getuid && info.uid !== process.getuid()) || await fs.realpath(directory) !== directory) throw new Error('Unsafe directory');
    if (!withMarker) return;
    const file = path.join(directory, markerName);
    if ((await regular(file)).size > 4096) throw new Error('Unsafe marker');
    const marker = JSON.parse(await fs.readFile(file, 'utf8'));
    if (marker.kind !== markerKind || marker.path !== directory) throw new Error('Wrong marker');
  }
  async function verifyEntry(name) {
    try {
      const file = path.join(directory, name);
      const info = await fs.lstat(file);
      const isDirectory = ['boards', 'media', 'desktop-profile'].includes(name);
      if (info.isSymbolicLink() || (isDirectory ? !info.isDirectory() : !info.isFile())) throw new Error('Unsafe cleanup entry');
      if (!isDirectory && info.nlink !== 1) throw new Error('Unsafe cleanup entry');
      if (name === failureName && (info.size !== Buffer.byteLength(failureText) || await fs.readFile(file, 'utf8') !== failureText)) throw new Error('Unknown failure file');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  async function releaseLock() {
    if (!ownsLock) return;
    const file = path.join(directory, lockName);
    await regular(file);
    const lock = JSON.parse(await fs.readFile(file, 'utf8'));
    if (lock.kind !== lockKind || lock.token !== token || lock.pid !== process.pid || lock.path !== directory) throw new Error('Wrong cleanup lock');
    await fs.rm(file, { maxRetries: 4, retryDelay: 200 }); ownsLock = false;
  }
  const initialTimer = setTimeout(() => process.exit(1), 10000);
  process.once('message', async message => {
    clearTimeout(initialTimer);
    try {
      if (message?.type !== 'svoya:cleanup-prepare' || typeof message.directory !== 'string') throw new Error('Invalid request');
      directory = message.directory;
      await verifyRoot();
      for (const name of names) await verifyEntry(name);
      const handle = await fs.open(path.join(directory, lockName), 'wx', 0o600);
      ownsLock = true;
      try { await handle.writeFile(JSON.stringify({ kind: lockKind, path: directory, pid: process.pid, token }) + '\n'); }
      finally { await handle.close(); }
      const commitment = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Parent did not confirm')), 10000);
        process.once('message', next => {
          clearTimeout(timer);
          if (next?.type !== 'svoya:cleanup-commit') { reject(new Error('Invalid confirmation')); return; }
          committed = true; resolve();
        });
        process.once('disconnect', () => { if (!committed) { clearTimeout(timer); reject(new Error('Parent disconnected')); } });
      });
      process.send({ type: 'svoya:cleanup-ready' });
      await commitment;
      const deadline = Date.now() + 30000;
      while (parentAlive() && Date.now() < deadline) await pause(100);
      if (parentAlive()) throw new Error('Parent is still running');
      await pause(250);
      await verifyRoot();
      for (const name of names) await verifyEntry(name);
      for (const name of names) {
        await verifyRoot();
        await verifyEntry(name);
        await fs.rm(path.join(directory, name), { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
      }
      await verifyRoot();
      await fs.rm(path.join(directory, markerName), { maxRetries: 4, retryDelay: 200 });
      markerRemoved = true;
      await releaseLock();
      try { await fs.rmdir(directory); } catch (error) { if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error; }
      process.exit(0);
    } catch {
      if (committed && ownsLock) {
        try {
          if (markerRemoved) {
            await verifyRoot(false);
            const marker = await fs.open(path.join(directory, markerName), 'wx', 0o600);
            try { await marker.writeFile(JSON.stringify({ kind: markerKind, path: directory }) + '\n'); } finally { await marker.close(); }
          }
          await verifyRoot();
          const handle = await fs.open(path.join(directory, failureName), 'wx', 0o600);
          try { await handle.writeFile(failureText); } finally { await handle.close(); }
        } catch { /* Preserve ownership and existing files if cleanup cannot finish. */ }
      }
      await releaseLock().catch(() => {});
      process.exit(1);
    }
  });
}