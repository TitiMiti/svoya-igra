import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execute } from '../../scripts/lan/process.mjs';
import { classifyAclFailure, sanitizeSmokeFailure } from '../lib/smoke-failure.mjs';
import { credentialDiagnostic } from './credential-diagnostics.mjs';
import { powerShellEnvironment } from '../lib/windows-powershell.mjs';

let temporary, outcome;
try {
  if (process.platform !== 'win32') throw Object.assign(new Error('Windows runner required'), { code: 'DESKTOP_CREDENTIAL_PLATFORM_INVALID' });
  // Use the exact canonical files and desktop wrapper used by runtime staging,
  // before npm dependencies or FFmpeg compilation are needed.
  await fs.mkdir(new URL('../lib/lan/', import.meta.url), { recursive: true });
  for (const name of ['credentials.mjs', 'process.mjs']) await fs.copyFile(new URL(`../../scripts/lan/${name}`, import.meta.url), new URL(`../lib/lan/${name}`, import.meta.url));
  const { loadDesktopCredentials, credentialExecutable } = await import('../lib/credentials.mjs');
  temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'svoya-credentials-'));
  const knownCodes = [];
  const redactions = { fixturePaths: [temporary, await fs.realpath(temporary)], profilePaths: [process.env.USERPROFILE, os.homedir()], knownCodes };
  const diagnostic = failure => {
    const line = credentialDiagnostic(failure, redactions);
    if (line) console.error(line);
  };
  const first = await loadDesktopCredentials(temporary, { onCommandFailure: diagnostic });
  knownCodes.push(first.passcode);
  if (first.file !== path.join(temporary, 'host-access.txt') || first.passcode.length < 12 || (await fs.readFile(first.file, 'utf8')).trim() !== first.passcode) throw Object.assign(new Error('Credential readback failed'), { code: 'DESKTOP_CREDENTIAL_READBACK_FAILED' });
  const second = await loadDesktopCredentials(temporary, { onCommandFailure: diagnostic });
  if (second.passcode !== first.passcode) throw Object.assign(new Error('Credential reuse failed'), { code: 'DESKTOP_CREDENTIAL_REUSE_FAILED' });
  const literal = `'${first.file.replaceAll("'", "''")}'`;
  const script = `$ErrorActionPreference='Stop'; $user=[System.Security.Principal.WindowsIdentity]::GetCurrent().User; $acl=Get-Acl -LiteralPath ${literal}; $owner=$acl.GetOwner([System.Security.Principal.SecurityIdentifier]); if($owner.Value -ne $user.Value){[Console]::Out.WriteLine('SVOYA_OWNER_MISMATCH'); exit 1}; if(-not $acl.AreAccessRulesProtected){[Console]::Out.WriteLine('SVOYA_ACL_INHERITED'); exit 1}; $rules=@($acl.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier])); if($rules.Count -ne 1){[Console]::Out.WriteLine('SVOYA_ACL_OTHER_RULES'); exit 1}; $rule=$rules[0]; if($rule.IsInherited -or $rule.IdentityReference.Value -ne $user.Value -or $rule.AccessControlType -ne [System.Security.AccessControl.AccessControlType]::Allow -or $rule.FileSystemRights -ne [System.Security.AccessControl.FileSystemRights]::FullControl){[Console]::Out.WriteLine('SVOYA_ACL_OTHER_RULES'); exit 1}; [Console]::Out.WriteLine('SVOYA_CREDENTIAL_ACL_OK')`;
  const checked = await execute(credentialExecutable('powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { env: powerShellEnvironment(), timeout: 30000 });
  if (checked.code !== 0 || checked.stdout.trim() !== 'SVOYA_CREDENTIAL_ACL_OK') {
    const codes = new Map([['SVOYA_OWNER_MISMATCH', 'DESKTOP_ACL_OWNER_MISMATCH'], ['SVOYA_ACL_INHERITED', 'DESKTOP_ACL_NOT_PROTECTED'], ['SVOYA_ACL_OTHER_RULES', 'DESKTOP_ACL_NOT_OWNER_ONLY']]);
    throw Object.assign(new Error('Credential ACL verification failed'), { code: codes.get(checked.stdout.trim()) ?? classifyAclFailure(checked.stderr) });
  }
  outcome = { ok: true, checks: { credentialCreate: true, credentialReadback: true, credentialReuse: true, ownerOnlyAcl: true } };
} catch (error) {
  outcome = sanitizeSmokeFailure({ error: 'Windows credential preflight failed', stage: 'credential-preflight', code: error?.code });
} finally {
  if (temporary) await fs.rm(temporary, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 }).catch(() => {
    // Preserve the primary ACL cause if cleanup also fails; the job still fails.
    if (outcome?.ok) outcome = sanitizeSmokeFailure({ error: 'Windows credential preflight failed', stage: 'credential-preflight', code: 'DESKTOP_CREDENTIAL_CLEANUP_FAILED' });
  });
}
console.log(JSON.stringify(outcome));
if (!outcome.ok) process.exitCode = 1;