// -----------------------------------------------------------------------------
// The integration: reads the next Regional Rail trains at each watched
// station (Arrivals, real time), the next buses and trolleys at each watched
// stop (the stop timetable, with the delay of the vehicles already on the
// road from TransitView), and the alerts, detours and advisories of their
// lines (Alerts); publishes what each one sees, fires the "new alert" scene
// trigger, and tells in the status exactly where each stands.
//
// Pace and courtesy toward SEPTA (an open API without key nor published
// quota: the integration stays far below what a person's app would ask):
//   - one request at a time, 2 s at least between the starts of two;
//   - per round (60 s at least, the pace of the real-time feeds): one
//     Arrivals request per station; one TransitView request per route with a
//     bus or trolley due within the hour (6 routes at most); the timetable of
//     a stop only when the kept one is 15 min old or nearly used up; the
//     alerts of every route in one request every 5 minutes;
//   - the period is measured from the start of a round, never shorter than
//     the interval, and each station, stop, route or the alerts is never
//     asked again sooner than the interval after its previous request, even
//     when slow answers shifted the requests of a round; neither a restart (the time of the last attempt is in
//     /data, written before the round), nor a reconnection, a saved but
//     unchanged configuration, Discovery or the button reads sooner (the
//     button never reads);
//   - a 429, a 5xx or an unexpected status pauses that endpoint (bounded,
//     doubled, `Retry-After` kept, in /data); timeouts or network errors in
//     a row hold that endpoint back (2 min, doubled up to 30 min, in memory);
//     a station or stop SEPTA does not know is asked again after 30 minutes
//     only.
//
// Never a value without proof: an answer whose `Date` is more than 5 min
// from the local clock is not used; a failed or unreadable read publishes
// nothing (never 0), and the status says since when.
//
// Clocks: the decisions (gap, pause, period, cache age) use the monotonic
// clock, read once per decision; the wall clock serves /data (restart) and
// the times shown, and counts the minutes to a departure.
// -----------------------------------------------------------------------------

import { createHash, randomBytes } from 'node:crypto';
import {
  ALERTS_INTERVAL,
  ALERTS_RETRY_MAX,
  ALERTS_SLACK,
  CLOCK_SKEW,
  CONFIG_RETRY_FIRST,
  CONFIG_RETRY_MAX,
  FEATURES,
  HOUR,
  MINUTE,
  MISSING_RETRY,
  PAUSE_429_FIRST,
  PAUSE_5XX_FIRST,
  PAUSE_MAX,
  PAUSE_MIN,
  REFRESH_MIN,
  REQUEST_GAP,
  SCENE_EVENTS_PER_READ,
  SCENE_TEXT_MAX,
  SCENE_TRIGGER,
  SCHEDULE_MAX_AGE,
  SECOND,
  SEEN_KEEP,
  SEEN_MAX,
  VEHICLE_ROUTES_MAX,
} from './constants.js';
import { normalizeConfig, watchKey } from './config.js';
import { buildDevices, isWatchDevice, watchIds } from './devices.js';
import { M, configErrors, failure, formatTime, serviceName, watchLabel } from './i18n.js';
import {
  alertsUrl,
  arrivalsUrl,
  getJson,
  isUnknownId,
  readAlerts,
  readArrivals,
  readSchedule,
  readVehicles,
  scheduleUrl,
  vehiclesUrl,
} from './septa.js';
import { createFileStore } from './store.js';
import {
  alertText,
  busDepartures,
  concerning,
  countWithin,
  delaysByTrip,
  departureText,
  railDepartures,
  summary,
} from './watch.js';

const SAVE_BOUND = 2 * SECOND;
/** An unreadable /data is read again this often. */
const RELOAD_DELAY = 10 * SECOND;
const GLADYS_BOUND = 10 * SECOND;
const STATUS_MAX = 1500;
const LANGS = ['en', 'fr'];
const SERVICES = ['rail', 'bus', 'vehicles', 'alerts'];
/** A persisted pause longer than this is not believed. */
const PAUSE_BELIEVED = 2 * PAUSE_MAX;
const PAUSE_KINDS = ['rate', 'server', 'http'];
/** A kept timetable is used for this long at most when it cannot be read again. */
const SCHEDULE_KEEP = 2 * SCHEDULE_MAX_AGE;
/** Kept alerts are used for this long at most (their reads failing meanwhile). */
const ALERTS_KEEP = ALERTS_RETRY_MAX + 10 * MINUTE;
const WATCH_KEY = /^(rail|bus)[1-4]$/;
/** The lines or routes of a watch whose notices are known (kept in /data). */
const ROUTES_KEPT = 40;
/** Timeouts or network errors in a row: the endpoint waits this long, doubled, bounded. */
const NET_BACKOFF_FIRST = 2 * MINUTE;
const NET_BACKOFF_MAX = 30 * MINUTE;
/** The last request of each URL is kept this long at most (the longest interval). */
const LAST_BY_URL_KEEP = 15 * MINUTE;

const lower = (value) => String(value).toLowerCase();

/** The ids of notices seen: those of the last 7 days, the latest 500 at most. */
function boundSeen(seen, wall) {
  return Object.fromEntries(
    Object.entries(seen)
      .filter(([, when]) => wall - when <= SEEN_KEEP)
      .sort((a, b) => b[1] - a[1])
      .slice(0, SEEN_MAX),
  );
}

const isTime = (value) => Number.isFinite(value) && value > 0;

export class TransitApp {
  constructor({
    gladys,
    logger = console,
    now = () => Date.now(),
    monotonic = () => performance.now(),
    timers = globalThis,
    store = createFileStore(),
    fetchImpl = (...args) => fetch(...args),
    urls = {},
  }) {
    this.gladys = gladys;
    this.logger = logger;
    this.now = now;
    this.monotonic = monotonic;
    this.timers = timers;
    this.store = store;
    this.fetchImpl = fetchImpl;
    this.urls = urls;

    /** Bumped by every start and stop: an older round goes quiet. */
    this.gen = 0;
    /** Bumped by every connection and disconnection (config retry loop). */
    this.connGen = 0;
    this.config = null;
    this.interval = null;
    this.cycleTimer = null;
    this.reloadTimer = null;
    this.sleeps = new Set();
    this.pendingStart = undefined;
    this.starting = null;

    this.lastRequestMono = -Infinity;
    /** Per URL: the monotonic start of its last request (never again sooner than the interval). */
    this.lastByUrl = new Map();
    /** Per endpoint: timeouts or network errors in a row, and the end of the wait they impose. */
    this.netFail = {};
    /** Where the rotation of the TransitView routes starts this round. */
    this.vehiclesOffset = 0;
    this.inflight = null;
    /** Per endpoint: the monotonic end of its pause, or null. */
    this.pauseUntilMono = { rail: null, bus: null, vehicles: null, alerts: null };
    this.nextDueMono = null;
    this.lastStatus = null;
    this.lastFingerprints = null;
    this.publishedNames = null;
    /** Whether a round runs. */
    this.inRound = false;

    /** Per watch: `{ fingerprint, name, routes }`, what SEPTA told of it. */
    this.learnt = new Map();
    /** Per watch: `{ fingerprint, mono }`, an id SEPTA does not know (asked again later). */
    this.missing = new Map();
    /** Per bus watch: the kept timetable `{ fingerprint, trips, readAt, readMono, size }`. */
    this.schedules = new Map();
    /** The kept alerts of every route `{ routes, readAt, readMono }`, or null. */
    this.alerts = null;
    /** The next alerts read `{ dueMono, level }`. */
    this.alertsDue = null;
    /** Per watch: what its alert features last showed (published again on change only). */
    this.alertsShown = new Map();
    /** Per watch: `{ fingerprint, dep, alerts }`, what the status tells. */
    this.results = new Map();
    /** The vehicles read of the last round: `{ routes, ok, failure }`. */
    this.vehiclesRead = null;

    this.loaded = false;
    this.storeStatus = 'absent';
    this.persisted = this.emptyState();

    /** The start of the process, and the last round started in it. */
    this.startMono = this.monotonic();
    this.lastAttemptMono = null;
    /** Whether /data tells the last attempt (null: not known yet). */
    this.dataTells = null;
    /** A save to /data failed (the status says so); a slow one is only late. */
    this.saveFailed = false;
    /** Whether the last `persist()` failed, not only came late. */
    this.lastSaveFailed = false;
  }

