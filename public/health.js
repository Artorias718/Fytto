// Trasforma le risposte della Google Health API nel modello usato dalla dashboard.
// Le integrazioni future dovranno solo produrre (o arricchire) questa stessa forma.

const DAY = 86_400_000;
export const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const civil = iso => { const [year, month, day] = iso.split('-').map(Number); return { date: { year, month, day } }; };
const isoDate = d => `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
const num = v => (v == null || Number.isNaN(Number(v)) ? null : Number(v));
const scaled = (v, k) => (num(v) == null ? null : num(v) / k);
const seconds = d => (d == null ? null : parseFloat(d)); // "123.5s" -> 123.5
const minutes = d => (d == null ? null : seconds(d) / 60);
/** Orario di parete ("2026-01-31T23:10:00") a partire da istante + offset del dispositivo. */
const wall = (time, offset) => new Date(Date.parse(time) + (seconds(offset) ?? 0) * 1000).toISOString().slice(0, 19);

const LIMIT_14 = new Set(['total-calories']);
const BETA = new Set(['mindfulness-session']);
const camel = type => type.replace(/-(\w)/g, (_, c) => c.toUpperCase());
const snake = type => type.replaceAll('-', '_');
const pointsPath = type => `${BETA.has(type) ? 'v4beta' : 'v4'}/users/me/dataTypes/${type}/dataPoints`;

/** Aggregati giornalieri: Map "YYYY-MM-DD" -> valore. `end` è escluso. */
async function dailyRollup(api, type, start, end, pick) {
  const step = LIMIT_14.has(type) ? 14 : 90;
  const jobs = [];
  for (let from = start; from < end; from = addDays(from, step)) {
    const next = addDays(from, step);
    jobs.push(api.request('POST', `${pointsPath(type)}:dailyRollUp`, {
      body: { range: { start: civil(from), end: civil(next < end ? next : end) }, windowSizeDays: 1, pageSize: step },
    }));
  }
  const out = new Map();
  for (const { rollupDataPoints = [] } of await Promise.all(jobs)) {
    for (const p of rollupDataPoints) {
      const value = p[camel(type)];
      if (value && p.civilStartTime?.date) out.set(isoDate(p.civilStartTime.date), pick(value));
    }
  }
  return out;
}

/** Tutti i punti riconciliati fra le sorgenti, seguendo la paginazione. */
async function reconcile(api, type, timeField, start, end, pageSize) {
  const field = `${snake(type)}.${timeField}`;
  const query = { filter: `${field} >= "${start}" AND ${field} < "${end}"`, pageSize };
  const out = [];
  do {
    const page = await api.request('GET', `${pointsPath(type)}:reconcile`, { query });
    for (const p of page.dataPoints ?? []) if (p[camel(type)]) out.push({ ...p[camel(type)], id: p.dataPointName });
    query.pageToken = page.nextPageToken;
  } while (query.pageToken);
  return out;
}

const clocks = new Map();
/** Orario di parete di un istante nel fuso indicato, come millisecondi "UTC" confrontabili. */
function wallClock(ms, timeZone) {
  if (!clocks.has(timeZone)) {
    clocks.set(timeZone, new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
  }
  const p = Object.fromEntries(clocks.get(timeZone).formatToParts(ms).map(x => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}
/** Istante in cui comincia il giorno nel fuso indicato, anche a cavallo dell'ora legale. */
export function startOfDay(date, timeZone) {
  const wanted = Date.parse(`${date}T00:00:00Z`);
  let t = wanted;
  for (let i = 0; i < 2; i++) t += wanted - wallClock(t, timeZone);
  return t;
}

/** Passi per ora nella giornata, nel fuso di chi guarda. */
async function hourlySteps(api, date, timeZone) {
  const body = {
    range: { startTime: new Date(startOfDay(date, timeZone)).toISOString(), endTime: new Date(startOfDay(addDays(date, 1), timeZone)).toISOString() },
    windowSize: '3600s', pageSize: 1440,
  };
  const { rollupDataPoints = [] } = await api.request('POST', `${pointsPath('steps')}:rollUp`, { body });
  const hours = Array(24).fill(null);
  for (const p of rollupDataPoints) {
    const hour = new Date(wallClock(Date.parse(p.startTime), timeZone)).getUTCHours();
    if (p.steps) hours[hour] = (hours[hour] ?? 0) + (num(p.steps.countSum) ?? 0);
  }
  return hours;
}

function sleepSession(s) {
  const { interval: i, summary = {}, metadata = {} } = s;
  const start = wall(i.startTime, i.startUtcOffset);
  const end = wall(i.endTime, i.endUtcOffset);
  const inBed = num(summary.minutesInSleepPeriod) ?? (Date.parse(i.endTime) - Date.parse(i.startTime)) / 60_000;
  return {
    id: s.id,
    date: end.slice(0, 10),
    start,
    end,
    nap: Boolean(metadata.nap),
    main: Boolean(metadata.mainSleep),
    inBed,
    asleep: num(summary.minutesAsleep),
    awake: num(summary.minutesAwake),
    toFallAsleep: num(summary.minutesToFallAsleep),
    stages: Object.fromEntries((summary.stagesSummary ?? []).map(x => [x.type, num(x.minutes)])),
    segments: (s.stages ?? []).map(x => ({
      type: x.type, start: wall(x.startTime, x.startUtcOffset), end: wall(x.endTime, x.endUtcOffset),
    })).sort((a, b) => (a.start < b.start ? -1 : 1)),
  };
}

function exerciseSession(e) {
  const m = e.metricsSummary ?? {};
  const z = m.heartRateZoneDurations;
  const i = e.interval;
  return {
    id: e.id,
    start: wall(i.startTime, i.startUtcOffset),
    type: e.exerciseType,
    name: e.displayName || null,
    minutes: minutes(e.activeDuration) ?? (Date.parse(i.endTime) - Date.parse(i.startTime)) / 60_000,
    km: scaled(m.distanceMillimeters, 1e6),
    kcal: num(m.caloriesKcal),
    steps: num(m.steps),
    heartRate: num(m.averageHeartRateBeatsPerMinute),
    zoneMinutes: num(m.activeZoneMinutes),
    elevation: scaled(m.elevationGainMillimeters, 1000),
    zones: z && {
      light: minutes(z.lightTime) ?? 0, moderate: minutes(z.moderateTime) ?? 0,
      vigorous: minutes(z.vigorousTime) ?? 0, peak: minutes(z.peakTime) ?? 0,
    },
  };
}

function mindfulSession(m) {
  const { startTime, startUtcOffset, endTime } = m.interval;
  const end = Date.parse(endTime);
  // Una pausa senza fine significa che la sessione è terminata mentre era in pausa.
  const paused = (m.pauseIntervals ?? []).reduce((a, p) => a + (p.endTime ? Date.parse(p.endTime) : end) - Date.parse(p.startTime), 0);
  return { id: m.id, start: wall(startTime, startUtcOffset), minutes: Math.max(0, end - Date.parse(startTime) - paused) / 60_000 };
}

const ROLLUPS = {
  steps: ['steps', v => num(v.countSum)],
  calories: ['total-calories', v => num(v.kcalSum)],
};

export async function getDashboard(api, date, days, timeZone) {
  const end = addDays(date, 1);
  const start = addDays(end, -days);
  const dates = Array.from({ length: days }, (_, i) => addDays(start, i));
  const out = { date, days, dates, series: {}, sleep: [], exercises: [], mindfulness: [], hourlySteps: [], devices: [], errors: {} };

  const jobs = [];
  const add = (key, promise, use) => jobs.push(promise.then(use, e => {
    if (e.reason === 'RECONNECT' || e.reason === 'ACCOUNT_NOT_LINKED') throw e;
    out.errors[key] = e.message;
  }));
  for (const [key, [type, pick]] of Object.entries(ROLLUPS)) {
    add(key, dailyRollup(api, type, start, end, pick), m => { out.series[key] = dates.map(d => m.get(d) ?? null); });
  }
  add('sleep', reconcile(api, 'sleep', 'interval.civil_end_time', start, end, 25), rows => {
    out.sleep = rows.map(sleepSession).sort((a, b) => (a.end < b.end ? -1 : 1));
  });
  add('exercises', reconcile(api, 'exercise', 'interval.civil_start_time', start, end, 25), rows => {
    out.exercises = rows.map(exerciseSession).sort((a, b) => (a.start < b.start ? 1 : -1));
  });
  add('mindfulness', reconcile(api, 'mindfulness-session', 'interval.civil_start_time', start, end, 1000), rows => {
    out.mindfulness = rows.map(mindfulSession).sort((a, b) => (a.start < b.start ? 1 : -1));
    out.series.mindfulness = dates.map(d => out.mindfulness.filter(m => m.start.startsWith(d)).reduce((a, m) => a + m.minutes, 0));
  });
  add('hourlySteps', hourlySteps(api, date, timeZone), r => { out.hourlySteps = r; });
  add('devices', api.request('GET', 'v4/users/me/pairedDevices'), r => {
    out.devices = (r.pairedDevices ?? []).map(d => ({ name: d.deviceVersion, type: d.deviceType, battery: d.batteryLevel ?? null, lastSync: d.lastSyncTime ?? null }));
  });
  await Promise.all(jobs);
  return out;
}
