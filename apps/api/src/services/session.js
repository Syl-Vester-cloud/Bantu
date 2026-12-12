
import { createHash, randomBytes } from 'node:crypto';

function createSecureToken() {
  const token = randomBytes(32).toString('base64url');
  const tokenHash = createHash('sha256').update(token).digest('hex');

  return { token, tokenHash };
}

export function createSessionToken() {
  return createSecureToken();
}

export function createAuthToken() {
  return createSecureToken();
}

export function hashSessionToken(token) {
  return createHash('sha256').update(token).digest('hex');
}