  emptyState() {
    return { salt: randomBytes(16).toString('hex'), pause: {}, watches: {} };
  }

  // --- Lifecycle -------------------------------------------------------------

  /**
   * A connection to Gladys: read the configuration, then start. A failing
   * `getConfig()` is retried forever, spaced out (5 s doubled up to 5 min),
   * with the status saying so.
   */
  async connected() {
    const conn = ++this.connGen;
    // A new connection: Gladys gets the status again, even unchanged.
    this.lastStatus = null;
    let delay = CONFIG_RETRY_FIRST;
    for (;;) {
      let raw;
      try {
        raw = await this.bounded(() => this.gladys.getConfig());
      } catch (err) {
        if (conn !== this.connGen) return;
        this.logger.warn(
          `Configuration not read (${err?.name ?? 'Error'}); retry in ${delay / SECOND} s`,
        );
        await this.setStatus(
          false,
          M.configRetry({ seconds: Math.round(delay / SECOND) }),
          this.gen,
        );
        await this.sleep(delay);
        if (conn !== this.connGen) return;
        delay = Math.min(delay * 2, CONFIG_RETRY_MAX);
        continue;
      }
      if (conn !== this.connGen) return;
      await this.start(raw);
      return;
    }
  }

  async disconnected() {
    this.connGen += 1;
    await this.stop();
  }

  /**
   * Apply a configuration. Configurations saved in a row apply one after the
   * other, the last one winning.
   */
  start(raw) {
    this.pendingStart = { raw };
    if (!this.starting) {
      this.starting = (async () => {
        try {
          while (this.pendingStart) {
            const { raw: next } = this.pendingStart;
            this.pendingStart = undefined;
            await this.applyConfig(next);
          }
        } finally {
          this.starting = null;
        }
      })();
    }
    return this.starting;
  }

  async stop() {
    this.gen += 1;
    this.cancelTimers();
    await this.persist();
  }

  /** Waits for the start in progress and the request in flight (tests). */
  async idle() {
    while (this.starting || this.inflight) {
      await this.starting;
      await this.inflight;
    }
  }

  cancelTimers() {
    if (this.cycleTimer) this.timers.clearTimeout(this.cycleTimer);
    this.cycleTimer = null;
    if (this.reloadTimer) this.timers.clearTimeout(this.reloadTimer);
    this.reloadTimer = null;
    for (const sleep of this.sleeps) {
      this.timers.clearTimeout(sleep.timer);
      sleep.resolve();
    }
    this.sleeps.clear();
  }

  /** A wait on the injected timers, released at once by a stop. */
  sleep(ms) {
    return new Promise((resolve) => {
      const entry = { resolve };
      entry.timer = this.timers.setTimeout(
        () => {
          this.sleeps.delete(entry);
          resolve();
        },
        Math.max(0, ms),
      );
      this.sleeps.add(entry);
    });
  }

  async applyConfig(raw) {
    this.gen += 1;
    const gen = this.gen;
    this.cancelTimers();
    const config = normalizeConfig(raw);
    this.config = config;
    this.interval = config.refreshSeconds * SECOND;
    this.load();
    this.scheduleReload(gen);
    for (const error of config.errors) {
      this.logger.warn(`Configuration: field ${error.field} refused (${error.code})`);
    }
    await this.publishDevices();
    if (gen !== this.gen) return;
    if (config.watches.length === 0) {
      const errors = configErrors(config.errors);
      await this.setStatus(
        false,
        { en: `${M.noWatch.en} ${errors.en}`.trim(), fr: `${M.noWatch.fr} ${errors.fr}`.trim() },
        gen,
      );
      return;
    }
    // Forget what the changed watches saw; keep what the others saw.
    const fingerprints = new Map(
      config.watches.map((watch) => [watchKey(watch), this.fingerprint(watch)]),
    );
    for (const map of [this.results, this.learnt, this.missing, this.schedules]) {
      for (const [key, entry] of [...map]) {
        if (entry.fingerprint !== fingerprints.get(key)) map.delete(key);
      }
    }
    this.alertsShown.clear();
    if (this.dataTells === null) await this.checkData();
    if (gen !== this.gen) return;
    const changed =
      this.lastFingerprints !== null &&
      JSON.stringify([...fingerprints]) !== JSON.stringify([...this.lastFingerprints]);
    this.lastFingerprints = fingerprints;

    // When is the first round due? One clock read for the decision.
    const wall = this.now();
    const mono = this.monotonic();
    let wait = 0;
    const last = this.persisted.lastAttemptAt;
    if (!changed) {
      if (this.lastAttemptMono !== null) {
        // A round already ran in this process: its monotonic time decides.
        wait = Math.max(0, this.lastAttemptMono + this.interval - mono);
      } else if (!this.dataTells) {
        // /data cannot tell the last attempt: a restart never reads at once.
        wait = Math.max(0, this.startMono + REFRESH_MIN * SECOND - mono);
      } else if (isTime(last)) {
        wait = Math.max(0, last + this.interval - wall);
      }
    }
    for (const service of SERVICES) {
      const pause = this.persisted.pause[service];
      if (!pause || !isTime(pause.until) || pause.until <= wall) continue;
      if (pause.until - wall > PAUSE_BELIEVED) continue;
      const until = mono + (pause.until - wall);
      if (this.pauseUntilMono[service] === null || this.pauseUntilMono[service] < until) {
        this.pauseUntilMono[service] = until;
      }
    }
    this.nextDueMono = mono + wait;
    await this.updateStatus(gen);
    if (gen !== this.gen) return;
    this.scheduleCycle(Math.min(wait, this.interval), gen);
  }

