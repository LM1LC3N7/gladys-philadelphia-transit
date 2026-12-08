# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [0.1.2] - 2026-12-08

### Changed

- Trademark notice added: SEPTA and its logo (no logo on the cover, as before)

## [0.1.1] - 2026-12-05

### Added

- The next Regional Rail trains (real time, with their delay and track) at up
  to four stations, the next buses and trolleys at up to four stops (timetable,
  with the delay of the vehicles already on the road), and the alerts, detours
  and advisories of their lines, from the keyless SEPTA open API: one device
  each, with the next and following departure, the departures within 30
  minutes, a summary, the notices in effect and the first notice.
- The scene trigger "New alert at a station or stop".
- A modest pace: one request at a time 2 s apart, 60 s between reads at least,
  timetables kept 15 minutes, alerts every 5 minutes, pauses on 429 and server
  errors kept in /data, never sooner than the interval after a restart.

### Fixed

- An unknown station or stop (SEPTA answers its 400 as `text/html`) no longer
  pauses every station or stop: only that entry waits 30 minutes.
- A line or route met after the first read no longer announces its old alerts
  as new.
- The "new alert" trigger fires only once /data holds the notice: never
  twice after a restart.
- A station, stop or route is never asked again sooner than the interval,
  even after slow answers.
- Timeouts and network errors in a row hold the requests back (2 to 30
  minutes); the delays of more than 6 routes are read in turn; a canceled
  train without a time no longer hides the other trains of its station; the
  notices seen in memory are kept when an unreadable /data becomes readable.
- The license notice cites only the conditions of the SEPTA developer page for
  the API; the test fixtures are synthetic (no SEPTA data in the repository).

### Security

- `ws` 8.23.1 in the lock (GHSA-37g9-w4hg-h9qr, memory exhaustion from unbounded pong replies; dependency of the
  integration SDK).

[Unreleased]: https://github.com/LM1LC3N7/gladys-philadelphia-transit/compare/v0.1.2...HEAD
[0.1.2]: https://github.com/LM1LC3N7/gladys-philadelphia-transit/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/LM1LC3N7/gladys-philadelphia-transit/releases/tag/v0.1.1
