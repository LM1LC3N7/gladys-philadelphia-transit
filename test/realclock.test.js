// -----------------------------------------------------------------------------
// The app on the REAL moving clock (performance.now, Date.now, setTimeout)
// sped up 20 times, against a real local HTTP server playing SEPTA: the
// rounds really start at the interval (measured on the method that decides),
// two requests are 2 s apart, the timers stay bounded. Cleanup in `t.after`:
// a failing test never leaves a process running.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { TransitApp } from '../src/app.js';
import { REQUEST_GAP } from '../src/constants.js';
import { createMemoryStore } from '../src/store.js';
import { measurePeriod, realClock, spyOn } from './kit/clock.mjs';
import {
  HOME,
  arrivalsDoc,
  bus17,
  paoli,
  scheduleDoc,
  train,
  trip,
  vehicle,
} from './helpers/setup.js';

const SPEED = 20;
const REFRESH = 60;

test('real clock x20: one round per interval, requests 2 s apart, bounded timers', async (t) => {
  const clock = realClock({ speed: SPEED });
  const requests = [];
  const sent = [];
  const server = createServer((req, res) => {
    requests.push({ url: req.url, headers: req.headers });
    // The server answers with the simulated time, as SEPTA with the real one.
    const now = clock.now();
    let body;
    if (req.url.startsWith('/arrivals')) body = arrivalsDoc(now, [train(now, 5)]);
    else if (req.url.startsWith('/schedule')) {
      body = scheduleDoc([trip(now, 7, { trip_id: '1' }), trip(now, 17, { trip_id: '2' })]);
    } else if (req.url.startsWith('/vehicles')) body = { bus: [vehicle(now, '1', 1)] };
    else body = [paoli('x'), bus17()];
    res.writeHead(200, {
      'content-type': 'application/json',
      date: new Date(now).toUTCString(),
    });
    res.end(JSON.stringify(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const config = { ...HOME, refresh_seconds: REFRESH };
  const gladys = createFakeGladys({ selector: 'pt', config });
  await gladys.connect();
  const quiet = () => {};
  const app = new TransitApp({
    gladys,
    logger: { info: quiet, warn: quiet, error: quiet, debug: quiet },
    now: clock.now,
    monotonic: clock.monotonic,
    timers: clock.timers,
    store: createMemoryStore(),
    urls: {
      arrivals: `${base}/arrivals`,
      schedule: `${base}/schedule`,
      vehicles: `${base}/vehicles`,
      alerts: `${base}/alerts`,
    },
    fetchImpl: (url, init) => {
      sent.push(clock.monotonic());
      return fetch(url, {
        ...init,
        signal: AbortSignal.any([init.signal, AbortSignal.timeout(5000)]),
      });
    },
  });
  const spy = spyOn(app, 'round', clock);
  t.after(async () => {
    await app.stop();
    clock.close();
    spy.restore();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  await app.start(config);
  const gaps = await measurePeriod(spy, { count: 3, period: REFRESH * 1000 });
  assert.equal(gaps.length, 2);
  // Round 1: station, timetable, vehicles, alerts; round 2: station, vehicles.
  assert.ok(requests.length >= 6, `${requests.length} requests`);
  assert.equal(requests.filter((r) => r.url.startsWith('/schedule')).length, 1, 'timetable kept');
  for (let i = 1; i < sent.length; i += 1) {
    const gap = sent[i] - sent[i - 1];
    assert.ok(gap >= 0.9 * REQUEST_GAP, `gap ${Math.round(gap)} ms`);
  }
  assert.match(requests[0].headers['user-agent'], /^gladys-philadelphia-transit\//);
  assert.ok(requests.some((r) => r.url.includes('station=Suburban+Station')));
  assert.ok(clock.timersSet < 80, `${clock.timersSet} timers`);
  assert.equal(gladys.fake.connectionStatus.connected, true);
});
