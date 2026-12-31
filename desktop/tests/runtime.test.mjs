import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:net';
import { GameRuntime } from '../lib/runtime.mjs';
import { childEnvironment, optionsFromArgs } from '../lib/options.mjs';
import { initializeData, clearGameData, defaultDataDir } from '../lib/data.mjs';

await fs.mkdir('.context', { recursive: true });
test('desktop defaults have their own namespace and never adopt source-launcher data', () => {
  const home = path.resolve('example home');
  assert.equal(defaultDataDir('win32', home), path.join(home, 'AppData', 'Local', 'SvoyaIgraDesktop'));
  assert.equal(defaultDataDir('darwin', home), path.join(home, 'Library', 'Application Support', 'SvoyaIgraDesktop'));
  assert.equal(defaultDataDir('linux', home), path.join(home, '.local', 'share', 'svoya-igra-desktop'));
});
test('child environment excludes inherited secrets, Node injection and cwd settings; origins use actual selected port', () => {
  const env = childEnvironment({ dataDir: '/private/data', port: 3123, network: { address: '192.168.3.2', cidr: '192.168.3.0/24' }, passcode: 'private-test-code', ffprobe: '/runtime with spaces/bin/ffprobe', instanceId: 'instance', build: 'test' }, { NODE_OPTIONS: '--import=evil', NODE_PATH: 'evil', HOST: 'evil', HOST_PASSCODE: 'old', PATH: '/system/bin', ELECTRON_ENABLE_LOGGING: '1' });
  assert.equal(env.NODE_OPTIONS, undefined); assert.equal(env.NODE_PATH, undefined);
  assert.equal(env.ELECTRON_ENABLE_LOGGING, undefined); assert.equal(env.HOST_PASSCODE, 'private-test-code');
  assert.equal(env.FFPROBE_PATH, '/runtime with spaces/bin/ffprobe');
  assert.deepEqual(JSON.parse(env.DESKTOP_ALLOWED_ORIGINS), ['http://localhost:3123', 'http://127.0.0.1:3123', 'http://[::1]:3123', 'http://192.168.3.2:3123']);
  assert(!env.SHARE_ORIGIN.includes('private-test-code'));
  assert.equal(childEnvironment({ dataDir: '/d', port: 3123, passcode: 'p', ffprobe: '/f', instanceId: 'i', build: 'b' }, {}).DESKTOP_LAN_CIDR, undefined);
  assert.throws(() => optionsFromArgs(['--smoke-test']), /smoke/);
  assert.throws(() => optionsFromArgs(['--port=1']), /Порт/);
});

test('marked fixed data cleanup requires stopped/explicit confirmation and preserves unrelated files; symlinks are rejected', async () => {
  const directory = await fs.mkdtemp(path.resolve('.context/data with spaces '));
  const elsewhere = await fs.mkdtemp(path.resolve('.context/keep safe '));
  try {
    await initializeData(directory);
    await fs.mkdir(path.join(directory, 'boards')); await fs.mkdir(path.join(directory, 'media'));
    await fs.writeFile(path.join(directory, 'boards', 'one.json'), '{}');
    await fs.writeFile(path.join(directory, 'host-access.txt'), 'private');
    await fs.writeFile(path.join(directory, 'keep.txt'), 'untouched');
    await assert.rejects(clearGameData(directory, { stopped: false, confirmed: 'УДАЛИТЬ' }));
    await assert.rejects(clearGameData(directory, { stopped: true, confirmed: false }));
    await clearGameData(directory, { stopped: true, confirmed: 'УДАЛИТЬ' });
    assert.equal(await fs.readFile(path.join(directory, 'keep.txt'), 'utf8'), 'untouched');
    await assert.rejects(fs.access(path.join(directory, 'boards')));
    await fs.writeFile(path.join(elsewhere, 'precious.txt'), 'safe');
    if (process.platform !== 'win32') {
      await fs.symlink(elsewhere, path.join(directory, 'media'));
      await assert.rejects(clearGameData(directory, { stopped: true, confirmed: 'УДАЛИТЬ' }), /Небезопасный/);
      assert.equal(await fs.readFile(path.join(elsewhere, 'precious.txt'), 'utf8'), 'safe');
    }
    await fs.writeFile(path.join(directory, '.svoya-desktop-owned.json'), '{}');
    await assert.rejects(clearGameData(directory, { stopped: true, confirmed: 'УДАЛИТЬ' }), /Маркер/);
  } finally { await fs.rm(directory, { recursive: true, force: true }); await fs.rm(elsewhere, { recursive: true, force: true }); }
});

