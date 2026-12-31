import assert from 'node:assert/strict';
import { test } from 'node:test';
import { credentialDiagnostic } from '../scripts/credential-diagnostics.mjs';

test('only synthetic PowerShell diagnostics retain bounded actual errors while redacting fixture, profile, SID and known code', () => {
  const fixture = 'C:\\Users\\runner\\Temp\\svoya-credentials-abc';
  const profile = 'C:\\Users\\runner';
  const code = 'private-fixture-code-that-must-be-redacted';
  const output = `Set-Acl failed ${fixture} c:/users/runner/Temp/svoya-credentials-abc ${profile} S-1-5-21-123-456-789 ${code}`;
  const options = { fixturePaths: [fixture], profilePaths: [profile], knownCodes: [code] };
  const line = credentialDiagnostic({ file: 'powershell.exe', result: { code: 1, stdout: '', stderr: output.split('').join('\0') } }, options);
  const report = JSON.parse(line);
  assert.equal(report.exitCode, 1); assert.equal(report.stderrHadNuls, true);
  assert(report.stderr.includes('Set-Acl failed'));
  for (const value of [fixture, profile, 'S-1-5-21-123-456-789', code]) assert(!line.includes(value));
  assert(report.stderr.includes('<fixture>') && report.stderr.includes('<profile>') && report.stderr.includes('<sid>') && report.stderr.includes('<code>'));
  const large = credentialDiagnostic({ file: 'powershell.exe', result: { code: -1073741515, stdout: '\n'.repeat(10000), stderr: output.repeat(1000) }, error: { stack: output.repeat(1000) } }, options);
  assert(Buffer.byteLength(large + '\n') <= 8192);
  assert.equal(JSON.parse(large).exitCode, -1073741515);
  assert(!large.includes(code));
  assert.equal(credentialDiagnostic({ file: 'whoami.exe', result: { stdout: output } }, options), null);
});