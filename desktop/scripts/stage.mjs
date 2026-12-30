import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
const desktop = fileURLToPath(new URL('../', import.meta.url));
const root = path.dirname(desktop.slice(0, -1));
const runtime = path.join(desktop, '.runtime');
const backend = path.join(runtime, 'backend');
const notices = path.join(runtime, 'notices');
await fs.mkdir(backend, { recursive: true }); await fs.mkdir(notices, { recursive: true });
for (const name of ['dist', 'public']) {
  await fs.rm(path.join(backend, name), { recursive: true, force: true });
  await fs.cp(path.join(root, 'backend', name), path.join(backend, name), { recursive: true });
}
for (const name of ['package.json', 'package-lock.json']) await fs.copyFile(path.join(root, 'backend', name), path.join(backend, name));
const npm = process.env.npm_execpath;
if (!npm) throw new Error('Run npm run prepare:runtime --prefix desktop');
const install = spawnSync(process.execPath, [npm, 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--prefix', backend], { cwd: root, stdio: 'inherit' });
if (install.status !== 0) throw new Error('Production dependency staging failed');
await fs.mkdir(path.join(desktop, 'lib', 'lan'), { recursive: true });
for (const name of ['credentials.mjs', 'network.mjs', 'process.mjs']) await fs.copyFile(path.join(root, 'scripts', 'lan', name), path.join(desktop, 'lib', 'lan', name));
// Generated copies are ignored. Canonical existing LAN logic remains in scripts/lan.
for (const [source, target] of [['LICENSE', 'LICENSE-project.txt'], ['frontend/public/fonts/OFL.txt', 'LICENSE-Tiny5.txt'], ['desktop/ffmpeg-source.json', 'ffmpeg-source.json'], ['desktop/scripts/ffprobe.sh', 'ffmpeg-build.sh']]) await fs.copyFile(path.join(root, source), path.join(notices, target));
await fs.copyFile(path.join(desktop, 'NOTICE.md'), path.join(notices, 'NOTICE.md'));
let thirdParty = '# JavaScript package licenses\n\n';
async function collect(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === '.bin') continue;
    const folder = path.join(directory, entry.name);
    if (entry.name.startsWith('@')) { await collect(folder); continue; }
    const manifest = JSON.parse(await fs.readFile(path.join(folder, 'package.json'), 'utf8').catch(() => '{}'));
    if (manifest.name) {
      thirdParty += `\n## ${manifest.name} ${manifest.version} — ${manifest.license ?? 'see package license'}\n`;
      for (const filename of await fs.readdir(folder)) {
        if (/^(licen[cs]e|copying|notice)(\.|$)/i.test(filename)) {
          const info = await fs.stat(path.join(folder, filename));
          if (info.isFile() && info.size < 1000000) thirdParty += '\n' + await fs.readFile(path.join(folder, filename), 'utf8') + '\n';
        }
      }
    }
    try { await collect(path.join(folder, 'node_modules')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}
await collect(path.join(backend, 'node_modules')); await collect(path.join(root, 'frontend', 'node_modules'));
await fs.writeFile(path.join(notices, 'THIRD_PARTY_NOTICES.txt'), thirdParty);
for (const name of ['LICENSE', 'LICENSES.chromium.html']) await fs.copyFile(path.join(desktop, 'node_modules', 'electron', 'dist', name), path.join(notices, name === 'LICENSE' ? 'LICENSE-Electron.txt' : name));
const ffprobe = path.join(runtime, 'bin', process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
const binary = await fs.readFile(ffprobe);
const source = JSON.parse(await fs.readFile(path.join(desktop, 'ffmpeg-source.json'), 'utf8'));
const revision = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
const dirty = spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' });
await fs.writeFile(path.join(notices, 'BUILD.json'), JSON.stringify({ commit: revision.stdout.trim(), sourceDirty: !!dirty.stdout.trim(), platform: process.platform, arch: process.arch, electron: '45.8.3', ffprobeSha256: createHash('sha256').update(binary).digest('hex'), ffmpeg: source }, null, 2));
// Original pixel-window icon. No borrowed game artwork or sound assets.
await fs.mkdir(path.join(desktop, 'assets'), { recursive: true });
function crc32(bytes) { let crc = -1; for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); } return (crc ^ -1) >>> 0; }
function chunk(type, bytes) { const name = Buffer.from(type), size = Buffer.alloc(4), crc = Buffer.alloc(4); size.writeUInt32BE(bytes.length); crc.writeUInt32BE(crc32(Buffer.concat([name, bytes]))); return Buffer.concat([size, name, bytes, crc]); }
function png(size) {
  const rows = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const px = x * 64 / size, py = y * 64 / size;
    let c = [0, 128, 128];
    if (px >= 7 && px < 57 && py >= 8 && py < 56) c = px < 9 || py < 10 ? [255, 255, 255] : px >= 55 || py >= 54 ? [40, 40, 40] : [192, 192, 192];
    if (px >= 10 && px < 54 && py >= 11 && py < 20) c = [0, 0, 128];
    if (px >= 17 && px < 47 && py >= 29 && py < 45 && ((px < 22 || px > 41) || (py < 34 || py > 39))) c = [0, 0, 128];
    const offset = y * (size * 4 + 1) + 1 + x * 4; rows.set([...c, 255], offset);
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const image = png(256); await fs.writeFile(path.join(desktop, 'assets', 'icon.png'), image);
const ico = Buffer.alloc(22); ico.writeUInt16LE(1, 2); ico.writeUInt16LE(1, 4); ico.writeUInt16LE(1, 10); ico.writeUInt16LE(32, 12); ico.writeUInt32LE(image.length, 14); ico.writeUInt32LE(22, 18);
await fs.writeFile(path.join(desktop, 'assets', 'icon.ico'), Buffer.concat([ico, image]));
const large = png(512), icns = Buffer.alloc(16); icns.write('icns'); icns.writeUInt32BE(large.length + 16, 4); icns.write('ic09', 8); icns.writeUInt32BE(large.length + 8, 12);
await fs.writeFile(path.join(desktop, 'assets', 'icon.icns'), Buffer.concat([icns, large]));