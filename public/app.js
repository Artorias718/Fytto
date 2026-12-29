import { bars, h, hideTip, hypnogram, icon, line, ring } from './charts.js';
import { cleanRecord, cleanWorkout, FIELDS, REPS } from './measures.js';

// ---------- formati ----------
const nf = (v, d = 0) => v.toLocaleString('it-IT', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: 'always' });
const dur = min => { const m = Math.round(min); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
const pad = n => String(n).padStart(2, '0');
const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const shift = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);
const fmt = (iso, opt) => new Date(iso).toLocaleDateString('it-IT', { timeZone: 'UTC', ...opt });
const dayName = iso => (iso === localDate() ? 'Oggi' : iso === shift(localDate(), -1) ? 'Ieri' : fmt(iso, { weekday: 'short', day: 'numeric', month: 'short' }));
const sum = a => a.reduce((x, y) => x + y, 0);
const mean = a => (a.length ? sum(a) / a.length : null);
const clock = iso => iso.slice(11, 16);

// ---------- metriche ----------
const METRICS = {
  steps: { label: 'Passi', format: v => nf(v), color: 'var(--blue)' },
  calories: { label: 'Calorie bruciate', format: v => `${nf(v)} kcal`, color: 'var(--red)' },
  sleep: { label: 'Durata del sonno', format: v => dur(v * 60), color: 'var(--violet)', scale: 'ore' },
};
const ERROR_LABELS = { exercises: 'Attività sportive', hourlySteps: 'Passi per ora', devices: 'Dispositivi' };

const GOALS = { steps: ['Passi al giorno', 10000], calories: ['Calorie bruciate al giorno', 2500], sleep: ['Ore di sonno', 8] };
const goals = Object.fromEntries(Object.entries(GOALS).map(([k, [, v]]) => [k, v]));
try { Object.assign(goals, JSON.parse(localStorage.getItem('goals'))); } catch { /* obiettivi predefiniti */ }

const EXERCISES = {
  RUNNING: ['Corsa', 'directions_run'], TREADMILL: ['Tapis roulant', 'directions_run'], TRAIL_RUN: ['Trail running', 'directions_run'],
  WALKING: ['Camminata', 'directions_walk'], HIKING: ['Escursione', 'directions_walk'], BIKING: ['Bici', 'directions_bike'],
  OUTDOOR_BIKE: ['Bici all\'aperto', 'directions_bike'], STATIONARY_BIKE: ['Cyclette', 'directions_bike'], SPINNING: ['Spinning', 'directions_bike'],
  SWIMMING: ['Nuoto', 'pool'], SWIMMING_POOL: ['Nuoto in piscina', 'pool'], SWIMMING_OPEN_WATER: ['Nuoto in acque libere', 'pool'],
  STRENGTH_TRAINING: ['Allenamento forza', 'fitness_center'], WEIGHTS: ['Pesi', 'fitness_center'], WEIGHTLIFTING: ['Sollevamento pesi', 'fitness_center'],
  WORKOUT: ['Allenamento', 'exercise'], HIIT: ['HIIT', 'timer'], YOGA: ['Yoga', 'self_improvement'], PILATES: ['Pilates', 'self_improvement'], MEDITATE: ['Meditazione', 'self_improvement'],
};
const exerciseName = e => EXERCISES[e.type]?.[0] ?? e.name ?? e.type.toLowerCase().replaceAll('_', ' ');
const exerciseIcon = e => EXERCISES[e.type]?.[1] ?? 'exercise';

// ---------- stato ----------
const TABS = { oggi: ['Oggi', 'wb_twilight'], fitness: ['Fitness', 'directions_run'], sonno: ['Sonno', 'moon_stars'], misure: ['Misure', 'straighten'] };
const params = new URLSearchParams(location.search);
const demo = params.has('demo') || Boolean(globalThis.fyttoDemo);
const state = { tab: TABS[location.hash.slice(1)] ? location.hash.slice(1) : 'oggi', date: localDate(), days: 7, data: null, error: null, busy: false, status: null, measures: [], measuresError: null, workouts: [], workoutsError: null };
const app = document.getElementById('app');
const dialog = document.getElementById('detail');
let requestId = 0;

async function api(path, options) {
  let res;
  try { res = await fetch(path, options); } catch { throw Object.assign(new Error('Sei offline o il server non risponde.'), { reason: 'OFFLINE' }); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error ?? `Errore del server (${res.status}).`), { reason: body.reason });
  return body;
}

const recent = new Map(); // risposte degli ultimi minuti, solo in memoria: i dati sanitari non finiscono su disco
const FRESH = 5 * 60_000;
async function fetchDashboard(refresh) {
  const { date, days } = state;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (demo) {
    // La demo gira tutta nel browser, con dati inventati.
    const [source, health] = await Promise.all([import('./demo.js'), import('./health.js')]);
    return health.getDashboard(source.demo, date, days, timeZone);
  }
  const key = `${date}/${days}`;
  const hit = recent.get(key);
  if (hit && !refresh && Date.now() - hit.at < FRESH) return hit.data;
  const data = await api(`/api/dashboard?${new URLSearchParams({ date, days, tz: timeZone })}`);
  if (refresh || recent.size > 20) recent.clear();
  // Un risultato parziale non va conservato: al prossimo caricamento si riprova.
  if (!Object.keys(data.errors).length) recent.set(key, { data, at: Date.now() });
  return data;
}

