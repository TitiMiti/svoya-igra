import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline/promises';
import { spawn } from 'node:child_process';
import { lanAddresses, parseOptions, selectNetwork } from './lan/network.mjs';
import { credentials, defaultDataDir } from './lan/credentials.mjs';
import { setupFirewall } from './lan/firewall.mjs';
import { checked, execute, npmCommand, stopChild } from './lan/process.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const children = [];
const lifecycle = new AbortController();
let stopping = false;
function stop(signal = 'SIGTERM') {
  if (stopping) return;
  stopping = true;
  for (const child of children) stopChild(child, signal);
  lifecycle.abort();
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop(signal));
const commandOptions = options => ({ ...options, signal: lifecycle.signal, onSpawn: child => children.push(child) });
const runCommand = (file, args, options) => execute(file, args, commandOptions(options));
const runChecked = (file, args, options) => checked(file, args, commandOptions(options));

async function available(port, host) {
  await new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', () => reject(new Error(`Порт ${port} уже занят или адрес ${host} недоступен. Выберите --port=номер.`)));
    server.listen(port, host, () => server.close(resolve));
  });
}

function start(file, args, options) {
  if (stopping) throw new Error('Запуск отменён.');
  const child = spawn(file, args, { stdio: 'inherit', windowsHide: true, ...options });
  children.push(child);
  child.on('error', error => { console.error(`Не удалось запустить приложение: ${error.message}`); process.exitCode = 1; stop(); });
  child.on('exit', code => { if (!stopping) { process.exitCode = code || 1; stop(); } });
  return child;
}

async function ready(url) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (stopping) throw new Error('Приложение завершилось до готовности.');
    try { if ((await fetch(url, { signal: AbortSignal.timeout(300) })).ok) return; } catch { /* still starting */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Приложение не запустилось за 20 секунд.');
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  if (options.help) {
    console.log('Своя игра: npm start | npm run dev | npm run docker\nПараметры после --: --localhost, --address=192.168.1.5, --port=3001, --data-dir=папка, --share-origin=http://адрес:порт, --firewall=auto|dry-run|skip, --no-build.\nПо умолчанию доступна домашняя сеть. Код ведущего сохраняется в закрытом host-access.txt, в консоль не выводится.');
    return;
  }
  const addresses = options.lan ? lanAddresses() : [];
  let selected = null;
  if (options.lan) {
    console.log('Домашние сети:');
    addresses.forEach((item, index) => console.log(`  ${index + 1}. ${item.name}: http://${item.address}:${options.port} (${item.cidr})`));
    selected = await selectNetwork({
      addresses, address: options.address ?? (options.host !== '0.0.0.0' && options.host !== '::' ? options.host : undefined),
      choose: process.stdin.isTTY ? async () => {
        const prompt = createInterface({ input: process.stdin, output: process.stdout });
        try { return (await prompt.question('Номер домашней сети для игроков: ', { signal: lifecycle.signal })).trim(); } finally { prompt.close(); }
      } : undefined,
    });
  }
  const origin = options.origin ?? (selected ? `http://${selected.address}:${options.port}` : options.mode === 'docker' ? `http://localhost:${options.port}` : null);
  const dataDir = path.resolve(options['data-dir'] ?? process.env.DATA_DIR ?? defaultDataDir());
  const access = await credentials(dataDir, process.env.HOST_PASSCODE, { run: runCommand });
  if (access.file) console.log(`Код ведущего — в закрытом файле: ${access.file}\nОткройте его на этом компьютере и введите код на главной странице. Игрокам код не нужен.`);
  const env = {
    ...process.env, HOST: options.mode === 'dev' ? '127.0.0.1' : options.host,
    PORT: String(options.backendPort), DATA_DIR: dataDir, HOST_PASSCODE: access.passcode,
    LAUNCHER_MANAGED: 'true', SHARE_ORIGIN: origin ?? '',
  };
  // An explicit loopback HOST never triggers network discovery or firewall work.
  await available(options.port, options.host);
  if (options.mode === 'dev') await available(options.backendPort, '127.0.0.1');
  if (options.mode !== 'docker' && !options.noBuild) {
    for (const project of ['backend', 'frontend']) {
      if (!existsSync(path.join(root, project, 'node_modules'))) {
        await runChecked(...npmCommand(['ci', '--prefix', project]), { cwd: root, inherit: true });
      }
    }
    if (options.mode === 'start') await runChecked(...npmCommand(['run', 'build']), { cwd: root, inherit: true });
  }
  if (options.mode === 'start' && (!existsSync(path.join(root, 'backend/dist/index.js')) || !existsSync(path.join(root, 'backend/public/index.html')))) {
    throw new Error('Нет готовой сборки. Запустите npm start без --no-build.');
  }
  if (selected) await setupFirewall({ network: selected, port: options.port, docker: options.mode === 'docker' }, { mode: options.firewall, run: runCommand });
  if (options.mode === 'docker') {
    // Docker cannot discover the host's Wi-Fi address from its bridge network.
    await runChecked('docker', ['compose', 'up', '--build', '-d'], {
      cwd: root, inherit: true, env: { ...env, LAN_BIND: options.host, LAN_PORT: String(options.port), PORT: '3001', SHARE_ORIGIN: origin ?? '' },
    });
    console.log(`Игра запущена в Docker. Остановить: npm run docker:stop`);
  } else {
    const backend = path.join(root, 'backend');
    start(process.execPath, options.mode === 'dev' ? ['--watch', '--import', 'tsx', 'src/index.ts'] : ['dist/index.js'], { cwd: backend, env });
    const probeHost = options.mode === 'dev' || ['0.0.0.0', '::', 'localhost'].includes(options.host) ? '127.0.0.1' : options.host;
    await ready(`http://${probeHost.includes(':') ? `[${probeHost}]` : probeHost}:${options.backendPort}/api/health`);
    if (options.mode === 'dev') {
      start(process.execPath, [path.join(root, 'frontend/node_modules/vite/bin/vite.js'), '--host', options.host, '--port', String(options.port), '--strictPort'], {
        cwd: path.join(root, 'frontend'), env: { ...env, DEV_BACKEND_PORT: String(options.backendPort) },
      });
      const frontendProbe = ['0.0.0.0', '::', 'localhost'].includes(options.host) ? '127.0.0.1' : options.host;
      await ready(`http://${frontendProbe.includes(':') ? `[${frontendProbe}]` : frontendProbe}:${options.port}/`);
    }
  }
  const localHost = ['0.0.0.0', '::', '127.0.0.1', 'localhost'].includes(options.host) ? 'localhost' : options.host.includes(':') ? `[${options.host}]` : options.host;
  console.log(`\nСвоя игра готова.\n  На этом компьютере: http://${localHost}:${options.port}`);
  if (origin) console.log(`  Для игроков и табло: ${origin}`);
  else console.log('  Доступ только с этого компьютера.');
  console.log(`  Пакеты и медиа: ${options.mode === 'docker' ? 'Docker volume svoya_igra_data (/app/data)' : dataDir}\n`);
}

main().catch(error => { if (!stopping) { console.error(`Своя игра: ${error.message}`); process.exitCode = 1; stop(); } });