import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { createFileStore, createPgStore } from '../lib/store.js';

async function contract(make) {
  const s = await make();
  assert.deepEqual(await s.listMeasures(), []);
  assert.equal(await s.get('x'), null);
  await Promise.all([{ date: '2026-03-02', weight: 63.1 }, { date: '2026-03-01', arm: 31.5 }, { date: '2026-03-03', waist: 75 }].map(s.putMeasure));
  await s.putMeasure({ date: '2026-03-02', bodyFat: 15 });
  await s.removeMeasure('2026-03-03');
  await s.set('x', { a: 1 });
  await s.set('x', 'testo');
  const again = await make(); // un'altra istanza vede gli stessi dati
  assert.deepEqual(await again.listMeasures(), [{ date: '2026-03-01', arm: 31.5 }, { date: '2026-03-02', bodyFat: 15 }]);
  assert.equal(await again.get('x'), 'testo');
  assert.deepEqual(await s.listWorkouts(), []);
  for (const w of [{ id: 'a', date: '2026-03-02', time: '18:00', dips: 5 }, { id: 'b', date: '2026-03-02', time: '08:00', pullups: 8 }, { id: 'c', date: '2026-03-01', dips: 1 }, { id: 'a', date: '2026-03-02', time: '18:00', dips: 6 }]) await s.putWorkout(w);
  await s.removeWorkout('c');
  assert.deepEqual((await again.listWorkouts()).map(w => [w.id, w.dips]), [['b', undefined], ['a', 6]], 'più sessioni al giorno, in ordine');
  for (const f of [{ id: '1', name: 'Riso', kcal: 1 }, { id: '2', name: 'avena', kcal: 2 }, { id: '3', name: 'Zucca', kcal: 3 }, { id: '1', name: 'Riso', kcal: 9 }]) await s.putFood(f);
  await s.removeFood('3');
  assert.deepEqual((await again.listFoods()).map(f => [f.name, f.kcal]), [['avena', 2], ['Riso', 9]]);
  for (const m of [{ id: 'z', date: '2026-03-02', grams: 1 }, { id: 'a', date: '2026-03-02', grams: 2 }, { id: 'b', date: '2026-03-03', grams: 3 }, { id: 'c', date: '2026-03-02', grams: 4 }, { id: 'z', date: '2026-03-02', grams: 5 }]) await s.putMeal(m);
  await s.removeMeal('c');
  assert.deepEqual((await again.listMeals('2026-03-02')).map(m => [m.id, m.grams]), [['z', 5], ['a', 2]], 'solo il giorno chiesto, in ordine di inserimento');
  await again.remove('x');
  assert.equal(await s.get('x'), null);
}

test('archivio Postgres', async () => {
  const db = await PGlite.create();
  await contract(async () => createPgStore(async (text, params) => (await db.query(text, params)).rows));
  await db.close();
});

test('archivio su file', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fytto-'));
  t.after(() => rm(dir, { recursive: true }));
  await contract(async () => createFileStore(join(dir, 'data')));
  const file = join(dir, 'data', 'measures.json');
  await writeFile(file, 'rotto');
  await assert.rejects(createFileStore(join(dir, 'data')).putMeasure({ date: '2026-03-05', weight: 60 }));
  assert.equal(await readFile(file, 'utf8'), 'rotto', 'un archivio illeggibile non viene sovrascritto');
});
