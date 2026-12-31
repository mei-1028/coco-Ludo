import {
  MAX_NICKNAME_LENGTH,
  MIN_NICKNAME_LENGTH,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  ROOM_CODE_REGEX,
} from './constants.js';

/**
 * Generate a random 6-char room code using an injectable rng returning [0, 1).
 * Default uses globalThis.crypto.getRandomValues when available (does not touch rules package).
 */
export function generateRoomCode(rng?: () => number): string {
  const random = rng ?? secureUnit;
  let out = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    let u = random();
    if (!Number.isFinite(u) || u < 0) u = 0;
    if (u >= 1) u = 0.999999999999;
    const idx = Math.floor(u * ROOM_CODE_ALPHABET.length);
    out += ROOM_CODE_ALPHABET[idx];
  }
  return out;
}

function secureUnit(): number {
  const g = globalThis as { crypto?: { getRandomValues?: (arr: Uint32Array) => Uint32Array } };
  if (g.crypto && typeof g.crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    g.crypto.getRandomValues(buf);
    return (buf[0] as number) / 4294967296;
  }
  throw new Error('No secure RNG available; pass an rng function to generateRoomCode');
}

export function normalizeRoomCode(code: string): string {
  return code.trim().toUpperCase();
}

export function isValidRoomCode(code: unknown): code is string {
  return typeof code === 'string' && ROOM_CODE_REGEX.test(code);
}

/**
 * Strip control, invisible, format and line/paragraph separator characters,
 * normalize whitespace runs to a single space, and trim.
 * Pure text — never emits markup or executes scripts.
 */
export function sanitizeNickname(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let s = raw.normalize('NFC');
  // Remove C0/C1 control chars, zero-width, bidi controls, surrogate leftovers, line/paragraph separators.
  s = s.replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u206F\uFEFF]/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  const chars = Array.from(s);
  if (chars.length > MAX_NICKNAME_LENGTH) s = chars.slice(0, MAX_NICKNAME_LENGTH).join('');
  return s;
}

export function countVisibleChars(s: string): number {
  return Array.from(s).length;
}

export function isValidNickname(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (sanitizeNickname(value) !== value) return false;
  const len = countVisibleChars(value);
  return len >= MIN_NICKNAME_LENGTH && len <= MAX_NICKNAME_LENGTH;
}

export function validateNickname(raw: unknown): { valid: boolean; nickname: string; reason?: string } {
  if (typeof raw !== 'string') {
    return { valid: false, nickname: '', reason: '昵称必须为字符串' };
  }
  // Clean control/format characters & collapse spaces WITHOUT silent truncation, so over-length is rejected.
  const cleaned = raw
    .normalize('NFC')
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const len = countVisibleChars(cleaned);
  const nickname = Array.from(cleaned).slice(0, MAX_NICKNAME_LENGTH).join('');
  if (len < MIN_NICKNAME_LENGTH) {
    return { valid: false, nickname, reason: '昵称不能为空（1～12 个可见字符）' };
  }
  if (len > MAX_NICKNAME_LENGTH) {
    return { valid: false, nickname, reason: '昵称不能超过 12 个可见字符' };
  }
  return { valid: true, nickname };
}

export function utf8ByteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}
