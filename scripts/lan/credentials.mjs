import { randomBytes } from 'node:crypto';
import { mkdir, lstat, open, chmod } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execute } from './process.mjs';

export function defaultDataDir(platform = process.platform, home = os.homedir()) {
  if (platform === 'win32') return path.join(home, 'AppData', 'Local', 'SvoyaIgra');
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'SvoyaIgra');
  return path.join(home, '.local', 'share', 'svoya-igra');
}

export async function credentials(dataDir, provided, { platform = process.platform, run = execute } = {}) {
  if (provided) return { passcode: provided, file: null };
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const directory = await lstat(dataDir);
  if (!directory.isDirectory() || directory.isSymbolicLink()) throw new Error('Каталог данных должен быть обычной приватной папкой.');
  if (process.getuid && directory.uid !== process.getuid()) throw new Error('Каталог данных принадлежит другому пользователю.');
  if (platform !== 'win32') await chmod(dataDir, 0o700);
  const file = path.join(dataDir, 'host-access.txt');
  let handle, created = false;
  try { handle = await open(file, 'wx+', 0o600); created = true; }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const info = await lstat(file);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || (process.getuid && info.uid !== process.getuid())) throw new Error('Небезопасный файл кода ведущего.');
    handle = await open(file, 'r+');
  }
  try {
    if (platform === 'win32') {
      const identity = await run('whoami.exe', ['/user', '/fo', 'csv', '/nh']);
      const sid = identity.stdout.match(/S-1-\d+(?:-\d+)+/)?.[0];
      if (identity.code !== 0 || !sid) throw new Error('Не удалось определить владельца файла кода.');
      const literal = `'${file.replaceAll("'", "''")}'`;
      // Build a new DACL, rather than retaining any existing explicit ACEs.
      const script = `$ErrorActionPreference='Stop'; $sid=New-Object System.Security.Principal.SecurityIdentifier('${sid}'); $acl=New-Object System.Security.AccessControl.FileSecurity; $acl.SetOwner($sid); $acl.SetAccessRuleProtection($true,$false); $rule=New-Object System.Security.AccessControl.FileSystemAccessRule($sid,'FullControl','Allow'); $acl.AddAccessRule($rule); Set-Acl -LiteralPath ${literal} -AclObject $acl`;
      const acl = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]);
      if (acl.code !== 0) throw new Error('Не удалось закрыть доступ к файлу кода ведущего.');
    } else await handle.chmod(0o600);
    let passcode = (await handle.readFile('utf8')).trim();
    if (created) {
      passcode = randomBytes(24).toString('base64url');
      await handle.truncate(0);
      await handle.write(passcode + '\n', 0, 'utf8');
      await handle.sync();
    }
    if (passcode.length < 12 || /[\r\n]/.test(passcode)) throw new Error('Файл кода повреждён; сохраните в нём один код длиной не менее 12 символов.');
    return { passcode, file };
  } finally { await handle.close(); }
}