async function load(refresh) {
  const id = ++requestId;
  state.busy = true;
  state.loadedAt = Date.now();
  if (state.tab !== 'misure') render(); // ridisegnare Misure farebbe perdere ciò che si sta scrivendo
  try {
    const data = await fetchDashboard(refresh);
    if (id !== requestId) return; // nel frattempo è stata chiesta un'altra data
    // Il sonno diventa una serie come le altre: una notte per ogni giorno del risveglio.
    data.nights = new Map();
    for (const n of data.sleep) {
      const best = data.nights.get(n.date);
      if (!n.nap && (!best || (n.main && !best.main) || (n.main === best.main && n.asleep > best.asleep))) data.nights.set(n.date, n);
    }
    if (!data.errors.sleep) {
      data.series.sleep = data.dates.map(d => (data.nights.get(d)?.asleep ?? null) && data.nights.get(d).asleep / 60);
    }
    Object.assign(state, { data, error: null });
  } catch (e) {
    if (id !== requestId) return;
    // Mai mostrare i dati di un altro giorno sotto la data scelta.
    Object.assign(state, { error: e, data: null });
  }
  state.busy = false;
  if (state.tab !== 'misure') render();
}

// ---------- misure manuali ----------
// Nella demo restano nel browser e partono da valori inventati; altrimenti le conserva il server.
const demoMeasures = {
  read() {
    try { const saved = JSON.parse(localStorage.getItem('demo-measures')); if (saved) return saved; } catch { /* archivio non disponibile */ }
    return Object.fromEntries([42, 35, 28, 21, 14, 7].map((ago, i) => {
      const date = shift(localDate(), -ago);
      return [date, { date, weight: 76.4 - i * 0.35, bodyFat: 20.1 - i * 0.25, ...(i % 2 === 0 && { navel: 88 - i * 0.5, waist: 82.5 - i * 0.4, arm: 34 + i * 0.15 }) }];
    }));
  },
  all: null,
  save() { try { localStorage.setItem('demo-measures', JSON.stringify(this.all)); } catch { /* valgono fino alla chiusura */ } },
};
async function loadMeasures() {
  if (demo) {
    demoMeasures.all ??= demoMeasures.read();
    state.measures = Object.values(demoMeasures.all).sort((a, b) => (a.date < b.date ? -1 : 1));
    return;
  }
  state.measures = await api('/api/measures');
}
/** Salva il record di un giorno; con record = null lo elimina. */
async function saveMeasure(date, record) {
  if (demo) {
    if (record) demoMeasures.all[date] = cleanRecord(date, record);
    else delete demoMeasures.all[date];
    demoMeasures.save();
  } else {
    await api(`/api/measures/${date}`, record ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(record) } : { method: 'DELETE' });
  }
  await loadMeasures();
}

// ---------- trazioni e dips ----------
const demoWorkouts = {
  read() {
    try { const saved = JSON.parse(localStorage.getItem('demo-workouts')); if (saved) return saved; } catch { /* archivio non disponibile */ }
    return [12, 9, 5, 3, 1].map((ago, i) => ({ id: crypto.randomUUID(), date: shift(localDate(), -ago), time: '18:30', pullups: 24 + i * 3, dips: 30 + i * 4 }));
  },
  all: null,
  save() { try { localStorage.setItem('demo-workouts', JSON.stringify(this.all)); } catch { /* valgono fino alla chiusura */ } },
};
async function loadWorkouts() {
  if (demo) state.workouts = [...(demoWorkouts.all ??= demoWorkouts.read())].sort((a, b) => (`${a.date}${a.time ?? ''}` < `${b.date}${b.time ?? ''}` ? -1 : 1));
  else state.workouts = await api('/api/workouts');
  state.workoutsError = null;
}
/** Salva una sessione; con record = null la elimina. */
async function saveWorkout(id, record) {
  if (demo) {
    demoWorkouts.all = demoWorkouts.all.filter(w => w.id !== id).concat(record ?? []);
    demoWorkouts.save();
  } else {
    await api(`/api/workouts/${id}`, record ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(record) } : { method: 'DELETE' });
  }
  await loadWorkouts();
}

// ---------- componenti ----------
const value = (str) => {
  const [, n, unit] = str.match(/^([+−-]?[\d.,]+)\s(\D+)$/) ?? [null, str, ''];
  return h('div', { class: 'val' }, n, unit && h('small', {}, unit));
};
const chip = (label, kind = '') => h('span', { class: `chip ${kind}` }, label);
const empty = msg => h('p', { class: 'empty' }, msg);
const sheet = (title, ...kids) => h('section', {}, title && h('h2', {}, title), kids);

function axisLabels(dates) {
  if (dates.length === 7) return dates.map(d => fmt(d, { weekday: 'narrow' }));
  const every = dates.length === 30 ? 7 : 21;
  return dates.map((d, i) => ((dates.length - 1 - i) % every === 0 && i > 1 ? fmt(d, { day: 'numeric', month: dates.length === 30 ? undefined : 'short' }) : ''));
}

function trend(key, big) {
  const m = METRICS[key];
  const { dates, series: all } = state.data;
  const goal = goals[key];
  return bars({
    values: all[key], labels: axisLabels(dates), color: m.color, label: `Andamento: ${m.label}`, goal, goalLabel: `Obiettivo ${m.format(goal)}`,
    highlight: dates.length - 1, axis: big, height: big ? 240 : 100,
    tips: all[key].map((v, i) => [v == null ? 'Nessun dato' : m.format(v), dayName(dates[i])]),
  });
}

function metricCard(key) {
  const m = METRICS[key];
  const values = state.data.series[key];
  if (!values) return null;
  const v = values.at(-1);
  return h('button', { class: 'card', onclick: () => openMetric(key) },
    h('div', { class: 't' }, m.label),
    value(v == null ? '–' : m.format(v)),
    h('div', { class: 'sub' }, [dayName(state.date), v >= goals[key] && 'Obiettivo raggiunto'].filter(Boolean).join(' · ')),
    trend(key));
}

