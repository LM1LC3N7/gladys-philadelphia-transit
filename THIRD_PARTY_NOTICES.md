# Third-party notices

## SEPTA data (Southeastern Pennsylvania Transportation Authority)

The integration reads, at run time, four endpoints of the SEPTA open API (`https://www3.septa.org/api`, described by
the official Swagger specification "SEPTA Developers" 1.0.2, `https://api.septa.org/apidoc.json`, read on
2026-12-04): `Arrivals`, `BusSchedules`, `TransitView` and `Alerts`. No key and no account are needed.

The SEPTA developer page (https://www3.septa.org/developer/, read on 2026-12-04) holds the SEPTA LICENSE AGREEMENT:
a non-exclusive, limited and revocable right to use, reproduce and redistribute the data, provided "as is" and "as
available" without warranty; no use of SEPTA's trademarks and copyrighted materials for any commercial or
profit-making use; SEPTA may alter or stop providing the data, institute a fee, or modify or revoke the agreement at
any time. Accordingly: the integration is unofficial and not affiliated with SEPTA, its name and cover carry no SEPTA
mark, logo nor colors, it is free and non-commercial, and each user reads the API from their own Gladys.

The files of `test/fixtures/` (`arrivals-jefferson-live.json`, `schedule-stop-359-live.json`,
`vehicles-route-17-live.json`, and `alerts-live.json`, a subset of the routes of one answer) are answers of the SEPTA
API captured on 2026-12-04. They are SEPTA data, **not covered by the Apache License** of this repository, and
redistributed under the agreement above (revocable). They serve the tests only and are not shipped in the Docker
image.

No code of SEPTA is used: the client is written from the Swagger specification and from the observed answers.

## gladys-testkit

`test/kit/clock.mjs` is copied from gladys-testkit (Apache-2.0, same author as this repository).

## npm dependencies

The only runtime dependency is `@gladysassistant/integration-sdk` (Apache-2.0); its license ships in
`node_modules/@gladysassistant/integration-sdk/LICENSE` of the image.
