// -----------------------------------------------------------------------------
// The app against the SDK's fake Gladys, a scripted SEPTA and a virtual clock
// (gladys-testkit `testClock`: each clock read moves 1 µs, timers fire only
// through `advance`). SEPTA answers through a `world(call, api)` function: a
// JSON body (200, dated by the virtual clock), a Response, 'timeout' (never
// answers), 'network' (refused), or a promise of one of them.
//
// The answers follow the shapes of the Swagger and of the live service, with
// invented data (as the synthetic fixtures of test/fixtures).
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { TransitApp } from '../../src/app.js';
import { normalizeConfig } from '../../src/config.js';
import { buildDevices } from '../../src/devices.js';
import { createMemoryStore } from '../../src/store.js';
import { localParts } from '../../src/time.js';
import { settle, testClock } from '../kit/clock.mjs';

export const SELECTOR = 'pt';
export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;

const fixture = (name) =>
  JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8'));

/**
 * Synthetic answers (invented data, the shapes of the SEPTA answers), dated
 * 2026-01-15 about 20:47-20:51 UTC (15:47-15:51 in Philadelphia). No SEPTA
 * data is kept in this repository.
 */
export const ARRIVALS_SAMPLE = fixture('arrivals.json');
export const SCHEDULE_SAMPLE = fixture('schedule.json');
export const VEHICLES_SAMPLE = fixture('vehicles.json');
export const ALERTS_SAMPLE = fixture('alerts.json');
/** The start of the virtual clock of the app tests. */
export const START = Date.parse('2026-12-04T20:50:51Z');

export const HOME = { rail1_station: 'Suburban Station', bus1_stop: '359' };

/** The time `begin` lets the first round run (requests 2 s apart). */
export const BEGIN = 20 * SECOND;