  /**
   * Whether /data tells when SEPTA was last read: readable, with no date in
   * the future, and writable (checked by writing it back before any read).
   */
  async checkData() {
    const last = this.persisted.lastAttemptAt;
    if (this.storeStatus === 'unreadable') this.dataTells = false;
    else if (isTime(last) && last > this.now()) {
      this.logger.warn('The last attempt in /data is in the future: not believed');
      this.dataTells = false;
    } else {
      // Readable is not enough: a /data that cannot be written would keep an
      // old attempt time and let every restart read. A slow save does not
      // tell either (the safe side), but only a failure is said as one.
      this.dataTells = await this.persist();
      if (this.lastSaveFailed) this.saveFailed = true;
    }
  }

  scheduleCycle(delay, gen) {
    if (gen !== this.gen) return;
    if (this.cycleTimer) this.timers.clearTimeout(this.cycleTimer);
    this.cycleTimer = this.timers.setTimeout(
      () => {
        this.cycleTimer = null;
        this.runCycle(gen).catch((err) => {
          this.logger.error(`Read failed (${err?.name ?? 'Error'})`);
          // Never left without a next round: armed again at the interval.
          if (gen === this.gen && this.config) {
            this.nextDueMono = this.monotonic() + this.interval;
            this.scheduleCycle(this.interval, gen);
          }
        });
      },
      Math.max(0, delay),
    );
  }

  load() {
    if (this.loaded) return;
    this.loaded = true;
    const { status, persisted } = this.readStore();
    this.storeStatus = status;
    if (status === 'unreadable') {
      this.logger.warn(
        'The state file of /data is unreadable: left untouched, running from memory',
      );
    }
    this.persisted = persisted;
  }

  /** One read of /data, checked field by field: `{ status, persisted }`. */
  readStore() {
    let result;
    try {
      result = this.store.load();
    } catch {
      result = { status: 'unreadable', data: {} };
    }
    const data = result.status === 'unreadable' ? {} : (result.data ?? {});
    const persisted = this.emptyState();
    const object = (value) =>
      value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    if (typeof data.salt === 'string' && /^[0-9a-f]{32}$/.test(data.salt))
      persisted.salt = data.salt;
    if (isTime(data.lastAttemptAt)) persisted.lastAttemptAt = data.lastAttemptAt;
    for (const service of SERVICES) {
      const p = object(data.pause)[service];
      if (!p || typeof p !== 'object') continue;
      const level = (n) => (Number.isInteger(n) && n >= 0 && n <= 30 ? n : 0);
      persisted.pause[service] = {
        until: isTime(p.until) ? p.until : null,
        kind: PAUSE_KINDS.includes(p.kind) ? p.kind : 'rate',
        status: Number.isInteger(p.status) && p.status >= 100 && p.status <= 599 ? p.status : null,
        level429: level(p.level429),
        level5xx: level(p.level5xx),
      };
    }
    for (const [key, watch] of Object.entries(object(data.watches))) {
      if (!WATCH_KEY.test(key) || !watch || typeof watch.fingerprint !== 'string') continue;
      const seen = {};
      for (const [id, at] of Object.entries(object(watch.seen)).slice(0, SEEN_MAX)) {
        if (/^[0-9a-f]{16}$/.test(id) && isTime(at)) seen[id] = at;
      }
      const routes = (Array.isArray(watch.routes) ? watch.routes : [])
        .filter((r) => typeof r === 'string' && r.length > 0 && r.length <= 80)
        .slice(0, ROUTES_KEPT);
      persisted.watches[key] = { fingerprint: watch.fingerprint, seen, routes };
    }
    return { status: result.status, persisted };
  }

  /**
   * An unreadable /data is read again every 10 s, one read at a time, on its
   * own timer (never on the path of a read or of the button). Once readable,
   * its state and the memory's are merged on the safe side.
   */
  scheduleReload(gen) {
    if (this.storeStatus !== 'unreadable' || this.reloadTimer || gen !== this.gen) return;
    this.reloadTimer = this.timers.setTimeout(() => {
      this.reloadTimer = null;
      if (gen !== this.gen) return;
      const { status, persisted } = this.readStore();
      if (status === 'unreadable') {
        this.scheduleReload(gen);
        return;
      }
      this.adopt(persisted);
      this.storeStatus = status;
      this.logger.info('The state file of /data is readable again: merged');
      this.persist().catch(() => {});
    }, RELOAD_DELAY);
  }

  /**
   * Takes the state read from /data (and its salt), keeping what memory
   * learnt meanwhile: the later pause, the later attempt, the notices seen
   * and the lines known (never announced again).
   */
  adopt(file) {
    const mem = this.persisted;
    const config = this.config;
    const memFingerprints = new Map(
      (config?.watches ?? []).map((w) => [watchKey(w), this.fingerprint(w)]),
    );
    this.persisted = file;
    for (const service of SERVICES) {
      const m = mem.pause[service];
      const f = file.pause[service];
      if (m && isTime(m.until) && (!f || !isTime(f.until) || f.until < m.until))
        file.pause[service] = m;
    }
    if (isTime(mem.lastAttemptAt) && !(file.lastAttemptAt >= mem.lastAttemptAt)) {
      file.lastAttemptAt = mem.lastAttemptAt;
    }
    // The maps of memory follow the salt of the file.
    const wall = this.now();
    for (const watch of config?.watches ?? []) {
      const key = watchKey(watch);
      const next = this.fingerprint(watch);
      const m = mem.watches[key];
      if (m && m.fingerprint === memFingerprints.get(key)) {
        const f = file.watches[key];
        const same = f && f.fingerprint === next;
        const seen = { ...(same ? f.seen : {}) };
        for (const [id, at] of Object.entries(m.seen)) {
          if (!(seen[id] >= at)) seen[id] = at;
        }
        const routes = [...new Set([...(same ? (f.routes ?? []) : []), ...(m.routes ?? [])])];
        file.watches[key] = {
          fingerprint: next,
          seen: boundSeen(seen, wall),
          routes: routes.slice(-ROUTES_KEPT),
        };
      }
      for (const map of [this.results, this.learnt, this.missing, this.schedules]) {
        const entry = map.get(key);
        if (entry && entry.fingerprint === memFingerprints.get(key)) entry.fingerprint = next;
      }
      this.lastFingerprints?.set(key, next);
    }
  }

  /** A salted fingerprint of a watch: never its id in clear in /data. */
  fingerprint(watch) {
    return createHash('sha256')
      .update(JSON.stringify([this.persisted.salt, watch.kind, watch.id]))
      .digest('hex')
      .slice(0, 32);
  }

  /**
   * A call to Gladys, never waited for more than 10 s: a Gladys that does
   * not answer never holds a round. Rejects when late, as a failed call.
   */
  async bounded(fn) {
    let timer;
    const late = new Promise((_, reject) => {
      timer = this.timers.setTimeout(
        () => reject(new Error('Gladys did not answer')),
        GLADYS_BOUND,
      );
    });
    try {
      return await Promise.race([Promise.resolve().then(fn), late]);
    } finally {
      this.timers.clearTimeout(timer);
    }
  }

