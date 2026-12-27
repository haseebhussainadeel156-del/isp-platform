import * as crypto from 'node:crypto';
import { sha256Hex } from './tokens';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // avoids ambiguous 0/O/1/I

/** Generates one formatted recovery code (`XXXX-XXXX-XXXX`, ~60 bits entropy). */
export function generateRecoveryCode(): string {
  const bytes = crypto.randomBytes(12);
  let raw = '';
  for (let i = 0; i < 12; i += 1) {
    raw += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

/** Generates a batch of unique one-time recovery codes. */
export function generateRecoveryCodes(count = 10): string[] {
  const codes = new Set<string>();
  while (codes.size < count) {
    codes.add(generateRecoveryCode());
  }
  return [...codes];
}

/** Normalizes user input (case-insensitive, ignores spaces and dashes). */
export function normalizeRecoveryCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]+/g, '');
}

/** SHA-256 hash of a normalized recovery code for storage at rest. */
export function hashRecoveryCode(code: string): string {
  return sha256Hex(`recovery:${normalizeRecoveryCode(code)}`);
}
