import assert from 'node:assert/strict';
import { test } from 'node:test';
import { demo } from '../public/demo.js';
import { getDashboard as load, startOfDay } from '../public/health.js';

const ROME = 'Europe/Rome';
const getDashboard = (api, date, days) => load(api, date, days, ROME);
const spy = (handler = demo.request) => {
  const calls = [];
  return { calls, request: (method, path, opt = {}) => { calls.push({ method, path, ...structuredClone(opt) }); return handler(method, path, opt); } };
};

test('rispetta i limiti di 14 e 90 giorni e copre tutto il periodo', async () => {
  const api = spy();
  const d = await getDashboard(api, '2026-06-30', 90);
  assert.deepEqual(d.errors, {});
  const ms = r => ['start', 'end'].map(k => Date.UTC(r[k].date.year, r[k].date.month - 1, r[k].date.day));
  for (const c of api.calls.filter(x => x.path.endsWith(':dailyRollUp'))) {
    const [a, b] = ms(c.body.range);
    assert.ok((b - a) / 864e5 <= (/total-calories/.test(c.path) ? 14 : 90), c.path);
  }
  assert.equal(d.dates.length, 90);
  assert.equal(d.dates.at(-1), '2026-06-30');
  assert.ok(d.series.calories.every(v => v > 0));
  assert.equal(d.sleep.length, 90, 'la paginazione del sonno (25 per pagina) viene seguita');
});

test('mindfulness: minuti al netto delle pause, dalla versione beta', async () => {
  const at = m => `2026-03-05T10:${String(m).padStart(2, '0')}:00Z`;
  const session = (a, b, pauseIntervals) => ({ mindfulnessSession: { interval: { startTime: at(a), startUtcOffset: '3600s', endTime: at(b), endUtcOffset: '3600s' }, pauseIntervals } });
  const api = spy(async (m, path) => (path.includes('mindfulness') ? { dataPoints: [
    session(0, 10, [{ startTime: at(2), endTime: at(5) }]), session(20, 30, [{ startTime: at(28) }])] } : {}));
  const d = await getDashboard(api, '2026-03-05', 7);
  assert.equal(d.series.mindfulness.at(-1), 7 + 8);
  assert.equal(d.series.mindfulness[0], 0);
  assert.equal(d.series.steps.at(-1), null, 'un dato assente resta null, non zero');
  assert.ok(api.calls.some(c => c.path.startsWith('v4beta/') && c.path.includes('mindfulness-session')));
});

test('il sonno usa il fuso del dispositivo e il giorno del risveglio', async () => {
  const d = await getDashboard({ request: async (m, path) => (path.includes('/sleep/') ? { dataPoints: [{ dataPointName: 'x', sleep: {
    interval: { startTime: '2026-03-04T22:30:00Z', startUtcOffset: '3600s', endTime: '2026-03-05T06:00:00Z', endUtcOffset: '3600s' }, summary: { minutesAsleep: '420' } } }] } : {}) }, '2026-03-05', 7);
  assert.equal(d.sleep[0].start, '2026-03-04T23:30:00');
  assert.equal(d.sleep[0].date, '2026-03-05');
  assert.equal(d.sleep[0].asleep, 420);
});

test('una metrica in errore non blocca le altre, un accesso scaduto sì', async () => {
  const failing = (reason) => (m, path, o) => (path.includes('/total-calories/') ? Promise.reject(Object.assign(new Error('no'), { reason })) : demo.request(m, path, o));
  const d = await getDashboard({ request: failing() }, '2026-06-30', 7);
  assert.deepEqual(Object.keys(d.errors), ['calories']);
  assert.ok(d.series.steps.at(-1) > 0);
  await assert.rejects(getDashboard({ request: failing('RECONNECT') }, '2026-06-30', 7));
});

test('passi per ora nel fuso di chi guarda, anche al cambio dell\'ora', async () => {
  assert.equal(new Date(startOfDay('2026-07-01', ROME)).toISOString(), '2026-06-30T22:00:00.000Z');
  assert.equal(new Date(startOfDay('2026-01-01', ROME)).toISOString(), '2025-12-31T23:00:00.000Z');
  assert.equal((startOfDay('2026-03-30', ROME) - startOfDay('2026-03-29', ROME)) / 36e5, 23);
  assert.equal((startOfDay('2026-10-26', ROME) - startOfDay('2026-10-25', ROME)) / 36e5, 25);
  assert.equal(new Date(startOfDay('2026-07-01', 'America/New_York')).toISOString(), '2026-07-01T04:00:00.000Z');
  const api = spy(async (m, path) => (path.endsWith(':rollUp') ? { rollupDataPoints: [{ startTime: '2026-07-01T06:00:00Z', steps: { countSum: '500' } }] } : {}));
  const d = await getDashboard(api, '2026-07-01', 7);
  assert.equal(d.hourlySteps[8], 500);
  assert.equal(d.hourlySteps[9], null);
});