  /**
   * Saves /data without ever waiting more than SAVE_BOUND for it: true once
   * written. `lastSaveFailed` tells a failure from a save that is only late
   * (or not attempted: /data unreadable, left untouched); a late save that
   * fails afterwards is a failure, said when it does.
   */
  async persist() {
    this.lastSaveFailed = false;
    if (!this.loaded || this.storeStatus === 'unreadable') return false;
    let timer;
    const bound = new Promise((resolve) => {
      timer = this.timers.setTimeout(() => resolve('late'), SAVE_BOUND);
    });
    const failed = (err) =>
      this.logger.warn(`Saving /data failed (${err?.code ?? err?.name ?? 'Error'})`);
    try {
      const saving = Promise.resolve(this.store.save(this.persisted));
      const outcome = await Promise.race([saving.then(() => 'saved'), bound]);
      if (outcome === 'saved') return true;
      this.logger.warn('Saving /data is slow: going on without waiting');
      saving.catch((err) => {
        failed(err);
        this.saveFailed = true;
      });
      return false;
    } catch (err) {
      failed(err);
      this.lastSaveFailed = true;
      return false;
    } finally {
      this.timers.clearTimeout(timer);
    }
  }

  // --- Discovery, button -----------------------------------------------------

  /** The SEPTA names of the stops learnt so far. */
  names() {
    const names = new Map();
    for (const [key, info] of this.learnt) if (info.name) names.set(key, info.name);
    return names;
  }

  async publishDevices() {
    const config = this.config ?? normalizeConfig(this.gladys.config);
    try {
      const names = this.names();
      this.publishedNames = JSON.stringify([...names]);
      await this.bounded(() =>
        this.gladys.publishDiscoveredDevices(buildDevices(this.gladys, config, names)),
      );
    } catch (err) {
      this.logger.warn(`Discovery not published (${err?.name ?? 'Error'})`);
    }
  }

  /** Discovery: the watches of the configuration, never a read. */
  scan() {
    return this.publishDevices();
  }

  /** The button: what the last read of each watch gave. It never reads. */
  async testConnection() {
    if (!this.config) return M.starting;
    return this.composeStatus().message;
  }

  // --- The read round --------------------------------------------------------

  async runCycle(gen) {
    if (gen !== this.gen) return;
    const mono0 = this.monotonic();
    const left = (this.nextDueMono ?? mono0) - mono0;
    if (left > 0) {
      this.scheduleCycle(Math.min(left + 5, this.interval), gen);
      await this.updateStatus(gen);
      return;
    }
    // A round still running: this one comes right after it.
    if (this.inRound) {
      this.scheduleCycle(SECOND, gen);
      return;
    }
    this.inRound = true;
    try {
      await this.round(gen);
    } finally {
      this.inRound = false;
    }
  }

  /** One round: the stations, the stops, the alerts when due. */
  async round(gen) {
    const start = this.monotonic();
    this.lastAttemptMono = start;
    this.nextDueMono = start + this.interval;
    // The time of the attempt is in /data before the first request.
    this.persisted.lastAttemptAt = this.now();
    // The next round is armed first: neither a slow /data nor a Gladys that
    // does not answer a publication holds it back.
    this.scheduleCycle(this.interval, gen);
    // Only a failure is said: neither a slow save (late, not lost) nor an
    // unreadable /data (left untouched, said on its own).
    await this.persist();
    this.saveFailed = this.lastSaveFailed;
    if (gen !== this.gen) return;
    await this.readStations(gen);
    if (gen !== this.gen) return;
    await this.readStops(gen);
    if (gen !== this.gen) return;
    await this.readAlerts(gen, start);
    if (gen !== this.gen) return;
    await this.persist();
    if (this.lastSaveFailed) this.saveFailed = true;
    if (gen !== this.gen) return;
    if (this.publishedNames !== JSON.stringify([...this.names()])) {
      await this.publishDevices();
      if (gen !== this.gen) return;
    }
    await this.updateStatus(gen);
  }

  /** The pause left for an endpoint, in ms (0 when none). */
  pausedFor(service, mono = this.monotonic()) {
    const until = this.pauseUntilMono[service];
    return until === null ? 0 : Math.max(0, until - mono);
  }

  /**
   * One request, when its turn comes: after the one in flight, 2 s after the
   * start of the previous one, and an interval at least after the start of
   * the previous request of the same URL (the same station, stop, route or
   * the alerts), whatever shifted the round. `null` when stopped meanwhile. A 429, a 5xx
   * or another unexpected status pauses the endpoint, even when the
   * configuration changed while the request was out; a 400 that names an
   * unknown station or stop only concerns that watch.
   */
  async call(url, gen, service) {
    for (;;) {
      if (gen !== this.gen) return null;
      if (this.inflight) {
        await this.inflight;
        continue;
      }
      const sameUrl = this.lastByUrl.get(url) ?? -Infinity;
      const wait =
        Math.max(this.lastRequestMono + REQUEST_GAP, sameUrl + this.interval) - this.monotonic();
      if (wait > 0) {
        await this.sleep(wait);
        continue;
      }
      break;
    }
    // A pause started meanwhile (a late answer of an older round) holds this one.
    if (this.pausedFor(service) > 0) return { ok: false, kind: 'paused' };
    this.lastRequestMono = this.monotonic();
    this.rememberUrl(url, this.lastRequestMono);
    const job = getJson(url, { fetchImpl: this.fetchImpl, timers: this.timers });
    this.inflight = job.then(
      () => {},
      () => {},
    );
    let result;
    try {
      result = await job;
    } finally {
      this.inflight = null;
    }
    this.countNetFailure(service, result);
    if (!result.ok && result.kind === 'http' && result.status === 400 && isUnknownId(result.json)) {
      return { ok: false, kind: 'stop_missing', status: 400, serverDate: result.serverDate };
    }
    if (!result.ok && ['rate', 'server', 'http'].includes(result.kind)) {
      this.startPause(service, result);
      if (gen !== this.gen) await this.persist();
    }
    return result;
  }

  rememberUrl(url, mono) {
    this.lastByUrl.set(url, mono);
    if (this.lastByUrl.size <= 64) return;
    for (const [key, at] of this.lastByUrl) {
      if (mono - at > Math.max(LAST_BY_URL_KEEP, this.interval)) this.lastByUrl.delete(key);
    }
  }

  /**
   * Timeouts and network errors in a row hold the endpoint back: 2 min after
   * the second, doubled at each next one, 30 min at most. Any HTTP answer
   * ends it.
   */
  countNetFailure(service, result) {
    const entry = (this.netFail[service] ??= { count: 0, untilMono: null, kind: null });
    if (result.ok || !['network', 'timeout'].includes(result.kind)) {
      entry.count = 0;
      entry.untilMono = null;
      return;
    }
    entry.count = Math.min(entry.count + 1, 30);
    entry.kind = result.kind;
    if (entry.count >= 2) {
      const wait = Math.min(NET_BACKOFF_FIRST * 2 ** (entry.count - 2), NET_BACKOFF_MAX);
      entry.untilMono = this.monotonic() + wait;
    }
  }

