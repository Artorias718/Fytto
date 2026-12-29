// Misure inserite a mano: definizione dei campi e controlli, usati sia dal server sia dall'interfaccia.
export const FIELDS = {
  weight: { label: 'Peso', unit: 'kg', min: 20, max: 400 },
  bodyFat: { label: 'Massa grassa', unit: '%', min: 2, max: 75 },
  navel: { label: 'Ombelico', unit: 'cm', min: 30, max: 300 },
  waist: { label: 'Vita', unit: 'cm', min: 30, max: 300 },
  arm: { label: 'Braccio', unit: 'cm', min: 10, max: 100 },
};

export const isDate = d => {
  const t = typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) ? Date.parse(d) : NaN;
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(d); // esclude date come il 31 febbraio
};

/** Restituisce un record pulito, oppure lancia un errore leggibile. */
export function cleanRecord(date, input) {
  if (!isDate(date)) throw new Error('Data non valida.');
  const out = { date };
  for (const [key, f] of Object.entries(FIELDS)) {
    const v = input?.[key];
    if (v == null) continue;
    if (typeof v !== 'number' || !(v >= f.min && v <= f.max)) throw new Error(`${f.label}: inserisci un valore fra ${f.min} e ${f.max} ${f.unit}.`);
    out[key] = Math.round(v * 100) / 100;
  }
  if (Object.keys(out).length === 1) throw new Error('Inserisci almeno una misura.');
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time ?? '')) out.time = input.time;
  return out;
}

// Serie a corpo libero registrate a mano in Fitness: più sessioni possibili nello stesso giorno.
export const REPS = { pullups: 'Trazioni', dips: 'Dips' };

export function cleanWorkout(id, input) {
  if (!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(id)) throw new Error('Sessione non valida.');
  if (!isDate(input?.date)) throw new Error('Data non valida.');
  const out = { id, date: input.date };
  for (const [key, label] of Object.entries(REPS)) {
    const v = input[key];
    if (v == null || v === 0) continue;
    if (!Number.isInteger(v) || v < 0 || v > 2000) throw new Error(`${label}: scrivi un numero intero fino a 2000.`);
    out[key] = v;
  }
  if (Object.keys(out).length === 2) throw new Error('Scrivi almeno una trazione o un dip.');
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time ?? '')) out.time = input.time;
  return out;
}