const pad = (n, size = 2) => String(n).padStart(size, '0');
/** A Philadelphia local time as Arrivals sends it: `2026-12-04 15:55:00.000`. */
export const local = (ms) => {
  const p = localParts(ms);
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}.000`;
};
/** As BusSchedules sends it: `12/04/26 03:57 pm`. */
export const calendar = (ms) => {
  const p = localParts(ms);
  const h12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  return `${pad(p.month)}/${pad(p.day)}/${pad(p.year % 100)} ${pad(h12)}:${pad(p.minute)} ${p.hour < 12 ? 'am' : 'pm'}`;
};

/** A feature id and a device id. */
export const F = (kind, slot, id, key) => `ext:${SELECTOR}:${kind}:${slot}-${id}:${key}`;
export const D = (kind, slot, id) => `ext:${SELECTOR}:${kind}:${slot}-${id}`;

/** One train leaving `minutes` after `now` (scheduled), the live shape. */
export function train(now, minutes, over = {}) {
  const depart = Math.floor((now + minutes * MINUTE) / MINUTE) * MINUTE;
  return {
    direction: 'N',
    path: 'R5N',
    train_id: String(over.train_id ?? 500 + Math.round(minutes)),
    origin: 'Suburban Station',
    destination: 'Malvern',
    line: 'Paoli/Thorndale',
    status: 'On Time',
    service_type: 'LOCAL',
    next_station: null,
    sched_time: local(depart - MINUTE),
    depart_time: local(depart),
    track: '3',
    track_change: null,
    platform: 'A',
    platform_change: null,
    ...over,
  };
}
export const arrivalsDoc = (now, north, south = [], station = 'Suburban Station') => ({
  [`${station} Departures: December 4, 2026, 8:47 pm`]: [
    { Northbound: north },
    { Southbound: south },
  ],
});

/** One scheduled trip of route 17 at stop 359, `minutes` after `now`. */
export function trip(now, minutes, over = {}) {
  return {
    StopName: 'Market St & 6th St',
    Route: '17',
    trip_id: String(over.trip_id ?? 990000 + Math.round(minutes)),
    date: '3:57p',
    day: 'Fri',
    Direction: '1',
    DateCalender: calendar(now + minutes * MINUTE),
    DirectionDesc: '20th-Johnston',
    ...over,
  };
}
export const scheduleDoc = (trips) => {
  const doc = {};
  for (const item of trips) (doc[item.Route] ??= []).push(item);
  return doc;
};

/** One vehicle on trip `tripId`, `late` minutes late, its position `age` ms old. */
export function vehicle(now, tripId, late, age = 20 * SECOND) {
  return {
    lat: '39.95',
    lng: '-75.15',
    label: '7479',
    route_id: '17',
    trip: tripId,
    VehicleID: '7479',
    Direction: 'Southbound',
    destination: '20th-Johnston',
    late,
    Offset: late,
    Offset_sec: String(late * 60),
    timestamp: Math.floor((now - age) / 1000),
  };
}

/** One route of the alerts answer (the live shape), with an alert text. */
export function route(id, name, mode, over = {}) {
  return {
    route: name,
    route_id: id,
    route_name: name,
    sequence: '1',
    mode,
    isadvisory: 'No',
    isdetour: 'N',
    isalert: 'N',
    issuppend: 'N',
    iselevator: 'N',
    issuspended: 'N',
    isstrike: 'N',
    ismodifiedservice: 'N',
    isdelays: 'N',
    isdiversion: 'N',
    isdetouralert: 'N',
    last_updated: 'May 30 2023  9:03PM',
    isSnow: 'N',
    description: '',
    alert: '',
    advisory: '',
    detour: [],
    elevator: [],
    ...over,
  };
}
export const paoli = (alert = '') =>
  route('rr_route_pao', 'Paoli/Thorndale', 'Regional Rail', {
    alert: alert ? `<p>${alert}</p>` : '',
    isalert: alert ? 'Y' : 'N',
  });
export const bus17 = (detours = []) =>
  route('bus_route_17', '17', 'Bus', {
    detour: detours.map((message) => ({ message, reason: 'Construction', start: '', end: '' })),
    isdetour: detours.length > 0 ? 'Y' : 'N',
  });

export function json(body, { status = 200, date, headers = {} } = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      ...(date === null || date === undefined ? {} : { date: new Date(date).toUTCString() }),
      ...headers,
    },
  });
}

/**
 * The 400 of an unknown station or stop as SEPTA sends it (seen live on
 * 2026-12-04): a JSON body typed `text/html; charset=UTF-8`, after a newline.
 */
export function html400(error, date) {
  const body = `\n{"error": "An invalid parameter was used. Ensure 'req1' ${error}"}`;
  return new Response(body, {
    status: 400,
    headers: {
      'cache-control': 'no-cache="set-cookie"',
      'content-type': 'text/html; charset=UTF-8',
      ...(date === null || date === undefined ? {} : { date: new Date(date).toUTCString() }),
      server: 'Apache',
      'content-length': String(Buffer.byteLength(body)),
      connection: 'keep-alive',
    },
  });
}
export const UNKNOWN_STATION = 'is assigned a valid Regional Rail station name.';
export const UNKNOWN_STOP = "or 'stop_id' is assigned a valid stop id.";

const abortable = (signal, kind) =>
  new Promise((_, reject) => {
    if (kind === 'network') reject(new TypeError('fetch failed'));
    signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });

/** The endpoint of a request: `rail`, `bus`, `vehicles`, `alerts`. */
export function kindOf(url) {
  const path = new URL(url).pathname;
  if (path.includes('/Arrivals/')) return 'rail';
  if (path.includes('/BusSchedules/')) return 'bus';
  if (path.includes('/TransitView/')) return 'vehicles';
  if (path.includes('/Alerts/')) return 'alerts';
  return 'other';
}

/**
 * The default SEPTA: Paoli/Thorndale trains in 4 (3 min late) and 12 min,
 * route 17 buses in 6 (its bus 2 min late) and 16 min, a Paoli alert.
 */
export function defaultWorld(call, api) {
  const now = api.clock.now();
  switch (call.kind) {
    case 'rail':
      return arrivalsDoc(now, [train(now, 4, { status: '3 min' }), train(now, 12)]);
    case 'bus':
      return scheduleDoc([
        trip(now, 6, { trip_id: '900001' }),
        trip(now, 16, { trip_id: '900002' }),
      ]);
    case 'vehicles':
      return { bus: [vehicle(now, '900001', 2)] };
    case 'alerts':
      return [paoli('Train #9341 is canceled.'), bus17()];
    default:
      return 'network';
  }
}

/** A scripted SEPTA: every request is recorded with the virtual time. */
export function createApi(world = defaultWorld) {
  const api = { world, calls: [], open: 0, peak: 0, clock: null };
  api.fetch = async (url, init) => {
    const u = new URL(String(url));
    const call = {
      url: String(url),
      kind: kindOf(String(url)),
      params: u.searchParams,
      init,
      at: api.clock.elapsed,
      wall: api.clock.now(),
    };
    api.calls.push(call);
    api.open += 1;
    api.peak = Math.max(api.peak, api.open);
    try {
      const answer = await api.world(call, api);
      if (answer === 'timeout' || answer === 'network') {
        return await abortable(init?.signal, answer);
      }
      if (answer instanceof Response) return answer;
      return json(answer, { date: api.clock.now() });
    } finally {
      api.open -= 1;
    }
  };
  api.count = (kind) => api.calls.filter((c) => c.kind === kind).length;
  return api;
}

/** The devices of a configuration as created by the user in Gladys. */
export function createdDevices(config) {
  const gladys = createFakeGladys({ selector: SELECTOR });
  return buildDevices(gladys, normalizeConfig(config));
}

export async function setup({
  config = HOME,
  devices,
  store = createMemoryStore(),
  api = createApi(),
  created = true,
  start = START,
  wall = { offset: 0 },
} = {}) {
  const gladys = createFakeGladys({
    selector: SELECTOR,
    config,
    devices: devices ?? (created ? createdDevices(config) : []),
  });
  await gladys.connect();
  const clock = testClock({ start });
  clock.wall = () => clock.now() + wall.offset;
  api.clock = clock;
  const lines = [];
  const log = (...args) => lines.push(args.map(String).join(' '));
  const app = new TransitApp({
    gladys,
    logger: { lines, info: log, warn: log, error: log, debug: log },
    now: () => clock.wall(),
    monotonic: clock.monotonic,
    timers: clock.timers,
    store,
    fetchImpl: api.fetch,
  });
  const wait = async (ms) => {
    await clock.advance(ms);
    await settle(10);
  };
  /** Starts and lets the first round end. */
  const begin = async (cfg = config) => {
    await app.start(cfg);
    await wait(0);
    await wait(BEGIN);
  };
  return { app, gladys, fake: gladys.fake, clock, store, api, wait, begin, lines, wall };
}

/** The values published for a feature, in order. */
export const published = (fake, id) =>
  fake.states
    .filter((s) => s.device_feature_external_id === id)
    .map((s) => (s.text !== undefined ? s.text : s.state));

/** The "new alert" scene events. */
export const alertEvents = (fake) => fake.sceneEvents.filter((e) => e.key === 'new_alert');

/** The status message in English. */
export const statusEn = (fake) => fake.connectionStatus?.message?.en ?? '';