  /** The kind of the failures holding an endpoint back (`network`, `timeout`), or null. */
  heldBack(service, mono) {
    const entry = this.netFail[service];
    return entry?.untilMono != null && entry.untilMono > mono ? entry.kind : null;
  }

  /** Whether the `Date` of an answer is believable: `{ at }` or `{ kind }`. */
  freshness(answer) {
    const at = answer.serverDate;
    if (at === null || at === undefined) return { kind: 'no_date' };
    const skew = at - this.now();
    if (Math.abs(skew) > CLOCK_SKEW) {
      this.logger.warn('The Date of the SEPTA answer differs from the local clock: not used');
      return { kind: 'clock', detail: Math.round(skew / MINUTE) };
    }
    return { at };
  }

  /** SEPTA answered an endpoint: its pause ends. */
  answered(service) {
    this.pauseUntilMono[service] = null;
    delete this.persisted.pause[service];
  }

  /** Whether the watch's id was found unknown less than 30 min ago. */
  isMissing(watch, mono) {
    const entry = this.missing.get(watchKey(watch));
    return !!entry && mono - entry.mono < MISSING_RETRY - ALERTS_SLACK;
  }

  setMissing(watch) {
    this.missing.set(watchKey(watch), {
      fingerprint: this.fingerprint(watch),
      mono: this.monotonic(),
    });
    this.logger.warn(`Watch ${watchKey(watch)}: SEPTA does not know this station or stop`);
  }

  learn(watch, info) {
    const key = watchKey(watch);
    const fingerprint = this.fingerprint(watch);
    const before = this.learnt.get(key);
    const entry =
      before && before.fingerprint === fingerprint
        ? before
        : { fingerprint, name: null, routes: [] };
    if (info.name) entry.name = info.name;
    for (const route of info.routes ?? []) {
      if (!entry.routes.includes(route) && entry.routes.length < 12) entry.routes.push(route);
    }
    this.learnt.set(key, entry);
  }

  /** Why a watch cannot be asked now (pause, unknown id), or null. */
  guard(watch, service, mono) {
    if (this.pausedFor(service, mono) > 0) return 'paused';
    const held = this.heldBack(service, mono);
    if (held) return held;
    if (this.isMissing(watch, mono)) return 'stop_missing';
    return null;
  }

  /** The Regional Rail departures of each station: one request each. */
  async readStations(gen) {
    for (const watch of this.config.watches.filter((w) => w.kind === 'rail')) {
      if (gen !== this.gen) return;
      const guard = this.guard(watch, 'rail', this.monotonic());
      if (guard) {
        this.recordFailure(watch, 'dep', { kind: guard });
        continue;
      }
      const answer = await this.call(arrivalsUrl(watch.station, this.urls.arrivals), gen, 'rail');
      if (answer === null || gen !== this.gen) return;
      if (!answer.ok) {
        if (answer.kind === 'stop_missing') this.setMissing(watch);
        else this.logger.warn(`Watch ${watchKey(watch)}: departures not read (${answer.kind})`);
        this.recordFailure(watch, 'dep', answer);
        continue;
      }
      const fresh = this.freshness(answer);
      if (fresh.kind) {
        this.recordFailure(watch, 'dep', fresh);
        continue;
      }
      const read = readArrivals(answer.json);
      if (!read.ok) {
        this.logger.warn(`Watch ${watchKey(watch)}: departures not published (${read.kind})`);
        this.recordFailure(watch, 'dep', read);
        continue;
      }
      this.answered('rail');
      const result = railDepartures(watch, read, fresh.at);
      this.learn(watch, { routes: result.lines });
      await this.onDepartures(watch, result.departures, fresh.at, gen);
    }
  }

  /** Whether the kept timetable of a stop must be read again. */
  scheduleDue(watch, mono, wall) {
    const kept = this.schedules.get(watchKey(watch));
    if (!kept) return true;
    if (mono - kept.readMono >= SCHEDULE_MAX_AGE) return true;
    // Nearly used up: fewer than two of its departures are still ahead.
    const ahead = kept.trips.filter((trip) => trip.time >= wall - MINUTE).length;
    return kept.size >= 2 && ahead < 2;
  }

  /**
   * The bus and trolley stops: each timetable read when due (else the kept
   * one), then the vehicles of the routes due within the hour (their
   * delays), then the departures of every stop.
   */
  async readStops(gen) {
    const watches = this.config.watches.filter((w) => w.kind === 'bus');
    if (watches.length === 0) return;
    const failures = new Map();
    for (const watch of watches) {
      if (gen !== this.gen) return;
      const key = watchKey(watch);
      if (!this.scheduleDue(watch, this.monotonic(), this.now())) continue;
      const guard = this.guard(watch, 'bus', this.monotonic());
      if (guard) {
        failures.set(key, { kind: guard });
        continue;
      }
      const answer = await this.call(scheduleUrl(watch.id, this.urls.schedule), gen, 'bus');
      if (answer === null || gen !== this.gen) return;
      if (!answer.ok) {
        if (answer.kind === 'stop_missing') {
          this.setMissing(watch);
          // An unknown stop: its old timetable is not shown any more.
          this.schedules.delete(key);
        } else this.logger.warn(`Watch ${key}: timetable not read (${answer.kind})`);
        failures.set(key, answer);
        continue;
      }
      const fresh = this.freshness(answer);
      const read = fresh.kind ? null : readSchedule(answer.json);
      const kind = fresh.kind ?? (read.ok ? null : read.kind);
      if (kind) {
        this.logger.warn(`Watch ${key}: timetable not used (${kind})`);
        failures.set(key, { kind, detail: fresh.detail });
        continue;
      }
      this.answered('bus');
      this.schedules.set(key, {
        fingerprint: this.fingerprint(watch),
        trips: read.trips,
        size: read.trips.length,
        readAt: fresh.at,
        readMono: this.monotonic(),
      });
      this.learn(watch, { name: read.name, routes: read.trips.map((trip) => trip.route) });
    }
    if (gen !== this.gen) return;
    const delays = await this.readDelays(gen, watches);
    if (delays === null || gen !== this.gen) return;
    const mono = this.monotonic();
    const wall = this.now();
    for (const watch of watches) {
      if (gen !== this.gen) return;
      const key = watchKey(watch);
      const kept = this.schedules.get(key);
      const failed = failures.get(key);
      if (!kept || mono - kept.readMono > SCHEDULE_KEEP) {
        this.recordFailure(watch, 'dep', failed ?? { kind: 'no_date' });
        continue;
      }
      const result = busDepartures(watch, kept.trips, delays, wall);
      await this.onDepartures(watch, result.departures, wall, gen, {
        timetableAt: kept.readAt,
        failure: failed ?? null,
      });
    }
  }

