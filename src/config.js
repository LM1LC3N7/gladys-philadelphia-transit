// -----------------------------------------------------------------------------
// The configuration filled in by the user, read strictly: an empty field is
// absent (never 0), a number is a plain decimal, a station name or a stop id
// holds only what SEPTA uses. A refused field is named by its key, never
// echoed back. No key, no account: the SEPTA open API needs none.
// -----------------------------------------------------------------------------

import {
  BUS_ROUTE,
  BUS_SLOTS,
  NAME_MAX,
  RAIL_LINE,
  RAIL_SLOTS,
  REFRESH_DEFAULT,
  REFRESH_MAX,
  REFRESH_MIN,
  ROUTES_MAX,
  STATION_NAME,
  STOP_ID,
} from './constants.js';

export const LANGUAGES = ['en', 'fr'];

// Any control character (C0, DEL, C1): never in a name or an id.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** The keys of the fields of a watched station or stop (manifest `config_schema`). */
export const watchKeys = (kind, slot) => ({
  name: `${kind}${slot}_name`,
  id: `${kind}${slot}_${kind === 'rail' ? 'station' : 'stop'}`,
  routes: `${kind}${slot}_${kind === 'rail' ? 'lines' : 'routes'}`,
});

const isBlank = (value) =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

/**
 * A number typed by the user: `null` when blank, `NaN` when not a plain
 * decimal (`Number('')` is 0, `Number('1e3')` 1000: both refused here).
 */
export function readNumber(value) {
  if (isBlank(value)) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN;
  if (typeof value !== 'string') return NaN;
  const text = value.trim();
  return /^[-+]?\d{1,7}(\.\d{1,6})?$/.test(text) ? Number(text) : NaN;
}

/** A whole number in a range: the default when blank, `undefined` when refused. */
function readInteger(value, min, max, fallback) {
  const number = readNumber(value);
  if (number === null) return fallback;
  if (Number.isNaN(number) || !Number.isInteger(number) || number < min || number > max) {
    return undefined;
  }
  return number;
}

/** A free text: `null` when blank, `undefined` when refused (control byte). */
function readText(value) {
  if (isBlank(value)) return null;
  if (typeof value !== 'string' || CONTROL.test(value)) return undefined;
  return value.trim().replace(/\s+/g, ' ');
}

/**
 * The lines of a station (names, compared without case) or the routes of a
 * stop (upper case), comma or semicolon separated, unique, bounded.
 */
export function readRoutes(kind, value) {
  if (isBlank(value)) return { routes: [] };
  if (typeof value !== 'string' || CONTROL.test(value)) return { error: 'routes_invalid' };
  const routes = [];
  for (const part of value.split(/[,;]/)) {
    const text = part.trim().replace(/\s+/g, ' ');
    if (!text) continue;
    if (!(kind === 'rail' ? RAIL_LINE : BUS_ROUTE).test(text)) {
      return { error: kind === 'rail' ? 'lines_invalid' : 'routes_invalid' };
    }
    const route = kind === 'rail' ? text.toLowerCase() : text.toUpperCase();
    if (!routes.includes(route)) routes.push(route);
  }
  if (routes.length > ROUTES_MAX) return { error: 'routes_too_many' };
  return { routes };
}

/**
 * The slug of a station name in the device id: `suburban-station`. Two
 * spellings that differ only by case or punctuation are the same station.
 */
export const stationSlug = (name) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

function readWatch(raw, kind, slot) {
  const keys = watchKeys(kind, slot);
  const value = raw[keys.id];
  if (isBlank(value)) return {};
  const errors = [];
  const id = typeof value === 'number' ? String(value) : String(value).trim().replace(/\s+/g, ' ');
  const valid =
    kind === 'rail' ? STATION_NAME.test(id) && stationSlug(id) !== '' : STOP_ID.test(id);
  if (!valid) {
    errors.push({ field: keys.id, code: kind === 'rail' ? 'station_invalid' : 'stop_invalid' });
  }
  const routes = readRoutes(kind, raw[keys.routes]);
  if (routes.error) errors.push({ field: keys.routes, code: routes.error });
  const name = readText(raw[keys.name]);
  if (name === undefined || (name && [...name].length > NAME_MAX)) {
    errors.push({ field: keys.name, code: 'name_invalid' });
  }
  if (errors.length > 0) return { errors };
  return {
    watch: {
      kind,
      slot,
      // A stop id is a number: "0359" and "359" are the same stop.
      id: kind === 'bus' ? String(Number(id)) : stationSlug(id),
      // The station name as SEPTA takes it (the request), the id is its slug.
      station: kind === 'rail' ? id : null,
      name: name || null,
      routes: routes.routes,
    },
    errors: [],
  };
}

/**
 * The configuration the app runs with. `watches` holds the valid ones only;
 * `errors` names each refused field (never its value).
 */
export function normalizeConfig(raw) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const errors = [];
  const language = LANGUAGES.includes(source.language) ? source.language : 'en';
  let refreshSeconds = readInteger(source.refresh_seconds, REFRESH_MIN, REFRESH_MAX, null);
  if (refreshSeconds === undefined) {
    errors.push({ field: 'refresh_seconds', code: 'refresh' });
  }
  refreshSeconds = refreshSeconds ?? REFRESH_DEFAULT;
  const watches = [];
  for (const [kind, slots] of [
    ['rail', RAIL_SLOTS],
    ['bus', BUS_SLOTS],
  ]) {
    for (const slot of slots) {
      const result = readWatch(source, kind, slot);
      if (result.watch) watches.push(result.watch);
      errors.push(...(result.errors ?? []));
    }
  }
  return { language, refreshSeconds, watches, errors };
}

/** The key of a watch in the maps and in /data: `rail1`, `bus3`. */
export const watchKey = (watch) => `${watch.kind}${watch.slot}`;
