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
