import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm, stat, symlink } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { lanAddresses, parseOptions, selectNetwork, subnet, validOrigin } from '../lan/network.mjs';
import { credentials } from '../lan/credentials.mjs';
import { firewallPlan, setupFirewall } from '../lan/firewall.mjs';
import { npmCommand, stopChild } from '../lan/process.mjs';

const network = { name: 'Wi-Fi', address: '192.168.10.42', cidr: '192.168.10.0/24' };
const iface = (address, netmask = '255.255.255.0') => ({ address, netmask, family: 'IPv4', internal: false });
const config = { network, port: 3456, nodePath: 'C:\\Program Files\\nodejs\\node.exe' };
const psScript = command => Buffer.from(command[1].at(-1), 'base64').toString('utf16le');

test('LAN selection excludes loopback/link-local/public, Docker/VM/VPN; keeps real private IPv4 and exact subnets', async () => {
  const found = lanAddresses({
    'Wi-Fi': [iface('192.168.10.42'), iface('fe80::1'), { ...iface('127.0.0.1'), internal: true }],
    Ethernet: [iface('10.2.3.4', '255.255.0.0'), iface('169.254.1.1'), iface('203.0.113.7')],
    docker0: [iface('172.17.0.1')], 'br-a1': [iface('172.18.0.1')], utun4: [iface('10.0.1.1')],
    'vEthernet (WSL)': [iface('172.19.0.1')], 'Tailscale Tunnel': [iface('100.64.1.1')],
    'Work VPN': [iface('10.4.0.1')], VMware: [iface('192.168.20.1')],
  });
  assert.deepEqual(found.map(item => item.address), ['10.2.3.4', '192.168.10.42']);
  assert.equal(subnet('10.2.3.4', '255.255.0.0'), '10.2.0.0/16');
  assert.throws(() => subnet('192.168.10.42', '255.0.0.0'));
  assert.throws(() => subnet('192.168.10.42', '255.0.255.0'));
  assert.equal(await selectNetwork({ addresses: [network] }), network);
  await assert.rejects(selectNetwork({ addresses: [] }), /не найдена/);
  await assert.rejects(selectNetwork({ addresses: found }), /несколько сетей/);
  assert.equal((await selectNetwork({ addresses: found, choose: async () => '2' })).address, network.address);
  assert.equal((await selectNetwork({ addresses: found, address: network.address })).address, network.address);
  await assert.rejects(selectNetwork({ addresses: found, address: '127.0.0.1' }));
});

test('local defaults expose one LAN port; explicit production HOST and localhost override never request LAN', () => {
  assert.equal(parseOptions([], {}).host, '0.0.0.0');
  assert.equal(parseOptions([], {}).port, 3001);
  const dev = parseOptions(['dev', '--port=5188'], { PORT: '3099' });
  assert.equal(dev.port, 5188); assert.equal(dev.backendPort, 3099);
  assert.equal(parseOptions([], { NODE_ENV: 'production', HOST: '127.0.0.1', PORT: '3520' }).lan, false);
  assert.equal(parseOptions(['--localhost'], {}).host, '127.0.0.1');
  assert.throws(() => parseOptions(['--port=80'], {}));
  assert.throws(() => parseOptions(['dev', '--port=3001'], {}));
  assert.throws(() => parseOptions(['--firewall=disable'], {}));
  for (const bad of ['http://name:secret@192.168.1.2:3001', 'http://home/?code=secret', 'file:///tmp/x', 'http://home/path', 'http://home/#secret', 'http://.example.com', 'http://0.0.0.0:3001']) assert.throws(() => validOrigin(bad));
  assert.equal(validOrigin('http://192.168.1.2:3001/'), 'http://192.168.1.2:3001');
  assert.equal(parseOptions([], { PUBLIC_ORIGIN: 'https://game.example' }).origin, 'https://game.example');
  assert.deepEqual(npmCommand(['run', 'build'], { npm_execpath: 'C:\\npm cli.js' }, 'win32'), [process.execPath, ['C:\\npm cli.js', 'run', 'build']]);
  const stopped = [];
  stopChild({ pid: 12345, exitCode: null }, 'SIGTERM', { platform: 'win32', run: (...args) => stopped.push(args) });
  assert.deepEqual(stopped[0].slice(0, 2), ['taskkill.exe', ['/PID', '12345', '/T', '/F']]);
  stopChild({ pid: 12345, exitCode: 0 }, 'SIGTERM', { platform: 'win32', run: () => { throw new Error('Never kill a completed child'); } });
});

