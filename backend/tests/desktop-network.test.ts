import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { IncomingMessage } from 'node:http';
import { createServer, request } from 'node:http';
import { fork, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';
import { desktopNetworkPolicy } from '../src/desktopNetwork.js';

const port = 35441;
const local = [`http://127.0.0.1:${port}`, `http://localhost:${port}`, `http://[::1]:${port}`];
const lan = `http://192.168.10.5:${port}`;
const config = { DESKTOP_ALLOWED_ORIGINS: JSON.stringify([...local, lan]), DESKTOP_LAN_CIDR: '192.168.10.0/24', SHARE_ORIGIN: lan };
function packet(host: string | undefined, origin: string | undefined, peer = '127.0.0.1', extra = {}) {
  return { headers: { host, origin, ...extra }, socket: { remoteAddress: peer } } as IncomingMessage;
}

test('desktop requests require exact Host/Origin/port and actual loopback or selected-subnet peers', () => {
  const policy = desktopNetworkPolicy(config, port)!;
  for (const host of ['127.0.0.1', 'localhost', '[::1]', '192.168.10.5']) {
    assert(policy.allows(packet(`${host}:${port}`, undefined)));
    assert(policy.allows(packet(`${host}:${port}`, lan, '192.168.10.88')));
  }
  assert(policy.allows(packet(`localhost:${port}`, local[0], '::ffff:127.0.0.1')));
  assert(policy.allows(packet(`[::1]:${port}`, local[2], '::1')));
  assert(policy.allows(packet(`192.168.10.5:${port}`, lan, '::ffff:192.168.10.88')));
  for (const host of [undefined, 'attacker.example:' + port, 'localhost.:35441', '127.0.0.1:35442', 'localhost', 'user@localhost:35441', 'localhost:35441,attacker.example']) assert(!policy.allows(packet(host, local[0])));
  for (const origin of ['null', 'https://localhost:35441', 'http://attacker.example:35441', local[0] + '/', local[0] + '/path', 'http://192.168.10.6:35441', 'http://127.0.0.1:35442']) assert(!policy.allows(packet('localhost:35441', origin)));
  for (const peer of ['', '203.0.113.1', '192.168.11.88', '10.0.0.2', 'fe80::1']) assert(!policy.allows(packet('localhost:35441', local[0], peer)));
  assert(!policy.allows(packet('attacker.example:35441', 'http://attacker.example:35441', '203.0.113.1', { 'x-forwarded-host': 'localhost:35441', 'x-forwarded-for': '127.0.0.1' })));
  assert.equal(desktopNetworkPolicy({}, port), null);
});

test('desktop network configuration fails closed for noncanonical, public, unbounded and mismatched networks', () => {
  for (const value of ['', 'null', '[]', '{}', 'not json', JSON.stringify(['*']), JSON.stringify(['http://game.example:35441']), JSON.stringify(['http://2130706433:35441']), JSON.stringify([local[0] + '/']), JSON.stringify(['http://127.0.0.1:35442']), JSON.stringify([local[0], local[0]]), JSON.stringify(['https://127.0.0.1:35441']), JSON.stringify(['http://secret@127.0.0.1:35441'])]) assert.throws(() => desktopNetworkPolicy({ DESKTOP_ALLOWED_ORIGINS: value }, port));
  for (const cidr of [undefined, '0.0.0.0/0', '192.0.0.0/8', '192.168.10.5/24', '192.168.11.0/24', '192.168.10.0/33', '192.168.10.0/024', '10.0.0.0/8']) assert.throws(() => desktopNetworkPolicy({ ...config, DESKTOP_LAN_CIDR: cidr }, port));
  assert.throws(() => desktopNetworkPolicy({ DESKTOP_LAN_CIDR: '192.168.10.0/24' }, port));
  assert.throws(() => desktopNetworkPolicy({ ...config, SHARE_ORIGIN: 'http://192.168.10.6:35441' }, port));
  assert.throws(() => desktopNetworkPolicy({ ...config, DESKTOP_ALLOWED_ORIGINS: JSON.stringify([...local, lan, 'http://192.168.10.6:35441']) }, port));
  assert.throws(() => desktopNetworkPolicy(config, 0));
  const localOnly = desktopNetworkPolicy({ DESKTOP_ALLOWED_ORIGINS: JSON.stringify(local) }, port)!;
  assert(!localOnly.allows(packet(`localhost:${port}`, local[0], '192.168.10.88')));
});

function http(port: number, pathname: string, headers: Record<string, string> = {}, method = 'GET'): Promise<{ status: number; headers: import('node:http').IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: pathname, method, headers: { Connection: 'close', ...headers } }, response => {
      let body = ''; response.setEncoding('utf8'); response.on('data', value => { body += value; });
      response.on('end', () => resolve({ status: response.statusCode!, headers: response.headers, body }));
    });
    req.on('error', reject); req.end();
  });
}
async function unusedPort() {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const value = (server.address() as import('node:net').AddressInfo).port;
  await new Promise<void>(resolve => server.close(() => resolve()));
  return value;
}
function exits(child: ChildProcess): Promise<number | null> {
  if (child.exitCode !== null) return Promise.resolve(child.exitCode);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Child did not exit')), 5000);
    child.once('exit', code => { clearTimeout(timer); resolve(code); });
  });
}

