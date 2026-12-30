import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';

const virtual = /^(lo\d*|docker\d*|br-|veth|virbr|vbox|vmnet|vmware|vethernet|wsl|tun|tap|utun|wg\d*|tailscale|zerotier|zt[a-z0-9]|hamachi|ppp|ipsec|awdl|llw|bridge)|vpn|virtual|hyper-v/i;
const number = address => address.split('.').reduce((result, part) => (result * 256 + Number(part)) >>> 0, 0);
const addressOf = value => [24, 16, 8, 0].map(bits => (value >>> bits) & 255).join('.');

export function privateIPv4(address) {
  if (isIP(address) !== 4) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

export function subnet(address, mask) {
  if (!privateIPv4(address) || isIP(mask) !== 4) throw new Error('Нужны IPv4 домашней сети и корректная маска.');
  const bits = number(mask).toString(2).padStart(32, '0');
  if (!/^1+0*$/.test(bits)) throw new Error('Маска сети должна быть непрерывной.');
  const prefix = bits.indexOf('0') < 0 ? 32 : bits.indexOf('0');
  const start = (number(address) & number(mask)) >>> 0;
  const end = (start | (~number(mask) >>> 0)) >>> 0;
  if (!privateIPv4(addressOf(start)) || !privateIPv4(addressOf(end))) throw new Error('Подсеть выходит за пределы домашней сети.');
  return `${addressOf(start)}/${prefix}`;
}

export function lanAddresses(interfaces = networkInterfaces()) {
  const seen = new Set();
  return Object.entries(interfaces).flatMap(([name, addresses]) => {
    if (virtual.test(name)) return [];
    return (addresses ?? []).flatMap(info => {
      if (info.family !== 'IPv4' || info.internal || !privateIPv4(info.address) || seen.has(info.address)) return [];
      try {
        const cidr = subnet(info.address, info.netmask);
        seen.add(info.address);
        return [{ name, address: info.address, cidr }];
      } catch { return []; }
    });
  }).sort((a, b) => a.name.localeCompare(b.name) || a.address.localeCompare(b.address));
}

export function validOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error('Адрес для ссылок должен быть полным http(s) origin, например http://192.168.1.5:3001.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash || url.hostname.startsWith('.') || url.hostname.includes('*') || ['0.0.0.0', '[::]'].includes(url.hostname)) {
    throw new Error('Адрес для ссылок не должен содержать код доступа, путь, параметры или фрагмент.');
  }
  return url.origin;
}

export function portNumber(value) {
  if (!/^\d+$/.test(String(value)) || Number(value) < 1024 || Number(value) > 65535) throw new Error('Порт должен быть целым числом от 1024 до 65535.');
  return Number(value);
}

export async function selectNetwork({ addresses, address, choose }) {
  if (address) {
    const selected = addresses.find(candidate => candidate.address === address);
    if (!selected) throw new Error('--address должен совпадать с доступным адресом физической домашней сети. VPN и виртуальные адаптеры исключены.');
    return selected;
  }
  if (addresses.length === 1) return addresses[0];
  if (!addresses.length) throw new Error('Домашняя IPv4-сеть не найдена. Подключитесь к Wi-Fi/Ethernet или запустите npm start -- --localhost.');
  if (!choose) throw new Error('Найдено несколько сетей. Выберите адрес: npm start -- --address=192.168.x.x (адреса перечислены выше).');
  const answer = await choose(addresses);
  const index = Number(answer) - 1;
  if (!/^\d+$/.test(answer) || !addresses[index]) throw new Error('Не выбран номер домашней сети.');
  return addresses[index];
}

export function parseOptions(args, env = process.env) {
  const options = { mode: 'start', firewall: 'auto', localhost: false, noBuild: false };
  if (['start', 'dev', 'docker'].includes(args[0])) options.mode = args.shift();
  const values = new Set(['port', 'address', 'share-origin', 'firewall', 'data-dir']);
  for (let index = 0; index < args.length; index++) {
    const [key, inline] = args[index].split(/=(.*)/s);
    if (key === '--help') { options.help = true; continue; }
    if (key === '--localhost') { options.localhost = true; continue; }
    if (key === '--no-build') { options.noBuild = true; continue; }
    if (!key.startsWith('--') || !values.has(key.slice(2))) throw new Error(`Неизвестный параметр: ${key}`);
    const value = inline ?? args[++index];
    if (!value || value.startsWith('--')) throw new Error(`Нужно значение для ${key}`);
    options[key.slice(2)] = value;
  }
  options.port = portNumber(options.port ?? (options.mode === 'dev' ? env.DEV_PORT ?? 5173 : env.PORT ?? 3001));
  options.backendPort = options.mode === 'dev' ? portNumber(env.PORT ?? 3001) : options.port;
  options.host = options.localhost ? '127.0.0.1' : env.HOST ?? '0.0.0.0';
  options.lan = !['127.0.0.1', 'localhost', '::1'].includes(options.host);
  if (!['auto', 'skip', 'dry-run'].includes(options.firewall)) throw new Error('--firewall: auto, skip или dry-run.');
  const origin = options['share-origin'] ?? env.SHARE_ORIGIN ?? env.PUBLIC_ORIGIN;
  options.origin = origin ? validOrigin(origin) : null;
  if (options.localhost && options.address) throw new Error('--localhost и --address несовместимы.');
  if (options.mode === 'dev' && options.port === options.backendPort) throw new Error('Frontend и backend в dev должны использовать разные порты.');
  return options;
}