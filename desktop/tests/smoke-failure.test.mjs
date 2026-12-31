import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sanitizeSmokeFailure, classifyAclFailure } from '../lib/smoke-failure.mjs';

test('smoke diagnostics preserve known stage and code without raw credentials, paths, output or assertion payloads', () => {
  const secret = 'fixture-private-code-that-must-not-be-logged';
  const safe = sanitizeSmokeFailure({ ok: true, error: 'Packaged runtime smoke failed', stage: 'backend-start', code: 'DESKTOP_READY_TIMEOUT', message: secret, stack: secret, passcode: secret, actual: secret, stdout: secret, dataDir: secret, env: { HOST_PASSCODE: secret } });
  assert.deepEqual(safe, { ok: false, error: 'Packaged runtime smoke failed', stage: 'backend-start', code: 'DESKTOP_READY_TIMEOUT' });
  assert(!JSON.stringify(safe).includes(secret));
  assert.deepEqual(sanitizeSmokeFailure({ error: secret, stage: secret, code: secret }), { ok: false, error: 'Installed application smoke failed', stage: 'unknown' });
  assert.deepEqual(sanitizeSmokeFailure(null), { ok: false, error: 'Installed application smoke failed', stage: 'unknown' });
  assert.deepEqual(sanitizeSmokeFailure({ error: 'Packaged runtime smoke failed', stage: 'backend-credentials', code: 'DESKTOP_IDENTITY_PARSE_FAILED', stdout: secret }), { ok: false, error: 'Packaged runtime smoke failed', stage: 'backend-credentials', code: 'DESKTOP_IDENTITY_PARSE_FAILED' });
});

test('Windows ACL diagnostics classify only fixed system signatures and never return raw stderr or identity values', () => {
  const privateText = 'private-fixture-path-and-identity';
  const cases = [
    ['System.Security.AccessControl.PrivilegeNotHeldException,Microsoft.PowerShell.Commands.SetAclCommand', 'DESKTOP_ACL_PRIVILEGE_REQUIRED'],
    ['The process cannot access the file because it is being used by another process.', 'DESKTOP_ACL_SHARING_VIOLATION'],
    ['System.UnauthorizedAccessException,Microsoft.PowerShell.Commands.SetAclCommand', 'DESKTOP_ACL_ACCESS_DENIED'],
    ['System.Security.Principal.IdentityNotMappedException', 'DESKTOP_ACL_IDENTITY_UNMAPPED'],
    ['CannotFindAppropriateCtor,Microsoft.PowerShell.Commands.NewObjectCommand', 'DESKTOP_ACL_CONSTRUCTOR_FAILED'],
    ['System.ArgumentException,Microsoft.PowerShell.Commands.SetAclCommand', 'DESKTOP_ACL_ARGUMENT_INVALID'],
    ['System.IO.IOException,Microsoft.PowerShell.Commands.SetAclCommand', 'DESKTOP_ACL_SET_FAILED'],
    ['System.Management.Automation.MethodInvocationException', 'DESKTOP_ACL_METHOD_FAILED'],
    ['HRESULT 0x80070522', 'DESKTOP_ACL_PRIVILEGE_REQUIRED'],
    ['HRESULT -2147024864', 'DESKTOP_ACL_SHARING_VIOLATION'],
    ['HRESULT 0x80070005', 'DESKTOP_ACL_ACCESS_DENIED'],
    ['HRESULT 0x80070534', 'DESKTOP_ACL_IDENTITY_UNMAPPED'],
    ['HRESULT -2147024809', 'DESKTOP_ACL_ARGUMENT_INVALID'],
    ['Unknown localized message', 'DESKTOP_ACL_COMMAND_FAILED'],
  ];
  for (const [signature, expected] of cases) {
    const code = classifyAclFailure(`${signature}\n${privateText}`);
    assert.equal(code, expected);
    const report = sanitizeSmokeFailure({ error: 'Packaged runtime smoke failed', stage: 'backend-credentials', code });
    assert.equal(report.code, expected);
    assert(!JSON.stringify(report).includes(privateText));
  }
});