test('initialization refuses to adopt existing unmarked data and never adds a cleanup marker to it', async () => {
  const directory = await fs.mkdtemp(path.resolve('.context/unmarked existing data '));
  try {
    await fs.mkdir(path.join(directory, 'boards')); await fs.mkdir(path.join(directory, 'media'));
    await fs.writeFile(path.join(directory, 'boards', 'keep.json'), 'original board');
    await fs.writeFile(path.join(directory, 'media', 'keep.txt'), 'original media');
    await assert.rejects(initializeData(directory), /не пуста/);
    await assert.rejects(fs.access(path.join(directory, '.svoya-desktop-owned.json')));
    assert.equal(await fs.readFile(path.join(directory, 'boards', 'keep.json'), 'utf8'), 'original board');
    assert.equal(await fs.readFile(path.join(directory, 'media', 'keep.txt'), 'utf8'), 'original media');
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});

test('pre-spawn failures identify resource and credential stages without exposing private error text in public state', async () => {
  const root = await fs.mkdtemp(path.resolve('.context/startup diagnostics with spaces '));
  const resources = path.join(root, 'resources');
  const runtime = new GameRuntime({ executable: process.execPath, bootstrap: path.join(root, 'unused.mjs'), resources, dataDir: path.join(root, 'private data'), loadCredentials: async () => { throw Object.assign(new Error('private credential output'), { code: 'DESKTOP_IDENTITY_PARSE_FAILED' }); } });
  try {
    await assert.rejects(runtime.start(), error => error.code === 'ENOENT' && error.desktopStartupStage === 'backend-resources');
    await fs.mkdir(path.join(resources, 'backend', 'dist'), { recursive: true });
    await fs.mkdir(path.join(resources, 'backend', 'public'), { recursive: true });
    await fs.mkdir(path.join(resources, 'bin'));
    await fs.writeFile(path.join(resources, 'backend', 'dist', 'index.js'), 'unused fixture');
    await fs.writeFile(path.join(resources, 'backend', 'public', 'index.html'), 'unused fixture');
    await fs.writeFile(path.join(resources, 'bin', process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'), 'unused fixture');
    await assert.rejects(runtime.start(), error => error.code === 'DESKTOP_IDENTITY_PARSE_FAILED' && error.desktopStartupStage === 'backend-credentials');
    assert.equal(runtime.status, 'stopped'); assert.equal(runtime.child, null); assert.equal(runtime.passcode, null);
    assert(!JSON.stringify(runtime.snapshot()).includes('private credential output'));
  } finally { await runtime.stop(); await fs.rm(root, { recursive: true, force: true }); }
});

test('owned child uses packaged-style paths with spaces, skips occupied port, stops, restarts, and keeps its credential private', { timeout: 15000 }, async () => {
  const root = await fs.mkdtemp(path.resolve('.context/runtime with spaces '));
  const resources = path.join(root, 'resources');
  const dataDir = path.join(root, 'private user data');
  await initializeData(dataDir);
  await fs.mkdir(path.join(resources, 'backend', 'dist'), { recursive: true }); await fs.mkdir(path.join(resources, 'backend', 'public'), { recursive: true }); await fs.mkdir(path.join(resources, 'bin'));
  await fs.writeFile(path.join(resources, 'backend', 'package.json'), '{"type":"commonjs"}');
  await fs.writeFile(path.join(resources, 'backend', 'public', 'index.html'), 'fixture');
  await fs.writeFile(path.join(resources, 'bin', process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'), 'fixture executable access check');
  const bootstrap = path.join(root, 'bootstrap with spaces.mjs');
  await fs.writeFile(bootstrap, `await import((await import('node:url')).pathToFileURL(process.argv[2]).href)`);
  await fs.writeFile(path.join(resources, 'backend', 'dist', 'index.js'), `const http=require('node:http');const server=http.createServer((req,res)=>{res.end('fixture');});server.listen(Number(process.env.PORT),process.env.HOST,()=>process.send({type:'svoya:ready',port:server.address().port,instanceId:process.env.DESKTOP_INSTANCE_ID}));process.on('message',message=>{if(message.type==='svoya:stop')server.close(()=>process.exit(0));});process.on('disconnect',()=>process.exit(0));`);
  const occupied = createServer(); await new Promise(resolve => occupied.listen(0, '127.0.0.1', resolve));
  const port = occupied.address().port;
  const runtime = new GameRuntime({ executable: process.execPath, bootstrap, resources, dataDir, loadCredentials: async () => ({ passcode: 'fixture-private-code' }) });
  try {
    const info = await runtime.start({ preferredPort: port });
    assert(info.port > port); assert.equal(info.status, 'running');
    assert(!JSON.stringify(info).includes('fixture-private-code'));
    const pid = runtime.child.pid;
    assert.equal((await fetch(info.localOrigin)).status, 200);
    await assert.rejects(runtime.start(), /уже/);
    await runtime.stop();
    assert.equal(runtime.status, 'stopped'); assert.equal(runtime.passcode, null);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    assert(occupied.listening, 'unrelated server was not stopped');
    await runtime.start({ preferredPort: port }); await runtime.stop();
  } finally { await runtime.stop(); await new Promise(resolve => occupied.close(resolve)); await fs.rm(root, { recursive: true, force: true }); }
});