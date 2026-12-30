import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const { downloadArtifact } = require('@electron/get');
const root = fileURLToPath(new URL('../node_modules/electron/', import.meta.url));
const { version } = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const executable = process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron';
try {
  if ((await fs.readFile(path.join(root, 'dist', 'version'), 'utf8')).trim() === version) {
    await fs.access(path.join(root, 'dist', executable)); process.exit(0);
  }
} catch { /* not installed */ }
const archive = await downloadArtifact({ version, artifactName: 'electron', platform: process.platform, arch: process.arch, cacheRoot: process.env.electron_config_cache, checksums: JSON.parse(await fs.readFile(path.join(root, 'checksums.json'), 'utf8')) });
const dist = path.join(root, 'dist'); await fs.mkdir(dist, { recursive: true });
// Use platform archive tools on the build machine. The optional native npm
// extractor has additional CPU requirements unrelated to the shipped runtime.
let command, args;
if (process.platform === 'win32') {
  const quote = value => `'${value.replaceAll("'", "''")}'`;
  const script = `$ErrorActionPreference='Stop'; Expand-Archive -LiteralPath ${quote(archive)} -DestinationPath ${quote(dist)} -Force`;
  command = 'powershell.exe'; args = ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];
} else if (process.platform === 'darwin') { command = 'ditto'; args = ['-xk', archive, dist]; }
else { command = 'unzip'; args = ['-qo', archive, '-d', dist]; }
const result = spawnSync(command, args, { stdio: 'inherit' });
if (result.status !== 0) throw new Error('Electron archive extraction failed');
await fs.writeFile(path.join(root, 'path.txt'), executable);