  /**
   * The delays of the trips due at the stops within the hour, from the
   * vehicles of their routes (6 routes at most per round): trip -> minutes.
   * A route that cannot be read gives no delay (the timetable is shown).
   */
  async readDelays(gen, watches) {
    const wall = this.now();
    const routes = [];
    for (const watch of watches) {
      const kept = this.schedules.get(watchKey(watch));
      if (!kept) continue;
      const filter = new Set(watch.routes);
      for (const trip of kept.trips) {
        if (trip.time < wall - 5 * MINUTE || trip.time > wall + HOUR) continue;
        if (filter.size > 0 && !filter.has(trip.route)) continue;
        if (!routes.includes(trip.label)) routes.push(trip.label);
      }
    }
    const delays = new Map();
    this.vehiclesRead = { routes: routes.length, ok: 0, failure: null };
    // More routes than a round reads: they take turns, none left out.
    let order = routes;
    if (routes.length > VEHICLE_ROUTES_MAX) {
      const first = this.vehiclesOffset % routes.length;
      order = [...routes.slice(first), ...routes.slice(0, first)];
      this.vehiclesOffset = first + VEHICLE_ROUTES_MAX;
    } else this.vehiclesOffset = 0;
    for (const route of order.slice(0, VEHICLE_ROUTES_MAX)) {
      if (gen !== this.gen) return null;
      if (this.pausedFor('vehicles') > 0) {
        this.vehiclesRead.failure = { kind: 'paused' };
        break;
      }
      const held = this.heldBack('vehicles', this.monotonic());
      if (held) {
        this.vehiclesRead.failure = { kind: held };
        break;
      }
      const answer = await this.call(vehiclesUrl(route, this.urls.vehicles), gen, 'vehicles');
      if (answer === null || gen !== this.gen) return null;
      const fresh = answer.ok ? this.freshness(answer) : {};
      const read = answer.ok && !fresh.kind ? readVehicles(answer.json) : null;
      if (!read?.ok) {
        const kind = answer.ok ? (fresh.kind ?? read.kind) : answer.kind;
        this.logger.warn(`Delays of route ${route} not read (${kind})`);
        this.vehiclesRead.failure = { kind, status: answer.status };
        continue;
      }
      this.answered('vehicles');
      this.vehiclesRead.ok += 1;
      for (const [trip, late] of delaysByTrip(read.vehicles, fresh.at)) delays.set(trip, late);
    }
    return delays;
  }

  async onDepartures(watch, departures, at, gen, extra = {}) {
    const count = countWithin(departures);
    const language = this.config.language;
    this.setResult(watch, 'dep', {
      ok: true,
      readAt: at,
      readMono: this.monotonic(),
      count,
      next: departures[0] ?? null,
      timetableAt: extra.timetableAt ?? null,
      failure: extra.failure ?? null,
    });
    const ids = watchIds(this.gladys, watch);
    if (!this.isCreated(ids) || gen !== this.gen) return;
    // Every value at every read: a departure gone is replaced by its text
    // "no departure", never left behind.
    const states = [
      {
        device_feature_external_id: ids.feature(FEATURES.NEXT),
        text: departureText(departures[0], at, language, 'next'),
      },
      {
        device_feature_external_id: ids.feature(FEATURES.SECOND),
        text: departureText(departures[1], at, language, 'second'),
      },
      { device_feature_external_id: ids.feature(FEATURES.DEPARTURES), state: count },
      {
        device_feature_external_id: ids.feature(FEATURES.SUMMARY),
        text: summary(departures, at, language),
      },
    ];
    try {
      await this.bounded(() => this.gladys.publishStates(states));
    } catch (err) {
      this.logger.warn(
        `Watch ${watchKey(watch)}: departures not published (${err?.name ?? 'Error'})`,
      );
    }
  }

  isCreated(ids) {
    return !!this.gladys.devices?.some((device) => device.external_id === ids.device);
  }

  /** The lines or routes whose alerts concern a watch: its filter, else what its reads named. */
  alertNames(watch) {
    if (watch.routes.length > 0) return watch.routes;
    const info = this.learnt.get(watchKey(watch));
    if (!info || info.fingerprint !== this.fingerprint(watch)) return [];
    return info.routes;
  }

  /**
   * The alerts of every route, one request every 5 minutes (secondary,
   * spaced out on failure), then for each watch the notices of its lines,
   * published when they change.
   */
  async readAlerts(gen, start) {
    const due = this.alertsDue;
    if ((!due || start >= due.dueMono - ALERTS_SLACK) && this.pausedFor('alerts') === 0) {
      const answer = await this.call(alertsUrl(this.urls.alerts), gen, 'alerts');
      if (answer === null || gen !== this.gen) return;
      const fresh = answer.ok ? this.freshness(answer) : {};
      const read = answer.ok && !fresh.kind ? readAlerts(answer.json) : null;
      if (read?.ok) {
        this.answered('alerts');
        this.alerts = { routes: read.routes, readAt: fresh.at, readMono: this.monotonic() };
        this.alertsDue = { dueMono: start + ALERTS_INTERVAL, level: 0, failure: null };
      } else {
        const kind = answer.ok ? (fresh.kind ?? read.kind) : answer.kind;
        this.logger.warn(`Alerts not read (${kind})`);
        // The next one 5 min later, then doubled, bounded to 1 h.
        const level = Math.min((due?.level ?? 0) + 1, 10);
        const delay = Math.min(ALERTS_INTERVAL * 2 ** (level - 1), ALERTS_RETRY_MAX);
        this.alertsDue = {
          dueMono: start + delay,
          level,
          failure: { kind, status: answer.status, detail: fresh.detail },
        };
      }
    }
    const mono = this.monotonic();
    for (const watch of this.config.watches) {
      if (gen !== this.gen) return;
      const kept = this.alerts && mono - this.alerts.readMono <= ALERTS_KEEP ? this.alerts : null;
      const failed =
        this.alertsDue?.failure ?? (this.pausedFor('alerts', mono) > 0 ? { kind: 'paused' } : null);
      if (!kept) {
        this.recordFailure(watch, 'alerts', failed ?? { kind: 'waiting' });
        continue;
      }
      const names = this.alertNames(watch);
      if (names.length === 0) {
        this.recordFailure(watch, 'alerts', { kind: 'waiting' });
        continue;
      }
      const notices = concerning(kept.routes, watch, names);
      await this.onAlerts(watch, notices, kept, failed, gen, names);
    }
  }

