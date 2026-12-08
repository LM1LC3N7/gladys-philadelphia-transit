# TODO

## Before announcing

- [ ] Install it on a real Gladys 5.3+ and add a station and a stop: device creation, texts, the scene trigger.
- [ ] Turn on "Private vulnerability reporting" (SECURITY.md points there).
- [ ] Store metadata kept out of the manifest (no `keywords`): Philadelphia, Regional Rail, bus, trolley, transit,
      departures, delays.

## To watch on the live API

- [ ] The Arrivals `status` values besides "On Time" and "N min" (a canceled train is assumed to say "cancel..."; any
      other text is shown as it is, with no delay).
- [ ] The BusSchedules answer of a valid stop without trip (night): `[]` or `{}` are read as "no departure"; another
      shape is refused ("not readable") and publishes nothing.
- [ ] The trolley routes renamed by SEPTA (T1-T5, D1-D2, G1...): their `route_id` in Alerts (`trolley_route_10` was
      still listed on 2026-12-04, with route 10 returning no vehicle in TransitView).
- [ ] Two empty lists in Arrivals publish `0` and "no departure": the same as a feed that broke down. Watch whether
      SEPTA ever answers that way in the day.
- [ ] The 400 of an unknown station or stop comes typed `text/html; charset=UTF-8` with a JSON body (seen live on
      2026-12-04): read whatever its type. Watch whether SEPTA ever sends it as JSON or changes the text.
- [ ] The time in the title of an Arrivals answer ("Departures: December 4, 2026, 8:47 pm") looked like UTC on
      2026-12-04 (20:47 UTC): not used, only the HTTP `Date` dates an answer.

## Decisions

- Logo/trademark (2026-12-08): no logo (decided in batch 28: SEPTA reserves its marks, https://www3.septa.org/developer/ licence text, read 2026-12-04, and the cover carries no SEPTA mark); trademark notice added to README, docs and notices; owner SEPTA read as 'Copyright SEPTA' in the footer of https://www.septa.org/.
- **Version 0.1.0** set by hand in package.json, package-lock.json, the manifest and its `docker_image`
  (`ghcr.io/lm1lc3n7/gladys-philadelphia-transit:0.1.0`). The User-Agent reads the version from package.json.
- **SDK `^0.16.1`**, the latest published (npm registry, 2026-12-02): nothing new needed for a read-only device
  integration. `gladys_version >=5.3.0` for `countries: ["US"]`; category `transport`.
- **Name** "Philadelphia Transit Times" (26 characters, at most 30): no SEPTA mark in the name, the repository, the
  cover (own colors, no SEPTA logo nor color) nor the device names. The developer page of the API (read on 2026-12-04): free
  of charge, revocable, as is without warranty, no use of the SEPTA marks. (Its license agreement concerns the GTFS
  Trip Planning Data, not used here.) The integration is free, says it is unofficial and not affiliated, and names
  SEPTA only as the source of the data. No SEPTA data in the repository: the test fixtures are synthetic.
- **API checked before any code** (2026-12-04): the Swagger "SEPTA Developers" 1.0.2 (`api.septa.org/apidoc.json`)
  and keyless calls to Arrivals, BusSchedules, TransitView, Stops and Alerts all answered 200 with real data. No key,
  no account, so no secret, no refused-identifier logic and no key print in this module.
- **Endpoints**: Arrivals (one station per request, `results=10`, both directions), BusSchedules (the timetable of
  one stop: about 4 next trips per route), TransitView (vehicles of one route: `trip`, `late` in minutes, 998/999 =
  unknown, seen live, `timestamp` in epoch seconds), Alerts/index.php (every route at once, ~150 KB, under the 1 MB
  bound). Not used: TrainView, NextToArrive, the GTFS-RT `print.php` pages, `get_alert_data.php` (it answered HTTP
  501 with a valid body on 2026-12-04: a status the code would rightly pause on).
- **Pace** (no published quota; "never faster than the data"): 60 s at least between reads (the real-time feeds
  move about once a minute), one request at a time 2 s apart; a timetable kept 15 min (or until fewer than two of
  its trips are ahead: about every 10-20 min on a frequent route), used 30 min at most when its reads fail; vehicles
  only for the routes with a trip within the hour, 6 routes at most per round; alerts every 5 min (doubled up to 1 h
  on failure, kept 70 min at most). A live round of one station and one stop is 4 requests.
- **Errors**: 429, 5xx and other statuses pause the endpoint (2 min / 1 min first, doubled, 6 h at most,
  `Retry-After` longer kept, in /data); a 400 whose JSON body says "valid Regional Rail station name" or "valid stop
  id" is an unknown station or stop: that watch only, asked again after 30 min, no pause. A 400 body is read up to
  4 KB whatever its type (SEPTA types it `text/html`). Timeouts or network errors in a row hold the endpoint back
  (2 min after the second, doubled, 30 min at most, in memory); any HTTP answer ends it.
- **Same URL never sooner than the interval**: each station, stop, route and the alerts wait an interval after the
  start of their previous request, even when slow answers shifted a round. TransitView routes beyond 6 take turns.
- **Times**: local Philadelphia times without offset, placed with the America/New_York rules (the skipped spring
  hour read in EST, the repeated fall hour the first one). An answer is used only when its `Date` is within 5 min of
  the local clock. A train leaves at `depart_time` + delay; a bus at its timetable time + the delay of its vehicle
  (a position within 10 min of the answer, delay -30..240 min), else its timetable time, marked "timetable". Bus
  minutes are counted on the local clock (its skew to SEPTA checked at each read).
- **Notices**: per route, the alert, a suspension flagged without text, each detour and the advisory, ids made of a
  hash of route, kind and text (SEPTA gives none): an edited text is a new notice. A station gets the notices of the
  Regional Rail routes named as the lines its trains run (or its filter); a stop those of `bus_route_<r>` and
  `trolley_route_<r>` for the routes of its timetable (or its filter). HTML made plain (tags dropped, entities
  decoded).
- **Scene trigger**: a new notice id at a watch; the first read only learns, and so does the first read of a line or
  route met later (the lines known are kept in /data per watch); 10 events per read at most; ids kept 7 days (500 at
  most) in /data. The events leave only after a successful save; a failed or slow one sends nothing and forgets the
  ids (tried at the next alerts read). /data unreadable: memory only, merged into the file once readable again.
- **The button** only shows the status; it never reads (nothing to retry without a key).
- **Cache**: the timetables and the alerts are kept in memory with the time of their answer (shown in the status);
  /data keeps the last attempt, the pauses and the notices seen (salted fingerprints of the watches, no stop id in
  clear). A restart reads the timetable again (at the interval, never sooner).
- **Mutation** (milestone 1): 48 mutants of the guards in `scripts/mutants.json`, run one at a time with
  `scripts/mutants.mjs` (copy of the repository, node_modules copied, baseline first): 46 kept, all killed. Dropped as
  equivalent: "pause not rechecked before sending" (one round at a time: a new round waits for the old one, whose
  answer sets the pause before any later request is planned), "failed save not said at the start of a round" (the
  end of the round says it again). Six first survivors got a test (pause doubled, 6 h bound on a dated Retry-After,
  pause of /data restored, far trips without vehicles, alerts kept 70 min at most, an unknown stop's old timetable,
  the merge of a readable /data, timers after stop). Run it in chunks of about 12 (`node scripts/mutants.mjs 0,1,…`).

## Not done in 0.1.0

- Subway departures (Arrivals covers the Regional Rail only), elevator outages, NextToArrive between two stations,
  a "departure approaching" trigger.
