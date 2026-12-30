import { spawn, spawnSync } from 'node:child_process';

export function stopChild(child, signal = 'SIGTERM', { platform = process.platform, run = spawnSync } = {}) {
  if (!child.pid || child.exitCode !== null || child.signalCode) return;
  if (platform === 'win32') run('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
  else child.kill(signal);
}

export function execute(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    const { onSpawn, inherit, ...settings } = options;
    const child = spawn(file, args, { windowsHide: true, ...settings, stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'] });
    onSpawn?.(child);
    let stdout = '', stderr = '';
    child.stdout?.on('data', chunk => { stdout += chunk; });
    child.stderr?.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
}

export function npmCommand(args, env = process.env, platform = process.platform) {
  if (env.npm_execpath) return [process.execPath, [env.npm_execpath, ...args]];
  // Only fixed, internal npm script arguments reach this fallback, never user input.
  if (platform === 'win32') return [env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `npm ${args.join(' ')}`]];
  return ['npm', args];
}

export async function checked(file, args, options = {}) {
  const result = await execute(file, args, options);
  if (result.code !== 0) throw new Error(`Не выполнено: ${file} ${args.join(' ')} (код ${result.code}).`);
  return result;
}