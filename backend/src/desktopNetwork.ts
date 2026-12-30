import type { IncomingMessage, ServerResponse } from 'node:http';
import { BlockList, isIP } from 'node:net';
import type { CorsOptionsDelegate } from 'cors';

const loopbacks = new Set(['localhost', '127.0.0.1', '[::1]']);
const ipv4Number = (address: string) => address.split('.').reduce((result, part) => result * 256 + Number(part), 0);
const ipv4Address = (value: number) => [24, 16, 8, 0].map(bits => (value >>> bits) & 255).join('.');
function privateIPv4(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export interface DesktopNetworkPolicy {
  allows(request: IncomingMessage): boolean;
  middleware(request: IncomingMessage, response: ServerResponse, next: () => void): void;
  cors: CorsOptionsDelegate;
}

/** Opt-in desktop boundary. Ordinary VPS/npm deployments keep their existing behavior. */
export function desktopNetworkPolicy(env: NodeJS.ProcessEnv, port: number): DesktopNetworkPolicy | null {
  if (env.DESKTOP_ALLOWED_ORIGINS === undefined) {
    if (env.DESKTOP_LAN_CIDR !== undefined) throw new Error('DESKTOP_LAN_CIDR requires DESKTOP_ALLOWED_ORIGINS');
    return null;
  }
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Desktop PORT must be an explicit port from 1024 to 65535');
  let raw: unknown;
  try { raw = JSON.parse(env.DESKTOP_ALLOWED_ORIGINS); } catch { throw new Error('DESKTOP_ALLOWED_ORIGINS must be a JSON array of exact HTTP origins'); }
  if (!Array.isArray(raw) || !raw.length || raw.length > 4) throw new Error('Desktop origins must contain loopback origins and at most one LAN address');
  const origins = new Set<string>();
  const hosts = new Set<string>();
  const lan = new Set<string>();
  for (const value of raw) {
    let url: URL;
    try { url = new URL(value); } catch { throw new Error('Invalid desktop origin'); }
    if (typeof value !== 'string' || value !== url.origin || url.protocol !== 'http:' || Number(url.port) !== port || url.username || url.password || (!loopbacks.has(url.hostname) && !privateIPv4(url.hostname))) throw new Error('Desktop origins must be canonical HTTP loopback or private IPv4 origins on the actual PORT');
    origins.add(value);
    hosts.add(url.host);
    if (!loopbacks.has(url.hostname)) lan.add(url.hostname);
  }
  if (lan.size > 1 || origins.size !== raw.length) throw new Error('Desktop origins must be unique and use at most one LAN address');
  if (!origins.has(`http://127.0.0.1:${port}`)) throw new Error('Desktop origins must include the native loopback probe origin');
  const peers = new BlockList();
  peers.addSubnet('127.0.0.0', 8, 'ipv4');
  peers.addAddress('::1', 'ipv6');
  if (lan.size) {
    const match = /^(\d+\.\d+\.\d+\.\d+)\/(\d{1,2})$/.exec(env.DESKTOP_LAN_CIDR ?? '');
    if (!match || !privateIPv4(match[1])) throw new Error('A LAN desktop origin requires DESKTOP_LAN_CIDR from the selected private interface');
    const prefix = Number(match[2]);
    if (prefix < 1 || prefix > 32 || String(prefix) !== match[2]) throw new Error('Invalid desktop LAN prefix');
    const start = ipv4Number(match[1]);
    const mask = (0xffffffff << (32 - prefix)) >>> 0;
    const end = (start | (~mask >>> 0)) >>> 0;
    if (((start & mask) >>> 0) !== start || !privateIPv4(ipv4Address(end))) throw new Error('Desktop LAN CIDR must be a canonical subnet entirely inside a private range');
    const network = new BlockList();
    network.addSubnet(match[1], prefix, 'ipv4');
    if (![...lan].every(address => network.check(address, 'ipv4'))) throw new Error('Desktop LAN origin must belong to DESKTOP_LAN_CIDR');
    peers.addSubnet(match[1], prefix, 'ipv4');
  } else if (env.DESKTOP_LAN_CIDR !== undefined) throw new Error('DESKTOP_LAN_CIDR requires a selected LAN origin');
  const share = env.SHARE_ORIGIN || env.PUBLIC_ORIGIN;
  if (share && !origins.has(share)) throw new Error('Desktop SHARE_ORIGIN must be one of DESKTOP_ALLOWED_ORIGINS');

  function allows(request: IncomingMessage): boolean {
    const host = request.headers.host;
    const origin = request.headers.origin;
    let peer = request.socket.remoteAddress ?? '';
    if (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(peer)) peer = peer.slice(7);
    const family = isIP(peer);
    return typeof host === 'string' && hosts.has(host.toLowerCase()) &&
      (origin === undefined || (typeof origin === 'string' && origins.has(origin))) &&
      ((family === 4 && peers.check(peer, 'ipv4')) || (family === 6 && peers.check(peer, 'ipv6')));
  }
  return {
    allows,
    middleware(request, response, next) {
      if (allows(request)) return next();
      response.writeHead(403, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify({ error: 'Forbidden desktop request' }));
    },
    cors(request, callback) {
      // The delegate runs for every Engine.IO request, including polling with a
      // previously issued SID, preflights and WebSocket upgrades.
      if (!('socket' in request) || !request.socket || !allows(request as IncomingMessage)) return callback(new Error('Forbidden desktop request'));
      callback(null, { origin: typeof request.headers.origin === 'string' ? request.headers.origin : false, methods: ['GET', 'POST'] });
    },
  };
}