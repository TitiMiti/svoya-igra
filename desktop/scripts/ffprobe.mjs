import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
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
const result = spawnSync(process.platform === 'win32' ? 'bash.exe' : 'bash', [bashPath(path.join(root, 'scripts', 'ffprobe.sh')), bashPath(root), spec.version], { stdio: 'inherit', env: { ...process.env, MSYS2_ARG_CONV_EXCL: '*' } });
if (result.status !== 0) throw new Error('FFprobe build failed');