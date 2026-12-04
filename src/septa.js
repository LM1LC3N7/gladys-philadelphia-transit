// -----------------------------------------------------------------------------
// The SEPTA open API (keyless, Swagger "SEPTA Developers" 1.0.2): one GET
// with an honest User-Agent, a bounded time and a bounded body (cut before
// it is read in full); then each answer read strictly into small objects.
// Nothing here retries, waits or keeps state: the app paces the requests and
// decides.
//
// As seen on the live service on 2026-12-04 (the synthetic fixtures of
// test/fixtures follow these shapes, with invented data):
//   - Arrivals: `{ "<Station> Departures: <date>": [ { Northbound: [...] },
//     { Southbound: [...] } ] }`, local times "2026-12-04 15:55:00.000",
//     `status` "On Time" or "4 min" (late); an unknown station answers 400
//     `{ "error": "... valid Regional Rail station name." }` typed
//     `text/html; charset=UTF-8`;
//   - BusSchedules: `{ "<route>": [ { trip_id, DateCalender: "12/04/26
//     03:57 pm", ... } ] }`; an unknown stop answers 400 `{ "error": ...
//     valid stop id." }`, typed `text/html` too;
//   - TransitView: `{ "bus": [ { trip, late (minutes, 998/999 unknown),
//     timestamp (epoch seconds) } ] }`, `[]` for a route without vehicles
//     (or unknown);
//   - Alerts: a list of every route with its flags and its alert, advisory
//     (HTML) and detours.
// -----------------------------------------------------------------------------

import { createHash } from 'node:crypto';
import {
  ALERTS_URL,
  ARRIVALS_URL,
  LATE_MAX,
  LATE_MIN,
  MAX_BODY_BYTES,
  MAX_ITEMS,
  PAUSE_MAX,
  RAIL_RESULTS,
  REQUEST_TIMEOUT,
  SCHEDULE_URL,
  USER_AGENT,
  VEHICLES_URL,
} from './constants.js';
import { readLocalTime } from './time.js';

const RETRY_AFTER_MAX_SECONDS = PAUSE_MAX / 1000;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const TEXT_MAX = 2000;

/** The departures of one Regional Rail station, both directions. */
export const arrivalsUrl = (station, base = ARRIVALS_URL) =>
  `${base}?${new URLSearchParams({ station, results: String(RAIL_RESULTS) })}`;

/** The next scheduled buses and trolleys of one stop. */
export const scheduleUrl = (stop, base = SCHEDULE_URL) =>
  `${base}?${new URLSearchParams({ stop_id: stop })}`;

/** The vehicles of one bus or trolley route. */
export const vehiclesUrl = (route, base = VEHICLES_URL) =>
  `${base}?${new URLSearchParams({ route })}`;

/** Every route with its alerts (one answer). */
export const alertsUrl = (base = ALERTS_URL) => base;

/**
 * One GET. Resolves `{ ok: true, json, serverDate }` or `{ ok: false, kind,
 * status?, retryAfter?, json?, serverDate }`, `kind` among `network`,
 * `timeout`, `rate` (429), `server` (5xx), `http` (other status: its JSON
 * body, when readable, comes along: SEPTA tells an unknown station or stop
 * in a 400), `format`, `too_big`. Never throws.
 */
