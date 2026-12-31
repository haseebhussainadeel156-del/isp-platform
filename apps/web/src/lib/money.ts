/**
 * Exact BigInt-based money helpers (2 decimal places, no floating-point drift).
 * Example: "150000" -> "1,500.00", "100.5" -> "10050"
 */
export function formatMinor(minor: string | bigint | null | undefined, currency?: string): string {
  let value = 0n;
  try {
    if (typeof minor === 'bigint') value = minor;
    else if (minor) value = BigInt(minor);
  } catch {
    value = 0n;
  }
  const neg = value < 0n;
  const abs = neg ? -value : value;
  const whole = abs / 100n;
  const cents = abs % 100n;
  const wholeFormatted = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const num = `${neg ? '-' : ''}${wholeFormatted}.${cents.toString().padStart(2, '0')}`;
  return currency ? `${currency} ${num}` : num;
}

/**
 * Parses a human-friendly decimal string (e.g. "100", "100.5", "1,250.75")
 * into integer minor units string (e.g. "10000", "10050", "125075").
 * Returns null if invalid or <= 0.
 */
export function parseMoneyToMinor(input: string): string | null {
  const cleaned = input.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [wholePart, fracPart = ''] = cleaned.split('.');
  const cents = fracPart.padEnd(2, '0');
  const total = BigInt(wholePart || '0') * 100n + BigInt(cents);
  if (total <= 0n) return null;
  return total.toString();
}

export function bigIntOrZero(value: string | null | undefined): bigint {
  try {
    return value ? BigInt(value) : 0n;
  } catch {
    return 0n;
  }
}
