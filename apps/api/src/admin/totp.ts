import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

/** RFC 6238 time-based codes, as used by authenticator apps: SHA-1, 6 digits, 30 seconds. */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const STEP_MS = 30_000;

export function newSecret(): string {
  return [...randomBytes(32)].map((b) => ALPHABET[b & 31]).join('');
}
function decode(base32: string): Buffer {
  let bits = '';
  for (const c of base32) bits += ALPHABET.indexOf(c).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
}
export function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', decode(secret)).update(counter).digest();
  const at = mac[19]! & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** The time step a code belongs to, allowing one step of clock drift, or null. */
export function matchStep(secret: string, code: string, now: Date): number | null {
  const step = Math.floor(now.getTime() / STEP_MS);
  return [step, step - 1, step + 1].find((s) => codeAt(secret, s) === code) ?? null;
}

const key = () => Buffer.from(hkdfSync('sha256', process.env.APP_SECRET ?? '', '', 'admin-totp', 32));
export function seal(text: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(), iv);
  return Buffer.concat([iv, c.update(text, 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
}
export function unseal(sealed: string): string {
  const b = Buffer.from(sealed, 'base64');
  const d = createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(-16));
  return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8');
}
