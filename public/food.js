// Alimenti e pasti inseriti a mano: controlli e calcoli, usati sia dal server sia dall'interfaccia.
import { isDate } from './measures.js';

export const MEALS = { breakfast: 'Colazione', lunch: 'Pranzo', dinner: 'Cena' };
export const NUTRIENTS = {
  kcal: { label: 'Calorie', unit: 'kcal', max: 900 },
  protein: { label: 'Proteine', unit: 'g', max: 100 },
  carbs: { label: 'Carboidrati', unit: 'g', max: 100, optional: true },
  fat: { label: 'Grassi', unit: 'g', max: 100 },
};
const isId = id => /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(id);

/** Nome e valori per 100 g, controllati. */
function cleanNutrition(input) {
  const name = typeof input?.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
  if (!name || name.length > 60) throw new Error('Scrivi il nome dell\'alimento, al massimo 60 caratteri.');
  const out = { name };
  for (const [key, f] of Object.entries(NUTRIENTS)) {
    const v = input[key];
    if (f.optional && v == null) continue;
    if (typeof v !== 'number' || !(v >= 0 && v <= f.max)) throw new Error(`${f.label}: scrivi un valore fra 0 e ${f.max} ${f.unit}.`);
    out[key] = Math.round(v * 100) / 100;
  }
  const { kcal, protein, fat, carbs = 0 } = out;
  const known = protein * 4 + fat * 9;
  if (protein + fat + carbs > 101) throw new Error('Proteine, carboidrati e grassi insieme superano 100 g.');
  // Margini larghi: le etichette arrotondano. Servono a fermare scambi di campo e valori in kJ.
  // I carboidrati restano fuori dal minimo: fibre e dolcificanti danno meno di 4 kcal per grammo.
  if (known > kcal * 1.1 + 10) throw new Error(`Le calorie sono troppo poche: solo proteine e grassi ne danno già ${Math.round(known)}.`);
  if (kcal > (known + (100 - protein - fat) * 7) * 1.05 + 10) throw new Error('Le calorie sono troppe per questi valori: controlla che siano kcal e non kJ.');
  return out;
}

export function cleanFood(id, input) {
  if (!isId(id)) throw new Error('Alimento non valido.');
  return { id, ...cleanNutrition(input) };
}

/** Una voce di un pasto conserva i valori dell'alimento: modificarlo o eliminarlo non cambia lo storico. */
export function cleanEntry(id, input) {
  if (!isId(id)) throw new Error('Voce non valida.');
  if (!isDate(input?.date)) throw new Error('Data non valida.');
  if (!Object.hasOwn(MEALS, input.meal)) throw new Error('Pasto non valido.');
  const { grams } = input;
  if (typeof grams !== 'number' || !(grams >= 1 && grams <= 5000)) throw new Error('Quantità: scrivi un valore fra 1 e 5000 g.');
  return { id, date: input.date, meal: input.meal, grams: Math.round(grams * 10) / 10, ...cleanNutrition(input) };
}

/** Totali di più voci. Dove i carboidrati mancano sono stimati: le calorie che non vengono da proteine e grassi, a 4 kcal per grammo. */
export function totals(entries) {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  for (const e of entries) {
    const q = e.grams / 100;
    t.kcal += e.kcal * q;
    t.protein += e.protein * q;
    t.fat += e.fat * q;
    t.carbs += (e.carbs ?? Math.max(0, e.kcal - e.protein * 4 - e.fat * 9) / 4) * q;
  }
  return t;
}

/** Percentuali intere delle calorie per macronutriente; la somma fa sempre 100. */
export function shares({ protein, carbs, fat }) {
  const energy = { protein: protein * 4, carbs: carbs * 4, fat: fat * 9 };
  const all = energy.protein + energy.carbs + energy.fat;
  if (!all) return null;
  const exact = Object.entries(energy).map(([k, v]) => [k, v / all * 100]);
  const out = Object.fromEntries(exact.map(([k, v]) => [k, Math.floor(v)]));
  const missing = 100 - out.protein - out.carbs - out.fat;
  for (const [k] of exact.sort((a, b) => b[1] % 1 - a[1] % 1).slice(0, missing)) out[k]++;
  return out;
}
