// -----------------------------------------------------------------------------
// Every text the integration writes, in English and French: the device names
// and summaries (in the language of the configuration), the status and the
// test button (both languages, Gladys picks). Times are shown in Philadelphia
// time; SEPTA texts (stations, destinations, alerts) stay in English, the
// only language of the API.
// -----------------------------------------------------------------------------

import { TIME_ZONE } from './constants.js';

const TEXTS = {
  en: {
    noDeparture: 'No departure',
    nextIn: ({ label, minutes }) => `next: ${label} in ${minutes} min`,
    noAlert: 'No alert',
    noNext: ({ clock }) => `No departure (read ${clock})`,
    noSecond: ({ clock }) => `No following departure (read ${clock})`,
    departsIn: ({ label, minutes, clock }) => `${label} in ${minutes} min (${clock})`,
    due: ({ label, clock }) => `${label} due (${clock})`,
    onTime: 'on time',
    late: ({ minutes }) => `${minutes} min late`,
    early: ({ minutes }) => `${minutes} min early`,
    timetable: 'timetable',
    track: ({ track }) => `track ${track}`,
    moreAlerts: ({ count }) => (count === 1 ? '1 more notice' : `${count} more notices`),
    kind_alert: 'alert.',
    kind_suspended: 'service suspended.',
    kind_detour: 'detour.',
    kind_advisory: 'advisory.',
    railNamed: ({ name }) => `${name} (Regional Rail)`,
    busDefault: ({ id }) => `Philadelphia stop ${id}`,
    busNamed: ({ name }) => `${name} (bus, trolley)`,
    nextFeature: 'Next departure',
    secondFeature: 'Following departure',
    departuresFeature: 'Departures (30 min)',
    summaryFeature: 'Departures',
    alertsFeature: 'Alerts, detours, advisories',
    alertTextFeature: 'Alert',
  },
  fr: {
    noDeparture: 'Aucun départ',
    nextIn: ({ label, minutes }) => `prochain : ${label} dans ${minutes} min`,
    noAlert: 'Aucune alerte',
    noNext: ({ clock }) => `Aucun départ (lu à ${clock})`,
    noSecond: ({ clock }) => `Aucun départ suivant (lu à ${clock})`,
    departsIn: ({ label, minutes, clock }) => `${label} dans ${minutes} min (${clock})`,
    due: ({ label, clock }) => `${label} au départ (${clock})`,
    onTime: "à l'heure",
    late: ({ minutes }) => `${minutes} min de retard`,
    early: ({ minutes }) => `${minutes} min d'avance`,
    timetable: 'horaire théorique',
    track: ({ track }) => `voie ${track}`,
    moreAlerts: ({ count }) => (count === 1 ? '1 autre avis' : `${count} autres avis`),
    kind_alert: 'alerte.',
    kind_suspended: 'service suspendu.',
    kind_detour: 'déviation.',
    kind_advisory: 'avis.',
    railNamed: ({ name }) => `${name} (Regional Rail)`,
    busDefault: ({ id }) => `Arrêt de Philadelphie ${id}`,
    busNamed: ({ name }) => `${name} (bus, tram)`,
    nextFeature: 'Prochain départ',
    secondFeature: 'Départ suivant',
    departuresFeature: 'Départs (30 min)',
    summaryFeature: 'Départs',
    alertsFeature: 'Alertes, déviations, avis',
    alertTextFeature: 'Alerte',
  },
};

export function t(language, key, params = {}) {
  const text = (TEXTS[language] ?? TEXTS.en)[key];
  return typeof text === 'function' ? text(params) : text;
}

function parts(ms) {
  return Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: TIME_ZONE,
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(ms))
      .map((p) => [p.type, p.value]),
  );
}

/** The hour and minute in Philadelphia time, `"15:47"` (summaries). */
export function formatClock(ms) {
  if (!Number.isFinite(ms)) return '?';
  const p = parts(ms);
  return `${p.hour}:${p.minute}`;
}

const MONTHS = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  fr: [
    'janv.',
    'févr.',
    'mars',
    'avr.',
    'mai',
    'juin',
    'juil.',
    'août',
    'sept.',
    'oct.',
    'nov.',
    'déc.',
  ],
};

/** A time in Philadelphia time: "Dec 4, 15:47 ET" / "4 déc., 15 h 47 (heure de Philadelphie)". */
export function formatTime(ms, language) {
  if (!Number.isFinite(ms)) return '?';
  const p = parts(ms);
  const month = Number(p.month);
  if (language === 'fr') {
    return `${Number(p.day)} ${MONTHS.fr[month - 1]}, ${p.hour} h ${p.minute} (heure de Philadelphie)`;
  }
  return `${MONTHS.en[month - 1]} ${Number(p.day)}, ${p.hour}:${p.minute} ET`;
}

