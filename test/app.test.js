// The app on a virtual clock against a scripted SEPTA: what each watch
// publishes, the pace of the reads, the timetable kept, the delays, the
// alerts and their scene trigger.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FEATURES } from '../src/constants.js';
import {
  BEGIN,
  F,
  MINUTE,
  SECOND,
  alertEvents,
  arrivalsDoc,
  bus17,
  createApi,
  defaultWorld,
  paoli,
  published,
  route,
  scheduleDoc,
  setup,
  statusEn,
  train,
  trip,
  vehicle,
} from './helpers/setup.js';
import { createMemoryStore } from '../src/store.js';

const R = (key) => F('rail', 1, 'suburban-station', key);
const B = (key) => F('bus', 1, '359', key);

test('first round: station, stop, delays, alerts; texts and counters published', async (t) => {
  const s = await setup();
  t.after(() => s.app.stop());
  await s.begin();
  assert.deepEqual(
    s.api.calls.map((c) => c.kind),
    ['rail', 'bus', 'vehicles', 'alerts'],
  );
  assert.equal(s.api.calls[0].params.get('station'), 'Suburban Station');
  assert.equal(s.api.calls[1].params.get('stop_id'), '359');
  assert.equal(s.api.calls[2].params.get('route'), '17');
  // One request at a time, 2 s apart at least, with the module's User-Agent.
  assert.equal(s.api.peak, 1);
  for (let i = 1; i < s.api.calls.length; i += 1) {
    assert.ok(s.api.calls[i].at - s.api.calls[i - 1].at >= 2 * SECOND - 1);
  }
  assert.match(
    s.api.calls[0].init.headers['User-Agent'],
    /^gladys-philadelphia-transit\/\d+\.\d+\.\d+ \(\+https:\/\/github\.com\/LM1LC3N7\/gladys-philadelphia-transit\)$/,
  );
  // The first train: scheduled 15:54, 3 min late, so 15:57, 6 min after 15:50:51.
  assert.deepEqual(published(s.fake, R(FEATURES.NEXT)), [
    'Paoli/Thorndale → Malvern in 6 min (15:57, 3 min late, track 3)',
  ]);
  assert.deepEqual(published(s.fake, R(FEATURES.SECOND)), [
    'Paoli/Thorndale → Malvern in 11 min (16:02, on time, track 3)',
  ]);
  assert.deepEqual(published(s.fake, R(FEATURES.DEPARTURES)), [2]);
  assert.deepEqual(published(s.fake, R(FEATURES.SUMMARY)), [
    '15:50 · Paoli/Thorndale → Malvern 6, 11 min',
  ]);
  // The bus of trip 900001 is 2 min late; the next trip has no vehicle yet.
  assert.deepEqual(published(s.fake, B(FEATURES.NEXT)), [
    '17 → 20th-Johnston in 7 min (15:58, 2 min late)',
  ]);
  assert.deepEqual(published(s.fake, B(FEATURES.SECOND)), [
    '17 → 20th-Johnston in 15 min (16:06, timetable)',
  ]);
  assert.deepEqual(published(s.fake, R(FEATURES.ALERTS)), [1]);
  assert.deepEqual(published(s.fake, R(FEATURES.ALERT_TEXT)), [
    'Paoli/Thorndale: alert. Train #9341 is canceled.',
  ]);
  assert.deepEqual(published(s.fake, B(FEATURES.ALERTS)), [0]);
  assert.deepEqual(published(s.fake, B(FEATURES.ALERT_TEXT)), ['No alert']);
  assert.equal(s.fake.connectionStatus.connected, true);
  assert.match(statusEn(s.fake), /Suburban Station \(Regional Rail\): next in 6 min/);
  assert.match(statusEn(s.fake), /timetable read Dec 4, 15:50 ET/);
  // The stop's device name follows the SEPTA name once read.
  const names = s.fake.discoveredDevices.map((d) => d.name);
  assert.deepEqual(names, [
    'Suburban Station (Regional Rail)',
    'Market St & 6th St (bus, trolley)',
  ]);
});

