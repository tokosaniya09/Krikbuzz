import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'crypto';
import { env } from './env.js';

// AES-256-GCM authenticated encryption. The key is derived from JWT_SECRET via
// SHA-256, giving a stable 32-byte key without a separate secret. JWT_SECRET is
// already required (min 32 chars in production) and is never exposed to clients.
function deriveKey(): Buffer {
  return createHash('sha256').update(env.JWT_SECRET, 'utf8').digest();
}

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

export function encrypt(plaintext: string): string {
  const key = deriveKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  // Format: base64(iv) + ':' + base64(authTag) + ':' + base64(ciphertext)
  return [iv, authTag, encrypted].map((b) => b.toString('base64')).join(':');
}

export function decrypt(payload: string): string {
  const parts = payload.split(':');
  if (parts.length !== 3) {
    throw new Error('Invalid encrypted payload format');
  }
  const [ivB64, tagB64, ctB64] = parts;
  const key = deriveKey();
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(ctB64, 'base64');
  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}