function openDialog(title, ...kids) {
  dialog.replaceChildren(h('div', { class: 'top' }, h('h2', { id: 'detail-title' }, title), h('button', { class: 'icon', 'aria-label': 'Chiudi', onclick: () => dialog.close() }, icon('close'))), ...kids.flat().filter(Boolean));
  if (!dialog.open) dialog.showModal();
}
dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
dialog.addEventListener('close', () => { hideTip(); document.body.append(document.getElementById('tip')); });

const stats = rows => h('div', { class: 'stats' }, rows.filter(r => r && r[1] != null).map(([k, v]) => h('div', {}, h('b', {}, v), h('span', {}, k))));
const table = (head, rows) => h('div', { class: 'scroll', tabindex: 0 }, h('table', {}, h('thead', {}, h('tr', {}, head.map(c => h('th', { scope: 'col' }, c)))), h('tbody', {}, rows.map(r => h('tr', {}, r.map(c => h('td', {}, c)))))));

function openMetric(key) {
  const m = METRICS[key];
  const { dates, series: all } = state.data;
  if (!all[key]) return;
  const rows = dates.map((d, i) => [d, all[key][i]]).filter(([, v]) => v != null);
  // La giornata in corso è parziale: non entra nella media (la notte invece è già completa).
  const nums = rows.filter(([d]) => key === 'sleep' || d !== localDate()).map(([, v]) => v);
  openDialog(m.label,
    nums.length ? stats([['Media', m.format(mean(nums))], ['Minimo', m.format(Math.min(...nums))], ['Massimo', m.format(Math.max(...nums))]]) : empty('Nessun dato completo in questo periodo.'),
    trend(key, true),
    m.scale && h('p', { class: 'sub' }, `Asse in ${m.scale}`),
    table(['Giorno', m.label], rows.reverse().map(([d, v]) => [dayName(d), m.format(v)])));
}

function openExercise(e) {
  const zones = e.zones && [['Leggera', e.zones.light, 'var(--teal-1)'], ['Moderata', e.zones.moderate, 'var(--teal-2)'], ['Intensa', e.zones.vigorous, 'var(--teal-3)'], ['Picco', e.zones.peak, 'var(--awake)']];
  const longest = zones && Math.max(...zones.map(z => z[1]), 1);
  const pace = e.km && e.minutes / e.km;
  const running = pace && /RUN|WALK|TREADMILL|HIK/.test(e.type);
  openDialog(exerciseName(e),
    h('p', { class: 'sub' }, `${fmt(e.start.slice(0, 10), { weekday: 'long', day: 'numeric', month: 'long' })}, ${clock(e.start)}`),
    stats([['Durata', dur(e.minutes)], ['Distanza', e.km && `${nf(e.km, 2)} km`], running && ['Ritmo', `${Math.floor(Math.round(pace * 60) / 60)}'${pad(Math.round(pace * 60) % 60)}"/km`], pace && !running && ['Velocità', `${nf(60 / pace, 1)} km/h`],
      ['Battito medio', e.heartRate && `${nf(e.heartRate)} bpm`], ['Energia', e.kcal && `${nf(e.kcal)} kcal`], ['Minuti in zona', e.zoneMinutes && nf(e.zoneMinutes)], ['Passi', e.steps && nf(e.steps)], ['Dislivello', e.elevation && `${nf(e.elevation)} m`]]),
    zones && h('h3', {}, 'Tempo nelle zone cardiache'),
    zones && zones.map(([n, v, c]) => h('div', { style: 'margin-top:12px' }, `${n} · ${dur(v)}`, h('div', { class: 'meter', style: 'margin-top:4px' }, h('i', { style: `width:${v / longest * 100}%;background:${c}` })))));
}

const draft = { pullups: '', dips: '' }; // resta quando la scheda si ridisegna per i dati di Google
let draftId = null; // lo stesso per ogni tentativo: riprovare dopo un errore di rete non crea doppioni
let allWorkouts = false;

