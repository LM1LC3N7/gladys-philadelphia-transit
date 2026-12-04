// -----------------------------------------------------------------------------
// What a watched station or stop sees: its departures (its line or route
// filter), the minutes to wait, the delays, and the texts of the device; the
// alerts of its lines or routes. Pure functions, no clock read.
// -----------------------------------------------------------------------------

import {
  ALERT_TEXT_MAX,
  HORIZON,
  LEAVING_GRACE,
  MINUTE,
  SUMMARY_MAX,
  VEHICLE_STALE,
  WINDOW_MINUTES,
} from './constants.js';
import { formatClock, t } from './i18n.js';

function place(at, time) {
  const ahead = time - at;
  if (ahead < -LEAVING_GRACE || ahead > HORIZON) return null;
  return Math.max(0, Math.floor(ahead / MINUTE));
}

const byTime = (a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * The departures of a station in an Arrivals answer read at `at` (its
 * `Date`): `{ departures, lines }` (`lines`: every line seen at the station,
 * for its alerts). A train whose delay is known leaves at its scheduled time
 * plus the delay; a canceled one is left out.
 */
export function railDepartures(watch, read, at) {
  const filter = new Set(watch.routes);
  const departures = [];
  const lines = [];
  for (const train of read.trains) {
    const line = train.line.toLowerCase();
    if (filter.size > 0 && !filter.has(line)) continue;
    if (!lines.includes(train.line)) lines.push(train.line);
    if (train.canceled) continue;
    const expected = train.depart + (train.late ?? 0) * MINUTE;
    const minutes = place(at, expected);
    if (minutes === null) continue;
    departures.push({
      id: `${train.id}-${train.depart}`,
      at: expected,
      scheduledAt: train.depart,
      minutes,
      due: minutes === 0,
      label: train.line,
      headsign: train.destination,
      late: train.late,
      status: train.late === null ? train.statusText : '',
      track: train.track,
    });
  }
  departures.sort(byTime);
  return { departures, lines };
}

/**
 * The delays of the vehicles on the road, by trip: only from a position less
 * than 10 minutes older than the answer that carries it.
 */
export function delaysByTrip(vehicles, answerAt) {
  const delays = new Map();
  for (const v of vehicles) {
    if (v.late === null || v.at === null || Math.abs(answerAt - v.at) > VEHICLE_STALE) continue;
    delays.set(v.trip, v.late);
  }
  return delays;
}

/**
 * The departures of a bus or trolley stop from its timetable, at `at`, with
 * the delay of each trip whose vehicle is on the road (`delays`), else its
 * scheduled time (said so): `{ departures, routes }`.
 */
export function busDepartures(watch, trips, delays, at) {
  const filter = new Set(watch.routes);
  const departures = [];
  const routes = [];
  for (const trip of trips) {
    if (filter.size > 0 && !filter.has(trip.route)) continue;
    if (!routes.includes(trip.route)) routes.push(trip.route);
    const late = delays.has(trip.trip) ? delays.get(trip.trip) : null;
    const expected = trip.time + (late ?? 0) * MINUTE;
    const minutes = place(at, expected);
    if (minutes === null) continue;
    departures.push({
      id: `${trip.route}-${trip.trip}`,
      at: expected,
      scheduledAt: trip.time,
      minutes,
      due: minutes === 0,
      label: trip.label,
      headsign: trip.headsign,
      late,
      status: '',
      track: '',
      timetable: late === null,
    });
  }
  departures.sort(byTime);
  return { departures, routes };
}

/** The departures counted on the counter: within the next 30 minutes. */
export const countWithin = (departures) =>
  departures.filter((d) => d.minutes < WINDOW_MINUTES).length;

const bound = (text, max) => {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('')}…`;
};

// A destination named as the line itself ("West Trenton → West Trenton") is said once.
const groupLabel = (d) =>
  d.headsign && d.headsign !== d.label ? `${d.label} → ${d.headsign}` : d.label;

/**
 * The summary text: the read time (so that a summary left behind by a
 * failed read shows its age), then the departures by line and destination:
 * `"15:47 · Paoli/Thorndale → Malvern 3, 21 min · 17 → 20th-Johnston 9 min"`.
 */
export function summary(departures, at, language) {
  const head = formatClock(at);
  if (departures.length === 0) return `${head} · ${t(language, 'noDeparture')}`;
  const shown = departures.filter((d) => d.minutes < WINDOW_MINUTES);
  if (shown.length === 0) {
    const first = departures[0];
    return bound(
      `${head} · ${t(language, 'nextIn', { label: groupLabel(first), minutes: first.minutes })}`,
      SUMMARY_MAX,
    );
  }
  const groups = new Map();
  for (const d of shown) {
    const key = `${d.label}\u0000${d.headsign}`;
    if (!groups.has(key)) groups.set(key, { label: groupLabel(d), minutes: [] });
    const group = groups.get(key);
    if (group.minutes.length < 3) group.minutes.push(d.minutes);
  }
  const parts = [...groups.values()].map((g) => `${g.label} ${g.minutes.join(', ')} min`);
  return bound(`${head} · ${parts.join(' · ')}`, SUMMARY_MAX);
}

/** The delay note of a departure: "4 min late", "on time", "timetable", the status text. */
function delayNote(d, language) {
  if (d.late === null) return d.timetable ? t(language, 'timetable') : d.status;
  if (d.late === 0) return t(language, 'onTime');
  return d.late > 0
    ? t(language, 'late', { minutes: d.late })
    : t(language, 'early', { minutes: -d.late });
}

/**
 * The text of the next or the following departure, with its clock time (so
 * that a text left behind by a failed read still tells the truth):
 * `"Paoli/Thorndale → Malvern in 4 min (15:59, 3 min late, track 1)"`.
 * Without that departure: `"No following departure (read 15:47)"`, never a
 * number.
 */
export function departureText(d, at, language, which = 'next') {
  if (!d) {
    return t(language, which === 'next' ? 'noNext' : 'noSecond', { clock: formatClock(at) });
  }
  const label = groupLabel(d);
  const notes = [formatClock(d.at)];
  const note = delayNote(d, language);
  if (note) notes.push(note);
  if (d.track) notes.push(t(language, 'track', { track: d.track }));
  const clock = notes.join(', ');
  return bound(
    d.due
      ? t(language, 'due', { label, clock })
      : t(language, 'departsIn', { label, minutes: d.minutes, clock }),
    SUMMARY_MAX,
  );
}

const RANK = { alert: 0, suspended: 1, detour: 2, advisory: 3 };

/**
 * The notices of the alerts answer that concern a watch: those of its lines
 * (a station: Regional Rail routes named as the lines its trains run) or its
 * routes (a stop: the bus and trolley routes of its timetable).
 */
export function concerning(routes, watch, names) {
  const wanted = new Set(names.map((n) => n.toLowerCase()));
  const notices = [];
  for (const route of routes) {
    let ours;
    if (watch.kind === 'rail') {
      ours = route.mode === 'Regional Rail' && wanted.has(route.name.toLowerCase());
    } else {
      const m = /^(?:bus|trolley)_route_([a-z0-9]{1,8})$/.exec(route.id);
      ours = !!m && wanted.has(m[1]);
    }
    if (ours) for (const n of route.notices) notices.push({ ...n, route: route.name });
  }
  return notices.sort(
    (a, b) => RANK[a.kind] - RANK[b.kind] || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/** The alert text of the device: the first notice, and how many more. */
export function alertText(notices, language) {
  if (notices.length === 0) return t(language, 'noAlert');
  const [top] = notices;
  const head = `${top.route}: ${t(language, `kind_${top.kind}`)}`;
  const body = top.text ? ` ${top.text}` : '';
  const more =
    notices.length > 1 ? ` (${t(language, 'moreAlerts', { count: notices.length - 1 })})` : '';
  return bound(`${head}${body}${more}`, ALERT_TEXT_MAX);
}
