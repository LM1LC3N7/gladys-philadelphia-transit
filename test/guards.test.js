// The guards: pauses (429, 5xx, Retry-After, kept in /data), unknown stations
// and stops, answers not believed (clock, size, format), never sooner than
// the interval (restart, reconnection, configuration), /data unreadable or
// failing, getConfig failing in `connected`, stop.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FEATURES, PAUSE_MAX } from '../src/constants.js';
import { createMemoryStore } from '../src/store.js';
import {
  BEGIN,
  F,
  HOME,
  HOUR,
  MINUTE,
  SECOND,
  createApi,
  defaultWorld,
  json,
  published,
  scheduleDoc,
  setup,
  statusEn,
  trip,
} from './helpers/setup.js';

const R = (key) => F('rail', 1, 'suburban-station', key);
const B = (key) => F('bus', 1, '359', key);

/** A world where `kind` answers `answer(call, api)`, the rest as by default. */
const world = (kind, answer) => (call, api) =>
  call.kind === kind ? answer(call, api) : defaultWorld(call, api);

test('429 with Retry-After pauses that endpoint only, kept in /data across a restart', async (t) => {
  const store = createMemoryStore();
  const api = createApi(
    world('rail', () => json({}, { status: 429, headers: { 'retry-after': '600' } })),
  );
  const s = await setup({ api, store });
  await s.begin();
  assert.equal(s.api.count('rail'), 1);
  assert.equal(s.api.count('bus'), 1, 'the other endpoints go on');
  assert.match(
    statusEn(s.fake),
    /Regional Rail departures: SEPTA asked to slow down \(429\); paused until/,
  );
  assert.equal(published(s.fake, R(FEATURES.NEXT)).length, 0, 'nothing published');
  assert.equal(store.data.pause.rail.kind, 'rate');
  await s.wait(4 * MINUTE);
  assert.equal(
    s.api.count('rail'),
    1,
    'Retry-After (10 min) is longer than the first pause (2 min)',
  );
  await s.app.stop();
  // A restart within the pause (about 5 min left) keeps it.
  const s2 = await setup({ store, start: s.clock.now() });
  t.after(() => s2.app.stop());
  await s2.begin();
  await s2.wait(4 * MINUTE);
  assert.equal(s2.api.count('rail'), 0);
  assert.ok(s2.api.count('bus') + s2.api.count('vehicles') > 0, 'the others are read');
  await s2.wait(2 * MINUTE);
  assert.equal(s2.api.count('rail'), 1);
  assert.equal(s2.store.data.pause.rail, undefined, 'an answer ends the pause');
});

test('5xx pauses double, bounded; a Retry-After never beyond 6 h', async (t) => {
  const api = createApi(world('alerts', () => json({}, { status: 503 })));
  const s = await setup({ api });
  t.after(() => s.app.stop());
  await s.begin();
  const asked = s.api.calls.find((c) => c.kind === 'alerts').wall;
  const first = s.store.data.pause.alerts.until - asked;
  assert.ok(first > 59 * SECOND && first < 61 * SECOND, `${first}`);
  // The alerts retry (5 min) after the pause: a second 503 doubles it.
  await s.wait(5 * MINUTE + 10 * SECOND);
  assert.equal(s.api.count('alerts'), 2);
  assert.equal(s.store.data.pause.alerts.level5xx, 2);
  const second = s.api.calls.filter((c) => c.kind === 'alerts')[1].wall;
  const doubled = s.store.data.pause.alerts.until - second;
  assert.ok(doubled > 119 * SECOND && doubled < 121 * SECOND, `${doubled}`);
  // A Retry-After a year away (an HTTP date) is bounded to 6 h.
  api.world = world('rail', (c, a) =>
    json(
      {},
      {
        status: 500,
        date: a.clock.now(),
        headers: { 'retry-after': new Date(a.clock.now() + 365 * 24 * HOUR).toUTCString() },
      },
    ),
  );
  await s.wait(MINUTE);
  const rail = s.store.data.pause.rail.until - s.clock.now();
  assert.ok(rail <= PAUSE_MAX && rail > PAUSE_MAX - MINUTE, `${rail}`);
});

