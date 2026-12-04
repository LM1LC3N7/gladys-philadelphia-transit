// The configuration read strictly: a refused field is named, never echoed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, readNumber, readRoutes, stationSlug } from '../src/config.js';

test('defaults and the interval bounds (never faster than 60 s)', () => {
  assert.deepEqual(normalizeConfig(undefined), {
    language: 'en',
    refreshSeconds: 60,
    watches: [],
    errors: [],
  });
  assert.equal(normalizeConfig({ refresh_seconds: '900' }).refreshSeconds, 900);
  for (const bad of ['30', '59', '901', '1e2', '60.5', 'x', '']) {
    const config = normalizeConfig({ refresh_seconds: bad });
    assert.equal(config.refreshSeconds, 60, bad);
    assert.equal(config.errors.length, bad === '' ? 0 : 1, bad);
  }
  assert.equal(normalizeConfig({ language: 'fr' }).language, 'fr');
  assert.equal(normalizeConfig({ language: 'de' }).language, 'en');
});

test('numbers: blank is absent, never 0', () => {
  assert.equal(readNumber(''), null);
  assert.equal(readNumber('  '), null);
  assert.ok(Number.isNaN(readNumber('0x10')));
  assert.equal(readNumber('42'), 42);
});

test('stations: the name kept for the request, its slug as id', () => {
  const { watches, errors } = normalizeConfig({
    rail1_station: '  Suburban   Station ',
    rail2_station: '30th Street Station',
    rail3_station: "Gray's Ferry",
    rail4_station: 'Bad\u0000Name',
  });
  assert.deepEqual(errors, [{ field: 'rail4_station', code: 'station_invalid' }]);
  assert.deepEqual(
    watches.map((w) => [w.id, w.station]),
    [
      ['suburban-station', 'Suburban Station'],
      ['30th-street-station', '30th Street Station'],
      ['gray-s-ferry', "Gray's Ferry"],
    ],
  );
  assert.equal(stationSlug('Suburban Station'), stationSlug('SUBURBAN station'));
  for (const bad of ['-', 'a', 'x:y', 'a.b/../c?d=e', 'x'.repeat(61), 'Ünïcode']) {
    assert.equal(normalizeConfig({ rail1_station: bad }).watches.length, 0, bad);
  }
});

test('stops: digits only, "0359" is 359; routes upper case; lines lower case', () => {
  const { watches, errors } = normalizeConfig({
    bus1_stop: '0359',
    bus1_routes: '17, t1; 17',
    bus2_stop: '35a',
    rail1_station: 'Ardmore',
    rail1_lines: 'Paoli/Thorndale',
  });
  assert.deepEqual(errors, [{ field: 'bus2_stop', code: 'stop_invalid' }]);
  assert.deepEqual(watches[0].routes, ['paoli/thorndale']);
  assert.equal(watches[1].id, '359');
  assert.deepEqual(watches[1].routes, ['17', 'T1']);
  assert.deepEqual(readRoutes('bus', '1,2,3,4,5,6,7,8,9'), { error: 'routes_too_many' });
  assert.deepEqual(readRoutes('bus', '17/'), { error: 'routes_invalid' });
  assert.deepEqual(readRoutes('rail', 'Media:Wawa'), { error: 'lines_invalid' });
});

test('names: bounded, without control bytes; a refused field is never echoed', () => {
  const config = normalizeConfig({
    bus1_stop: '359',
    bus1_name: 'x'.repeat(61),
    bus2_stop: '360',
    bus2_name: 'Home\nstop',
    bus3_stop: '361',
    bus3_name: 'Home stop',
  });
  assert.deepEqual(
    config.errors.map((e) => e.field),
    ['bus1_name', 'bus2_name'],
  );
  assert.equal(config.watches.length, 1);
  assert.equal(config.watches[0].name, 'Home stop');
  assert.ok(config.errors.every((e) => Object.keys(e).join() === 'field,code'));
});
