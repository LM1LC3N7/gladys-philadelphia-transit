# gladys-philadelphia-transit

**Philadelphia Transit Times**, an external integration for
[Gladys Assistant](https://gladysassistant.com) (5.3 or later): the next
Regional Rail trains at your stations, the next buses and trolleys at your
stops with their delays, and the alerts, detours and advisories of their
lines. Read-only, from the keyless SEPTA open API.

Unofficial: not affiliated with, sponsored nor endorsed by the Southeastern
Pennsylvania Transportation Authority (SEPTA). The data is provided as is,
without warranty. **Never tested on a real Gladys** installation by its
author; the SEPTA API was read live while it was written.

- User documentation: [English](docs/en.md), [français](docs/fr.md).
- One device per station or stop: next and following departure (texts), the
  departures within 30 minutes and the notices in effect (counters), a summary
  and the first notice (texts); the scene trigger "New alert at a station or
  stop".
- Modest pace: one request at a time, 2 s apart, 60 s between reads at least,
  the timetables kept 15 minutes, the alerts every 5 minutes, pauses on 429 and
  server errors (`Retry-After` kept), not sooner than the interval after a
  restart.

SEPTA and its logo are trademarks of the Southeastern Pennsylvania Transportation Authority (SEPTA). This integration is unofficial and is not affiliated with, endorsed or sponsored by SEPTA.

## Development

```bash
npm install
npm test             # node --test, fake Gladys of the SDK, virtual clock
npm run lint
npm run format:check
node scripts/mutants.mjs   # mutation check of the guards (memcap)
```

See [CLAUDE.md](CLAUDE.md) for the architecture and the rules, and
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the conditions of the SEPTA API.

## License

Apache-2.0 (the code). No SEPTA data is kept in this repository: the test
fixtures are synthetic (invented values in the shape of the answers).
