# Philadelphia Transit Times

The **next Regional Rail trains** at up to four stations, the **next buses
and trolleys** at up to four stops, with their **delays**, and the **alerts,
detours and advisories** of their lines, in Gladys. Data from the SEPTA open
API (no key, no account).

This integration is unofficial: it is not affiliated with, sponsored nor
endorsed by the Southeastern Pennsylvania Transportation Authority (SEPTA),
and it is not an official source. The data is provided as is, without any
warranty: check septa.org or the station signs before you travel. It was
**never tested on a real Gladys** installation by its author; the SEPTA API
itself was read live while it was written (December 2026).

SEPTA and its logo are trademarks of the Southeastern Pennsylvania Transportation Authority (SEPTA). This integration is unofficial and is not affiliated with, endorsed or sponsored by SEPTA.

## Get started

1. **Find what to watch.**
   - A Regional Rail station is typed by its name, as SEPTA writes it:
     "Suburban Station", "Jefferson Station", "30th Street Station",
     "Ardmore"... Both directions are shown.
   - A bus or trolley stop is typed by its id (digits, e.g. 359): it is on the
     sign of the stop and in the stop lists of septa.org. A stop serves one
     direction.
2. **Install the integration**, type the stations and stops in its
   configuration, and save. Open the **Discover** tab and press **Add** on
   each one. A stop's name becomes the SEPTA name ("Market St & 6th St (bus,
   trolley)") after the first read, unless you typed one.

**One device per station or stop.** A device belongs to a slot and its
station or stop: if you type another one in a slot, the integration offers a
new device; the old one is no longer updated and keeps its last values (the
configuration page lists it under "Not updated any more": delete it in
Gladys). Changing the line or route filter keeps the device.

## What each device shows

| Feature                     | Type    | Content                                                                                     |
| --------------------------- | ------- | ------------------------------------------------------------------------------------------- |
| Next departure              | text    | "Paoli/Thorndale → Malvern in 6 min (15:57, 3 min late, track 3)", "due" when it is leaving |
| Following departure         | text    | the same for the next one                                                                   |
| Departures (30 min)         | counter | for scenes, e.g. "more than 0"                                                              |
| Departures                  | text    | "15:50 · Paoli/Thorndale → Malvern 6, 11 min · 17 → 20th-Johnston 7 min"                    |
| Alerts, detours, advisories | counter | the notices of the lines of the station (or of the routes of the stop)                      |
| Alert                       | text    | the first notice (alerts, then suspensions, detours, advisories) and how many more          |

The times are Philadelphia times. Every read publishes every value: a
departure that is gone becomes "No following departure (read 15:51)", not a
number left behind. A failed or unreadable read publishes **nothing** (no 0):
the configuration page says why and since when.

**Trains** come from the real-time departures of the station: SEPTA gives the
scheduled time and the delay ("On Time", "3 min"), the departure shown is the
scheduled time plus the delay. A canceled train is left out; another status
(for example "Suspended") is shown as SEPTA writes it, its delay unknown.

**Buses and trolleys** come from the timetable of the stop. A trip whose
vehicle is already on the road gets its delay from the vehicle positions of
its route ("2 min late", "1 min early"); the other trips show their
scheduled time, marked "timetable". A position older than 10 minutes, or the
"998"/"999" delay SEPTA sends when it does not know, gives no delay.

**Alerts**: the notices of the Regional Rail lines whose trains the station
showed (or of the lines of your filter), and of the bus or trolley routes of
the stop's timetable (or of your filter). The first read of a station or
stop only learns them, and so does the first read of a line or route met
later (a train of another line, a route new in the timetable): an alert in
force for days is never announced as new.

## Settings

- **Language of the texts**: English or French (SEPTA texts stay in English).
- **Read interval**: 60 s by default, 60 to 900 s. The real-time data of
  SEPTA moves about once a minute: the integration does not read faster.
- **Lines (stations)**: only these Regional Rail lines, comma separated, as
  SEPTA names them ("Paoli/Thorndale, Media/Wawa"). Empty: every line.
- **Routes (stops)**: only these routes, comma separated ("17, 33").

## Pace and courtesy

SEPTA publishes no quota for its open API; the integration stays modest:

- one request at a time, 2 s apart at least, with its own User-Agent
  (`gladys-philadelphia-transit/<version>`);
- per read: one request per station; one per bus or trolley route with a
  trip due within the hour (6 routes at most); the timetable of a stop is
  kept and read again after 15 minutes, or sooner when fewer than two of its
  trips are still ahead; the alerts of every line in one request every 5
  minutes;
- a restart, a reconnection, a configuration saved unchanged or Discovery do
  not read sooner than the interval (the time of the last read is kept in
  /data); the **Show the last read** button does not read at all;
- an answer "429 Too Many Requests", a server error or another unexpected
  answer pauses that kind of request (1 or 2 minutes, doubled each time, up to
  6 hours, longer when SEPTA asks with `Retry-After`), kept across a restart;
- a station, stop or route is never asked again sooner than the interval,
  even when slow answers delayed the previous read;
- timeouts or network errors in a row hold that kind of request back (2
  minutes, doubled each time, up to 30 minutes); any answer ends it;
- when more than 6 routes are due, their delays are read in turn;
- a station or stop SEPTA does not know is asked again after 30 minutes only;
  the others are read as usual;
- an answer whose time differs by more than 5 minutes from the clock of the
  machine is not used (set the clock of the machine).

## Scenes

The trigger **New alert at a station or stop** fires when an alert, a
suspension, a detour or an advisory of a watched line appears for the first
time (10 at most per read). Its variables: the text, the line or route, the
kind and an id. A notice is identified by its text: a notice whose text
changes is a new one. The notices already seen are kept in /data for 7 days
(500 at most per station or stop). The trigger fires only once /data holds
the notice: when /data cannot be written, it waits for the next read of the
alerts, so a restart never fires it twice. When /data cannot be read at all,
the integration runs from memory and the trigger fires from memory.

The counters suit the classic triggers too: "Departures (30 min)" equal to 0,
"Alerts, detours, advisories" above 0.

## What is not done

No trip planner, no vehicle map, no elevator outages, no Regional Rail
timetable beyond the real-time departures, no subway departures (the
departures endpoint of the API covers the Regional Rail only).

## Data and license

The data comes from the SEPTA open API (`www3.septa.org/api`), published
without key or account. SEPTA's developer page states no specific terms for
this API; its written agreement covers the GTFS data (free, as is, revocable,
no use of the SEPTA marks), and this integration follows the same rules out of
caution. SEPTA may change or stop this API at any time.
