// The "new alert" scene trigger and its guards: a line met after the first
// read only learns, the events leave only once /data holds their ids, the
// bounds (500 ids, 7 days, 10 events per read), /data unreadable then
// readable again.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../src/store.js';
import {
  MINUTE,
  SECOND,
  alertEvents,
  arrivalsDoc,
  bus17,
  createApi,
  defaultWorld,
  paoli,
  route,
  setup,
  train,
} from './helpers/setup.js';

const DAY = 24 * 60 * MINUTE;

const media = (alert) =>
  route('rr_route_med', 'Media/Wawa', 'Regional Rail', {
    alert: `<p>${alert}</p>`,
    isalert: 'Y',
  });

/** A station whose trains are Paoli/Thorndale, and Media/Wawa once `withMedia()`. */
function railWorld(state) {
  return (call, a) => {
    const now = a.clock.now();
    if (call.kind === 'rail') {
      const north = [train(now, 4), train(now, 12)];
      if (state.media) {
        north.push(train(now, 20, { line: 'Media/Wawa', train_id: '777', destination: 'Wawa' }));
      }
      return arrivalsDoc(now, north);
    }
    if (call.kind === 'alerts') return [paoli('Paoli alert.'), media(state.mediaAlert)];
    return defaultWorld(call, a);
  };
}

test('a line met after the first read only learns: its old alert is not announced', async (t) => {
  const state = { media: false, mediaAlert: 'Media alert in force for days.' };
  const s = await setup({
    api: createApi(railWorld(state)),
    config: { rail1_station: 'Suburban Station' },
  });
  t.after(() => s.app.stop());
  await s.begin();
  assert.equal(alertEvents(s.fake).length, 0, 'the first read only learns');
  // A Media/Wawa train now: the alert of that line is old, never "new".
  state.media = true;
  await s.wait(MINUTE);
  assert.equal(alertEvents(s.fake).length, 0, 'an old alert of a line met later');
  await s.wait(5 * MINUTE);
  assert.equal(alertEvents(s.fake).length, 0);
  // A new alert of that line, once it is known: announced, once.
  state.mediaAlert = 'A new Media alert.';
  await s.wait(5 * MINUTE);
  const events = alertEvents(s.fake);
  assert.equal(events.length, 1);
  assert.equal(events[0].data.route, 'Media/Wawa');
  assert.equal(events[0].data.text, 'A new Media alert.');
});

test('a line met after a restart only learns too (the known lines are in /data)', async (t) => {
  const state = { media: false, mediaAlert: 'Media alert in force for days.' };
  const store = createMemoryStore();
  const config = { rail1_station: 'Suburban Station' };
  const s = await setup({ api: createApi(railWorld(state)), config, store });
  await s.begin();
  await s.wait(MINUTE);
  await s.app.stop();
  assert.deepEqual(store.data.watches.rail1.routes, ['paoli/thorndale']);
  const s2 = await setup({
    api: createApi(railWorld(state)),
    config,
    store,
    start: s.clock.now() + MINUTE,
  });
  t.after(() => s2.app.stop());
  await s2.begin();
  state.media = true;
  await s2.wait(6 * MINUTE);
  assert.equal(alertEvents(s2.fake).length, 0);
  assert.deepEqual(store.data.watches.rail1.routes.sort(), ['media/wawa', 'paoli/thorndale']);
});

/** A stop whose route 17 gets the detours of `state.detours`. */
const busWorld = (state) => (call, a) =>
  call.kind === 'alerts' ? [paoli('Old alert.'), bus17(state.detours)] : defaultWorld(call, a);

test('a failed save of /data sends nothing; the events leave once saved, never twice', async (t) => {
  const state = { detours: [] };
  const store = createMemoryStore();
  const s = await setup({ api: createApi(busWorld(state)), store });
  await s.begin();
  store.failSave = true;
  state.detours = ['SB via 7th St, Reg Rt'];
  await s.wait(5 * MINUTE);
  assert.equal(alertEvents(s.fake).length, 0, 'not saved: nothing sent');
  store.failSave = false;
  await s.wait(5 * MINUTE);
  assert.equal(alertEvents(s.fake).length, 1, 'saved at the next read of the alerts: sent');
  await s.wait(5 * MINUTE);
  assert.equal(alertEvents(s.fake).length, 1);
  await s.app.stop();
  const s2 = await setup({ api: createApi(busWorld(state)), store, start: s.clock.now() + MINUTE });
  t.after(() => s2.app.stop());
  await s2.begin();
  await s2.wait(6 * MINUTE);
  assert.equal(alertEvents(s2.fake).length, 0, 'a restart never sends it again');
});

