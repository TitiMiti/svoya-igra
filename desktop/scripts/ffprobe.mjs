import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const shell = process.platform === 'win32' ? process.env.FFMPEG_BASH : 'bash';
if (process.platform === 'win32' && (!shell || !path.isAbsolute(shell))) throw new Error('Run the build in MSYS2 MINGW64 with FFMPEG_BASH set to the absolute /usr/bin/bash.exe Windows path.');
const spec = JSON.parse(await fs.readFile(path.join(root, 'ffmpeg-source.json'), 'utf8'));
const downloads = path.join(root, '.runtime', 'sources');
const archive = path.join(downloads, `ffmpeg-${spec.version}.tar.xz`);
await fs.mkdir(downloads, { recursive: true });
let bytes;
try { bytes = await fs.readFile(archive); } catch { /* first build */ }
if (!bytes) {
  const response = await fetch(spec.url);
  if (!response.ok) throw new Error('Could not download pinned FFmpeg source');
  bytes = Buffer.from(await response.arrayBuffer());
}
if (createHash('sha256').update(bytes).digest('hex') !== spec.sha256) throw new Error('FFmpeg source checksum mismatch');
await fs.writeFile(archive, bytes);
const bashPath = value => process.platform === 'win32' ? value.replaceAll('\\', '/') : value;
const buildEnv = { ...process.env };
if (process.platform === 'win32') {
  // MinGW's native compiler needs MSYS2 to translate configure's /tmp paths.
  // Node already supplies Windows paths to the explicit MSYS2 shell; disabling
  // conversion for every descendant breaks the compiler's executable test.
  delete buildEnv.MSYS2_ARG_CONV_EXCL;
  delete buildEnv.MSYS_NO_PATHCONV;
}
const result = spawnSync(shell, [bashPath(path.join(root, 'scripts', 'ffprobe.sh')), bashPath(root), spec.version], { stdio: 'inherit', env: buildEnv });
if (result.status !== 0) throw new Error('FFprobe build failed');