function workoutSheet() {
  if (state.workoutsError) return sheet('Trazioni e dips', empty(`Sessioni non disponibili: ${state.workoutsError}`));
  const day = state.date;
  const dates = Array.from({ length: state.days }, (_, i) => shift(day, i + 1 - state.days));
  // I due grafici sono stretti: su 90 giorni ci stanno solo tre date.
  const labels = state.days === 90 ? dates.map((d, i) => (i % 32 === 13 ? fmt(d, { day: 'numeric', month: 'short' }) : '')) : axisLabels(dates);
  const inPeriod = state.workouts.filter(w => w.date >= dates[0] && w.date <= day).reverse();
  const cards = Object.entries(REPS).map(([k, label]) => {
    const totals = dates.map(d => sum(inPeriod.filter(w => w.date === d).map(w => w[k] ?? 0)));
    return h('div', { class: 'card' }, h('div', { class: 't' }, label), value(nf(totals.at(-1))), h('div', { class: 'sub' }, dayName(day)),
      h('div', { class: 'sub' }, `${nf(sum(totals))} in ${state.days} giorni`),
      bars({ values: totals, labels, color: 'var(--teal)', label: `Andamento: ${label}`, height: 90, highlight: dates.length - 1, tips: totals.map((v, i) => [nf(v), dayName(dates[i])]) }));
  });
  const message = h('p', { class: 'sub', role: 'status', id: 'w-status' });
  const say = (text, bad) => { message.textContent = text; message.className = bad ? 'chip warn' : 'sub'; };
  const save = h('button', { class: 'btn' }, 'Aggiungi');
  const form = h('form', { class: 'reps', novalidate: true, onsubmit: async e => {
    e.preventDefault();
    let record;
    try {
      const now = new Date();
      const input = { date: day, time: day === localDate() ? `${pad(now.getHours())}:${pad(now.getMinutes())}` : undefined };
      for (const [k, label] of Object.entries(REPS)) {
        const raw = draft[k].trim();
        if (raw && !/^\d+$/.test(raw)) throw new Error(`${label}: scrivi un numero intero.`);
        if (raw) input[k] = Number(raw);
      }
      record = cleanWorkout(draftId ??= crypto.randomUUID(), input);
    } catch (err) { return say(err.message, true); }
    save.disabled = true;
    try {
      await saveWorkout(record.id, record);
      Object.assign(draft, { pullups: '', dips: '' });
      draftId = null;
      if (state.tab !== 'fitness') return;
      render();
      document.getElementById('w-status').textContent = 'Sessione aggiunta.';
    } catch (err) { say(err.message, true); save.disabled = false; }
  } }, Object.entries(REPS).map(([k, label]) => h('label', { class: 'measure' }, h('span', {}, label), h('span', { class: 'unit' }, h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: '0', value: draft[k], oninput: e => { draft[k] = e.target.value; } })))),
  save, message);
  const row = w => {
    const remove = h('button', { class: 'icon', 'aria-label': `Elimina la sessione: ${dayName(w.date)}`, title: 'Elimina', onclick: async () => {
      if (remove.className === 'icon') { remove.className = 'btn soft'; remove.replaceChildren('Elimina'); return; }
      remove.disabled = true;
      try { await saveWorkout(w.id, null); if (state.tab === 'fitness') render(); } catch (err) { say(err.message, true); remove.disabled = false; }
    } }, icon('close'));
    return h('div', { class: 'row' }, h('span', { class: 'dot' }, icon('fitness_center')),
      h('span', { class: 'mid' }, h('span', { class: 'sub' }, [dayName(w.date), w.time].filter(Boolean).join(' · ')), h('div', {}, Object.entries(REPS).filter(([k]) => w[k]).map(([k, label]) => `${nf(w[k])} ${w[k] === 1 ? { pullups: 'trazione', dips: 'dip' }[k] : label.toLowerCase()}`).join(' · '))),
      remove);
  };
  return sheet('Trazioni e dips', form, h('div', { class: 'pair' }, cards),
    inPeriod.length ? h('div', { class: 'list' }, (allWorkouts ? inPeriod : inPeriod.slice(0, 3)).map(row)) : empty('Nessuna sessione in questo periodo.'),
    inPeriod.length > 3 && !allWorkouts && h('div', { class: 'actions' }, h('button', { class: 'btn soft', onclick: () => { allWorkouts = true; render(); } }, `Mostra tutte (${inPeriod.length})`)));
}

const exerciseRow = e => h('button', { class: 'row', onclick: () => openExercise(e) },
  h('span', { class: 'dot' }, icon(exerciseIcon(e))),
  h('span', { class: 'mid' }, h('span', { class: 'sub' }, dayName(e.start.slice(0, 10))), h('div', {}, exerciseName(e)), h('span', { class: 'sub' }, [clock(e.start), dur(e.minutes), e.km && `${nf(e.km, 1)} km`].filter(Boolean).join(' · '))),
  e.kcal != null && h('span', { class: 'end' }, h('b', {}, nf(e.kcal)), 'kcal'));

function sleepCard(n) {
  if (!n.segments.some(x => ['LIGHT', 'DEEP', 'REM'].includes(x.type))) {
    return h('div', { class: 'card' }, h('div', { class: 't' }, 'Fasi del sonno'), empty('Per questa notte il dispositivo non ha registrato le fasi.'));
  }
  return h('div', { class: 'card' }, hypnogram(n, dur));
}
const efficiency = n => (n.asleep && n.inBed ? n.asleep / n.inBed * 100 : null);

// ---------- schede ----------
function hero() {
  const { series: all } = state.data;
  const at = k => all[k]?.at(-1) ?? null;
  const night = state.data.nights.get(state.date);
  const pill = (key, ic, tone, title, sub) => h('button', {
    class: `pill ${tone}`, style: `--p:${Math.min(100, (at(key) ?? 0) / goals[key] * 100)}%`, onclick: () => openMetric(key) },
  h('span', { class: 'dot' }, icon(ic)), h('span', {}, title, sub));
  const show = key => (at(key) == null ? '–' : METRICS[key].format(at(key)));
  return h('div', { class: 'hero' },
    h('button', { class: 'ring', onclick: () => openMetric('steps'), 'aria-label': `Passi: ${show('steps')} di ${nf(goals.steps)}` }, ring(at('steps') / goals.steps, 'Passi', `di ${nf(goals.steps)}`), h('b', {}, show('steps'))),
    h('div', { class: 'pills' },
      pill('sleep', 'moon_stars_fill', 'night', h('b', {}, show('sleep')), h('em', {}, night ? `${clock(night.start)} – ${clock(night.end)}` : 'Sonno')),
      pill('calories', 'local_fire_department_fill', 'cal', h('em', {}, 'Calorie bruciate'), h('b', {}, at('calories') == null ? '–' : nf(at('calories'))))));
}