test('generated credential persists privately and never enters exported connection configuration', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lan-credential-'));
  try {
    const first = await credentials(directory);
    assert(first.passcode.length >= 24);
    assert.equal((await readFile(first.file, 'utf8')).trim(), first.passcode);
    assert.equal((await credentials(directory)).passcode, first.passcode);
    if (process.platform !== 'win32') {
      assert.equal((await stat(directory)).mode & 0o777, 0o700);
      assert.equal((await stat(first.file)).mode & 0o777, 0o600);
    }
    assert.deepEqual(await credentials(directory, 'env-only-fixture'), { passcode: 'env-only-fixture', file: null });
    if (process.platform !== 'win32') {
      await rm(first.file);
      await symlink(path.join(directory, 'unrelated'), first.file);
      await assert.rejects(credentials(directory), /Небезопасный/);
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('Windows credential file is ACL-restricted before writing the generated code', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'lan-win-credential-'));
  const commands = [];
  try {
    const result = await credentials(directory, null, { platform: 'win32', run: async (file, args) => {
      commands.push([file, args]);
      assert.equal(await readFile(path.join(directory, 'host-access.txt'), 'utf8'), '');
      return { code: 0, stdout: file === 'whoami.exe' ? '"PC\\Player","S-1-5-21-123-456-789-1001"' : '' };
    } });
    assert(result.passcode.length >= 24);
    const acl = psScript(commands[1]);
    assert.match(acl, /S-1-5-21-123-456-789-1001/);
    assert.match(acl, /SetAccessRuleProtection\(\$true,\$false\)/);
    assert.match(acl, /Set-Acl -LiteralPath/);
    assert.match(acl, /FullControl/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('firewall plans scope Windows to Private+LocalSubnet+interface+program and Linux to exact home subnet+port', () => {
  const win = firewallPlan('windows', config);
  const elevate = psScript(win.apply[0]);
  const payload = elevate.match(/'([A-Za-z0-9+/=]+)'\); exit/)?.[1];
  assert(payload);
  const script = Buffer.from(payload, 'base64').toString('utf16le');
  assert.match(script, /-Profile Private/); assert.match(script, /-RemoteAddress LocalSubnet/);
  assert.match(script, /-LocalPort 3456/); assert.match(script, /-InterfaceAlias 'Wi-Fi'/);
  assert.match(script, /-Program 'C:\\Program Files\\nodejs\\node.exe'/);
  assert.match(script, /Get-NetFirewallRule/); assert.match(script, /if\(\$r\)/);
  assert.doesNotMatch(script, /Set-NetConnectionProfile|-Profile (?:Any|Public)|Disable|Set-NetFirewallProfile/);
  assert.match(elevate, /-Verb RunAs -Wait/);
  assert.equal(firewallPlan('windows', config).name, win.name);
  const docker = firewallPlan('windows', { ...config, docker: true });
  assert.doesNotMatch(docker.display, /-Program/);
  const ufw = firewallPlan('ufw', config);
  assert.deepEqual(ufw.apply[0][1].slice(0, 7), ['--', 'ufw', 'allow', 'in', 'on', 'Wi-Fi', 'proto']);
  assert.match(ufw.display, /192\.168\.10\.0\/24/); assert.match(ufw.display, /192\.168\.10\.42/);
  const firewalld = firewallPlan('firewalld', { ...config, zone: 'home' });
  assert.equal(firewalld.stages.length, 2);
  assert.match(firewalld.display, /source address="192\.168\.10\.0\/24"/);
  assert.match(firewalld.display, /destination address="192\.168\.10\.42"/);
  for (const text of [win.display, ufw.display, firewalld.display]) assert.doesNotMatch(text, /0\.0\.0\.0|0\/0|remoteip=any|--reload|--disable|--reset|Profile Public/);
  assert.throws(() => firewallPlan('ufw', { ...config, network: { ...network, cidr: '0.0.0.0/0' } }));
  assert.throws(() => firewallPlan('ufw', { ...config, network: { ...network, cidr: '192.168.99.0/24' } }));
  const mac = firewallPlan('macos', { ...config, nodePath: "/Users/Player's Folder/node" });
  assert.match(mac.summary, /шире одного порта/);
  assert.match(mac.apply[0][1][1], /with administrator privileges/);
  assert.doesNotMatch(mac.display, /--setglobalstate|--setblockall|--setstealthmode/);
});

test('dry-run never executes a firewall probe or mutation; noninteractive never escalates', async () => {
  for (const platform of ['linux', 'win32', 'darwin']) {
    const logs = [];
    assert.equal(await setupFirewall(config, { platform, mode: 'dry-run', run: () => { throw new Error('must not execute'); }, log: text => logs.push(text) }), 'dry-run');
    assert(logs.length);
  }
  const calls = [];
  assert.equal(await setupFirewall(config, { platform: 'win32', interactive: false, log() {}, run: async (file, args) => {
    calls.push([file, args]); return { code: 0, stdout: 'MISSING' };
  } }), 'needs-approval');
  assert.equal(calls.length, 1);
  assert.doesNotMatch(psScript(calls[0]), /RunAs|New-NetFirewallRule/);
});

test('existing Windows/firewalld permissions avoid elevation; UFW command is itself idempotent', async () => {
  let calls = [];
  assert.equal(await setupFirewall(config, { platform: 'win32', interactive: true, log() {}, run: async (...command) => {
    calls.push(command); return { code: 0, stdout: 'READY' };
  } }), 'ready');
  assert.equal(calls.length, 1);
  calls = [];
  assert.equal(await setupFirewall(config, { platform: 'linux', interactive: true, log() {}, run: async (file, args) => {
    calls.push([file, args]);
    return { code: 0, stdout: args.includes('--state') ? 'running' : args[0].startsWith('--get-zone') ? 'home' : '' };
  } }), 'configured');
  assert.equal(calls.length, 4); assert(!calls.some(([file]) => file === 'sudo'));
  calls = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    await setupFirewall(config, { platform: 'linux', interactive: true, log() {}, read: async () => 'ENABLED=yes\n', run: async (file, args) => {
      calls.push([file, args]);
      return file === 'firewall-cmd' ? { code: 1, stdout: '' } : file === 'ufw' ? { code: 1, stdout: '' } : { code: 0, stdout: 'Skipping adding existing rule' };
    } });
  }
  const changes = calls.filter(([file]) => file === 'sudo');
  assert.equal(changes.length, 2); assert.deepEqual(changes[0], changes[1]);
});

test('refused system approval reports a concrete status and never broadens or retries the rule', async () => {
  let count = 0;
  assert.equal(await setupFirewall(config, { platform: 'win32', interactive: true, log() {}, run: async () => ({ code: count++ ? 1 : 0, stdout: 'MISSING' }) }), 'failed');
  assert.equal(count, 2);
});

test('Windows Public profile is never switched or escalated; macOS permission is scoped to the app', async () => {
  let calls = [];
  assert.equal(await setupFirewall(config, { platform: 'win32', interactive: true, log() {}, run: async (...command) => {
    calls.push(command); return { code: 0, stdout: 'PUBLIC' };
  } }), 'needs-private-network');
  assert.equal(calls.length, 1);
  calls = [];
  assert.equal(await setupFirewall(config, { platform: 'darwin', interactive: true, log() {}, run: async (file, args) => {
    calls.push([file, args]);
    return { code: 0, stdout: args.includes('--getglobalstate') ? 'Firewall is enabled. (State = 1)' : 'The application is not blocked' };
  } }), 'ready');
  assert.equal(calls.length, 3); assert(!calls.some(([file]) => file === 'osascript'));
  calls = [];
  assert.equal(await setupFirewall(config, { platform: 'linux', interactive: true, log() {}, read: async () => 'ENABLED=yes', run: async (file, args) => {
    calls.push([file, args]); return { code: file === 'ufw' ? 0 : 1, stdout: file === 'ufw' ? 'Status: inactive' : '' };
  } }), 'inactive');
  assert(!calls.some(([file]) => file === 'sudo'));
});