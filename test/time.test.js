// Philadelphia local times of SEPTA placed on the UTC time line, daylight
// saving time included, for both forms of the API; the clock shown.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readLocalTime } from '../src/time.js';
import { formatClock, formatTime } from '../src/i18n.js';

const iso = (ms) => (ms === null ? null : new Date(ms).toISOString());

test('both forms of SEPTA, in winter (EST) and in summer (EDT)', () => {
  assert.equal(iso(readLocalTime('2026-12-04 15:55:00.000')), '2026-12-04T20:55:00.000Z');
  assert.equal(iso(readLocalTime('2026-07-01 12:00:00')), '2026-07-01T16:00:00.000Z');
  assert.equal(iso(readLocalTime('12/04/26 03:57 pm')), '2026-12-04T20:57:00.000Z');
  assert.equal(iso(readLocalTime('07/01/26 12:05 am')), '2026-07-01T04:05:00.000Z');
  assert.equal(iso(readLocalTime('07/01/26 12:05 PM')), '2026-07-01T16:05:00.000Z');
});

test('around midnight, west and east of it', () => {
  assert.equal(iso(readLocalTime('2026-12-04 23:59:00.000')), '2026-12-05T04:59:00.000Z');
  assert.equal(iso(readLocalTime('12/05/26 12:01 am')), '2026-12-05T05:01:00.000Z');
  assert.equal(formatClock(Date.parse('2026-12-05T04:59:00Z')), '23:59');
  assert.equal(formatClock(Date.parse('2026-12-05T05:00:00Z')), '00:00');
  assert.equal(formatTime(Date.parse('2026-12-05T05:01:00Z'), 'en'), 'Dec 5, 00:01 ET');
  assert.equal(
    formatTime(Date.parse('2026-12-05T05:01:00Z'), 'fr'),
    '5 déc., 00 h 01 (heure de Philadelphie)',
  );
});

test('the hours of the changes: the skipped one read in EST, the repeated one the first', () => {
  // 8 March 2026, 02:00 EST -> 03:00 EDT.
  assert.equal(iso(readLocalTime('2026-03-08 01:59:00')), '2026-03-08T06:59:00.000Z');
  assert.equal(iso(readLocalTime('2026-03-08 02:30:00')), '2026-03-08T07:30:00.000Z');
  assert.equal(iso(readLocalTime('2026-03-08 03:00:00')), '2026-03-08T07:00:00.000Z');
  // 1 November 2026, 02:00 EDT -> 01:00 EST: 01:30 happens twice.
  assert.equal(iso(readLocalTime('2026-11-01 01:30:00')), '2026-11-01T05:30:00.000Z');
  assert.equal(iso(readLocalTime('11/01/26 02:30 am')), '2026-11-01T07:30:00.000Z');
});

test('what is not a SEPTA time is refused, never guessed', () => {
  for (const value of [
    '2026-12-04T15:55:00Z',
    '2026-12-04 15:55:00-05:00',
    '2026-02-30 00:00:00',
    '2026-12-04 24:00:00',
    '13/04/26 03:57 pm',
    '12/04/26 13:57 pm',
    '12/04/26 00:57 am',
    '12/04/26 03:57',
    '',
    null,
    1796417244,
  ]) {
    assert.equal(readLocalTime(value), null, String(value));
  }
});
