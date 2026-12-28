// Finta Google Health API: risponde con lo stesso formato di quella vera, con dati inventati.
import { addDays } from './health.js';

/** Numero pseudo-casuale 0..1 stabile per la stessa chiave. */
function rnd(key) {
  let h = 2166136261;
  for (const c of String(key)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const between = (key, lo, hi) => lo + rnd(key) * (hi - lo);
const pad = n => String(n).padStart(2, '0');
const localIso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateObj = iso => { const [year, month, day] = iso.split('-').map(Number); return { year, month, day }; };
const fromObj = o => `${o.year}-${pad(o.month)}-${pad(o.day)}`;
const offset = d => `${-d.getTimezoneOffset() * 60}s`;
const interval = (start, end) => ({
  startTime: start.toISOString(), startUtcOffset: offset(start), endTime: end.toISOString(), endUtcOffset: offset(end),
});
const at = (iso, minute) => new Date(new Date(`${iso}T00:00:00`).getTime() + minute * 60_000);

const HOURLY = [0, 0, 0, 0, 0, 0, 1, 5, 8, 4, 3, 4, 7, 5, 3, 3, 4, 7, 12, 9, 5, 3, 1, 0];
const progress = iso => {
  const now = new Date();
  if (iso !== localIso(now)) return iso < localIso(now) ? 1 : 0;
  const h = now.getHours() + now.getMinutes() / 60;
  const done = HOURLY.reduce((a, w, i) => a + w * Math.min(1, Math.max(0, h - i)), 0);
  return done / HOURLY.reduce((a, b) => a + b);
};
const total = (d, key, lo, hi) => between(d + key, lo, hi) * progress(d);
const int = n => String(Math.round(n));

const rollups = {
  'steps': d => ({ countSum: int(total(d, 'st', 5200, 13800)) }),
  'total-calories': d => ({ kcalSum: total(d, 'st', 1980, 2850) }),
};
function sleep(d) {
  const start = at(addDays(d, -1), between(`${d}bed`, 1380, 1455));
  const cycles = rnd(`${d}cy`) < 0.6 ? 5 : 4;
  let t = start.getTime();
  const stages = [];
  const push = (type, min) => {
    if (min < 1) return;
    const m = Math.round(min);
    stages.push({ type, ...interval(new Date(t), new Date(t + m * 60_000)) });
    t += m * 60_000;
  };
  push('AWAKE', between(`${d}a0`, 4, 18));
  for (let c = 0; c < cycles; c++) {
    const k = (n, lo, hi) => between(`${d}${c}${n}`, lo, hi);
    push('LIGHT', k('l', 18, 34));
    push('DEEP', k('d', 26, 38) * (1 - c / cycles));
    push('LIGHT', k('m', 14, 26));
    push('REM', k('r', 8, 14) + c * 5);
    push('AWAKE', k('w', -2, 8));
  }
  const sum = type => stages.filter(s => s.type === type).reduce((a, s) => a + (Date.parse(s.endTime) - Date.parse(s.startTime)) / 60_000, 0);
  const asleep = sum('LIGHT') + sum('DEEP') + sum('REM');
  return {
    interval: interval(start, new Date(t)), type: 'STAGES', stages, metadata: { mainSleep: true, processed: true, stagesStatus: 'SUCCEEDED' },
    summary: {
      stagesSummary: ['AWAKE', 'LIGHT', 'DEEP', 'REM'].map(type => ({ type, minutes: int(sum(type)), count: String(stages.filter(s => s.type === type).length) })),
      minutesInSleepPeriod: int((t - start) / 60_000), minutesAsleep: int(asleep), minutesAwake: int(sum('AWAKE')),
      minutesToFallAsleep: int((Date.parse(stages[0].endTime) - start) / 60_000), minutesAfterWakeUp: '0',
    },
  };
}

function exercise(d) {
  if (rnd(`${d}ex`) > 0.55) return null;
  const [exerciseType, displayName, speed] = [['RUNNING', 'Corsa', 10.4], ['WALKING', 'Camminata', 5.3], ['BIKING', 'Bici', 21], ['STRENGTH_TRAINING', 'Allenamento forza', 0]][Math.floor(rnd(`${d}ty`) * 4)];
  const start = at(d, 60 * 18 + between(`${d}t0`, -40, 60));
  const min = between(`${d}du`, 28, 62);
  const end = new Date(start.getTime() + min * 60_000);
  if (end > new Date()) return null;
  const secs = f => `${Math.round(min * 60 * f)}s`;
  return {
    interval: interval(start, end), exerciseType, displayName, activeDuration: secs(1),
    metricsSummary: {
      caloriesKcal: min * 8.6, averageHeartRateBeatsPerMinute: int(between(`${d}hr`, 112, 152)), activeZoneMinutes: int(min * 0.8),
      ...(speed && { distanceMillimeters: speed * min / 60 * 1e6 }), ...(speed && speed < 12 && { steps: int(min * 140) }),
      heartRateZoneDurations: { lightTime: secs(0.2), moderateTime: secs(0.4), vigorousTime: secs(0.32), peakTime: secs(0.08) },
    },
  };
}

function mindful(d) {
  if (rnd(`${d}mi`) > 0.85) return null;
  const start = at(d, between(`${d}m0`, 13 * 60, 15 * 60));
  const end = new Date(start.getTime() + Math.round(between(`${d}m1`, 5, 20)) * 60_000);
  return end > new Date() ? null : { interval: interval(start, end) };
}

function hourSteps(t) {
  if (t > new Date()) return null;
  const d = localIso(t);
  const elapsed = Math.min(1, (Date.now() - t) / 3.6e6);
  return { countSum: int(HOURLY[t.getHours()] / HOURLY.reduce((a, b) => a + b) * between(`${d}st`, 5200, 13800) * elapsed) };
}

const range = (from, to) => { const r = []; for (let d = from; d < to; d = addDays(d, 1)) r.push(d); return r; };
const camel = type => type.replace(/-(\w)/g, (_, c) => c.toUpperCase());

async function request(method, path, { query, body } = {}) {
  if (path.endsWith('/pairedDevices')) {
    return { pairedDevices: [{ name: 'users/me/pairedDevices/demo', deviceType: 'TRACKER', deviceVersion: 'Dispositivo demo', batteryLevel: 86, lastSyncTime: new Date(Date.now() - 6 * 60_000).toISOString() }] };
  }
  const [, type, op] = path.match(/dataTypes\/([\w-]+)\/dataPoints(?::(\w+))?$/);
  const field = camel(type);
  const today = localIso(new Date());

  if (op === 'dailyRollUp') {
    const make = rollups[type];
    const rollupDataPoints = !make ? [] : range(fromObj(body.range.start.date), fromObj(body.range.end.date)).filter(d => d <= today)
      .map(d => ({ civilStartTime: { date: dateObj(d) }, civilEndTime: { date: dateObj(addDays(d, 1)) }, [field]: make(d) })).filter(p => p[field]);
    return { rollupDataPoints };
  }
  if (op === 'rollUp') {
    const size = parseFloat(body.windowSize);
    const rollupDataPoints = [];
    for (let t = Date.parse(body.range.startTime); t < Date.parse(body.range.endTime); t += size * 1000) {
      const value = type === 'steps' && hourSteps(new Date(t));
      if (value) rollupDataPoints.push({ startTime: new Date(t).toISOString(), endTime: new Date(t + size * 1000).toISOString(), [field]: value });
    }
    return { rollupDataPoints };
  }
  const [from, to] = query.filter.match(/\d{4}-\d\d-\d\d/g);
  const make = { 'sleep': sleep, 'exercise': exercise, 'mindfulness-session': mindful }[type];
  const all = !make ? [] : range(from, to).filter(d => d <= today).reverse()
    .map(d => ({ dataPointName: `users/me/dataTypes/${type}/dataPoints/${d}`, [field]: make(d) })).filter(p => p[field]);
  const skip = Number(query.pageToken ?? 0);
  const size = query.pageSize ?? 1440;
  return { dataPoints: all.slice(skip, skip + size), nextPageToken: skip + size < all.length ? String(skip + size) : '' };
}

export const demo = { request };