  async onAlerts(watch, notices, kept, failed, gen, names = []) {
    const key = watchKey(watch);
    this.setResult(watch, 'alerts', {
      ok: true,
      readAt: kept.readAt,
      readMono: kept.readMono,
      count: notices.length,
      failure: failed,
    });
    const shown = JSON.stringify([kept.readMono, notices.map((n) => n.id)]);
    if (this.alertsShown.get(key) === shown) return;
    const ids = watchIds(this.gladys, watch);
    if (this.isCreated(ids)) {
      try {
        await this.bounded(() =>
          this.gladys.publishStates([
            { device_feature_external_id: ids.feature(FEATURES.ALERTS), state: notices.length },
            {
              device_feature_external_id: ids.feature(FEATURES.ALERT_TEXT),
              text: alertText(notices, this.config.language),
            },
          ]),
        );
        this.alertsShown.set(key, shown);
      } catch (err) {
        this.logger.warn(`Watch ${key}: alerts not published (${err?.name ?? 'Error'})`);
      }
    }
    if (gen !== this.gen) return;
    await this.announceNew(watch, notices, gen, { names, routes: kept.routes });
  }

  /**
   * The scene trigger: a notice seen for the first time at this watch. The
   * first read of a watch (or of a changed one, or after an unreadable
   * /data) only learns what is there; so does the first read of a line or
   * route the watch meets later (a train of another line, a route new in the
   * timetable): an alert in force for days is never announced as new. The
   * events leave only once /data holds their ids: a failed or slow save sends
   * nothing and forgets them again (tried at the next read of the alerts), so
   * a restart never sends one twice. /data unreadable: memory only (a
   * restart learns again).
   */
  async announceNew(watch, notices, gen, { names = [], routes = [] } = {}) {
    const key = watchKey(watch);
    const fingerprint = this.fingerprint(watch);
    const wall = this.now();
    const previous = this.persisted.watches[key];
    const baseline = !previous || previous.fingerprint !== fingerprint;
    const seen = baseline ? {} : { ...previous.seen };
    const known = new Set(baseline ? [] : (previous.routes ?? []));
    const newcomers = names.filter((name) => !known.has(lower(name)));
    const learnOnly = new Set(
      baseline ? [] : concerning(routes, watch, newcomers).map((notice) => notice.id),
    );
    const fresh = baseline
      ? []
      : notices.filter((n) => seen[n.id] === undefined && !learnOnly.has(n.id));
    for (const notice of notices) seen[notice.id] = wall;
    for (const name of names) known.add(lower(name));
    // Bounded: entries not seen for 7 days go, then the oldest past SEEN_MAX.
    const entry = {
      fingerprint,
      seen: boundSeen(seen, wall),
      routes: [...known].slice(-ROUTES_KEPT),
    };
    this.persisted.watches[key] = entry;
    if (fresh.length === 0) return;
    const saved = this.storeStatus === 'unreadable' ? true : await this.persist();
    if (gen !== this.gen) return;
    if (!saved) {
      for (const target of [entry, this.persisted.watches[key]]) {
        for (const notice of fresh) if (target?.seen) delete target.seen[notice.id];
      }
      this.logger.warn(`Watch ${key}: new notices not announced, /data not written (next read)`);
      return;
    }
    const device = watchIds(this.gladys, watch).device;
    for (const notice of fresh.slice(0, SCENE_EVENTS_PER_READ)) {
      if (gen !== this.gen) return;
      try {
        await this.bounded(() =>
          this.gladys.publishSceneEvent(SCENE_TRIGGER, sceneData(device, notice)),
        );
      } catch (err) {
        this.logger.warn(`Watch ${key}: scene event not sent (${err?.name ?? 'Error'})`);
      }
    }
  }

  setResult(watch, part, value) {
    const key = watchKey(watch);
    const fingerprint = this.fingerprint(watch);
    const before = this.results.get(key);
    const entry =
      before && before.fingerprint === fingerprint
        ? before
        : { fingerprint, dep: null, alerts: null };
    entry[part] = value;
    this.results.set(key, entry);
  }

  recordFailure(watch, part, result) {
    const before = this.results.get(watchKey(watch));
    const kept = before && before.fingerprint === this.fingerprint(watch) ? before[part] : null;
    this.setResult(watch, part, {
      ok: false,
      failure: { kind: result.kind, status: result.status, detail: result.detail },
      // The last success, for the status: data from then.
      lastOkAt: kept?.ok ? kept.readAt : (kept?.lastOkAt ?? null),
      lastOkMono: kept?.ok ? kept.readMono : (kept?.lastOkMono ?? null),
    });
  }

  startPause(service, result) {
    const pause = this.persisted.pause[service] ?? {
      until: null,
      kind: null,
      status: null,
      level429: 0,
      level5xx: 0,
    };
    const wall = this.now();
    let duration;
    if (result.kind === 'rate') {
      pause.level429 = Math.min(pause.level429 + 1, 30);
      duration = PAUSE_429_FIRST * 2 ** (pause.level429 - 1);
    } else {
      pause.level5xx = Math.min(pause.level5xx + 1, 30);
      duration = PAUSE_5XX_FIRST * 2 ** (pause.level5xx - 1);
    }
    if (Number.isFinite(result.retryAfter) && result.retryAfter > duration) {
      duration = result.retryAfter;
    }
    duration = Math.min(PAUSE_MAX, Math.max(PAUSE_MIN, duration));
    pause.kind = result.kind;
    pause.status = Number.isInteger(result.status) ? result.status : null;
    const mono = this.monotonic();
    // A shorter pause never replaces a longer one.
    this.pauseUntilMono[service] = Math.max(this.pauseUntilMono[service] ?? 0, mono + duration);
    pause.until = wall + (this.pauseUntilMono[service] - mono);
    this.persisted.pause[service] = pause;
  }

  // --- Status ----------------------------------------------------------------

  /** Departures older than this are said stale: 3 intervals, 5 minutes at least. */
  staleAfter() {
    return Math.max(3 * this.interval, 5 * MINUTE);
  }

