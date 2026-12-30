import { mkdir, lstat, open, readFile, readdir, rm, realpath } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

const markerName = '.svoya-desktop-owned.json';
const marker = 'svoya-igra-desktop-data-v1';
// Electron's Chromium profile is deliberately separate and never removed while
// the app is running. Clearing questions does not delete unrelated folders.
const removable = ['boards', 'media', 'host-access.txt'];

export function defaultDataDir(platform = process.platform, home = os.homedir()) {
  if (platform === 'win32') return path.join(home, 'AppData', 'Local', 'SvoyaIgraDesktop');
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'SvoyaIgraDesktop');
  return path.join(home, '.local', 'share', 'svoya-igra-desktop');
}
export async function assertDataDirectory(directory) {
  const absolute = path.resolve(directory);
  const home = path.resolve(os.homedir());
  if (absolute === path.parse(absolute).root || absolute === home || absolute === path.dirname(home)) throw new Error('Нельзя использовать корневую или домашнюю папку как данные приложения.');
  const info = await lstat(absolute);
  if (!info.isDirectory() || info.isSymbolicLink() || (process.getuid && info.uid !== process.getuid())) throw new Error('Нужна обычная папка данных текущего пользователя.');
  if (await realpath(absolute) !== absolute) throw new Error('Папка данных и её родители не должны быть символическими ссылками.');
  return absolute;
}
export async function initializeData(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const absolute = await assertDataDirectory(directory);
  const file = path.join(absolute, markerName);
  try { await lstat(file); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if ((await readdir(absolute)).length) throw new Error('Папка не пуста и не принадлежит desktop-приложению. Существующие файлы сохранены.');
  }
  let handle;
  try { handle = await open(file, 'wx', 0o600); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  if (handle) {
    try { await handle.writeFile(JSON.stringify({ kind: marker, path: absolute }) + '\n'); }
    finally { await handle.close(); }
  }
  await verifyMarker(absolute);
  await checkCleanupLock(absolute);
  return absolute;
}
async function checkCleanupLock(directory) {
  const file = path.join(directory, '.svoya-desktop-cleanup.json');
  let info;
  try { info = await lstat(file); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > 4096) throw new Error('Небезопасный маркер удаления данных.');
  const lock = JSON.parse(await readFile(file, 'utf8'));
  if (lock.kind !== 'svoya-igra-desktop-cleanup-v1' || lock.path !== directory || !Number.isSafeInteger(lock.pid) || lock.pid <= 1 || typeof lock.token !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(lock.token)) throw new Error('Небезопасный маркер удаления данных.');
  try { process.kill(lock.pid, 0); }
  catch (error) {
    if (error.code !== 'ESRCH') throw new Error('Удаление данных ещё выполняется. Повторите запуск позже.');
    await rm(file); return;
  }
  throw new Error('Удаление данных ещё выполняется. Повторите запуск позже.');
}
async function verifyMarker(directory) {
  const filename = path.join(directory, markerName);
  const info = await lstat(filename);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw new Error('Небезопасный маркер папки данных.');
  const contents = JSON.parse(await readFile(filename, 'utf8'));
  if (contents.kind !== marker || contents.path !== directory) throw new Error('Маркер не соответствует папке данных.');
}
export async function clearGameData(directory, { stopped, confirmed } = {}) {
  if (!stopped || confirmed !== 'УДАЛИТЬ') throw new Error('Остановите игру и подтвердите удаление.');
  const absolute = await assertDataDirectory(directory);
  await verifyMarker(absolute);
  // Symlinks and special files are rejected even though fs.rm normally unlinks
  // links safely; no cleanup traversal is allowed outside these fixed entries.
  for (const name of removable) {
    try {
      const info = await lstat(path.join(absolute, name));
      if (info.isSymbolicLink() || (!info.isDirectory() && !info.isFile())) throw new Error('Небезопасный путь данных. Удаление отменено.');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  for (const name of removable) await rm(path.join(absolute, name), { recursive: true, force: true });
}
export async function dataSummary(directory) {
  const names = await readdir(path.join(directory, 'boards')).catch(() => []);
  return { boards: names.filter(name => name.endsWith('.json')).length };
}