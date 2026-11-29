const OFFSET_FMT = new Map<string, Intl.DateTimeFormat>();

export function isValidTimeZone(tz: string): boolean {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function offsetFormatter(tz: string): Intl.DateTimeFormat {
  let fmt = OFFSET_FMT.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false,
    });
    OFFSET_FMT.set(tz, fmt);
  }
  return fmt;
}

export function getTimezoneOffsetMinutes(tz: string, at: Date): number {
  const parts = offsetFormatter(tz).formatToParts(at);
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
  let hour = g('hour');
  if (hour === 24) hour = 0;
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), hour, g('minute'), g('second'));
  return Math.round((asUtc - at.getTime()) / 60000);
}

export function zonedWallTimeToUtc(
  year: number, month: number, day: number,
  hour: number, minute: number, second: number,
  tz: string,
): Date {
  const naiveUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const guess1 = new Date(naiveUtc - getTimezoneOffsetMinutes(tz, new Date(naiveUtc)) * 60000);
  const offset2 = getTimezoneOffsetMinutes(tz, guess1);
  return new Date(naiveUtc - offset2 * 60000);
}

/**
 * Inverse of zonedWallTimeToUtc: the wall clock of `instant` in `tz`, returned
 * as a device-local Date (getHours()/getDate() read the zoned wall time).
 */
export function zonedUtcToWallDate(instant: Date, tz: string): Date {
  const parts = offsetFormatter(tz).formatToParts(instant);
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
  let hour = g('hour');
  if (hour === 24) hour = 0;
  return new Date(g('year'), g('month') - 1, g('day'), hour, g('minute'), g('second'));
}

/**
 * Inverse of zonedUtcToWallDate: interprets the device-local wall components of
 * `wall` as a wall time in `tz` and returns the corresponding instant.
 */
export function wallDateToUtc(wall: Date, tz: string): Date {
  return zonedWallTimeToUtc(
    wall.getFullYear(), wall.getMonth() + 1, wall.getDate(),
    wall.getHours(), wall.getMinutes(), wall.getSeconds(),
    tz,
  );
}
/**
 * Wall digits of a device-local wall Date as a UTC timestamp: the digits are tz-agnostic
 * numbers, so arithmetic on this value never picks up the DEVICE zone's own DST jumps.
 */
function wallDigitMs(d: Date): number {
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds());
}

/** Inverse of wallDigitMs: a device-local wall Date carrying the given digits. */
function wallDigitsToLocalDate(digitMs: number): Date {
  const u = new Date(digitMs);
  return new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), u.getUTCHours(), u.getUTCMinutes(), u.getUTCSeconds());
}

/**
 * Moves an instant by a wall-clock delta in `tz`: the digits a clock in `tz` would show
 * shift by exactly `deltaMs`, whatever DST transition lies in between. Used for series
 * shifts, where "move the 10:00 occurrence to 11:00" must mean wall time in every
 * occurrence's own season — a fixed UTC delta would drift across divergent DST calendars.
 */
export function shiftWallInstant(instant: Date, deltaMs: number, tz: string): Date {
  const digits = wallDigitMs(zonedUtcToWallDate(instant, tz)) + deltaMs;
  return wallDateToUtc(wallDigitsToLocalDate(digits), tz);
}

/** Wall-clock difference between two instants as seen in `tz`, immune to device-zone DST. */
export function wallDiffMs(later: Date, earlier: Date, tz: string): number {
  return wallDigitMs(zonedUtcToWallDate(later, tz)) - wallDigitMs(zonedUtcToWallDate(earlier, tz));
}


/** Account timezone with device fallback — the default zone for new events. */
export function resolveAccountTimezone(account?: { timezone?: string } | null): string {
  if (account?.timezone && isValidTimeZone(account.timezone)) return account.timezone;
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return device && isValidTimeZone(device) ? device : 'UTC';
}

/** "Sep 21, 2026, 2:00 PM – 3:00 PM" rendered in an arbitrary IANA zone. */
export function formatRangeInZone(start: Date, end: Date, tz: string, locale: string, use24h?: boolean): string {
  const opts = { timeZone: tz } as const;
  const clock = use24h === undefined ? {} : { hour12: !use24h };
  const dt = new Intl.DateTimeFormat(locale, { ...opts, ...clock, dateStyle: 'medium', timeStyle: 'short' });
  const sameDay =
    new Intl.DateTimeFormat(locale, { ...opts, dateStyle: 'medium' }).format(start) ===
    new Intl.DateTimeFormat(locale, { ...opts, dateStyle: 'medium' }).format(end);
  const endStr = sameDay
    ? new Intl.DateTimeFormat(locale, { ...opts, ...clock, timeStyle: 'short' }).format(end)
    : dt.format(end);
  return `${dt.format(start)} – ${endStr}`;
}
