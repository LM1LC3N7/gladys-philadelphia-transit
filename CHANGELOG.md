# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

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

### Security

- `ws` 8.23.1 in the lock (GHSA-37g9-w4hg-h9qr, memory exhaustion from unbounded pong replies; dependency of the
  integration SDK).
