import path from 'node:path';

export function powerShellEnvironment(parent = process.env) {
  const system = Object.entries(parent).find(([name]) => name.toLowerCase() === 'systemroot')?.[1] ?? 'C:\\Windows';
  if (!path.win32.isAbsolute(system)) throw Object.assign(new Error('Invalid system credential helper'), { code: 'DESKTOP_CREDENTIAL_HELPER_INVALID' });
  // Windows PowerShell 5.1 must not autoload a similarly named PowerShell 7 or
  // user module inherited from its parent shell. Keep every other variable.
  const env = Object.fromEntries(Object.entries(parent).filter(([name]) => name.toLowerCase() !== 'psmodulepath'));
  env.PSModulePath = path.win32.join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'Modules');
  return env;
}