# Third-party notices

## SEPTA data (Southeastern Pennsylvania Transportation Authority)

The integration reads, at run time, four endpoints of the SEPTA open API (`https://www3.septa.org/api`, described by
the official Swagger specification "SEPTA Developers" 1.0.2, `https://api.septa.org/apidoc.json`, read on
2026-12-04): `Arrivals`, `BusSchedules`, `TransitView` and `Alerts`. No key and no account are needed.

Conditions: the SEPTA developer page (https://www3.septa.org/developer/, read on 2026-12-04) publishes this API
openly, without key or account, but states no specific terms for it. Its written agreement covers the Trip Planning
Data in GTFS (free of charge, revocable, as is without warranty, no use of the SEPTA trademarks, indemnification). This
integration follows the same rules out of caution: it is unofficial and not affiliated with SEPTA, its name and cover
carry no SEPTA mark, logo nor colors, it is free and non-commercial, and each user reads the API from their own
Gladys. The SEPTA data read at run time is not covered by the Apache License of this repository.

No SEPTA data is kept in this repository: the files of `test/fixtures/` are synthetic, written from the Swagger
specification and the shapes of the answers, with invented values (stations, trips, vehicles, texts). They serve the
tests only and are not shipped in the Docker image.

No code of SEPTA is used: the client is written from the Swagger specification and from the observed answers.

## gladys-testkit

`test/kit/clock.mjs` is copied from gladys-testkit (Apache-2.0, same author as this repository).

## npm dependencies

The only runtime dependency is `@gladysassistant/integration-sdk` (Apache-2.0); its license ships in
`node_modules/@gladysassistant/integration-sdk/LICENSE` of the image.

## Trademarks

SEPTA and its logo are trademarks of the Southeastern Pennsylvania Transportation Authority (SEPTA). This integration is unofficial and is not affiliated with, endorsed or sponsored by SEPTA.