test('the pace: rounds at the interval, the timetable kept, the alerts every 5 minutes', async (t) => {
  const s = await setup();
  t.after(() => s.app.stop());
  await s.begin();
  await s.wait(70 * SECOND - BEGIN);
  assert.equal(s.api.count('rail'), 2);
  assert.equal(s.api.count('bus'), 1, 'the timetable is kept');
  assert.equal(s.api.count('vehicles'), 2, 'the delays are live');
  assert.equal(s.api.count('alerts'), 1);
  await s.wait(4 * MINUTE);
  assert.equal(s.api.count('rail'), 6);
  assert.equal(s.api.count('alerts'), 2);
  const rails = s.api.calls.filter((c) => c.kind === 'rail');
  for (let i = 1; i < rails.length; i += 1) {
    assert.ok(Math.abs(rails[i].at - rails[i - 1].at - 60 * SECOND) < 2 * SECOND);
  }
  // Trips at +6 and +16 min: once the first one has left, fewer than two are
  // ahead and the timetable is read again.
  assert.equal(s.api.count('bus'), 1);
  await s.wait(3 * MINUTE);
  assert.equal(s.api.count('bus'), 2);
});

test('the timetable is read again after 15 minutes when it still lists enough', async (t) => {
  const api = createApi((call, a) => {
    const now = a.clock.now();
    if (call.kind === 'bus') {
      return scheduleDoc([0, 1, 2, 3].map((i) => trip(now, 20 + 10 * i, { trip_id: `9${i}` })));
    }
    return defaultWorld(call, a);
  });
  const s = await setup({ api });
  t.after(() => s.app.stop());
  await s.begin();
  await s.wait(14 * MINUTE);
  assert.equal(s.api.count('bus'), 1);
  await s.wait(2 * MINUTE);
  assert.equal(s.api.count('bus'), 2);
  // Trips within the hour: their route's vehicles are read every round.
  assert.equal(s.api.count('vehicles'), 17);
});

test('delays: a stale position or 998 gives no delay; an early bus is said early', async (t) => {
  const api = createApi((call, a) => {
    const now = a.clock.now();
    if (call.kind === 'bus') {
      return scheduleDoc([
        trip(now, 6, { trip_id: '1' }),
        trip(now, 9, { trip_id: '2' }),
        trip(now, 12, { trip_id: '3' }),
      ]);
    }
    if (call.kind === 'vehicles') {
      return {
        bus: [vehicle(now, '1', 4, 11 * MINUTE), vehicle(now, '2', 998), vehicle(now, '3', -2)],
      };
    }
    return defaultWorld(call, a);
  });
  const s = await setup({ api });
  t.after(() => s.app.stop());
  await s.begin();
  assert.match(published(s.fake, B(FEATURES.NEXT))[0], /\(15:56, timetable\)$/);
  assert.match(published(s.fake, B(FEATURES.SECOND))[0], /\(15:59, timetable\)$/);
  assert.match(
    published(s.fake, B(FEATURES.SUMMARY))[0],
    /^15:50 · 17 → 20th-Johnston 5, 8, 9 min$/,
  );
});

test('a canceled train is left out; an unknown status is shown, its delay unknown', async (t) => {
  const api = createApi((call, a) => {
    const now = a.clock.now();
    if (call.kind === 'rail') {
      return arrivalsDoc(
        now,
        [train(now, 4, { status: 'Canceled' }), train(now, 9, { status: 'Suspended' })],
        [
          train(now, 20, {
            direction: 'S',
            line: 'Media/Wawa',
            destination: 'Wawa',
            status: '12 min',
          }),
        ],
      );
    }
    return defaultWorld(call, a);
  });
  const s = await setup({ api });
  t.after(() => s.app.stop());
  await s.begin();
  assert.deepEqual(published(s.fake, R(FEATURES.NEXT)), [
    'Paoli/Thorndale → Malvern in 8 min (15:59, Suspended, track 3)',
  ]);
  assert.match(
    published(s.fake, R(FEATURES.SECOND))[0],
    /^Media\/Wawa → Wawa in 31 min \(16:22, 12 min late, track 3\)$/,
  );
  assert.deepEqual(published(s.fake, R(FEATURES.DEPARTURES)), [1]);
});