function todayTab() {
  const d = state.data;
  const night = d.nights.get(d.date);
  const feed = [
    ...d.exercises.filter(e => e.start.startsWith(d.date)).map(e => [e.start, 'directions_run_fill', 'Attività registrata', h('div', { class: 'list' }, exerciseRow(e))]),
    ...(night ? [[night.end, 'moon_stars_fill', 'Sonno monitorato', [h('div', { class: 'grid' }, sleepStats(night)), sleepCard(night)], 'wide']] : []),
  ].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  const last = lastMeasures(d.date);
  return [hero(), h('section', { class: 'feed' }, feed.length ? feed.map(([time, ic, title, body, size]) => h('article', { class: size }, h('p', { class: 'time' }, icon(ic), clock(time) || dayName(d.date)), h('h2', {}, title), body)) : empty('Ancora nessun evento registrato in questa giornata.'), last)];
}

/** Riepilogo dell'ultima misura fino al giorno scelto: per ogni voce il valore più recente. */
function lastMeasures(until) {
  const all = state.measures.filter(m => m.date <= until);
  if (!all.length) return null;
  const { date } = all.at(-1);
  const items = Object.entries(FIELDS).map(([k, f]) => {
    const { last, diff } = latest(k, all);
    return last && h('div', {}, h('span', {}, f.label), h('b', {}, measure(k, last.value)),
      h('span', {}, [diff != null && change(k, diff), last.date !== date && fmt(last.date, { day: 'numeric', month: 'short' })].filter(Boolean).join(' · ')));
  });
  return h('article', { class: 'last' }, h('p', { class: 'time' }, icon('monitor_weight_fill'), dayName(date)), h('h2', {}, 'Ultima misura'),
    h('button', { class: 'card', title: 'Apri Misure', onclick: () => { location.hash = 'misure'; } }, items));
}

function fitnessTab() {
  const d = state.data;
  const last7 = d.dates.slice(-7);
  const hours = Array.from({ length: 24 }, (_, i) => d.hourlySteps[i] ?? null);
  const list = h('div', { class: 'list' }, d.exercises.slice(0, 5).map(exerciseRow));
  const more = d.exercises.length > 5 && h('button', { class: 'btn soft', onclick: e => { list.replaceChildren(...d.exercises.map(exerciseRow)); e.currentTarget.remove(); } }, `Mostra tutte (${d.exercises.length})`);
  return [
    workoutSheet(),
    sheet('Attività recenti',
      h('div', { class: 'week' }, last7.map(day => { const e = d.exercises.find(x => x.start.startsWith(day)); return h('div', {}, e ? h('span', { class: 'on', title: exerciseName(e) }, icon(exerciseIcon(e))) : h('span', { class: 'off' }), fmt(day, { weekday: 'narrow' })); })),
      d.exercises.length ? list : empty('Nessuna attività in questo periodo.'), more && h('div', { class: 'actions' }, more)),
    sheet('Passi e calorie', h('div', { class: 'two' }, metricCard('steps'), metricCard('calories')),
      hours.some(Boolean) && h('div', { class: 'card', style: 'margin-top:12px' }, h('div', { class: 't' }, 'Passi per ora'),
        bars({ values: hours, labels: hours.map((_, i) => (i % 6 === 0 ? pad(i) : '')), color: 'var(--blue)', label: 'Passi per ora', height: 170, axis: true, tips: hours.map((v, i) => [v == null ? 'Nessun dato' : `${nf(v)} passi`, `${pad(i)}:00 – ${pad(i + 1)}:00`]) })))];
}

function sleepStats(n) {
  const goalMet = n.asleep >= goals.sleep * 60;
  const card = (t, v, note, c) => v != null && h('div', { class: 'card' }, h('div', { class: 't' }, t), value(v), note && h('div', { class: 'sub' }, note), c);
  const deepRem = n.stages.DEEP != null || n.stages.REM != null ? (n.stages.DEEP ?? 0) + (n.stages.REM ?? 0) : null;
  return [
    card('Durata del sonno', n.asleep != null ? dur(n.asleep) : null, `${clock(n.start)} – ${clock(n.end)}`, chip(goalMet ? 'Obiettivo raggiunto' : 'Obiettivo non raggiunto', goalMet ? 'ok' : 'warn')),
    card('Efficienza', efficiency(n) != null ? `${nf(efficiency(n))} %` : null, `Su ${dur(n.inBed)} a letto`),
    card('Sonno profondo + REM', deepRem != null ? dur(deepRem) : null, n.asleep ? `${nf(deepRem / n.asleep * 100)}% del sonno` : null),
    card('Per addormentarti', n.toFallAsleep != null ? dur(n.toFallAsleep) : null, n.awake != null ? `Veglia totale ${dur(n.awake)}` : null)];
}

function sleepTab() {
  const d = state.data;
  if (d.errors.sleep) return [sheet('Sonno', empty('Dati del sonno non disponibili.'))];
  const n = d.nights.get(d.date);
  const naps = d.sleep.filter(x => x.nap);
  const nights = [...d.nights.values()].filter(x => x.asleep);
  const avg = mean(nights.filter(x => x.date !== d.date).map(x => x.asleep));
  const diff = n?.asleep && avg ? n.asleep - avg : null;
  return [
    sheet(null, h('span', { class: 'tag' }, icon('moon_stars'), 'Qualità del sonno'),
      n ? [h('h2', { class: 'lead' }, diff == null ? 'La tua notte' : Math.abs(diff) < 15 ? 'Una notte in linea con le altre' : `Hai dormito ${dur(Math.abs(diff))} in ${diff > 0 ? 'più' : 'meno'} della tua media`),
        h('p', { class: 'sub', style: 'margin-bottom:16px' }, `Notte di ${fmt(d.date, { weekday: 'long', day: 'numeric', month: 'long' })}`),
        h('div', { class: 'two' }, sleepCard(n), h('div', { class: 'grid' }, sleepStats(n)))]
        : empty('Nessun sonno registrato per questa notte. Potrebbe non essere ancora sincronizzato.')),
    sheet('Andamento', metricCard('sleep')),
    nights.length > 0 && sheet('Notti', table(['Risveglio', 'Orario', 'Sonno', 'Profondo', 'REM', 'Leggero', 'Veglia', 'Efficienza'],
      nights.reverse().map(x => [dayName(x.date), `${clock(x.start)} – ${clock(x.end)}`, dur(x.asleep), ...['DEEP', 'REM', 'LIGHT', 'AWAKE'].map(k => (x.stages[k] == null ? '–' : dur(x.stages[k]))), efficiency(x) ? `${nf(efficiency(x))}%` : '–']))),
    naps.length > 0 && sheet('Pisolini', table(['Giorno', 'Orario', 'Durata'], naps.map(x => [dayName(x.date), `${clock(x.start)} – ${clock(x.end)}`, x.asleep == null ? '–' : dur(x.asleep)])))];
}