export async function getJson(target, { fetchImpl = fetch, timers = globalThis } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = timers.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT);
  let response;
  try {
    response = await fetchImpl(target, {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
      redirect: 'error',
      signal: controller.signal,
    });
  } catch {
    timers.clearTimeout(timer);
    return { ok: false, kind: timedOut ? 'timeout' : 'network', serverDate: null };
  }
  const serverDate = readHttpDate(response.headers.get('date'));
  const base = { serverDate };
  try {
    if (response.status === 429) {
      const retryAfter = readRetryAfter(response.headers.get('retry-after'), serverDate);
      return { ok: false, kind: 'rate', status: 429, retryAfter, ...base };
    }
    if (response.status >= 500) {
      const retryAfter = readRetryAfter(response.headers.get('retry-after'), serverDate);
      return { ok: false, kind: 'server', status: response.status, retryAfter, ...base };
    }
    const type = response.headers.get('content-type') ?? '';
    const json = /\bjson\b/i.test(type);
    if (response.status !== 200) {
      // A small JSON error body tells an unknown station or stop. SEPTA sends
      // it as `text/html; charset=UTF-8` (seen live on 2026-12-04): the body
      // of a 400 is read whatever its type, 4 KB at most, parsed or ignored.
      let body = null;
      if (response.status === 400) {
        const text = await readBounded(response, 4096);
        try {
          body = text === null ? null : JSON.parse(text);
        } catch {
          body = null;
        }
      }
      return { ok: false, kind: 'http', status: response.status, json: body, ...base };
    }
    if (!json) return { ok: false, kind: 'format', status: 200, ...base };
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return { ok: false, kind: 'too_big', status: 200, ...base };
    }
    const text = await readBounded(response);
    if (text === null) return { ok: false, kind: 'too_big', status: 200, ...base };
    try {
      return { ok: true, json: JSON.parse(text), ...base };
    } catch {
      return { ok: false, kind: 'format', status: 200, ...base };
    }
  } catch {
    return { ok: false, kind: timedOut ? 'timeout' : 'network', ...base };
  } finally {
    timers.clearTimeout(timer);
    // A body left unread is released, never kept open.
    response.body?.cancel?.().catch?.(() => {});
  }
}

/** The body as text, or `null` past `max` bytes (the rest never read). */
async function readBounded(response, max = MAX_BODY_BYTES) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8');
}

/** An HTTP date (`Fri, 04 Dec 2026 20:47:03 GMT`) in ms, or `null`. */
export function readHttpDate(value) {
  if (
    typeof value !== 'string' ||
    !/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(value.trim())
  ) {
    return null;
  }
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** `Retry-After` in ms (seconds or an HTTP date read against the server's). */
export function readRetryAfter(value, serverDate) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (/^\d+$/.test(text)) return Math.min(Number(text), RETRY_AFTER_MAX_SECONDS) * 1000;
  const at = readHttpDate(text);
  if (at !== null && serverDate !== null) return Math.max(0, at - serverDate);
  return null;
}

/** A text from the API, bounded, without control bytes; `''` when absent. */
export function readString(value, max = TEXT_MAX) {
  if (typeof value === 'number' && Number.isFinite(value)) value = String(value);
  if (typeof value !== 'string') return '';
  const clean = value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
  return [...clean].slice(0, max).join('');
}

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  ndash: '–',
  mdash: '—',
  hellip: '…',
};

/**
 * The plain text of an HTML fragment of the alerts (`<p>...</p>`): tags
 * dropped, the usual entities decoded, bounded. Linear: one pass per rule.
 */
export function plainText(value, max = TEXT_MAX) {
  if (typeof value !== 'string') return '';
  const text = value
    .slice(0, 20000)
    .replace(/<\/(p|div|li|h\d)>|<br\s*\/?>/gi, ' ')
    .replace(/<[^>]{0,2000}>/g, '')
    .replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]{2,8});/gi, (all, code) => {
      if (code[0] === '#') {
        const n =
          code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
        return n > 31 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff)
          ? String.fromCodePoint(n)
          : ' ';
      }
      return ENTITIES[code.toLowerCase()] ?? all;
    });
  return readString(text, max);
}

const isObject = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

/** A list: an array (empty when absent or null); `null` otherwise or past MAX_ITEMS. */
export function readList(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_ITEMS) return null;
  return value;
}

/** The 400 body of an unknown station or stop. */
export function isUnknownId(json) {
  const text = isObject(json) ? readString(json.error, 300) : '';
  return /valid regional rail station name|valid stop id/i.test(text);
}

// --- Regional Rail arrivals ----------------------------------------------------

