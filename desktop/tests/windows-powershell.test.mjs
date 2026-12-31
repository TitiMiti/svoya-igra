import assert from 'node:assert/strict';
import { test } from 'node:test';
import { powerShellEnvironment } from '../lib/windows-powershell.mjs';

test('Windows PowerShell uses only its trusted builtin modules despite inherited PowerShell 7, user and case-variant module paths', () => {
  const parent = { SystemRoot: 'C:\\Windows', PSModulePath: 'C:\\Program Files\\PowerShell\\7\\Modules;C:\\Users\\fixture\\Modules', PSMODULEPATH: 'D:\\injected-modules', pSmOdUlEpAtH: 'E:\\third-party', PATH: 'C:\\Windows\\System32', OTHER_SETTING: 'preserved' };
  const env = powerShellEnvironment(parent);
  assert.deepEqual(Object.keys(env).filter(name => name.toLowerCase() === 'psmodulepath'), ['PSModulePath']);
  assert.equal(env.PSModulePath, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules');
  assert.equal(env.PATH, parent.PATH); assert.equal(env.OTHER_SETTING, parent.OTHER_SETTING);
  assert.equal(parent.PSMODULEPATH, 'D:\\injected-modules');
  assert.equal(parent.PSModulePath, 'C:\\Program Files\\PowerShell\\7\\Modules;C:\\Users\\fixture\\Modules');
  assert.equal(powerShellEnvironment({ SYSTEMROOT: 'D:\\Windows Custom' }).PSModulePath, 'D:\\Windows Custom\\System32\\WindowsPowerShell\\v1.0\\Modules');
  assert.equal(powerShellEnvironment({}).PSModulePath, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules');
  assert.throws(() => powerShellEnvironment({ SystemRoot: 'relative\\Windows' }), { code: 'DESKTOP_CREDENTIAL_HELPER_INVALID' });
});