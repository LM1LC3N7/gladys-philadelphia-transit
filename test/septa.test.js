// The SEPTA answers read strictly, on the live captures of 2026-12-04 and on
// edge cases; the bounded GET (size, status, Retry-After, the 400 body).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  getJson,
  isUnknownId,
  plainText,
  readAlerts,
  readArrivals,
  readHttpDate,
  readRailStatus,
  readRetryAfter,
  readSchedule,
  readVehicles,
} from '../src/septa.js';
import { MAX_BODY_BYTES, USER_AGENT, VERSION } from '../src/constants.js';
import { concerning, delaysByTrip } from '../src/watch.js';
import { ALERTS_LIVE, ARRIVALS_LIVE, SCHEDULE_LIVE, VEHICLES_LIVE, json } from './helpers/setup.js';

test('Arrivals: the live capture of Jefferson Station', () => {
  const read = readArrivals(ARRIVALS_LIVE);
  assert.equal(read.ok, true);
  assert.equal(read.station, 'Jefferson Station');
  assert.equal(read.trains.length, 20);
  const first = read.trains[0];
  assert.equal(first.id, '3542');
  assert.equal(first.line, 'Lansdale/Doylestown');
  assert.equal(first.late, 4);
  assert.equal(first.track, '1');
  // 15:55 in Philadelphia (EST) is 20:55 UTC.
  assert.equal(first.depart, Date.parse('2026-12-04T20:55:00Z'));
  assert.ok(read.trains.every((t) => t.late !== null));
});

test('Arrivals: what is refused', () => {
  assert.equal(readArrivals([]).kind, 'format');
  assert.equal(readArrivals({ a: [], b: [] }).kind, 'format');
  assert.equal(readArrivals({ 'No title': [] }).kind, 'format');
  assert.equal(readArrivals({ 'X Departures: y': [{ Eastbound: [] }] }).kind, 'format');
  assert.equal(
    readArrivals({ 'X Departures: y': [{ Northbound: [{ train_id: '1' }] }] }).kind,
    'unreadable',
  );
  assert.equal(readArrivals({ 'X Departures: y': [{ Northbound: 'x' }] }).kind, 'format');
  const many = Array.from({ length: 501 }, () => ({}));
  assert.equal(readArrivals({ 'X Departures: y': [{ Northbound: many }] }).kind, 'format');
  // An empty station at night is a station without departure.
  assert.deepEqual(readArrivals({ 'X Departures: y': [{ Northbound: [] }, { Southbound: [] }] }), {
    ok: true,
    station: 'X',
    trains: [],
  });
  // A prototype key is just a refused direction.
  assert.equal(readArrivals(JSON.parse('{"X Departures: y":[{"__proto__":[]}]}')).kind, 'format');
});

test('the status of a train: on time, late, other texts unknown', () => {
  assert.deepEqual(readRailStatus('On Time'), { late: 0, text: 'On Time', canceled: false });
  assert.equal(readRailStatus('4 min').late, 4);
  assert.equal(readRailStatus('1 mins').late, 1);
  assert.equal(readRailStatus('999 min').late, 999);
  assert.equal(readRailStatus('Suspended').late, null);
  assert.equal(readRailStatus('CANCELED').canceled, true);
  assert.equal(readRailStatus('').late, null);
  assert.equal(readRailStatus(null).late, null);
  assert.equal(readRailStatus('-3 min').late, null);
});

test('BusSchedules: the live capture of stop 359; empty answers', () => {
  const read = readSchedule(SCHEDULE_LIVE);
  assert.equal(read.ok, true);
  assert.equal(read.name, 'Market St & 6th St');
  assert.deepEqual(
    read.trips.map((t) => [t.route, t.trip, new Date(t.time).toISOString()]),
    [
      ['17', '993323', '2026-12-04T20:57:00.000Z'],
      ['17', '993324', '2026-12-04T21:07:00.000Z'],
      ['17', '993325', '2026-12-04T21:18:00.000Z'],
      ['17', '993326', '2026-12-04T21:29:00.000Z'],
    ],
  );
  assert.deepEqual(readSchedule([]), { ok: true, trips: [], name: null });
  assert.deepEqual(readSchedule({}), { ok: true, trips: [], name: null });
  assert.equal(readSchedule({ 17: [{ Route: '17' }] }).kind, 'unreadable');
  assert.equal(readSchedule({ 17: 'x' }).kind, 'format');
  assert.equal(readSchedule('x').kind, 'format');
});

test('TransitView: the live capture of route 17; 998 is no delay; a stale position is not used', () => {
  const read = readVehicles(VEHICLES_LIVE);
  assert.equal(read.ok, true);
  assert.equal(read.vehicles.length, 9);
  const at = Date.parse('2026-12-04T20:47:30Z');
  const delays = delaysByTrip(read.vehicles, at);
  assert.equal(delays.get('993319'), 19);
  assert.equal(delays.has('993320'), false, '998: unknown');
  assert.equal(delaysByTrip(read.vehicles, at + 11 * 60 * 1000).size, 0, 'positions too old');
  assert.deepEqual(readVehicles([]), { ok: true, vehicles: [] });
  assert.equal(readVehicles({ bus: [1] }).kind, 'format');
  assert.equal(readVehicles({ bus: [{ trip: null, late: 3 }] }).vehicles.length, 0);
  assert.equal(
    readVehicles({ bus: [{ trip: '1', late: '3', timestamp: 1796417244 }] }).vehicles[0].late,
    null,
  );
});

