// Copia nel database online le misure salvate su questo computer. I giorni già presenti online non vengono toccati.
import { neon } from '@neondatabase/serverless';
import { fileURLToPath } from 'node:url';
import { createFileStore, createPgStore } from '../lib/store.js';

if (!process.env.DATABASE_URL) throw new Error('Manca DATABASE_URL: vedi README.');
const sql = neon(process.env.DATABASE_URL);
const online = createPgStore((text, params) => sql.query(text, params));
const existing = new Set((await online.listMeasures()).map(m => m.date));
const local = await createFileStore(fileURLToPath(new URL('../data', import.meta.url))).listMeasures();
const missing = local.filter(m => !existing.has(m.date));
for (const m of missing) await online.putMeasure(m);
console.log(`Copiati ${missing.length} giorni su ${local.length}.`);
