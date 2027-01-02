import assert from 'node:assert/strict';
import { test } from 'node:test';
import { shares, totals } from '../public/food.js';

test('totali e percentuali dei macronutrienti', () => {
  const t = totals([{ grams: 200, kcal: 350, protein: 7, fat: 1 }, { grams: 10, kcal: 884, protein: 0, fat: 100 }]);
  // Riso: 700 kcal, 14 g proteine, 2 g grassi, (350 - 28 - 9) / 4 * 2 g carboidrati. Olio: 88,4 kcal e 10 g di grassi, mai carboidrati negativi.
  assert.deepEqual(Object.fromEntries(Object.entries(t).map(([k, v]) => [k, Math.round(v * 100) / 100])), { kcal: 788.4, protein: 14, carbs: 156.5, fat: 12 });
  assert.deepEqual(shares(t), { protein: 7, carbs: 79, fat: 14 });
  assert.deepEqual(shares({ protein: 9, carbs: 9, fat: 4 }), { protein: 34, carbs: 33, fat: 33 }, 'la somma fa 100');
  assert.equal(shares(totals([])), null);
  assert.equal(totals([{ grams: 50, kcal: 200, protein: 5, fat: 2, carbs: 30 }]).carbs, 15, 'se indicati, i carboidrati non si stimano');
});