const measure = (key, v) => `${v.toLocaleString('it-IT', { maximumFractionDigits: 2 })} ${FIELDS[key].unit}`;
const change = (key, diff) => (Math.abs(diff) < 0.005 ? 'invariato' : `${diff > 0 ? '+' : '−'}${measure(key, Math.abs(diff))}`);
/** Valori registrati per una voce, con l'ultimo e la differenza dal precedente. */
function latest(key, records) {
  const points = records.filter(m => m[key] != null).map(m => ({ date: m.date, value: m[key] }));
  const last = points.at(-1);
  return { points, last, diff: points.length > 1 ? last.value - points.at(-2).value : null };
}
let editing = null; // giorno da aprire nel modulo; null = oggi

function measureForm() {
  const inputs = {};
  const touched = new Set();
  const record = () => state.measures.find(m => m.date === date.value);
  const message = h('p', { class: 'sub', role: 'status' });
  const date = h('input', { type: 'date', id: 'm-date', required: true, max: localDate(), value: editing ?? localDate(), onchange: () => fill() });
  const remove = h('button', { class: 'btn soft', type: 'button' }, 'Elimina giorno');
  const say = (text, bad) => { message.textContent = text; message.className = bad ? 'chip warn' : 'sub'; };
  // Cambiando giorno compaiono i valori già salvati, senza toccare quelli appena scritti.
  function fill() {
    const r = record();
    for (const [k, el] of Object.entries(inputs)) if (!touched.has(k)) el.value = r?.[k] == null ? '' : String(r[k]).replace('.', ',');
    remove.hidden = !r;
    remove.textContent = 'Elimina giorno';
    say(r ? 'Per questo giorno ci sono già misure: salvando le aggiorni.' : 'Compila solo quello che hai misurato.');
  }
  const fields = Object.entries(FIELDS).map(([k, f]) => {
    const last = state.measures.findLast(m => m[k] != null);
    inputs[k] = h('input', { id: `m-${k}`, type: 'text', inputmode: 'decimal', autocomplete: 'off', placeholder: last ? last[k].toLocaleString('it-IT') : '–', oninput: () => touched.add(k) });
    return h('label', { class: 'measure' }, h('span', {}, f.label), h('span', { class: 'unit' }, inputs[k], f.unit));
  });
  const done = async (job, text) => {
    save.disabled = remove.disabled = true;
    try {
      await job();
      editing = date.value;
      render();
      document.getElementById('m-status').textContent = text;
    } catch (e) {
      say(e.message, true);
      save.disabled = remove.disabled = false;
    }
  };
  const save = h('button', { class: 'btn' }, 'Salva');
  remove.addEventListener('click', () => {
    if (remove.textContent !== 'Conferma eliminazione') { remove.textContent = 'Conferma eliminazione'; return; }
    done(() => saveMeasure(date.value, null), 'Misure eliminate.');
  });
  message.id = 'm-status';
  const form = h('form', { novalidate: true, onsubmit: e => {
    e.preventDefault();
    let r;
    try {
      if (date.value > localDate()) throw new Error('La data è nel futuro.');
      r = {};
      for (const [k, el] of Object.entries(inputs)) {
        const raw = el.value.trim().replace(',', '.');
        if (!raw) continue;
        if (!/^\d+(\.\d+)?$/.test(raw)) throw new Error(`${FIELDS[k].label}: scrivi un numero, per esempio 72,5.`);
        r[k] = Number(raw);
      }
      const now = new Date();
      r.time = record()?.time ?? (date.value === localDate() ? `${pad(now.getHours())}:${pad(now.getMinutes())}` : undefined);
      r = cleanRecord(date.value, r);
    } catch (err) { return say(err.message, true); }
    done(() => saveMeasure(date.value, r), 'Misure salvate.');
  } }, h('label', { class: 'measure' }, h('span', {}, 'Data'), h('span', { class: 'unit' }, date)), fields, h('div', { class: 'full' }, message, h('div', { class: 'actions' }, save, remove)));
  fill();
  return form;
}