test('an unknown station only concerns its watch, asked again after 30 min', async (t) => {
  const api = createApi((call, a) =>
    call.kind === 'rail' && call.params.get('station') === 'Nowhere'
      ? json(
          {
            error:
              "An invalid parameter was used. Ensure 'req1' is assigned a valid Regional Rail station name.",
          },
          { status: 400, date: a.clock.now() },
        )
      : defaultWorld(call, a),
  );
  const config = { ...HOME, rail2_station: 'Nowhere' };
  const s = await setup({ api, config });
  t.after(() => s.app.stop());
  await s.begin();
  assert.equal(s.api.count('rail'), 2);
  assert.equal(s.store.data.pause.rail, undefined, 'no pause');
  assert.match(
    statusEn(s.fake),
    /Nowhere \(Regional Rail\): departures: SEPTA does not know this station or stop/,
  );
  await s.wait(28 * MINUTE);
  const nowhere = () => s.api.calls.filter((c) => c.params.get('station') === 'Nowhere').length;
  assert.equal(nowhere(), 1);
  assert.equal(s.api.count('rail'), 30, 'the other station is read every round');
  await s.wait(3 * MINUTE);
  assert.equal(nowhere(), 2);
});

test('an unknown stop publishes nothing and is not paused with the others', async (t) => {
  const api = createApi((call, a) =>
    call.kind === 'bus' && call.params.get('stop_id') === '1'
      ? json(
          {
            error:
              "An invalid parameter was used. Ensure 'req1' or 'stop_id' is assigned a valid stop id.",
          },
          { status: 400, date: a.clock.now() },
        )
      : defaultWorld(call, a),
  );
  const s = await setup({ api, config: { ...HOME, bus2_stop: '1' } });
  t.after(() => s.app.stop());
  await s.begin();
  assert.equal(s.api.count('bus'), 2);
  assert.equal(published(s.fake, F('bus', 2, '1', FEATURES.NEXT)).length, 0);
  assert.equal(published(s.fake, B(FEATURES.NEXT)).length, 1);
  assert.match(statusEn(s.fake), /Philadelphia stop 1: departures: SEPTA does not know/);
});

test('another 400 pauses the endpoint (unexpected answer)', async (t) => {
  const api = createApi(
    world('rail', (c, a) => json({ error: 'other' }, { status: 400, date: a.clock.now() })),
  );
  const s = await setup({ api });
  t.after(() => s.app.stop());
  await s.begin();
  assert.equal(s.store.data.pause.rail.kind, 'http');
  assert.match(statusEn(s.fake), /unexpected answer from SEPTA \(HTTP 400\)/i);
});

test('an answer dated 6 min away from the local clock is not used', async (t) => {
  const s = await setup({ wall: { offset: 6 * MINUTE } });
  t.after(() => s.app.stop());
  await s.begin();
  assert.equal(s.fake.states.length, 0);
  assert.match(statusEn(s.fake), /differs from the clock of this machine.*\(-6 min\)/);
  assert.equal(s.fake.connectionStatus.connected, false);
});

test('an answer without Date, too large, not JSON or malformed publishes nothing', async (t) => {
  for (const [answer, why] of [
    [(c, a) => json(arrivalsDocLike(a), { date: null }), /no usable time/],
    [(c, a) => json('x'.repeat(2 * 1024 * 1024), { date: a.clock.now() }), /too large/],
    [
      (c, a) =>
        new Response('<html>', {
          headers: { 'content-type': 'text/html', date: new Date(a.clock.now()).toUTCString() },
        }),
      /not readable/,
    ],
    [
      () => ({ 'Suburban Station Departures: x': [{ Northbound: [{ train_id: '1' }] }] }),
      /cannot be read/,
    ],
    [() => ({ a: [], b: [] }), /not readable/],
  ]) {
    const s = await setup({ api: createApi(world('rail', answer)) });
    await s.begin();
    assert.equal(published(s.fake, R(FEATURES.NEXT)).length, 0);
    assert.match(statusEn(s.fake), why);
    await s.app.stop();
  }
  t.after(() => {});
});
const arrivalsDocLike = (a) => defaultWorld({ kind: 'rail' }, a);