/**
 * The delay of a train from its status: "On Time" is 0, "4 min" is 4; any
 * other text (a suspension, a cancellation) leaves it unknown (`null`).
 */
export function readRailStatus(value) {
  const text = readString(value, 60);
  if (/^on time$/i.test(text)) return { late: 0, text, canceled: false };
  const m = /^(\d{1,3}) mins?$/i.exec(text);
  if (m) return { late: Number(m[1]), text, canceled: false };
  return { late: null, text, canceled: /cancel/i.test(text) };
}

/** One train of a station, or `null` when it lacks what places it. */
export function readTrain(item) {
  if (!isObject(item)) return null;
  const id = readString(item.train_id, 12);
  const line = readString(item.line, 60);
  const depart = readLocalTime(item.depart_time) ?? readLocalTime(item.sched_time);
  if (!/^[A-Za-z0-9]{1,12}$/.test(id) || !line || depart === null) return null;
  const direction = item.direction === 'N' || item.direction === 'S' ? item.direction : null;
  const status = readRailStatus(item.status);
  return {
    id,
    line,
    direction,
    destination: readString(item.destination, 80),
    service: readString(item.service_type, 40),
    track: readString(item.track, 8),
    depart,
    late: status.late,
    statusText: status.text,
    canceled: status.canceled,
  };
}

/**
 * An Arrivals answer: `{ ok: true, station, trains }` (`station`: the name in
 * the title), or `{ ok: false, kind }`: `format`, `unreadable` (a train that
 * cannot be read: never published short).
 */
export function readArrivals(json) {
  if (!isObject(json)) return { ok: false, kind: 'format' };
  const keys = Object.keys(json);
  if (keys.length !== 1) return { ok: false, kind: 'format' };
  const m = /^(.{1,80}) Departures:/.exec(keys[0]);
  if (!m) return { ok: false, kind: 'format' };
  const groups = readList(json[keys[0]]);
  if (!groups) return { ok: false, kind: 'format' };
  const trains = [];
  for (const group of groups) {
    if (!isObject(group)) return { ok: false, kind: 'format' };
    for (const [direction, value] of Object.entries(group)) {
      if (!['Northbound', 'Southbound'].includes(direction)) return { ok: false, kind: 'format' };
      const list = readList(value);
      if (!list) return { ok: false, kind: 'format' };
      for (const item of list) {
        const train = readTrain(item);
        if (!train) {
          // A canceled train without a time is left out alone: it never
          // hides the other departures of the station.
          if (isObject(item) && readRailStatus(item.status).canceled) continue;
          return { ok: false, kind: 'unreadable' };
        }
        if (!trains.some((t) => t.id === train.id && t.depart === train.depart)) trains.push(train);
      }
    }
  }
  return { ok: true, station: readString(m[1], 80), trains };
}

// --- Bus and trolley timetable ---------------------------------------------------

/** One scheduled trip at a stop, or `null`. */
export function readTrip(item, routeKey) {
  if (!isObject(item)) return null;
  const route = readString(item.Route ?? routeKey, 10);
  const trip = readString(item.trip_id, 20);
  const time = readLocalTime(item.DateCalender);
  if (!/^[A-Za-z0-9]{1,8}$/.test(route) || !/^\d{1,12}$/.test(trip) || time === null) return null;
  return {
    route: route.toUpperCase(),
    label: route,
    trip,
    time,
    headsign: readString(item.DirectionDesc, 80),
    stopName: readString(item.StopName, 80),
  };
}

/**
 * A BusSchedules answer: `{ ok: true, trips, name }`, or `{ ok: false, kind }`
 * (`format`, `unreadable`). An empty list or object is a stop without a
 * scheduled trip now.
 */