function measuresTab() {
  if (state.measuresError) return [h('div', { class: 'notice' }, `Misure non disponibili: ${state.measuresError}`)];
  const all = state.measures;
  const cards = Object.entries(FIELDS).map(([k, f]) => {
    const { points, last, diff } = latest(k, all);
    if (!last) return null;
    return h('div', { class: 'card' }, h('div', { class: 't' }, f.label), value(measure(k, last.value)),
      h('div', { class: 'sub' }, [dayName(last.date), diff != null && (Math.abs(diff) < 0.005 ? 'invariato' : `${change(k, diff)} dalla volta prima`)].filter(Boolean).join(' · ')),
      line({ points, color: 'var(--link)', label: `Andamento: ${f.label}`, format: v => measure(k, v), dateLabel: d => fmt(d, { day: 'numeric', month: 'short', year: '2-digit' }) }));
  }).filter(Boolean);
  const edit = m => h('button', { class: 'icon', 'aria-label': `Modifica ${dayName(m.date)}`, onclick: () => { editing = m.date; render(); scrollTo(0, 0); document.getElementById('m-weight').focus(); } }, icon('edit_fill'));
  return [sheet('Inserisci le misure', measureForm()),
    sheet('Andamento', cards.length ? h('div', { class: 'grid' }, cards) : empty('Qui compariranno i grafici dopo il primo inserimento.')),
    all.length > 0 && sheet('Storico', table(['', 'Giorno', ...Object.values(FIELDS).map(f => f.label)],
      [...all].reverse().map(m => [edit(m), fmt(m.date, { day: 'numeric', month: 'short', year: 'numeric' }), ...Object.keys(FIELDS).map(k => (m[k] == null ? '–' : measure(k, m[k])))])))];
}

// ---------- cornice ----------
let installPrompt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });

const postButton = (label, path) => h('button', { class: 'btn soft', type: 'button', onclick: async e => {
  const button = e.currentTarget;
  button.disabled = true;
  try { await api(path, { method: 'POST' }); location.href = '/'; } catch (err) { button.disabled = false; button.textContent = `${label}: riprova`; console.error(err); }
} }, label);

function openSettings() {
  const fields = Object.entries(GOALS).map(([k, [label]]) => h('label', { class: 'field' }, label, h('input', { type: 'number', min: k === 'sleep' ? 0.5 : 1, step: k === 'sleep' ? 0.5 : 1, required: true, name: k, value: goals[k] })));
  openDialog('Obiettivi', h('form', { onsubmit: e => {
    e.preventDefault();
    for (const [k, v] of new FormData(e.target)) goals[k] = Number(v);
    try { localStorage.setItem('goals', JSON.stringify(goals)); } catch { /* valgono fino alla chiusura */ }
    dialog.close();
    render();
  } }, h('p', { class: 'sub' }, 'L\'API non espone gli obiettivi impostati nell\'app: indicali qui.'), fields,
  h('div', { class: 'actions' }, h('button', { class: 'btn' }, 'Salva'),
    demo ? !globalThis.fyttoDemo && h('a', { class: 'btn soft', href: '/' }, 'Esci dalla demo') : [installPrompt && h('button', { class: 'btn soft', type: 'button', onclick: () => { installPrompt.prompt(); installPrompt = null; dialog.close(); } }, 'Installa l\'app'),
      postButton('Scollega Google Health', '/api/disconnect'), !state.status.local && postButton('Esci', '/api/logout')])));
}

function setDate(date) { if (date && date <= localDate() && date !== state.date) { state.date = date; load(); } }

function setup() {
  const { configured, redirectUri, local } = state.status;
  return h('div', { class: 'setup' }, h('h1', {}, 'La tua salute, in una sola dashboard'),
    h('p', { class: 'sub' }, `Fytto legge i dati da Google Health in sola lettura.${local ? ' Token e dati restano su questo computer.' : ' Le misure e il collegamento a Google, cifrato, sono salvati nel tuo database.'}`),
    h('p', { class: 'sub', style: 'margin-top:10px' }, 'Peso e misure si inseriscono a mano, anche senza collegare Google: ', h('a', { href: '#misure' }, 'apri Misure'), '.'),
    params.get('error') && h('div', { class: 'notice', style: 'margin-top:18px' }, params.get('error')),
    configured ? h('div', { class: 'actions' }, h('a', { class: 'btn', href: '/oauth/start' }, 'Collega Google Health'), h('a', { class: 'btn soft', href: '/?demo' }, 'Prova con dati demo'), !local && postButton('Esci', '/api/logout'))
      : [h('section', {}, h('h2', {}, 'Prima configurazione'), h('ol', {},
        h('li', {}, 'In ', h('a', { href: 'https://console.cloud.google.com/apis/library/health.googleapis.com', target: '_blank', rel: 'noreferrer' }, 'Google Cloud Console'), ' crea un progetto e abilita la Google Health API.'),
        h('li', {}, 'Configura la schermata di consenso come "Esterna" e aggiungi il tuo account fra gli utenti di test.'),
        h('li', {}, 'Crea un client OAuth di tipo "Web application" con questo URI di reindirizzamento: ', h('code', {}, redirectUri)),
        h('li', {}, 'Copia ', h('code', {}, '.env.example'), ' in ', h('code', {}, '.env'), ', inserisci ID e secret, poi riavvia il server.'))),
      h('div', { class: 'actions' }, h('a', { class: 'btn', href: '/?demo' }, 'Prova con dati demo'))]);
}

function login() {
  return h('div', { class: 'setup' }, h('h1', {}, 'Fytto'), h('p', { class: 'sub' }, 'Sonno, passi, calorie, attività e misure in un posto solo. L\'accesso è riservato al proprietario.'),
    params.get('error') && h('div', { class: 'notice', style: 'margin-top:18px' }, params.get('error')),
    h('div', { class: 'actions' }, h('a', { class: 'btn', href: '/oauth/login' }, 'Accedi con Google'), h('a', { class: 'btn soft', href: '/?demo' }, 'Guarda la demo')));
}

