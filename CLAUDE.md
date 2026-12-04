# CLAUDE.md

Project rules for coding assistants (Claude Code reads this file) and for human
contributors.

## What this is

A Gladys Assistant **external integration**: a Node.js service (Node 22+, ESM,
no build step) that runs in its own sandboxed Docker container and talks to
Gladys through
[`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js),
its only runtime dependency. It started from the official JavaScript template,
and follows the structure of `gladys-chicago-transit`.

## Commands

```bash
npm install
npm test                                  # node --test --test-timeout=60000
node --test test/app.test.js              # one file
node --test --test-name-pattern "429"     # tests whose name matches
npm run lint                              # ESLint
npm run format:check                      # Prettier, as the CI runs it
npm run format                            # Prettier, fix in place
npx github:GladysAssistant/integration-store .   # store admission checks
memcap node scripts/mutants.mjs           # mutation check of the guards, one at a time
```

The CI (`.github/workflows/ci.yml`) runs `format:check`, `lint` and `test` on
Node 22 and 24, and builds the Docker image: run the three commands before
pushing.

## Architecture

```
index.js                          SDK wiring only: handlers registered before connect()
src/app.js                        TransitApp: rounds, pace (2 s gap), timetable and alerts kept, pauses, status, trigger
src/septa.js                      one bounded GET, strict reading of Arrivals, BusSchedules, TransitView, Alerts
src/time.js                       Philadelphia local times (no offset in the API)
src/watch.js                      what a station or stop sees: departures, delays, texts, its notices
src/config.js                     strict reading of the configuration (manifest `config_schema`)
src/devices.js                    one read-only device per watch (id = kind, slot and station slug or stop id)
src/i18n.js                       every text, English and French
src/store.js                      /data state (last attempt, pauses, notices seen), fs injectable for tests
gladys-assistant-integration.json manifest: name, config_schema, action, scene trigger, image...
docs/en.md, docs/fr.md            user documentation, re-hosted by Gladys (mandatory)
test/                             node --test, fake Gladys of the SDK, virtual clock (test/kit), synthetic fixtures
scripts/cover.mjs                 generates cover.png (800x534), plain Node
scripts/mutants.mjs, mutants.json mutation check of the guards (one at a time, memcap)
.github/scripts/release.mjs       release helpers (manifest bump, changelog), tested in test/
```

SEPTA rules kept by the code: no key, no account; never faster than the data (60 s at least between reads, the
real-time feeds move about once a minute); one request at a time, 2 s apart; the stop timetables kept 15 minutes
(or until fewer than two trips are ahead), the alerts of every route read once every 5 minutes; a 429, a 5xx or
another unexpected status pauses that endpoint (doubled, bounded, `Retry-After` kept, in /data); a 400 naming an
unknown station or stop (typed `text/html` by SEPTA) only concerns that watch (asked again after 30 min); the same
URL never asked again sooner than the interval; timeouts in a row held back, doubled; an answer whose `Date` is more than
5 min off the local clock is not used; nothing published for a failed or unreadable read. Conditions of the SEPTA
developer page for the API (free, revocable, as is, no marks): no SEPTA mark in the name, the cover or the logo, no
affiliation claimed; no SEPTA data in the repository (synthetic fixtures).

## Rules

- **External ids are forever.** Build them with
  `gladys.externalIds(type, platformId)`, `platformId` being the unique id the
  platform gives the device (serial, cloud id, MAC), never a label. Gladys keys
  devices, their history, scenes and dashboards on them: changing one creates a
  new device and orphans the old one. The same goes for every key users store:
  manifest `config_schema`, `actions`, widget and scene keys, feature keys.
- **The container rootfs is read-only.** Write only under `/data`, the one
  writable volume. Never log tokens, passwords or API keys.
- **Versions belong to the Release workflow** (Actions → Release). Never edit
  `version` in `package.json` or in the manifest, nor the `docker_image` tag,
  by hand (0.1.0 was set by hand once, see TODO.md). `test/manifest.test.js`
  checks they agree.
- **Changelog.** Every user-visible change adds a line under `## [Unreleased]`
  in `CHANGELOG.md` (`### Added`, `Changed`, `Fixed`, `Removed`, `Security`).
  Never write a version heading: the Release workflow moves the section, and it
  becomes the notes of the GitHub Release.
- **Manifest.** Texts are multi-language objects `{ "en": ..., "fr": ... }`:
  `label`, `description` and `placeholder` alike, never a plain string. The
  catalog `description` holds 10 to 100 characters per language. A field the
  older cores do not know needs a higher `gladys_version` minimum
  (`categories`: 4.86.0; `widgets`, `scene_triggers`, `scene_actions`,
  `type: "provider"`: 5.1.0). `test/manifest.test.js` ties the manifest to the
  code (defaults, action, scene and widget handlers): change both sides
  together.
- **User-facing text** is bilingual (English and French): action messages,
  manifest texts, and `docs/en.md` / `docs/fr.md`, kept in sync.
- **Style.** Prettier formats, ESLint catches mistakes. Comments explain why,
  in English. Tests never touch the network.