test('actual desktop backend enforces HTTP/polling/WebSocket policy and sends ready/stop IPC; ordinary server remains unchanged', { timeout: 25000 }, async () => {
  const scratch = fileURLToPath(new URL('../../.context/', import.meta.url));
  await mkdir(scratch, { recursive: true });
  const data = await mkdtemp(path.join(scratch, 'desktop-network-'));
  const children: ChildProcess[] = [];
  const clients: ReturnType<typeof io>[] = [];
  async function launch(strict: boolean, requestedPort = 0) {
    const selected = requestedPort || await unusedPort();
    const origin = `http://127.0.0.1:${selected}`;
    const env = { ...process.env, HOST: '127.0.0.1', PORT: String(selected), HOST_PASSCODE: 'desktop-test-synthetic-only', DATA_DIR: path.join(data, String(children.length)), SEED_DEMO: 'false', SHARE_ORIGIN: '', PUBLIC_ORIGIN: '' };
    delete env.DESKTOP_ALLOWED_ORIGINS; delete env.DESKTOP_LAN_CIDR; delete env.DESKTOP_INSTANCE_ID;
    if (strict) Object.assign(env, { DESKTOP_ALLOWED_ORIGINS: JSON.stringify([origin, `http://localhost:${selected}`, `http://[::1]:${selected}`]), DESKTOP_INSTANCE_ID: 'synthetic-instance-' + children.length });
    const child = fork(fileURLToPath(new URL('../src/index.ts', import.meta.url)), [], { cwd: fileURLToPath(new URL('..', import.meta.url)), execArgv: ['--import', 'tsx'], env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    children.push(child);
    const messages: any[] = []; let logs = '';
    child.on('message', value => messages.push(value)); child.stdout?.on('data', value => { logs += value; }); child.stderr?.on('data', value => { logs += value; });
    if (strict) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('IPC readiness timeout: ' + logs)), 6000);
        child.on('message', (message: any) => { if (message.type === 'svoya:ready' || message.type === 'svoya:error') { clearTimeout(timer); resolve(); } });
        child.once('exit', code => { if (!messages.length) { clearTimeout(timer); reject(new Error('Early child exit ' + code + ': ' + logs)); } });
      });
    } else {
      for (let attempt = 0; attempt < 100; attempt++) {
        try { if ((await http(selected, '/api/health')).status === 200) break; } catch { /* Starting. */ }
        await new Promise(resolve => setTimeout(resolve, 30));
      }
    }
    return { child, messages, selected, origin, instanceId: env.DESKTOP_INSTANCE_ID };
  }
  try {
    const current = await launch(true);
    assert.deepEqual(current.messages[0], { type: 'svoya:ready', port: current.selected, instanceId: current.instanceId });
    assert.equal((await http(current.selected, '/api/health')).status, 200);
    assert.equal((await http(current.selected, '/api/host/access')).status, 401);
    assert.equal((await http(current.selected, '/api/host/access', { 'X-Host-Passcode': 'desktop-test-synthetic-only', Origin: current.origin })).status, 200);
    for (const headers of [{ Host: 'attacker.example:' + current.selected }, { Origin: 'null' }, { Origin: 'http://attacker.example' }, { Host: 'localhost:' + (current.selected + 1), 'X-Forwarded-Host': '127.0.0.1:' + current.selected }]) {
      const response = await http(current.selected, '/api/health', headers);
      assert.equal(response.status, 403); assert.equal(response.headers['access-control-allow-origin'], undefined);
    }
    const options = await http(current.selected, '/api/health', { Origin: current.origin, 'Access-Control-Request-Method': 'GET' }, 'OPTIONS');
    assert.equal(options.status, 204); assert.equal(options.headers['access-control-allow-origin'], current.origin);
    const pollingPath = '/socket.io/?EIO=4&transport=polling';
    const polling = await http(current.selected, pollingPath, { Origin: current.origin });
    assert.equal(polling.status, 200); assert.equal(polling.headers['access-control-allow-origin'], current.origin);
    const sid = JSON.parse(polling.body.slice(1)).sid;
    for (const suffix of ['', '&sid=' + encodeURIComponent(sid)]) {
      const response = await http(current.selected, pollingPath + suffix, { Origin: 'http://attacker.example' });
      assert([400, 403].includes(response.status)); assert.equal(response.headers['access-control-allow-origin'], undefined);
    }
    assert([400, 403].includes((await http(current.selected, pollingPath, { Origin: current.origin, Host: 'attacker.example:' + current.selected })).status));
    assert([400, 403].includes((await http(current.selected, pollingPath, { Origin: 'null', 'Access-Control-Request-Method': 'GET' }, 'OPTIONS')).status));
    for (const allowed of [true, false]) {
      const socket = io(current.origin, { transports: ['websocket'], extraHeaders: { Origin: allowed ? current.origin : 'http://attacker.example' }, forceNew: true, reconnection: false, autoConnect: false, timeout: 1500 });
      clients.push(socket);
      const result = await new Promise<string>(resolve => { socket.once('connect', () => resolve('connected')); socket.once('connect_error', () => resolve('rejected')); socket.connect(); });
      assert.equal(result, allowed ? 'connected' : 'rejected'); socket.disconnect();
    }
    const stopped = exits(current.child); current.child.send({ type: 'svoya:stop' }); assert.equal(await stopped, 0);
    await assert.rejects(http(current.selected, '/api/health'));
    const disconnected = await launch(true); const gone = exits(disconnected.child); disconnected.child.disconnect(); assert.equal(await gone, 0);
    const legacy = await launch(false);
    const normal = await http(legacy.selected, '/api/health', { Host: 'normal-server.example', Origin: 'https://normal-client.example' });
    assert.equal(normal.status, 200); assert.equal(normal.headers['access-control-allow-origin'], '*');
    const busy = await launch(true, legacy.selected);
    assert.deepEqual(busy.messages[0], { type: 'svoya:error', code: 'EADDRINUSE' });
    assert(!busy.messages.some(value => value.type === 'svoya:ready'));
    assert.equal(await exits(busy.child), 1);
  } finally {
    clients.forEach(socket => socket.disconnect());
    await Promise.all(children.map(async child => { if (child.exitCode === null && child.signalCode === null) { child.kill('SIGTERM'); await exits(child); } }));
    await rm(data, { recursive: true, force: true });
  }
});