test('a failed read keeps the last texts, says since when, and is not "connected" for long', async (t) => {
  const api = createApi();
  const s = await setup({ api });
  t.after(() => s.app.stop());
  await s.begin();
  api.world = (call, a) => (call.kind === 'alerts' ? defaultWorld(call, a) : 'network');
  await s.wait(MINUTE);
  assert.equal(published(s.fake, R(FEATURES.NEXT)).length, 1, 'nothing new published');
  assert.match(
    statusEn(s.fake),
    /departures: SEPTA could not be reached; last data Dec 4, 15:50 ET, nothing published since/,
  );
  // The kept timetable still serves the stop (the schedule did not change).
  assert.equal(published(s.fake, B(FEATURES.NEXT)).length, 2);
  await s.wait(31 * MINUTE);
  assert.equal(s.fake.connectionStatus.connected, false);
  assert.match(statusEn(s.fake), /last data Dec 4, 15:50 ET, stale/);
});

test('a timeout never holds a round longer than 15 s', async (t) => {
  const api = createApi(world('rail', () => 'timeout'));
  const s = await setup({ api });
  t.after(() => s.app.stop());
  await s.begin();
  assert.equal(s.api.count('rail'), 1);
  assert.equal(s.api.count('bus'), 1);
  assert.match(statusEn(s.fake), /did not answer in time/);
});

test('vehicles: 6 routes at most per round, said in the status', async (t) => {
  const routes = ['1', '2', '3', '4', '5', '6', '7', '8'];
  const api = createApi((call, a) => {
    const now = a.clock.now();
    if (call.kind === 'bus') {
      return scheduleDoc([
        ...routes.map((r, i) => trip(now, 5 + i, { Route: r, trip_id: `7${i}` })),
        // A trip in 90 min: its route's vehicles are not asked.
        trip(now, 90, { Route: '99', trip_id: '799' }),
      ]);
    }
    if (call.kind === 'vehicles') return [];
    return defaultWorld(call, a);
  });
  const s = await setup({ api });
  t.after(() => s.app.stop());
  await s.begin();
  await s.wait(30 * SECOND);
  assert.equal(s.api.count('vehicles'), 6);
  assert.ok(s.api.calls.every((c) => c.params.get('route') !== '99'));
  assert.match(statusEn(s.fake), /Delays read for 6 routes of 8/);
});

test('never sooner than the interval: restart, reconnection, unchanged configuration', async (t) => {
  const store = createMemoryStore();
  const s = await setup({ store });
  await s.begin();
  assert.equal(s.api.count('rail'), 1);
  // The same configuration saved again: no read.
  await s.app.start(HOME);
  await s.wait(10 * SECOND);
  assert.equal(s.api.count('rail'), 1);
  // A reconnection: no read before the interval.
  await s.app.disconnected();
  s.app.connected();
  await s.wait(10 * SECOND);
  assert.equal(s.api.count('rail'), 1);
  await s.wait(30 * SECOND);
  assert.equal(s.api.count('rail'), 2);
  await s.app.stop();
  // A restart 20 s after the last attempt: the next read 40 s later.
  const s2 = await setup({ store, start: s.clock.now() + 10 * SECOND });
  t.after(() => s2.app.stop());
  await s2.app.start(HOME);
  await s2.wait(25 * SECOND);
  assert.equal(s2.api.count('rail'), 0);
  await s2.wait(20 * SECOND);
  assert.equal(s2.api.count('rail'), 1);
});

