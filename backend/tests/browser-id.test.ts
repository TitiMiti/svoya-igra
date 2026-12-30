import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';
import { createId } from '../../frontend/src/utils/id.js';

test('client content/log UUIDs work on insecure LAN HTTP without randomUUID', () => {
  const insecure = { getRandomValues: webcrypto.getRandomValues.bind(webcrypto) };
  const ids = new Set(Array.from({ length: 100 }, () => createId(insecure)));
  assert.equal(ids.size, 100);
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(createId({ ...insecure, randomUUID: () => 'native-uuid' }), 'native-uuid');
});