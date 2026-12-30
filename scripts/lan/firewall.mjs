import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { execute } from './process.mjs';
import { portNumber, privateIPv4, subnet } from './network.mjs';

const psQuote = text => `'${text.replaceAll("'", "''")}'`;
const shellQuote = text => `'${text.replaceAll("'", "'\\''")}'`;
const encoded = text => Buffer.from(text, 'utf16le').toString('base64');
const powershell = script => ['powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded(script)]];

function safeNetwork(network) {
  if (!network || !privateIPv4(network.address) || !network.name || /[\r\n\0]/.test(network.name)) throw new Error('Для файрвола нужна выбранная домашняя сеть.');
  const [base, rawPrefix] = network.cidr.split('/');
  const prefix = Number(rawPrefix);
  if (!/^\d+$/.test(rawPrefix) || prefix < 8 || prefix > 32) throw new Error('Некорректная подсеть файрвола.');
  const mask = [24, 16, 8, 0].map(bits => ((0xffffffff << (32 - prefix)) >>> bits) & 255).join('.');
  if (subnet(network.address, mask) !== network.cidr || !privateIPv4(base)) throw new Error('Правило не соответствует выбранной домашней подсети.');
}

export function firewallPlan(kind, { network, port, nodePath = process.execPath, docker = false, zone = 'home' }) {
  safeNetwork(network);
  port = portNumber(port);
  if (!/^[\w-]+$/.test(zone)) throw new Error('Некорректная зона firewalld.');
  const id = createHash('sha256').update(`${network.name}:${network.address}:${port}:${docker ? 'docker' : nodePath}`).digest('hex').slice(0, 12);
  const name = `SvoyaIgra-LAN-${port}-${id}`;
  if (kind === 'windows') {
    const application = docker ? '' : ` -Program ${psQuote(nodePath)}`;
    const filters = `-Direction Inbound -Action Allow -Enabled True -Profile Private -Protocol TCP -LocalPort ${port} -LocalAddress ${psQuote(network.address)} -RemoteAddress LocalSubnet -InterfaceAlias ${psQuote(network.name)}${application}`;
    const valid = `$p=$r|Get-NetFirewallPortFilter; $a=$r|Get-NetFirewallAddressFilter; $i=$r|Get-NetFirewallInterfaceFilter; $app=$r|Get-NetFirewallApplicationFilter; if($r.Enabled -eq 'True' -and $r.Profile -eq 'Private' -and $r.Direction -eq 'Inbound' -and $r.Action -eq 'Allow' -and $p.Protocol -eq 'TCP' -and $p.LocalPort -eq '${port}' -and @($a.LocalAddress).Count -eq 1 -and $a.LocalAddress -eq ${psQuote(network.address)} -and @($a.RemoteAddress).Count -eq 1 -and $a.RemoteAddress -eq 'LocalSubnet' -and @($i.InterfaceAlias).Count -eq 1 -and $i.InterfaceAlias -eq ${psQuote(network.name)}${docker ? '' : ` -and $app.Program -eq ${psQuote(nodePath)}`}) { Write-Output 'READY' } else { throw 'Existing application rule differs from the requested home-network rule. Review it in Windows Firewall.' }`;
    const probe = `$ErrorActionPreference='Stop'; if(-not (Get-NetConnectionProfile -InterfaceAlias ${psQuote(network.name)} | Where-Object NetworkCategory -eq 'Private')) { Write-Output 'PUBLIC'; exit 0 }; $r=Get-NetFirewallRule -Name ${psQuote(name)} -ErrorAction SilentlyContinue; if($r) { ${valid} } else { Write-Output 'MISSING' }`;
    const apply = `$ErrorActionPreference='Stop'; if(-not (Get-NetConnectionProfile -InterfaceAlias ${psQuote(network.name)} | Where-Object NetworkCategory -eq 'Private')) { throw 'Set this trusted home network to Private in Windows Settings, then retry. The app will not change its profile.' }; $r=Get-NetFirewallRule -Name ${psQuote(name)} -ErrorAction SilentlyContinue; if($r) { ${valid} } else { New-NetFirewallRule -Name ${psQuote(name)} -DisplayName 'Svoya igra - home network' ${filters} | Out-Null; Write-Output 'READY' }`;
    const elevate = `$p=Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList @('-NoProfile','-NonInteractive','-EncodedCommand','${encoded(apply)}'); exit $p.ExitCode`;
    return { kind, name, summary: `Windows: TCP ${port}, Private, LocalSubnet, ${network.name} / ${network.address}${docker ? '' : ', только этот Node'}. При необходимости появится UAC.`, probe: powershell(probe), apply: [powershell(elevate)], display: `New-NetFirewallRule -Name '${name}' ${filters}` };
  }
  if (kind === 'ufw') {
    const args = ['--', 'ufw', 'allow', 'in', 'on', network.name, 'proto', 'tcp', 'from', network.cidr, 'to', network.address, 'port', String(port), 'comment', name];
    return { kind, name, summary: `UFW: TCP ${port}, только ${network.cidr} → ${network.address}, интерфейс ${network.name}. Может потребоваться пароль администратора.`, apply: [['sudo', args]], display: ['sudo', ...args].map(shellQuote).join(' ') };
  }
  if (kind === 'firewalld') {
    const rule = `rule family="ipv4" source address="${network.cidr}" destination address="${network.address}" port port="${port}" protocol="tcp" accept`;
    const stages = [[], ['--permanent']].map(extra => ({
      probe: ['firewall-cmd', [...extra, `--zone=${zone}`, `--query-rich-rule=${rule}`]],
      apply: ['sudo', ['--', 'firewall-cmd', ...extra, `--zone=${zone}`, `--add-rich-rule=${rule}`]],
    }));
    return { kind, name, summary: `firewalld: TCP ${port}, только ${network.cidr} → ${network.address}, зона ${zone}; без перезагрузки остальных правил.`, stages, display: stages.map(stage => [stage.apply[0], ...stage.apply[1]].map(shellQuote).join(' ')).join('\n') };
  }
  if (kind === 'macos') {
    const app = docker ? '/Applications/Docker.app' : nodePath;
    const tool = '/usr/libexec/ApplicationFirewall/socketfilterfw';
    const command = `${tool} --add ${shellQuote(app)} && ${tool} --unblockapp ${shellQuote(app)}`;
    const appleString = JSON.stringify(command);
    return { kind, name, summary: `macOS: штатное разрешение входящих соединений для ${app}. Это разрешение приложения, оно шире одного порта/подсети. Появится системный запрос администратора.`, probe: [tool, ['--getappblocked', app]], apply: [['osascript', ['-e', `do shell script ${appleString} with administrator privileges`]]], display: command };
  }
  throw new Error('Неизвестный файрвол.');
}

async function attempt(run, command) {
  try { return await run(command[0], command[1]); }
  catch { return { code: -1, stdout: '', stderr: '' }; }
}

export async function setupFirewall(config, {
  platform = process.platform, mode = 'auto', interactive = !!process.stdin.isTTY,
  run = execute, read = readFile, log = console.log,
} = {}) {
  if (mode === 'skip') { log('Файрвол: настройка пропущена (--firewall=skip).'); return 'skipped'; }
  if (mode === 'dry-run') {
    const kinds = platform === 'win32' ? ['windows'] : platform === 'darwin' ? ['macos'] : ['ufw', 'firewalld'];
    for (const kind of kinds) { const plan = firewallPlan(kind, config); log(`[dry-run] ${plan.summary}\n${plan.display}`); }
    return 'dry-run';
  }
  let kind, zone;
  if (platform === 'win32') kind = 'windows';
  else if (platform === 'darwin') {
    const state = await attempt(run, ['/usr/libexec/ApplicationFirewall/socketfilterfw', ['--getglobalstate']]);
    if (/State\s*=\s*0/.test(state.stdout)) { log('Файрвол macOS выключен; приложение его настройки не меняет.'); return 'inactive'; }
    if (!/State\s*=\s*1/.test(state.stdout)) { log('Не удалось определить состояние файрвола macOS. Проверьте разрешение входящих соединений в настройках системы.'); return 'unknown'; }
    const blockAll = await attempt(run, ['/usr/libexec/ApplicationFirewall/socketfilterfw', ['--getblockall']]);
    if (/block all.*\bon\b/i.test(blockAll.stdout)) { log('macOS блокирует все входящие соединения. Приложение не изменяло эту общую настройку; проверьте её в настройках системы.'); return 'blocked-by-system'; }
    kind = 'macos';
  } else if (platform === 'linux') {
    const firewalld = await attempt(run, ['firewall-cmd', ['--state']]);
    if (firewalld.code === 0 && firewalld.stdout.trim() === 'running') {
      kind = 'firewalld';
      const current = await attempt(run, ['firewall-cmd', [`--get-zone-of-interface=${config.network.name}`]]);
      zone = current.code === 0 ? current.stdout.trim() : '';
      if (!zone || zone === 'no zone') {
        const fallback = await attempt(run, ['firewall-cmd', ['--get-default-zone']]);
        zone = fallback.code === 0 ? fallback.stdout.trim() : '';
      }
      if (!/^[\w-]+$/.test(zone)) { log('Не удалось определить зону firewalld; настройте выбранный порт вручную.'); return 'unknown'; }
    } else {
      const ufw = await attempt(run, ['ufw', ['status']]);
      if (ufw.code === 0 && /Status:\s*inactive\b/i.test(ufw.stdout)) { log('UFW не активен; приложение не включает его и не меняет правила.'); return 'inactive'; }
      let enabled = /Status:\s*active\b/i.test(ufw.stdout);
      if (!enabled) {
        try { enabled = /^ENABLED=yes\s*$/m.test(await read('/etc/ufw/ufw.conf', 'utf8')); } catch { /* not installed */ }
      }
      if (enabled) kind = 'ufw';
      else if (/Status:\s*inactive\b/i.test(ufw.stdout)) { log('UFW не активен; приложение не включает его и не меняет правила.'); return 'inactive'; }
      else { log('Активный UFW/firewalld не обнаружен. Если связь блокирует другой файрвол, разрешите выбранный TCP-порт только в домашней сети.'); return 'unknown'; }
    }
  } else { log('Для этой ОС автоматическая настройка файрвола не поддерживается.'); return 'unsupported'; }
  const plan = firewallPlan(kind, { ...config, zone });
  const probe = plan.probe ? await attempt(run, plan.probe) : null;
  if (kind === 'windows' && probe?.code === 0 && probe.stdout.trim() === 'PUBLIC') {
    log('Windows: выбранная сеть имеет профиль Public. Если это ваша домашняя сеть, выберите Private в параметрах сети Windows и повторите запуск. Приложение не изменяло профиль или правила.');
    return 'needs-private-network';
  }
  if ((kind === 'windows' && probe?.code === 0 && probe.stdout.trim() === 'READY') ||
      (kind === 'macos' && probe?.code === 0 && /is not blocked/i.test(probe.stdout))) {
    log('Файрвол: разрешение приложения уже существует.'); return 'ready';
  }
  log(plan.summary);
  if (!interactive) {
    log(`Нет интерактивного терминала: правила не менялись. Запустите ту же команду в терминале для системного запроса или выполните правило самостоятельно:\n${plan.display}`);
    return 'needs-approval';
  }
  try {
    for (const stage of plan.stages ?? []) {
      if ((await attempt(run, stage.probe)).code !== 0) {
        const result = await run(stage.apply[0], stage.apply[1], { inherit: true });
        if (result.code !== 0) throw new Error('Системное подтверждение не получено.');
      }
    }
    for (const command of plan.apply ?? []) {
      const result = await run(command[0], command[1], { inherit: true });
      if (result.code !== 0) throw new Error('Системное подтверждение не получено.');
    }
    log('Файрвол: правило домашней сети применено. При недоступности проверьте, что устройства в одной Wi-Fi сети, а изоляция клиентов на роутере выключена.');
    return 'configured';
  } catch {
    log(`Файрвол: разрешение не удалось применить. Приложение запустится, но телефоны могут не подключиться. Разрешите входящие соединения в системе:\n${plan.display}`);
    return 'failed';
  }
}