test('a changed station reads at once; the other watches keep their state', async (t) => {
  const s = await setup();
  t.after(() => s.app.stop());
  await s.begin();
  await s.app.start({ ...HOME, rail1_station: 'Jefferson Station' });
  await s.wait(BEGIN);
  assert.equal(s.api.count('rail'), 2);
  assert.equal(s.api.count('bus'), 1, 'the timetable of the unchanged stop is kept');
});

test('a /data date in the future or unreadable /data: the first read waits 60 s', async (t) => {
  for (const store of [
    createMemoryStore({ lastAttemptAt: Date.parse('2030-01-01') }),
    createMemoryStore(undefined, { status: 'unreadable' }),
  ]) {
    const s = await setup({ store });
    await s.app.start(HOME);
    await s.wait(55 * SECOND);
    assert.equal(s.api.count('rail'), 0);
    assert.match(statusEn(s.fake), /\/data does not tell when SEPTA was last read/);
    await s.wait(10 * SECOND);
    assert.equal(s.api.count('rail'), 1);
    await s.app.stop();
  }
  t.after(() => {});
});

test('unreadable /data is never overwritten, read again every 10 s, then merged', async (t) => {
  const seen = { fingerprint: 'f'.repeat(32), seen: { ['a'.repeat(16)]: 1 } };
  const store = createMemoryStore({
    lastAttemptAt: 1,
    salt: '0123456789abcdef0123456789abcdef',
    watches: { bus4: seen },
  });
  let unreadable = true;
  const load = store.load.bind(store);
  store.load = () => (unreadable ? { status: 'unreadable', data: {} } : load());
  const s = await setup({ store });
  t.after(() => s.app.stop());
  await s.app.start(HOME);
  await s.wait(70 * SECOND);
  assert.equal(store.saves, 0);
  assert.match(statusEn(s.fake), /\/data is unreadable: left untouched/);
  unreadable = false;
  await s.wait(11 * SECOND);
  assert.ok(store.saves >= 1);
  assert.ok(store.data.lastAttemptAt > 1, 'the later attempt of memory is kept');
  assert.equal(
    store.data.salt,
    '0123456789abcdef0123456789abcdef',
    'the file is merged, not replaced',
  );
  assert.deepEqual(store.data.watches.bus4, seen);
});

test('a failing save is said; a slow one is not, and never holds a round', async (t) => {
  const store = createMemoryStore();
  const s = await setup({ store });
  let release = () => {};
  t.after(() => {
    release();
    return s.app.stop();
  });
  await s.begin();
  store.failSave = true;
  await s.wait(MINUTE);
  assert.equal(s.api.count('rail'), 2, 'a failed save does not stop the reads');
  assert.match(statusEn(s.fake), /could not be written in \/data/);
  store.failSave = false;
  store.hold = new Promise((resolve) => (release = resolve));
  await s.wait(MINUTE);
  assert.equal(s.api.count('rail'), 3, 'a slow save does not hold the round');
  assert.doesNotMatch(statusEn(s.fake), /could not be written/);
});

test('getConfig failing in `connected`: retried, spaced out, then the reads start', async (t) => {
  const s = await setup();
  t.after(() => s.app.stop());
  let fails = 2;
  const getConfig = s.gladys.getConfig.bind(s.gladys);
  s.gladys.getConfig = async () => {
    if (fails > 0) {
      fails -= 1;
      throw new Error('down');
    }
    return getConfig();
  };
  s.app.connected();
  await s.wait(0);
  assert.match(statusEn(s.fake), /could not be read from Gladys; next try in 5 s/);
  await s.wait(5 * SECOND);
  assert.match(statusEn(s.fake), /next try in 10 s/);
  await s.wait(10 * SECOND + BEGIN);
  assert.equal(s.api.count('rail'), 1);
  assert.equal(s.fake.connectionStatus.connected, true);
});

