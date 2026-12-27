import * as OTPAuth from 'otpauth';

export function createTotpSecret(): string {
  return new OTPAuth.Secret({ size: 20 }).base32;
}

function buildTotp(secretBase32: string, label: string, issuer: string): OTPAuth.TOTP {
  return new OTPAuth.TOTP({
    issuer,
    label,
    algorithm: 'SHA1',
    digits: 6,
    period: 30,
    secret: OTPAuth.Secret.fromBase32(secretBase32),
  });
}

export function totpUri(secretBase32: string, accountLabel: string, issuer: string): string {
  return buildTotp(secretBase32, accountLabel, issuer).toString();
}

export function generateTotp(secretBase32: string, timestamp?: number): string {
  return buildTotp(secretBase32, 'verify', 'verify').generate({ timestamp });
}

export function verifyTotp(secretBase32: string, token: string, window = 1): boolean {
  const normalized = token.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) return false;
  try {
    const delta = buildTotp(secretBase32, 'verify', 'verify').validate({ token: normalized, window });
    return delta !== null;
  } catch {
    return false;
  }
}