test('the save ends before the first event; a save slower than 2 s sends nothing', async (t) => {
  const state = { detours: [] };
  const store = createMemoryStore();
  const s = await setup({ api: createApi(busWorld(state)), store });
  t.after(() => s.app.stop());
  const sent = [];
  const publish = s.gladys.publishSceneEvent.bind(s.gladys);
  s.gladys.publishSceneEvent = (key, data) => {
    sent.push(Object.keys(store.data?.watches?.bus1?.seen ?? {}).includes(data.alert_id));
    return publish(key, data);
  };
  await s.begin();
  // A save that takes 1 s: the event waits for it.
  store.hold = new Promise((resolve) => s.clock.timers.setTimeout(resolve, SECOND));
  state.detours = ['First detour'];
  await s.wait(5 * MINUTE);
  assert.deepEqual(sent, [true], 'the id was in /data before the event left');
  // A save that never ends in time: nothing sent.
  let release;
  store.hold = new Promise((resolve) => (release = resolve));
  state.detours = ['First detour', 'Second detour'];
  await s.wait(5 * MINUTE);
  assert.equal(alertEvents(s.fake).length, 1, 'a slow save sends nothing');
  release();
  store.hold = null;
  await s.wait(5 * MINUTE);
  assert.equal(alertEvents(s.fake).length, 2, 'sent at the next read, once saved');
  assert.deepEqual(sent, [true, true]);
});

test('10 events per read at most', async (t) => {
  const state = { detours: [] };
  const s = await setup({ api: createApi(busWorld(state)) });
  t.after(() => s.app.stop());
  await s.begin();
  state.detours = Array.from({ length: 15 }, (_, i) => `Detour ${i}`);
  await s.wait(5 * MINUTE);
  assert.equal(alertEvents(s.fake).length, 10);
});

test('the ids seen: 500 at most, the latest kept; none older than 7 days', async (t) => {
  const state = { detours: [] };
  const store = createMemoryStore();
  const s = await setup({ api: createApi(busWorld(state)), store });
  t.after(() => s.app.stop());
  await s.begin();
  const wall = s.clock.now();
  const seen = s.app.persisted.watches.bus1.seen;
  for (let i = 0; i < 500; i += 1) seen[i.toString(16).padStart(16, '0')] = wall - i;
  state.detours = ['A new detour'];
  await s.wait(5 * MINUTE);
  assert.equal(alertEvents(s.fake).length, 1);
  const kept = store.data.watches.bus1.seen;
  assert.equal(Object.keys(kept).length, 500);
  assert.ok(kept[alertEvents(s.fake)[0].data.alert_id], 'the latest kept');
  assert.equal(kept[(499).toString(16).padStart(16, '0')], undefined, 'the oldest gone');
  // Ids not seen for 8 days go.
  const s2seen = s.app.persisted.watches.bus1.seen;
  for (const id of Object.keys(s2seen)) s2seen[id] = s.clock.now() - 8 * DAY;
  state.detours = ['Another detour'];
  await s.wait(5 * MINUTE);
  const after = store.data.watches.bus1.seen;
  assert.ok(Object.values(after).every((at) => s.clock.now() - at <= 7 * DAY));
  assert.ok(Object.keys(after).length <= 3, `${Object.keys(after).length}`);
});

test('/data unreadable, then readable: the ids seen in memory are kept, never announced again', async (t) => {
  const state = { detours: [] };
  const store = createMemoryStore();
  // A first run writes the watch in /data.
  const s0 = await setup({ api: createApi(busWorld(state)), store });
  await s0.begin();
  await s0.app.stop();
  // The next start finds /data unreadable for a while.
  let unreadable = true;
  const load = store.load.bind(store);
  store.load = () => (unreadable ? { status: 'unreadable', data: {} } : load());
  const s = await setup({ api: createApi(busWorld(state)), store, start: s0.clock.now() + MINUTE });
  t.after(() => s.app.stop());
  await s.app.start(s.gladys.config);
  await s.wait(70 * SECOND);
  state.detours = ['A detour seen in memory'];
  await s.wait(5 * MINUTE);
  assert.equal(alertEvents(s.fake).length, 1, 'memory mode: announced once');
  unreadable = false;
  await s.wait(11 * SECOND);
  await s.wait(10 * MINUTE);
  assert.equal(alertEvents(s.fake).length, 1, 'never again after the merge');
  assert.ok(
    store.data.watches.bus1.seen[alertEvents(s.fake)[0].data.alert_id],
    'the id seen in memory reached /data',
  );
});
