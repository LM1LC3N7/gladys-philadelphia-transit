// -----------------------------------------------------------------------------
// Philadelphia local time. The SEPTA APIs give their times in local time
// without an offset ("2026-12-04 15:55:00.000" for Regional Rail,
// "12/04/26 03:57 pm" for the bus timetables): they are placed on the UTC
// time line with the rules of America/New_York (daylight saving time
// included). Pure functions, no clock read.
// -----------------------------------------------------------------------------

import { TIME_ZONE } from './constants.js';

const FORMAT = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** The local fields of a UTC time in Philadelphia: `{ year, month, day, hour, minute, second }`. */
export function localParts(ms) {
  const p = {};
  for (const { type, value } of FORMAT.formatToParts(new Date(ms))) {
    if (type !== 'literal') p[type] = Number(value);
  }
  return p;
}

/**
 * A local Philadelphia time to UTC ms. Philadelphia is 4 h (EDT) or 5 h (EST)
 * behind UTC: the reading that shows the same local time wins; in the hour
 * repeated in the fall, the first of the two (EDT); in the hour skipped in
 * spring, the offset before the change (EST).
 */
export function localToUtc(year, month, day, hour = 0, minute = 0, second = 0) {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  for (const candidate of [guess + 4 * 3600 * 1000, guess + 5 * 3600 * 1000]) {
    const p = localParts(candidate);
    if (p.day === day && p.hour === hour && p.minute === minute) return candidate;
  }
  return guess + 5 * 3600 * 1000;
}

function valid(y, mo, d, h, mi, s) {
  if (y < 2000 || y > 2200 || mo < 1 || mo > 12 || h > 23 || mi > 59 || s > 59) return false;
  const back = new Date(Date.UTC(y, mo - 1, d));
  return back.getUTCMonth() === mo - 1 && back.getUTCDate() === d;
}

const RAIL = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?$/;
const SCHEDULE = /^(\d{2})\/(\d{2})\/(\d{2}) (\d{1,2}):(\d{2}) ?([ap]m)$/i;

/**
 * A local time of SEPTA in UTC ms, or `null` when it cannot be read. A time
 * carrying an offset or a `Z` is refused: SEPTA never sends one, a different
 * format means a change to look at, not a guess.
 */
export function readLocalTime(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  let m = RAIL.exec(text);
  if (m) {
    const [y, mo, d, h, mi] = m.slice(1, 6).map(Number);
    const s = m[6] === undefined ? 0 : Number(m[6]);
    return valid(y, mo, d, h, mi, s) ? localToUtc(y, mo, d, h, mi, s) : null;
  }
  m = SCHEDULE.exec(text);
  if (m) {
    const [mo, d, yy, h12, mi] = m.slice(1, 6).map(Number);
    if (h12 < 1 || h12 > 12) return null;
    const pm = m[6].toLowerCase() === 'pm';
    const h = (h12 % 12) + (pm ? 12 : 0);
    const y = 2000 + yy;
    return valid(y, mo, d, h, mi, 0) ? localToUtc(y, mo, d, h, mi, 0) : null;
  }
  return null;
}
