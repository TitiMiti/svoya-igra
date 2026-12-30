import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, cp, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { createRequire } from 'node:module';

const root = fileURLToPath(new URL('../../', import.meta.url));
const { io } = createRequire(new URL('../../backend/package.json', import.meta.url))('socket.io-client');

async function unusedPort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

function launch(directory, args, extraEnv) {
  const env = { ...process.env };
  for (const key of ['HOST', 'PORT', 'DEV_PORT', 'DATA_DIR', 'HOST_PASSCODE', 'SHARE_ORIGIN', 'PUBLIC_ORIGIN', 'NODE_ENV']) delete env[key];
  const child = spawn(process.execPath, ['scripts/local.mjs', ...args], { cwd: directory, env: { ...env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { output += chunk; });
  const finished = once(child, 'close');
  return { child, output: () => output, finished, async stop() { if (child.exitCode === null) child.kill('SIGTERM'); await finished; } };
}

async function waitReady(server) {
  for (let attempt = 0; attempt < 300; attempt++) {
    if (server.output().includes('Своя игра готова.')) return;
    if (server.child.exitCode !== null) throw new Error(`Launcher exited: ${server.output()}`);
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error(`Launcher timeout: ${server.output()}`);
}

test('fresh launcher installs missing projects, builds, creates private credential, restarts persistently, and closes child; paths may contain spaces', { timeout: 30000 }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lan fresh project with spaces '));
  const port = await unusedPort();
  const data = path.join(directory, 'private data');
  let server;
  try {
    await mkdir(path.join(directory, 'scripts'), { recursive: true });
    await cp(path.join(root, 'scripts/lan'), path.join(directory, 'scripts/lan'), { recursive: true });
    await cp(path.join(root, 'scripts/local.mjs'), path.join(directory, 'scripts/local.mjs'));
    const stub = `import http from 'node:http';http.createServer((req,res)=>{res.setHeader('content-type','application/json');if(req.url==='/api/host/access'&&req.headers['x-host-passcode']!==process.env.HOST_PASSCODE){res.statusCode=401;res.end('{}');return;}res.end(JSON.stringify({status:'ok',shareOrigin:process.env.SHARE_ORIGIN||null}));}).listen(Number(process.env.PORT),process.env.HOST);`;
    const fakeNpm = path.join(directory, 'scripts/npm fixture with spaces.mjs');
    await writeFile(fakeNpm, `import fs from 'node:fs/promises';import path from 'node:path';const args=process.argv.slice(2);await fs.appendFile('npm-calls.jsonl',JSON.stringify(args)+'\\n');if(args[0]==='ci'){await fs.mkdir(path.join(args[2],'node_modules'),{recursive:true});}else{await fs.mkdir('backend/dist',{recursive:true});await fs.mkdir('backend/public',{recursive:true});await fs.writeFile('backend/dist/index.js',${JSON.stringify(stub)});await fs.writeFile('backend/public/index.html','fixture build');await fs.writeFile('backend/package.json','{"type":"module"}');}`);
    const env = { npm_execpath: fakeNpm, HOST: '127.0.0.1', NODE_ENV: 'production' };
    const args = ['--port=' + port, '--data-dir=' + data, '--firewall=dry-run'];
    server = launch(directory, args, env);
    await waitReady(server);
    const passcode = (await readFile(path.join(data, 'host-access.txt'), 'utf8')).trim();
    assert(passcode.length >= 24); assert(!server.output().includes(passcode));
    assert(!server.output().includes('[dry-run]'), 'explicit production loopback never touches the firewall');
    const calls = (await readFile(path.join(directory, 'npm-calls.jsonl'), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(calls, [['ci', '--prefix', 'backend'], ['ci', '--prefix', 'frontend'], ['run', 'build']]);
    const origin = `http://127.0.0.1:${port}`;
    assert.equal((await fetch(origin + '/api/host/access')).status, 401);
    assert.equal((await fetch(origin + '/api/host/access', { headers: { 'X-Host-Passcode': passcode } })).status, 200);
    assert.deepEqual(await (await fetch(origin + '/api/connection')).json(), { status: 'ok', shareOrigin: null });
    await server.stop();
    await assert.rejects(fetch(origin + '/api/health'));
    server = launch(directory, [...args, '--no-build'], env);
    await waitReady(server);
    assert.equal((await readFile(path.join(data, 'host-access.txt'), 'utf8')).trim(), passcode);
    await server.stop(); server = null;
    await writeFile(fakeNpm, `import fs from 'node:fs/promises';await fs.writeFile('slow-build.pid',String(process.pid));setInterval(()=>{},1000);`);
    server = launch(directory, args, env);
    let buildPid;
    for (let attempt = 0; attempt < 100; attempt++) {
      try { buildPid = Number(await readFile(path.join(directory, 'slow-build.pid'), 'utf8')); break; } catch { await new Promise(resolve => setTimeout(resolve, 20)); }
    }
    assert(buildPid, 'slow build child started');
    await server.stop(); server = null;
    assert.throws(() => process.kill(buildPid, 0), { code: 'ESRCH' }, 'cancelling startup stops the active build child too');
    const occupied = createServer();
    await new Promise(resolve => occupied.listen(port, '127.0.0.1', resolve));
    try {
      server = launch(directory, [...args, '--no-build'], env);
      await server.finished;
      assert.equal(server.child.exitCode, 1);
      assert.match(server.output(), /Порт \d+ уже занят/);
    } finally { await new Promise(resolve => occupied.close(resolve)); }
  } finally { await server?.stop(); await rm(directory, { recursive: true, force: true }); }
});

test('real dev launcher proxies HTTP and WebSocket on the advertised frontend port, authenticates host, and stops both children', { timeout: 30000 }, async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lan-dev-protocol-'));
  const backend = await unusedPort(), frontend = await unusedPort();
  const passcode = 'disposable-lan-dev-protocol';
  const share = `http://192.168.10.42:${frontend}`;
  const server = launch(root, ['dev', '--localhost', '--no-build', '--port=' + frontend, '--share-origin=' + share, '--data-dir=' + directory, '--firewall=skip'], { PORT: String(backend), HOST_PASSCODE: passcode, SEED_DEMO: 'false' });
  let host;
  try {
    await waitReady(server);
    const origin = `http://127.0.0.1:${frontend}`;
    const response = await fetch(origin + '/api/connection');
    assert.deepEqual(await response.json(), { shareOrigin: share });
    assert.equal((await fetch(origin + '/api/host/access')).status, 401);
    const boardResponse = await fetch(origin + '/api/boards', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Host-Passcode': passcode }, body: JSON.stringify({ name: 'Isolated LAN WS', rounds: [{ id: 'r', name: '', pointValues: [100], categories: [{ id: 'c', name: 'C', questions: [{ id: 'q', value: 100, clue: 'Question', response: 'Answer' }] }] }] }) });
    assert.equal(boardResponse.status, 201);
    const board = await boardResponse.json();
    host = io(origin, { transports: ['websocket'], reconnection: false });
    await once(host, 'connect');
    const created = once(host, 'host:created');
    host.emit('host:create', { boardId: board.id, passcode });
    const [room] = await created;
    assert(room.roomCode); assert.equal(host.io.engine.transport.name, 'websocket');
    assert(!server.output().includes(passcode));
    host.disconnect(); host = null;
    await server.stop();
    await assert.rejects(fetch(origin + '/api/health'));
    await assert.rejects(fetch(`http://127.0.0.1:${backend}/api/health`));
  } finally { host?.disconnect(); await server.stop(); await rm(directory, { recursive: true, force: true }); }
});