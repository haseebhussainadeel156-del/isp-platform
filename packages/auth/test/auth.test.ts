import { describe, expect, it } from 'vitest';
import {
  createTotpSecret,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTotp,
  hashPassword,
  hashRecoveryCode,
  normalizeRecoveryCode,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
  verifyTotp,
} from '../src';

describe('@isp/auth', () => {
  it('hashes and verifies passwords with Argon2id', async () => {
    const hash = await hashPassword('CorrectHorseBatteryStaple!');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(hash, 'CorrectHorseBatteryStaple!')).toBe(true);
    expect(await verifyPassword(hash, 'wrong-password')).toBe(false);
    expect(await verifyPassword(null, 'anything')).toBe(false);
  });

  it('encrypts and decrypts secrets with AES-256-GCM', () => {
    const key = '0123456789abcdef'.repeat(4);
    const cipher = encryptSecret('JBSWY3DPEHPK3PXP', key);
    expect(cipher.startsWith('v1.')).toBe(true);
    expect(decryptSecret(cipher, key)).toBe('JBSWY3DPEHPK3PXP');
    expect(() => decryptSecret(`${cipher}tampered`, key)).toThrow();
  });

  it('generates and validates TOTP codes', () => {
    const secret = createTotpSecret();
    const code = generateTotp(secret);
    expect(verifyTotp(secret, code)).toBe(true);
    expect(verifyTotp(secret, '000000') && code !== '000000').toBe(false);
  });

  it('generates unique recovery codes and hashes canonically regardless of dashes/case', () => {
    const codes = generateRecoveryCodes(10);
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    const code = codes[0];
    expect(normalizeRecoveryCode(`  ${code.toLowerCase()}  `)).toBe(normalizeRecoveryCode(code));
    expect(hashRecoveryCode(code.toLowerCase().replace(/-/g, ''))).toBe(hashRecoveryCode(code));
  });

  it('signs and verifies session JWTs including switched-tenant flag', () => {
    const secret = 'x'.repeat(48);
    const token = signSessionToken(
      {
        sub: 'u1',
        sid: 's1',
        tid: 't1',
        mid: null,
        bid: null,
        po: true,
        sw: true,
        perms: ['system.settings.read'],
      },
      secret,
      300,
    );
    const decoded = verifySessionToken(token, secret);
    expect(decoded).toMatchObject({ sub: 'u1', sid: 's1', tid: 't1', po: true, sw: true });
    expect(verifySessionToken(token, 'y'.repeat(48))).toBeNull();
    expect(verifySessionToken(`${token}a`, secret)).toBeNull();
  });

  it('signs compact session JWTs without perms well under the 4KB browser cookie limit', () => {
    const secret = 'x'.repeat(48);
    const token = signSessionToken(
      {
        sub: 'de8f517f-6bc9-4e5d-9f5e-54d12a69a99e',
        sid: '6ed23610-d45f-4d89-ab95-2e8107d3ede9',
        tid: null,
        mid: null,
        bid: null,
        po: true,
        sw: false,
      },
      secret,
      28800,
    );
    expect(token.length).toBeLessThan(512);
    const decoded = verifySessionToken(token, secret);
    expect(decoded).toMatchObject({ sub: 'de8f517f-6bc9-4e5d-9f5e-54d12a69a99e', po: true, sw: false });
    expect(decoded?.perms).toBeUndefined();
  });
});
