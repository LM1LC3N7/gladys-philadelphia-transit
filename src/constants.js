// -----------------------------------------------------------------------------
// The fixed values of the integration: the four keyless endpoints of the
// SEPTA open API it reads (Swagger "SEPTA Developers" 1.0.2,
// https://api.septa.org/apidoc.json), their pace, the bounds of what is read,
// and the keys shared with the manifest.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';

/** The version of the package (the release bumps it): the User-Agent follows. */
export const VERSION = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
).version;

const API = 'https://www3.septa.org/api';
/** Regional Rail departures of one station, both directions (real time). */
export const ARRIVALS_URL = `${API}/Arrivals/index.php`;
/** The next scheduled buses and trolleys at one stop (timetable). */
export const SCHEDULE_URL = `${API}/BusSchedules/index.php`;
/** The buses and trolleys of one route on the road, with their delay (real time). */
export const VEHICLES_URL = `${API}/TransitView/index.php`;
/** The alerts, advisories and detours of every route (one answer). */
export const ALERTS_URL = `${API}/Alerts/index.php`;

/** An honest User-Agent naming the integration, never a browser's. */
export const USER_AGENT = `gladys-philadelphia-transit/${VERSION} (+https://github.com/LM1LC3N7/gladys-philadelphia-transit)`;

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

/** One request at a time, 2 s at least between the starts of two. */
export const REQUEST_GAP = 2 * SECOND;
/** One request never lasts longer (connection, answer and body). */
export const REQUEST_TIMEOUT = 15 * SECOND;
/** A body larger than this is cut before it is read in full (the alerts are ~150 KB). */
export const MAX_BODY_BYTES = 1024 * 1024;
/** Items read per list at most; a longer list is refused (never cut). */
export const MAX_ITEMS = 500;

/**
 * The read interval of the departures, in seconds (config `refresh_seconds`).
 * The real-time feeds of SEPTA move about once a minute: never read faster.
 */
export const REFRESH_DEFAULT = 60;
export const REFRESH_MIN = 60;
export const REFRESH_MAX = 900;
/** Departures of a station asked per request (the API default is 5 per direction). */
export const RAIL_RESULTS = 10;

/**
 * A bus stop timetable is a schedule: kept (with the time it was read) and
 * read again only when it is this old, or when fewer than two of the
 * departures it listed are still ahead.
 */
export const SCHEDULE_MAX_AGE = 15 * MINUTE;
/** Routes whose vehicles are read per round, at most (all bus stops together). */
export const VEHICLE_ROUTES_MAX = 6;
/** A vehicle position older than this (against the answer's Date) gives no delay. */
export const VEHICLE_STALE = 10 * MINUTE;
/** A delay outside this range (998 and 999 mean "unknown") is not believed. */
export const LATE_MIN = -30;
export const LATE_MAX = 240;

/** The alerts are read every 5 minutes (a round within 5 s of it counts). */
export const ALERTS_INTERVAL = 5 * MINUTE;
export const ALERTS_SLACK = 5 * SECOND;
/** A failed alerts read is retried later, doubled, bounded. */
export const ALERTS_RETRY_MAX = HOUR;
/** A station or stop SEPTA does not know is asked again after this. */
export const MISSING_RETRY = 30 * MINUTE;

/** Pauses after a 429 and a server error, doubled each time, bounded. */
export const PAUSE_429_FIRST = 2 * MINUTE;
export const PAUSE_5XX_FIRST = MINUTE;
export const PAUSE_MIN = MINUTE;
export const PAUSE_MAX = 6 * HOUR;

/** `getConfig()` failing on a connection: retried forever, spaced out. */
export const CONFIG_RETRY_FIRST = 5 * SECOND;
export const CONFIG_RETRY_MAX = 5 * MINUTE;

/**
 * A server `Date` further than this from the local clock is not believed: the
 * local clock is wrong, or the answer is an old copy. Nothing is published.
 */
export const CLOCK_SKEW = 5 * MINUTE;
/** Departures counted on the counter: within this window. */
export const WINDOW_MINUTES = 30;
/** A departure further than this is ignored (an absurd time). */
export const HORIZON = 4 * HOUR;
/** A departure up to this much in the past is "due" (0 min). */
export const LEAVING_GRACE = MINUTE;

/** Alert ids remembered per watch (scene trigger), and for how long. */
export const SEEN_MAX = 500;
export const SEEN_KEEP = 7 * DAY;
/** Scene events fired per watch and per read, at most. */
export const SCENE_EVENTS_PER_READ = 10;

/** Watched stations and stops (one Gladys device each). */
export const RAIL_SLOTS = [1, 2, 3, 4];
export const BUS_SLOTS = [1, 2, 3, 4];
export const ROUTES_MAX = 8;
export const NAME_MAX = 60;
/** A Regional Rail station name as the API takes it ("Suburban Station", "30th Street Station"). */
export const STATION_NAME = /^[A-Za-z0-9][A-Za-z0-9 .'&/()-]{1,59}$/;
/** A bus or trolley stop id. */
export const STOP_ID = /^\d{1,6}$/;
/** A bus or trolley route ("17", "T1", "BLVDDIR"). */
export const BUS_ROUTE = /^[A-Za-z0-9]{1,8}$/;
/** A Regional Rail line name ("Paoli/Thorndale", "Media/Wawa"). */
export const RAIL_LINE = /^[A-Za-z0-9][A-Za-z0-9 ./'&-]{0,39}$/;

/** Counters are bounded. */
export const COUNT_MAX = MAX_ITEMS;
/** The texts published on the device, in characters. */
export const SUMMARY_MAX = 600;
export const ALERT_TEXT_MAX = 600;
/** The texts handed to a scene (the core accepts 1000 characters). */
export const SCENE_TEXT_MAX = 900;

export const KINDS = Object.freeze(['rail', 'bus']);
export const FEATURES = Object.freeze({
  NEXT: 'next',
  SECOND: 'second',
  DEPARTURES: 'departures',
  SUMMARY: 'summary',
  ALERTS: 'alerts',
  ALERT_TEXT: 'alert_text',
});

export const ACTIONS = Object.freeze({ TEST: 'test' });
export const SCENE_TRIGGER = 'new_alert';

/** The time zone of SEPTA: its APIs give local times without offset. */
export const TIME_ZONE = 'America/New_York';

export const STATE_FILE = '/data/philadelphia-transit-state.json';
