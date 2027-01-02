// Archivio di token e misure. Due versioni con gli stessi metodi: Postgres (Vercel) e file JSON (computer).
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const byDate = (a, b) => (a.date < b.date ? -1 : 1);
const byName = (a, b) => a.name.localeCompare(b.name, 'it');
const when = w => `${w.date}T${w.time ?? ''}`;
const byTime = (a, b) => (when(a) < when(b) ? -1 : 1);

/** query(testo, parametri) deve restituire un array di righe. */
export function createPgStore(query) {
  let ready;
  const run = async (text, params) => {
    ready ??= (async () => {
      await query('CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value jsonb NOT NULL)', []);
      await query('CREATE TABLE IF NOT EXISTS measures (day text PRIMARY KEY, record jsonb NOT NULL)', []);
      await query('CREATE TABLE IF NOT EXISTS workouts (id text PRIMARY KEY, record jsonb NOT NULL)', []);
      await query('CREATE TABLE IF NOT EXISTS foods (id text PRIMARY KEY, record jsonb NOT NULL)', []);
      await query('CREATE TABLE IF NOT EXISTS meals (id text PRIMARY KEY, day text NOT NULL, added timestamptz NOT NULL DEFAULT now(), record jsonb NOT NULL)', []);
      await query('CREATE INDEX IF NOT EXISTS meals_day ON meals (day)', []);
    })().catch(e => { ready = undefined; throw e; });
    await ready;
    return query(text, params);
  };
  return {
    get: async key => (await run('SELECT value FROM settings WHERE key = $1', [key]))[0]?.value ?? null,
    set: (key, value) => run('INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [key, JSON.stringify(value)]),
    remove: key => run('DELETE FROM settings WHERE key = $1', [key]),
    listMeasures: async () => (await run('SELECT record FROM measures ORDER BY day', [])).map(r => r.record),
    putMeasure: record => run('INSERT INTO measures (day, record) VALUES ($1, $2::jsonb) ON CONFLICT (day) DO UPDATE SET record = excluded.record', [record.date, JSON.stringify(record)]),
    removeMeasure: day => run('DELETE FROM measures WHERE day = $1', [day]),
    listWorkouts: async () => (await run('SELECT record FROM workouts', [])).map(r => r.record).sort(byTime),
    putWorkout: record => run('INSERT INTO workouts (id, record) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO UPDATE SET record = excluded.record', [record.id, JSON.stringify(record)]),
    removeWorkout: id => run('DELETE FROM workouts WHERE id = $1', [id]),
    listFoods: async () => (await run('SELECT record FROM foods', [])).map(r => r.record).sort(byName),
    putFood: record => run('INSERT INTO foods (id, record) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO UPDATE SET record = excluded.record', [record.id, JSON.stringify(record)]),
    removeFood: id => run('DELETE FROM foods WHERE id = $1', [id]),
    listMeals: async day => (await run('SELECT record FROM meals WHERE day = $1 ORDER BY added', [day])).map(r => r.record),
    putMeal: record => run('INSERT INTO meals (id, day, record) VALUES ($1, $2, $3::jsonb) ON CONFLICT (id) DO UPDATE SET day = excluded.day, record = excluded.record', [record.id, record.date, JSON.stringify(record)]),
    removeMeal: id => run('DELETE FROM meals WHERE id = $1', [id]),
  };
}

export function createFileStore(dir) {
  let queue = Promise.resolve();
  async function read(name) {
    // Se il file è illeggibile l'errore risale: mai sovrascrivere uno storico che non si riesce a leggere.
    try { return JSON.parse(await readFile(join(dir, `${name}.json`), 'utf8')); }
    catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
  }
  /** Le modifiche passano una alla volta, così due salvataggi vicini non si cancellano a vicenda. */
  function update(name, change) {
    const file = join(dir, `${name}.json`);
    const job = queue.then(async () => {
      const all = await read(name);
      change(all);
      await mkdir(dir, { recursive: true });
      await writeFile(`${file}.tmp`, JSON.stringify(all, null, 1), { mode: 0o600 });
      await rename(`${file}.tmp`, file);
    });
    queue = job.catch(() => {});
    return job;
  }
  return {
    get: async key => (await read('settings'))[key] ?? null,
    set: (key, value) => update('settings', all => { all[key] = value; }),
    remove: key => update('settings', all => { delete all[key]; }),
    listMeasures: async () => Object.values(await read('measures')).sort(byDate),
    putMeasure: record => update('measures', all => { all[record.date] = record; }),
    removeMeasure: day => update('measures', all => { delete all[day]; }),
    listWorkouts: async () => Object.values(await read('workouts')).sort(byTime),
    putWorkout: record => update('workouts', all => { all[record.id] = record; }),
    removeWorkout: id => update('workouts', all => { delete all[id]; }),
    listFoods: async () => Object.values(await read('foods')).sort(byName),
    putFood: record => update('foods', all => { all[record.id] = record; }),
    removeFood: id => update('foods', all => { delete all[id]; }),
    listMeals: async day => Object.values(await read('meals')).filter(m => m.date === day),
    putMeal: record => update('meals', all => { all[record.id] = record; }),
    removeMeal: id => update('meals', all => { delete all[id]; }),
  };
}
