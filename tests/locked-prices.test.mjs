// Sent quotes keep the prices they were sent with: the saved rate book is used, with any rate added since filled in
// from today's book, and the saved price table is used as it was.
import assert from 'node:assert/strict';
import { typescriptLoader } from './helpers/load-typescript.mjs';
const load = typescriptLoader();
const lp = load('app/lib/takeoff/locked-prices.ts');
const { defaultRateBook } = load('app/lib/takeoff/ratebook.ts');
const { calculateTakeoff } = load('app/lib/takeoff/engine.ts');
const { defaultTakeoffInput, takeoffInputSchema } = load('app/lib/takeoff/schema.ts');
let passed = 0; const test = (n, f) => { f(); passed++; console.log('ok -', n); };

test('which quotes are locked', () => {
  assert.equal(lp.pricesLocked({ publishedVersion: null, status: 'DRAFT' }), false);
  assert.equal(lp.pricesLocked({ publishedVersion: 3, status: 'DRAFT' }), true);
  assert.equal(lp.pricesLocked({ publishedVersion: 1, status: 'SENT' }), true);
  assert.equal(lp.pricesLocked({ publishedVersion: 1, status: 'ACCEPTED' }), true);
});

test('saved rates win; rates added since come from today; saved prices kept as they were', () => {
  const old = structuredClone(defaultRateBook);
  old.labour.plasterboard = { ...old.labour.plasterboard, price: 13 };
  delete old.labour.juliet_door_fit; delete old.trades.DRYLINER;
  const today = structuredClone(defaultRateBook); today.labour.plasterboard = { ...today.labour.plasterboard, price: 7 };
  const b = lp.lockedBooks({ rates: old, prices: { timber_47x100: { price: 9.99, source: 'LIVE_SUPPLIER', label: 'x' } } }, today);
  assert.equal(b.rates.labour.plasterboard.price, 13);
  assert.ok(b.rates.labour.juliet_door_fit && b.rates.trades.DRYLINER, 'new rates filled in');
  assert.equal(b.prices.timber_47x100.price, 9.99);
  assert.equal(lp.lockedBooks({ rates: null, prices: null }, today), null);
});

test('a quote priced with locked books gives the same total as when it was saved, whatever today\'s rates are', () => {
  const i = defaultTakeoffInput();
  const input = takeoffInputSchema.parse({ ...i, property: { ...i.property, houseType: 'TERRACED', width: 5, length: 8 }, packages: { loft: { enabled: true, values: { loftType: 'REAR_DORMER' } } } });
  const then = structuredClone(defaultRateBook);
  const sentGross = calculateTakeoff(input, {}, then).totals.gross;
  const today = structuredClone(defaultRateBook);
  for (const k of Object.keys(today.labour)) today.labour[k] = { ...today.labour[k], price: today.labour[k].price * 1.2 };
  assert.notEqual(calculateTakeoff(input, {}, today).totals.gross, sentGross, "today's rates would change it");
  const b = lp.lockedBooks({ rates: then, prices: {} }, today);
  assert.equal(calculateTakeoff(input, b.prices, b.rates).totals.gross, sentGross);
});
console.log(`\n${passed} passed`);