export function readSchedule(json) {
  if (Array.isArray(json) && json.length === 0) return { ok: true, trips: [], name: null };
  if (!isObject(json)) return { ok: false, kind: 'format' };
  const routes = Object.entries(json);
  if (routes.length > 50) return { ok: false, kind: 'format' };
  const trips = [];
  let name = null;
  for (const [key, value] of routes) {
    const list = readList(value);
    if (!list) return { ok: false, kind: 'format' };
    for (const item of list) {
      const trip = readTrip(item, key);
      if (!trip) return { ok: false, kind: 'unreadable' };
      name = name ?? (trip.stopName || null);
      if (!trips.some((t) => t.trip === trip.trip && t.time === trip.time)) trips.push(trip);
    }
  }
  return { ok: true, trips, name };
}

// --- Bus and trolley vehicles -----------------------------------------------------

/**
 * A TransitView answer: `{ ok: true, vehicles }` (`trip`, `late` in minutes or
 * null, `at`: the time of the position in ms or null). A vehicle without a
 * trip is skipped (it gives no delay to anyone); a malformed list is refused.
 */
export function readVehicles(json) {
  if (Array.isArray(json) && json.length === 0) return { ok: true, vehicles: [] };
  if (!isObject(json)) return { ok: false, kind: 'format' };
  const vehicles = [];
  for (const value of Object.values(json)) {
    const list = readList(value);
    if (!list) return { ok: false, kind: 'format' };
    for (const item of list) {
      if (!isObject(item)) return { ok: false, kind: 'format' };
      const trip = readString(item.trip, 20);
      if (!/^\d{1,12}$/.test(trip)) continue;
      const late =
        Number.isInteger(item.late) && item.late >= LATE_MIN && item.late <= LATE_MAX
          ? item.late
          : null;
      const at =
        Number.isInteger(item.timestamp) && item.timestamp > 1e9 && item.timestamp < 1e10
          ? item.timestamp * 1000
          : null;
      vehicles.push({ trip, late, at });
    }
  }
  return { ok: true, vehicles };
}

// --- Alerts -------------------------------------------------------------------------

const yes = (value) => value === 'Y' || value === 'Yes';

const noticeId = (routeId, kind, text) =>
  createHash('sha256')
    .update(JSON.stringify([routeId, kind, text]))
    .digest('hex')
    .slice(0, 16);

/**
 * The notices of one route: its alert, a suspension flagged without text, its
 * detours and its advisory, each with a stable id (a hash of the route, the
 * kind and the text: SEPTA gives none). Ranked: alert, suspension, detour,
 * advisory.
 */
export function readNotices(item) {
  const routeId = readString(item.route_id, 40);
  const notices = [];
  const alert = plainText(item.alert, 900);
  if (alert) notices.push({ kind: 'alert', text: alert });
  if (yes(item.issuspended) && !alert) notices.push({ kind: 'suspended', text: '' });
  for (const detour of (readList(item.detour) ?? []).slice(0, 20)) {
    if (!isObject(detour)) continue;
    const text = readString(detour.message, 900);
    if (text) notices.push({ kind: 'detour', text, reason: readString(detour.reason, 80) });
  }
  const advisory = plainText(item.advisory, 900);
  if (advisory) notices.push({ kind: 'advisory', text: advisory });
  return notices.map((n) => ({ ...n, id: noticeId(routeId, n.kind, n.text), routeId }));
}

/**
 * An Alerts answer: `{ ok: true, routes }`, one entry per route (`id`,
 * `name`, `mode`, `notices`), or `{ ok: false, kind }`.
 */
export function readAlerts(json) {
  const list = readList(json);
  if (!list || !Array.isArray(json)) return { ok: false, kind: 'format' };
  const routes = [];
  for (const item of list) {
    if (!isObject(item)) return { ok: false, kind: 'format' };
    const id = readString(item.route_id, 40);
    if (!/^[a-z0-9_]{1,40}$/i.test(id)) return { ok: false, kind: 'unreadable' };
    routes.push({
      id: id.toLowerCase(),
      name: readString(item.route_name, 80),
      mode: readString(item.mode, 40),
      notices: readNotices(item),
    });
  }
  return { ok: true, routes };
}
