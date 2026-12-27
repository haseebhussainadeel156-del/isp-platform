/**
 * Timezone-aware date & billing-calendar anchor helpers (C-18 / WS-CAL-001, WS-CAL-002, WS-CAL-006).
 * Business instants are always stored in UTC; calendar anchors operate on tenant-local YYYY-MM-DD dates.
 */

import { assertValidActivationDays } from './money';

export interface CalendarDate {
  readonly year: number;
  /** 1..12 */
  readonly month: number;
  /** 1..31 */
  readonly day: number;
}

export function addSeconds(date: Date, seconds: number): Date {
  return new Date(date.getTime() + seconds * 1000);
}

export function addMinutes(date: Date, minutes: number): Date {
  return addSeconds(date, minutes * 60);
}

export function addHours(date: Date, hours: number): Date {
  return addMinutes(date, hours * 60);
}

export function addDays(date: Date, days: number): Date {
  return addHours(date, days * 24);
}

/** Calendar date in a given IANA timezone, formatted YYYY-MM-DD. Used for daily uniqueness keys. */
export function localDateKey(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error(`Invalid month: ${month} (expected 1..12)`);
  }
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

export function parseCalendarDate(isoDate: string): CalendarDate {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) {
    throw new Error(`Invalid calendar date: ${isoDate} (expected YYYY-MM-DD)`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const maxDay = daysInMonth(year, month);
  if (day < 1 || day > maxDay) {
    throw new Error(`Invalid day ${day} for ${year}-${String(month).padStart(2, '0')}`);
  }
  return { year, month, day };
}

export function formatCalendarDate(date: CalendarDate): string {
  const y = String(date.year).padStart(4, '0');
  const m = String(date.month).padStart(2, '0');
  const d = String(date.day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function toCalendarDate(instant: Date, timeZone: string): CalendarDate {
  return parseCalendarDate(localDateKey(instant, timeZone));
}

/**
 * Advances a rolling monthly anchor by `monthsAhead` (default 1) relative to `current`:
 * - Targets `anchorDay` in the destination month.
 * - Caps at the destination month's last day when shorter (e.g. Jan 31 -> Feb 28).
 * - Snaps back to `anchorDay` on following longer months (e.g. Feb 28 -> Mar 31).
 */
export function nextRollingAnchorDate(current: CalendarDate, anchorDay: number, monthsAhead = 1): CalendarDate {
  if (!Number.isInteger(anchorDay) || anchorDay < 1 || anchorDay > 31) {
    throw new Error(`Invalid anchorDay: ${anchorDay} (expected 1..31)`);
  }
  if (!Number.isInteger(monthsAhead) || monthsAhead < 1) {
    throw new Error(`monthsAhead must be a positive integer (got ${monthsAhead})`);
  }
  const totalMonths = current.year * 12 + (current.month - 1) + monthsAhead;
  const year = Math.floor(totalMonths / 12);
  const month = (totalMonths % 12) + 1;
  const day = Math.min(anchorDay, daysInMonth(year, month));
  return { year, month, day };
}

/**
 * Adds N calendar days to a YYYY-MM-DD calendar date in pure UTC arithmetic (DST-safe).
 */
export function addCalendarDays(date: CalendarDate, days: number): CalendarDate {
  if (!Number.isInteger(days)) {
    throw new Error(`days must be an integer (got ${days})`);
  }
  const utc = Date.UTC(date.year, date.month - 1, date.day + days);
  const shifted = new Date(utc);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

/**
 * Custom-N-day activation expiry (WS-CAL-006): `activationInstant + N days`, N in 1..365.
 */
export function customDaysExpiry(activationInstant: Date, days: number): Date {
  assertValidActivationDays(days);
  return addDays(activationInstant, days);
}

/**
 * Late-payment re-anchor (WS-CAL-002 / WS-T10):
 * Paying an expired subscription starts a new period from the payment date and resets the anchor.
 */
export function latePaymentReanchor(paymentDate: CalendarDate): {
  readonly periodStart: CalendarDate;
  readonly periodEnd: CalendarDate;
  readonly anchorDay: number;
} {
  const anchorDay = paymentDate.day;
  return {
    periodStart: paymentDate,
    periodEnd: nextRollingAnchorDate(paymentDate, anchorDay, 1),
    anchorDay,
  };
}
