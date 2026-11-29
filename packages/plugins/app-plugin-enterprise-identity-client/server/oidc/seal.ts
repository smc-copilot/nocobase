import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

import { clientError } from '../errors.js';

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function sha256Base64Url(value: string): string {
  return createHash('sha256').update(value).digest('base64url');
}

export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

export function sealKey(secret: string): Buffer {
  return createHash('sha256').update(secret).digest();
}

/** AES-256-GCM. The packed form is `v1.<iv>.<tag>.<ciphertext>`, all base64url. */
export function seal(plaintext: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    'v1',
    iv.toString('base64url'),
    tag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

export function unseal(packed: string, key: Buffer): string {
  const parts = packed.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw clientError(
      'FAILED_PRECONDITION',
      'IDENTITY_CLIENT_TRANSACTION_INVALID',
      'The stored sign-in could not be read.',
    );
  }
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      key,
      Buffer.from(parts[1] ?? '', 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(parts[2] ?? '', 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(parts[3] ?? '', 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw clientError(
      'FAILED_PRECONDITION',
      'IDENTITY_CLIENT_TRANSACTION_INVALID',
      'The stored sign-in could not be read.',
    );
  }
}