test('Alerts: the live capture; notices with stable ids, HTML made plain', () => {
  const read = readAlerts(ALERTS_LIVE);
  assert.equal(read.ok, true);
  const lan = read.routes.find((r) => r.id === 'rr_route_landdoy');
  assert.equal(lan.notices[0].kind, 'alert');
  assert.match(lan.notices[0].text, /^Outbound train #3538 is canceled/);
  assert.doesNotMatch(lan.notices[0].text, /<|&nbsp;/);
  const again = readAlerts(ALERTS_LIVE).routes.find((r) => r.id === 'rr_route_landdoy');
  assert.equal(again.notices[0].id, lan.notices[0].id, 'the same text, the same id');
  const bus = read.routes.find((r) => r.id === 'bus_route_17');
  assert.deepEqual(
    bus.notices.map((n) => n.kind),
    ['detour'],
  );
  // A station sees the notices of its lines; a stop those of its routes.
  const rail = concerning(read.routes, { kind: 'rail' }, ['Lansdale/Doylestown', 'Media/Wawa']);
  assert.ok(rail.length >= 2);
  assert.ok(rail.every((n) => ['Lansdale/Doylestown', 'Media/Wawa'].includes(n.route)));
  assert.deepEqual(
    concerning(read.routes, { kind: 'bus' }, ['17', '3'])
      .map((n) => `${n.route}:${n.kind}`)
      .sort(),
    ['17:detour', '3:advisory', '3:detour'],
  );
  assert.equal(readAlerts({}).kind, 'format');
  assert.equal(readAlerts([{ route_id: 'a b' }]).kind, 'unreadable');
});

test('plain text: tags, entities, control bytes, bounds', () => {
  assert.equal(plainText('<p>A&nbsp;&amp;&#39;B&#x2019;</p><p>C</p>'), "A &'B’ C");
  assert.equal(plainText('<a href="x">link</a>&unknown;'), 'link&unknown;');
  assert.equal(plainText('A&#0;B&#55296;'), 'A B');
  assert.equal(plainText('x\u0007y'), 'x y');
  assert.equal(plainText(`<p>${'a'.repeat(3000)}</p>`, 10).length, 10);
  assert.equal(plainText(null), '');
});

test('the 400 body of an unknown station or stop', () => {
  assert.equal(
    isUnknownId({
      error:
        "An invalid parameter was used. Ensure 'req1' is assigned a valid Regional Rail station name.",
    }),
    true,
  );
  assert.equal(
    isUnknownId({
      error:
        "An invalid parameter was used. Ensure 'req1' or 'stop_id' is assigned a valid stop id.",
    }),
    true,
  );
  assert.equal(isUnknownId({ error: 'Something else' }), false);
  assert.equal(isUnknownId(null), false);
});

test('HTTP dates and Retry-After', () => {
  assert.equal(readHttpDate('Fri, 04 Dec 2026 20:47:03 GMT'), Date.parse('2026-12-04T20:47:03Z'));
  assert.equal(readHttpDate('2026-12-04'), null);
  assert.equal(readRetryAfter('120', null), 120000);
  assert.equal(readRetryAfter('99999999', null), 6 * 3600 * 1000);
  assert.equal(
    readRetryAfter('Fri, 04 Dec 2026 20:49:03 GMT', Date.parse('2026-12-04T20:47:03Z')),
    120000,
  );
  assert.equal(readRetryAfter('soon', 0), null);
});

test('getJson: User-Agent, statuses, the 400 body, the size bound before a full read', async () => {
  const seen = [];
  const fetchImpl = async (url, init) => {
    seen.push(init);
    return answers.shift()();
  };
  const date = 'Fri, 04 Dec 2026 20:47:03 GMT';
  const answers = [
    () => json({ a: 1 }, { headers: { date } }),
    () => json({ error: 'valid stop id' }, { status: 400 }),
    () => json({}, { status: 429, headers: { 'retry-after': '30' } }),
    () => json({}, { status: 503 }),
    () => json({}, { status: 404 }),
    () => json({}, { headers: { 'content-length': String(MAX_BODY_BYTES + 1) } }),
  ];
  assert.deepEqual(await getJson('https://x/a', { fetchImpl }), {
    ok: true,
    json: { a: 1 },
    serverDate: Date.parse('2026-12-04T20:47:03Z'),
  });
  assert.equal(seen[0].headers['User-Agent'], USER_AGENT);
  assert.ok(USER_AGENT.startsWith(`gladys-philadelphia-transit/${VERSION} `));
  assert.equal(seen[0].redirect, 'error');
  const missing = await getJson('https://x/b', { fetchImpl });
  assert.equal(missing.kind, 'http');
  assert.deepEqual(missing.json, { error: 'valid stop id' });
  assert.equal((await getJson('https://x/c', { fetchImpl })).retryAfter, 30000);
  assert.equal((await getJson('https://x/d', { fetchImpl })).kind, 'server');
  assert.deepEqual(
    [
      (await getJson('https://x/e', { fetchImpl })).kind,
      (await getJson('https://x/f', { fetchImpl })).kind,
    ],
    ['http', 'too_big'],
  );
  // A body of 4 MB is cut once past the bound, never read in full.
  let pulled = 0;
  const endless = new ReadableStream({
    pull(controller) {
      pulled += 1;
      // 4 MB at most: a mutant that reads past the bound fails, not the memory.
      if (pulled > 64) controller.close();
      else controller.enqueue(new Uint8Array(64 * 1024));
    },
  });
  const cut = await getJson('https://x/g', {
    fetchImpl: async () =>
      new Response(endless, { headers: { 'content-type': 'application/json' } }),
  });
  assert.equal(cut.kind, 'too_big');
  assert.ok(pulled <= MAX_BODY_BYTES / (64 * 1024) + 3, `${pulled} chunks`);
});
