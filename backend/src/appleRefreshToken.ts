import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { KeyObject } from 'node:crypto';

/** Associate a server-only Apple refresh token with the verified account binding. */
interface AppleTokenBinding {
  clientId: string;
  subject: string;
}

const version = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

function aad(binding: AppleTokenBinding): Buffer {
  return Buffer.from(JSON.stringify(['rider-comms', 'apple-refresh-token', version, binding.clientId, binding.subject]));
}

export function sealAppleRefreshToken(key: KeyObject, binding: AppleTokenBinding, token: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(aad(binding));
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [version, iv.toString('base64url'), encrypted.toString('base64url'), cipher.getAuthTag().toString('base64url')].join('.');
}

export function openAppleRefreshToken(key: KeyObject, binding: AppleTokenBinding, value: string): string {
  try {
    const parts = value.split('.');
    if (parts.length !== 4 || parts[0] !== version || parts.slice(1).some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) {
      throw new Error('Invalid sealed credential');
    }
    const iv = Buffer.from(parts[1]!, 'base64url');
    const encrypted = Buffer.from(parts[2]!, 'base64url');
    const tag = Buffer.from(parts[3]!, 'base64url');
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('Invalid sealed credential');
    const decipher = createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(aad(binding));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('Unable to open Apple credential');
  }
}