test('the line filter: only those trains, only the alerts of those lines', async (t) => {
  const api = createApi((call, a) => {
    const now = a.clock.now();
    if (call.kind === 'rail') {
      return arrivalsDoc(now, [
        train(now, 4),
        train(now, 8, { line: 'Media/Wawa', destination: 'Wawa' }),
      ]);
    }
    if (call.kind === 'alerts') {
      return [
        paoli('Delays on Paoli.'),
        route('rr_route_med', 'Media/Wawa', 'Regional Rail', {
          advisory: '<p>Wawa advisory&nbsp;&amp; more</p>',
        }),
        // A bus route named like a line is not a Regional Rail line.
        route('bus_route_x', 'Media/Wawa', 'Bus', { alert: '<p>Not this one</p>' }),
      ];
    }
    return defaultWorld(call, a);
  });
  const s = await setup({
    api,
    config: { rail1_station: 'Suburban Station', rail1_lines: 'media/wawa' },
  });
  t.after(() => s.app.stop());
  await s.begin();
  assert.deepEqual(published(s.fake, R(FEATURES.NEXT)), [
    'Media/Wawa → Wawa in 7 min (15:58, on time, track 3)',
  ]);
  assert.deepEqual(published(s.fake, R(FEATURES.ALERTS)), [1]);
  assert.deepEqual(published(s.fake, R(FEATURES.ALERT_TEXT)), [
    'Media/Wawa: advisory. Wawa advisory & more',
  ]);
});

test('scene trigger: the first read learns, a new notice fires once, never again after a restart', async (t) => {
  let detours = [];
  const api = createApi((call, a) =>
    call.kind === 'alerts' ? [paoli('Old alert.'), bus17(detours)] : defaultWorld(call, a),
  );
  const store = createMemoryStore();
  const s = await setup({ api, store });
  await s.begin();
  assert.equal(alertEvents(s.fake).length, 0, 'the first read only learns');
  detours = ['SB via 7th St, Reg Rt'];
  await s.wait(5 * MINUTE);
  const events = alertEvents(s.fake);
  assert.equal(events.length, 1);
  assert.equal(events[0].data.device, 'ext:pt:bus:1-359');
  assert.equal(events[0].data.kind, 'detour');
  assert.equal(events[0].data.route, '17');
  assert.equal(events[0].data.text, 'SB via 7th St, Reg Rt');
  assert.match(events[0].data.alert_id, /^[0-9a-f]{16}$/);
  assert.deepEqual(published(s.fake, B(FEATURES.ALERTS)), [0, 1]);
  await s.wait(5 * MINUTE);
  assert.equal(alertEvents(s.fake).length, 1, 'seen: not again');
  await s.app.stop();
  // A restart on the same /data: the notice is known.
  const s2 = await setup({ api: createApi(api.world), store, start: s.clock.now() + MINUTE });
  t.after(() => s2.app.stop());
  await s2.begin();
  await s2.wait(MINUTE);
  assert.equal(alertEvents(s2.fake).length, 0);
});

test('alerts are published again only when they change', async (t) => {
  const s = await setup();
  t.after(() => s.app.stop());
  await s.begin();
  await s.wait(11 * MINUTE);
  assert.equal(s.api.count('alerts'), 3);
  // Each alerts read publishes (a new read time), the rounds between do not.
  assert.equal(published(s.fake, R(FEATURES.ALERTS)).length, 3);
});

test('the button tells the last read and never reads', async (t) => {
  const s = await setup();
  t.after(() => s.app.stop());
  await s.begin();
  const before = s.api.calls.length;
  const message = await s.app.testConnection();
  assert.match(message.en, /next in 6 min/);
  assert.match(message.fr, /prochain dans 6 min/);
  assert.equal(s.api.calls.length, before);
});

test('Discovery publishes the configured devices without reading SEPTA', async (t) => {
  const s = await setup({ created: false });
  t.after(() => s.app.stop());
  await s.app.start(s.gladys.config);
  await s.wait(0);
  const before = s.api.calls.length;
  await s.app.scan();
  assert.equal(s.api.calls.length, before);
  assert.deepEqual(
    s.fake.discoveredDevices.map((d) => d.external_id),
    ['ext:pt:rail:1-suburban-station', 'ext:pt:bus:1-359'],
  );
  // Devices not created: nothing published, the reads go on.
  await s.wait(BEGIN);
  assert.equal(s.fake.states.length, 0);
});
