import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sanitizeSmokeFailure } from '../lib/smoke-failure.mjs';

test('smoke diagnostics preserve known stage and code without raw credentials, paths, output or assertion payloads', () => {
  const secret = 'fixture-private-code-that-must-not-be-logged';
  const safe = sanitizeSmokeFailure({ ok: true, error: 'Packaged runtime smoke failed', stage: 'backend-start', code: 'DESKTOP_READY_TIMEOUT', message: secret, stack: secret, passcode: secret, actual: secret, stdout: secret, dataDir: secret, env: { HOST_PASSCODE: secret } });
  assert.deepEqual(safe, { ok: false, error: 'Packaged runtime smoke failed', stage: 'backend-start', code: 'DESKTOP_READY_TIMEOUT' });
  assert(!JSON.stringify(safe).includes(secret));
  assert.deepEqual(sanitizeSmokeFailure({ error: secret, stage: secret, code: secret }), { ok: false, error: 'Installed application smoke failed', stage: 'unknown' });
  assert.deepEqual(sanitizeSmokeFailure(null), { ok: false, error: 'Installed application smoke failed', stage: 'unknown' });
  assert.deepEqual(sanitizeSmokeFailure({ error: 'Packaged runtime smoke failed', stage: 'backend-credentials', code: 'DESKTOP_IDENTITY_PARSE_FAILED', stdout: secret }), { ok: false, error: 'Packaged runtime smoke failed', stage: 'backend-credentials', code: 'DESKTOP_IDENTITY_PARSE_FAILED' });
});