  composeStatus() {
    const config = this.config;
    if (!config) return { connected: false, message: M.starting };
    const lines = { en: [], fr: [] };
    const push = (en, fr) => {
      lines.en.push(en);
      lines.fr.push(fr);
    };
    const mono = this.monotonic();
    const wall = this.now();
    const toWall = (m) => wall + (m - mono);
    const staleAfter = this.staleAfter();
    let anyOk = false;
    for (const service of SERVICES) {
      const paused = this.pausedFor(service, mono);
      if (paused <= 0) continue;
      const kind = this.persisted.pause[service]?.kind ?? 'rate';
      const status = this.persisted.pause[service]?.status ?? null;
      push(
        `${serviceName(service, 'en')}: ${failure(kind, status, 'en')}; paused until ${formatTime(wall + paused, 'en')}.`,
        `${serviceName(service, 'fr')} : ${failure(kind, status, 'fr')} ; en pause jusqu'à ${formatTime(wall + paused, 'fr')}.`,
      );
    }
    const why = (f) => {
      const text = { en: failure(f.kind, f.status, 'en'), fr: failure(f.kind, f.status, 'fr') };
      if (f.kind === 'clock' && Number.isFinite(f.detail)) {
        text.en += ` (${f.detail > 0 ? '+' : ''}${f.detail} min)`;
        text.fr += ` (${f.detail > 0 ? '+' : ''}${f.detail} min)`;
      }
      return text;
    };
    const since = (r, limit) =>
      r.lastOkAt !== null
        ? {
            en: `; last data ${formatTime(r.lastOkAt, 'en')}${mono - r.lastOkMono > limit ? ', stale' : ''}, nothing published since`,
            fr: ` ; dernières données ${formatTime(r.lastOkAt, 'fr')}${mono - r.lastOkMono > limit ? ', périmées' : ''}, rien publié depuis`,
          }
        : { en: '; no data yet', fr: ' ; pas encore de données' };
    const names = this.names();
    for (const watch of config.watches) {
      const key = watchKey(watch);
      const name = {
        en: watchLabel(watch, 'en', names.get(key)),
        fr: watchLabel(watch, 'fr', names.get(key)),
      };
      const result = this.results.get(key);
      const dep = result?.dep ?? null;
      const alerts = result?.alerts ?? null;
      let depText;
      if (!dep) depText = { en: 'departures not read yet', fr: 'départs pas encore lus' };
      else if (dep.ok) {
        const stale = mono - dep.readMono > staleAfter;
        if (!stale) anyOk = true;
        const next = dep.next
          ? {
              en: `next in ${dep.next.minutes} min (${dep.next.label})`,
              fr: `prochain dans ${dep.next.minutes} min (${dep.next.label})`,
            }
          : { en: 'no departure', fr: 'aucun départ' };
        const timetable =
          dep.timetableAt !== null
            ? {
                en: `, timetable read ${formatTime(dep.timetableAt, 'en')}${dep.failure ? ` (${why(dep.failure).en})` : ''}`,
                fr: `, horaires lus ${formatTime(dep.timetableAt, 'fr')}${dep.failure ? ` (${why(dep.failure).fr})` : ''}`,
              }
            : { en: '', fr: '' };
        depText = {
          en: `${next.en}, ${dep.count} departure(s) within 30 min, read ${formatTime(dep.readAt, 'en')}${stale ? ' (stale)' : ''}${timetable.en}`,
          fr: `${next.fr}, ${dep.count} départ(s) dans les 30 min, lu ${formatTime(dep.readAt, 'fr')}${stale ? ' (périmé)' : ''}${timetable.fr}`,
        };
      } else {
        const w = why(dep.failure);
        const s = since(dep, staleAfter);
        depText = { en: `departures: ${w.en}${s.en}`, fr: `départs : ${w.fr}${s.fr}` };
      }
      let alertsText;
      if (!alerts) alertsText = { en: 'alerts not read yet', fr: 'alertes pas encore lues' };
      else if (alerts.ok) {
        const late = alerts.failure
          ? { en: ` (${why(alerts.failure).en})`, fr: ` (${why(alerts.failure).fr})` }
          : { en: '', fr: '' };
        alertsText = {
          en: `${alerts.count} notice(s), read ${formatTime(alerts.readAt, 'en')}${late.en}`,
          fr: `${alerts.count} avis, lus ${formatTime(alerts.readAt, 'fr')}${late.fr}`,
        };
      } else {
        const w = why(alerts.failure);
        const s = since(alerts, ALERTS_KEEP);
        alertsText = { en: `alerts: ${w.en}${s.en}`, fr: `alertes : ${w.fr}${s.fr}` };
      }
      push(
        `${name.en}: ${depText.en}; ${alertsText.en}.`,
        `${name.fr} : ${depText.fr} ; ${alertsText.fr}.`,
      );
    }
    const vehicles = this.vehiclesRead;
    if (vehicles?.routes > VEHICLE_ROUTES_MAX) {
      push(
        `Delays read for ${VEHICLE_ROUTES_MAX} routes of ${vehicles.routes}, in turn (the others show the timetable).`,
        `Retards lus pour ${VEHICLE_ROUTES_MAX} lignes sur ${vehicles.routes}, à tour de rôle (les autres montrent l'horaire théorique).`,
      );
    }
    if (vehicles?.failure && vehicles.failure.kind !== 'paused') {
      const w = why(vehicles.failure);
      push(
        `${serviceName('vehicles', 'en')}: ${w.en} (timetable shown).`,
        `${serviceName('vehicles', 'fr')} : ${w.fr} (horaire théorique montré).`,
      );
    }
    // Devices of ids no longer watched: never updated again.
    const current = new Set(config.watches.map((w) => watchIds(this.gladys, w).device));
    const old = (this.gladys.devices ?? []).filter(
      (d) => isWatchDevice(this.gladys, d?.external_id) && !current.has(d.external_id),
    );
    if (old.length > 0) {
      const list = old.map((d) => d.name).join(', ');
      push(
        `Not updated any more (no longer in the configuration), delete in Gladys: ${list}.`,
        `Plus mis à jour (retiré de la configuration), à supprimer dans Gladys : ${list}.`,
      );
    }
    if (this.nextDueMono !== null) {
      push(
        `Next read ${formatTime(toWall(this.nextDueMono), 'en')}.`,
        `Prochaine lecture ${formatTime(toWall(this.nextDueMono), 'fr')}.`,
      );
    }
    if (config.errors.length > 0) {
      const errors = configErrors(config.errors);
      push(`Configuration: ${errors.en}.`, `Configuration : ${errors.fr}.`);
    }
    if (this.dataTells === false && this.lastAttemptMono === null) {
      push(
        '/data does not tell when SEPTA was last read: the first read waits 60 s after the start.',
        '/data ne dit pas quand SEPTA a été lue : la première lecture attend 60 s après le démarrage.',
      );
    }
    if (this.saveFailed) {
      push(
        'The state could not be written in /data: a restart may read sooner than the interval.',
        "L'état n'a pas pu être écrit dans /data : un redémarrage peut lire plus tôt que l'intervalle.",
      );
    }
    if (this.storeStatus === 'unreadable') {
      push(
        'The state file of /data is unreadable: left untouched, the integration runs from memory.',
        "Le fichier d'état de /data est illisible : laissé tel quel, l'intégration tourne en mémoire.",
      );
    }
    const message = {};
    for (const lang of LANGS)
      message[lang] = [...lines[lang].join(' ')].slice(0, STATUS_MAX).join('');
    return { connected: anyOk, message };
  }

  async updateStatus(gen) {
    const { connected, message } = this.composeStatus();
    await this.setStatus(connected, message, gen);
  }

  async setStatus(connected, message, gen) {
    if (gen !== this.gen) return;
    const key = JSON.stringify([connected, message]);
    if (key === this.lastStatus) return;
    try {
      await this.bounded(() => this.gladys.setConnectionStatus(connected, message));
      this.lastStatus = key;
    } catch (err) {
      this.logger.warn(`Status not published (${err?.name ?? 'Error'})`);
    }
  }
}

/** The flat data of the scene trigger (≤ 30 keys, texts bounded). */
export function sceneData(device, notice) {
  const text = (value) => [...String(value ?? '')].slice(0, SCENE_TEXT_MAX).join('');
  return {
    device,
    alert_id: text(notice.id),
    kind: notice.kind,
    route: text(notice.route),
    text: text(notice.text),
  };
}