test('stop: no timer left, no request after it, even with a request in flight', async (t) => {
  let hold;
  const api = createApi(world('bus', () => new Promise((resolve) => (hold = resolve))));
  const s = await setup({ api });
  t.after(() => s.app.stop());
  await s.app.start(HOME);
  await s.wait(3 * SECOND);
  assert.equal(s.api.count('bus'), 1);
  await s.app.stop();
  assert.equal(s.app.cycleTimer, null);
  assert.equal(s.app.reloadTimer, null);
  hold(scheduleDoc([]));
  await s.wait(2 * HOUR);
  assert.equal(s.api.calls.length, 2);
  assert.equal(s.clock.pending, 0);
});

test('a configuration without a valid watch says why, reads nothing', async (t) => {
  const s = await setup({
    config: { rail1_station: 'a\u0007b', bus1_stop: '12x', refresh_seconds: '30' },
  });
  t.after(() => s.app.stop());
  await s.begin();
  assert.equal(s.api.calls.length, 0);
  assert.match(statusEn(s.fake), /^No valid station or stop/);
  assert.match(statusEn(s.fake), /Field rail1_station is not a Regional Rail station name/);
  assert.match(statusEn(s.fake), /Field bus1_stop is not a bus or trolley stop id/);
  assert.match(
    statusEn(s.fake),
    /Field refresh_seconds must be a whole number of seconds between 60 and 900/,
  );
});

test('a pause started by a late answer holds the next request of the new round', async (t) => {
  let hold;
  const api = createApi(world('rail', () => new Promise((resolve) => (hold = resolve))));
  const s = await setup({ api });
  t.after(() => s.app.stop());
  await s.app.start(HOME);
  await s.wait(SECOND);
  assert.equal(s.api.count('rail'), 1);
  // Another station: its round comes once the old one ends (one round at a time).
  s.app.start({ ...HOME, rail1_station: 'Jefferson Station' });
  await s.wait(SECOND);
  hold(json({}, { status: 429, headers: { 'retry-after': '300' } }));
  await s.wait(10 * SECOND);
  assert.equal(s.api.count('rail'), 1, 'the paused endpoint is not asked');
  assert.match(
    statusEn(s.fake),
    /Jefferson Station \(Regional Rail\): departures: Not read \(pause\)/,
  );
});

test('alerts older than 70 min are not used; the status says why', async (t) => {
  const api = createApi();
  const s = await setup({ api });
  t.after(() => s.app.stop());
  await s.begin();
  api.world = world('alerts', () => 'network');
  await s.wait(60 * MINUTE);
  assert.match(
    statusEn(s.fake),
    /1 notice\(s\), read Dec 4, 15:50 ET \(SEPTA could not be reached\)/,
  );
  await s.wait(15 * MINUTE);
  assert.match(statusEn(s.fake), /alerts: SEPTA could not be reached; last data Dec 4, 15:50 ET/);
});

test('a stop that becomes unknown no longer shows its old timetable', async (t) => {
  const api = createApi();
  const s = await setup({ api });
  t.after(() => s.app.stop());
  await s.begin();
  api.world = world('bus', (c, a) =>
    json(
      { error: "Ensure 'req1' or 'stop_id' is assigned a valid stop id." },
      { status: 400, date: a.clock.now() },
    ),
  );
  const before = published(s.fake, B(FEATURES.NEXT)).length;
  await s.wait(16 * MINUTE);
  assert.ok(s.api.count('bus') >= 2);
  const after = published(s.fake, B(FEATURES.NEXT)).length;
  await s.wait(5 * MINUTE);
  assert.equal(published(s.fake, B(FEATURES.NEXT)).length, after, 'nothing more published');
  assert.ok(after >= before);
  assert.match(statusEn(s.fake), /departures: SEPTA does not know this station or stop/);
});