function notices() {
  const errors = Object.entries(state.data?.errors ?? {});
  return [demo && h('div', { class: 'notice info' }, 'Dati demo: i valori sono inventati.', !globalThis.fyttoDemo && h('a', { href: '/' }, 'Collega i tuoi dati')),
    state.error && h('div', { class: 'notice' }, state.error.message, state.error.reason === 'RECONNECT' && h('a', { href: '/oauth/start' }, 'Ricollega'), state.error.reason === 'LOGIN' && h('a', { href: '/oauth/login' }, 'Accedi')),
    errors.length > 0 && h('div', { class: 'notice' }, `${errors.length} ${errors.length === 1 ? 'metrica non caricata' : 'metriche non caricate'}.`, h('details', {}, h('summary', {}, 'Dettagli'), errors.map(([k, m]) => h('div', {}, `${METRICS[k]?.label ?? ERROR_LABELS[k] ?? k}: ${m}`))))];
}

function render() {
  hideTip();
  document.body.dataset.tab = state.tab;
  if (!demo && !state.status.signedIn) return app.replaceChildren(login());
  const measuring = state.tab === 'misure';
  if (!demo && !state.status.connected && !measuring) return app.replaceChildren(setup());
  const device = state.data?.devices.find(d => d.battery != null);
  const isToday = state.date === localDate();
  const tab = { oggi: todayTab, fitness: fitnessTab, sonno: sleepTab }[state.tab];
  const content = measuring ? measuresTab() : state.data ? tab() : [state.busy && empty('Carico i dati da Google Health…'), state.tab === 'fitness' && workoutSheet()];
  app.replaceChildren(h('div', { class: `shell${state.busy && !measuring ? ' busy' : ''}`, 'aria-busy': String(state.busy && !measuring) },
    h('nav', { 'aria-label': 'Sezioni' }, Object.entries(TABS).map(([k, [label, ic]]) => h('button', { 'aria-current': k === state.tab ? 'page' : null, onclick: () => { location.hash = k; } }, h('span', {}, icon(ic)), label))),
    h('main', {},
      h('div', { class: 'top' }, h('header', {},
        device ? h('span', { class: 'battery', title: `${device.name ?? ''}${device.lastSync ? ` · sincronizzato ${new Date(device.lastSync).toLocaleString('it-IT')}` : ''}` }, icon('watch'), `${device.battery}%`) : h('span'),
        h('h1', {}, state.tab === 'oggi' ? 'Fytto' : TABS[state.tab][0]),
        h('div', { class: 'right' }, h('button', { class: 'icon theme', 'aria-label': 'Cambia tema chiaro o scuro', title: 'Tema chiaro o scuro', onclick: () => toggleTheme() }, icon('light_mode'), icon('dark_mode')),
          !measuring && h('button', { class: 'icon', 'aria-label': 'Aggiorna', title: 'Aggiorna', disabled: state.busy, onclick: () => load(true) }, icon('refresh')))),
      !measuring && h('div', { class: 'bar' },
        h('div', { class: 'date' }, h('button', { class: 'icon', 'aria-label': 'Giorno precedente', onclick: () => setDate(shift(state.date, -1)) }, icon('chevron_left')),
          h('label', {}, isToday ? 'Oggi' : fmt(state.date, { weekday: 'short', day: 'numeric', month: 'long' }), h('input', { type: 'date', 'aria-label': 'Scegli una data', value: state.date, max: localDate(), onclick: e => e.target.showPicker?.(), onchange: e => setDate(e.target.value) })),
          h('button', { class: 'icon', 'aria-label': 'Giorno successivo', disabled: isToday, onclick: () => setDate(shift(state.date, 1)) }, icon('chevron_right'))),
        state.tab === 'oggi' ? h('button', { class: 'btn soft', onclick: openSettings }, icon('edit_fill'), 'Modifica') : h('div', { class: 'seg', role: 'group', 'aria-label': 'Periodo dei grafici' }, [7, 30, 90].map(n => h('button', { 'aria-pressed': String(n === state.days), onclick: () => { if (n !== state.days) { state.days = n; load(); } } }, `${n} giorni`))))),
      notices(), h('div', { class: 'content' }, content))));
}

addEventListener('hashchange', () => {
  const k = location.hash.slice(1);
  if (!TABS[k]) return;
  state.tab = k;
  editing = null;
  render();
  scrollTo(0, 0);
});

// Un'app installata resta aperta per giorni: quando torna in primo piano si riallinea a oggi e ai dati nuovi.
let today = localDate();
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !state.loadedAt) return;
  const wasToday = state.date === today;
  const newDay = today !== localDate();
  today = localDate();
  if (newDay && wasToday) state.date = today;
  if ((newDay && wasToday) || Date.now() - state.loadedAt > FRESH) load();
});

async function start() {
  try {
    state.status = demo ? { signedIn: true, connected: true } : await api('/api/status');
    if (state.status.signedIn) {
      await Promise.all([loadMeasures().catch(e => { state.measuresError = e.message; }), loadWorkouts().catch(e => { state.workoutsError = e.message; })]);
    }
    render();
    if (state.status.connected) load();
  } catch (e) {
    app.replaceChildren(h('div', { class: 'setup' }, h('h1', {}, e.reason === 'OFFLINE' ? 'Sei offline' : 'Fytto non si avvia'),
      h('p', {}, e.reason === 'OFFLINE' ? 'Fytto ha bisogno della connessione per leggere i tuoi dati.' : e.message),
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => location.reload() }, 'Riprova'), h('a', { class: 'btn soft', href: '/?demo' }, 'Guarda la demo'))));
  }
}
start();
if (!globalThis.fyttoDemo) navigator.serviceWorker?.register('/sw.js').catch(console.error);
