import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionToken, hashSessionToken } from '../src/services/session.js';

test('session tokens are random and only their hashes are persisted', () => {
  const first = createSessionToken();
  const second = createSessionToken();
  assert.notEqual(first.token, second.token);
  assert.equal(first.tokenHash, hashSessionToken(first.token));
  assert.notEqual(first.token, first.tokenHash);
  assert.notEqual(first.tokenHash, second.tokenHash);
});