const ERRORS = {
  station_invalid: {
    en: "is not a Regional Rail station name (letters, digits, spaces, . ' & / ( ) -, e.g. Suburban Station)",
    fr: "n'est pas un nom de gare du Regional Rail (lettres, chiffres, espaces, . ' & / ( ) -, ex. Suburban Station)",
  },
  stop_invalid: {
    en: 'is not a bus or trolley stop id (digits only, e.g. 359)',
    fr: "n'est pas un identifiant d'arrêt de bus ou de tram (chiffres seulement, ex. 359)",
  },
  routes_invalid: {
    en: 'holds an invalid route (letters and digits only, comma separated, e.g. 17, T1)',
    fr: 'contient une ligne invalide (lettres et chiffres seulement, séparées par des virgules, ex. 17, T1)',
  },
  lines_invalid: {
    en: 'holds an invalid line name (comma separated, e.g. Paoli/Thorndale, Media/Wawa)',
    fr: 'contient un nom de ligne invalide (séparés par des virgules, ex. Paoli/Thorndale, Media/Wawa)',
  },
  routes_too_many: { en: 'names more than 8 lines', fr: 'nomme plus de 8 lignes' },
  name_invalid: {
    en: 'is invalid (60 characters at most, no control character)',
    fr: 'est invalide (60 caractères au plus, sans caractère de contrôle)',
  },
  refresh: {
    en: 'must be a whole number of seconds between 60 and 900 (60 used)',
    fr: 'doit être un nombre entier de secondes entre 60 et 900 (60 utilisé)',
  },
};

/** "Field rail1_station is ..." in both languages. */
export function configErrors(errors) {
  const line = (lang) =>
    errors
      .map(
        (e) =>
          `${lang === 'fr' ? 'Le champ' : 'Field'} ${e.field} ${ERRORS[e.code]?.[lang] ?? e.code}`,
      )
      .join('; ');
  return { en: line('en'), fr: line('fr') };
}

const FAILURES = {
  network: { en: 'SEPTA could not be reached', fr: 'SEPTA injoignable' },
  timeout: { en: 'SEPTA did not answer in time', fr: "SEPTA n'a pas répondu à temps" },
  rate: { en: 'SEPTA asked to slow down (429)', fr: 'SEPTA demande de ralentir (429)' },
  server: { en: 'SEPTA server error', fr: 'erreur du serveur de SEPTA' },
  http: { en: 'unexpected answer from SEPTA', fr: 'réponse inattendue de SEPTA' },
  format: { en: 'SEPTA answer not readable', fr: 'réponse de SEPTA illisible' },
  too_big: { en: 'SEPTA answer too large', fr: 'réponse de SEPTA trop grande' },
  unreadable: {
    en: 'SEPTA sends items that cannot be read (its format may have changed), nothing published',
    fr: 'SEPTA envoie des éléments illisibles (son format a peut-être changé), rien publié',
  },
  no_date: {
    en: 'the SEPTA answer carries no usable time, nothing published',
    fr: "la réponse de SEPTA n'a pas d'heure utilisable, rien publié",
  },
  clock: {
    en: 'the time of the SEPTA answer differs from the clock of this machine (set the clock of the machine, or a cache serves an old answer): nothing published',
    fr: "l'heure de la réponse de SEPTA diffère de l'horloge de cette machine (réglez l'horloge de la machine, ou un cache sert une vieille réponse) : rien publié",
  },
  stop_missing: {
    en: 'SEPTA does not know this station or stop: check it (asked again in 30 min)',
    fr: 'SEPTA ne connaît pas cette gare ou cet arrêt : vérifiez-le (redemandé dans 30 min)',
  },
  waiting: {
    en: 'waiting for a first departures read that names the lines',
    fr: 'en attente d’une première lecture des départs qui nomme les lignes',
  },
  paused: { en: 'not read (pause)', fr: 'non lu (pause)' },
};

export function failure(kind, status, lang) {
  const text = FAILURES[kind]?.[lang] ?? FAILURES.http[lang];
  const full = status && ['http', 'server'].includes(kind) ? `${text} (HTTP ${status})` : text;
  return full.charAt(0).toUpperCase() + full.slice(1);
}

/** The bilingual messages of the status and the test button. */
export const M = {
  starting: {
    en: 'Starting: the first read of SEPTA comes shortly.',
    fr: 'Démarrage : la première lecture de SEPTA arrive sous peu.',
  },
  configRetry: ({ seconds }) => ({
    en: `The configuration could not be read from Gladys; next try in ${seconds} s.`,
    fr: `La configuration n'a pas pu être lue dans Gladys ; nouvel essai dans ${seconds} s.`,
  }),
  noWatch: {
    en: 'No valid station or stop: fill in a Regional Rail station name (e.g. Suburban Station) or a bus or trolley stop id.',
    fr: 'Aucune gare ni aucun arrêt valide : renseignez un nom de gare du Regional Rail (ex. Suburban Station) ou un identifiant d’arrêt de bus ou de tram.',
  },
};

const SERVICE = {
  rail: { en: 'Regional Rail departures', fr: 'Départs du Regional Rail' },
  bus: { en: 'Bus and trolley timetables', fr: 'Horaires des bus et trams' },
  vehicles: { en: 'Bus and trolley delays', fr: 'Retards des bus et trams' },
  alerts: { en: 'Alerts', fr: 'Alertes' },
};
export const serviceName = (service, lang) => SERVICE[service][lang];

/** The device name: the name typed, else the SEPTA name, else its id. */
export function watchLabel(watch, language, name = null) {
  if (watch.name) return watch.name;
  if (watch.kind === 'rail') return t(language, 'railNamed', { name: watch.station });
  if (name) return t(language, 'busNamed', { name });
  return t(language, 'busDefault', { id: watch.id });
}
