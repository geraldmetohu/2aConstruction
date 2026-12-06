// Stage payments follow the job size; jobs over £120k are paid stage by stage of the work (deposit, beams, roof
// structure, weatherproofing, first fix, plastering … final payment at handover). Quotes saved before the option
// keep their fixed number of payments.
import assert from 'node:assert/strict';
import test from 'node:test';
import { typescriptLoader } from './helpers/load-typescript.mjs';

const load = typescriptLoader();
const { paymentSchedule, stagesForSize } = load('app/lib/takeoff/documents.ts');
const { takeoffInputSchema, defaultTakeoffInput } = load('app/lib/takeoff/schema.ts');

const steps = [
  ['Loft · Preliminaries', 'SITE_PREP', 'Site set-up', 2000],
  ['Loft · Strip-out', 'STRIP_OUT', 'Strip-out & demolition', 6000],
  ['Loft · Beam preparation', 'STRUCTURE', 'Beam preparation', 18000],
  ['Loft · Roof structure', 'STRUCTURE', 'Pitched roof structure', 22000],
  ['Loft · Roof covering', 'WEATHERPROOF', 'Roof tiling', 20000],
  ['Loft · Dormer & windows', 'WEATHERPROOF', 'Dormer cladding', 9000],
  ['Loft · Electrics first fix', 'FIRST_FIX', 'Electrical first fix', 8000],
  ['Loft · Plumbing first fix', 'FIRST_FIX', 'Plumbing first fix', 6000],
  ['Loft · Plastering', 'PLASTERING', 'Plastering', 12000],
  ['Loft · Staircase', 'STAIRS', 'Staircase', 2500],
  ['Loft · Second fix', 'SECOND_FIX', 'Second fix', 9000],
  ['Loft · Decoration', 'DECORATION', 'Painting & decorating', 5000],
  ['Loft · Snagging', 'SNAGGING', 'Snagging & handover', 500],
  ['Chimney breast removal · Structural', 'STRUCTURE', 'Steel beam & temporary works', 1500],
];
const customer = (scale) => ({
  gross: 0, sections: steps.map(([stage, , , net]) => ({ stage, package: 'Loft', days: 3, net: net * scale })),
  scopeItems: steps.map(([stage, workPhase, process]) => ({ text: process, area: 'Loft', stage, workPhase, process })), scope: [],
});
const rows = steps.map(([stage, , process], i) => ({ stage, label: process, days: 3, startDay: i * 3, endDay: i * 3 + 2, start: `2027-03-${String(i + 1).padStart(2, '0')}`, end: `2027-03-${String(i + 2).padStart(2, '0')}` }));
const schedule = (gross, terms) => {
  const c = customer(gross / 1.2 / 129000); c.gross = gross;
  const base = defaultTakeoffInput(); const { paymentPlan, ...rest } = base.terms;
  return paymentSchedule(c, { ...base, terms: { ...rest, ...terms } }, rows, '2027-01-10');
};

test('new quotes use the by-size plan; saved ones keep the fixed number', () => {
  assert.equal(defaultTakeoffInput().terms.paymentPlan, 'BY_SIZE');
  const saved = { ...defaultTakeoffInput() }; delete saved.terms.paymentPlan;
  assert.equal(takeoffInputSchema.parse(saved).terms.paymentPlan, undefined);
  assert.equal(schedule(200000, { stagePayments: 3 }).filter(p => p.kind === 'STAGE').length, 3);
});

test('more stage payments as the job gets bigger', () => {
  assert.deepEqual([10000, 30000, 60000, 100000].map(stagesForSize), [1, 2, 3, 4]);
  for (const [gross, n] of [[10000, 1], [30000, 2], [60000, 3], [100000, 4]]) {
    assert.equal(schedule(gross, { paymentPlan: 'BY_SIZE' }).filter(p => p.kind === 'STAGE').length, n, `£${gross}`);
  }
});

test('over £120k: deposit, a payment per stage of the work, final payment on handover', () => {
  const s = schedule(180000, { paymentPlan: 'BY_SIZE', depositPercent: 10, finalPercent: 5 });
  assert.deepEqual(s.map(p => p.label), [
    'Deposit', 'Stage 1: Site set-up & strip-out', 'Stage 2: Beam preparation & installation', 'Stage 3: Roof structure', 'Stage 4: Weatherproofing',
    'Stage 5: First fix', 'Stage 6: Drylining & plastering', 'Stage 7: Second fix', 'Stage 8: Decoration', 'Final payment',
  ]);
  // The staircase (under 4% of the money) is paid with second fix; snagging is the final payment.
  assert.ok(s.find(p => p.label === 'Stage 7: Second fix').stages.includes('Loft · Staircase'));
  assert.ok(!s.some(p => p.stages?.includes('Loft · Snagging')));
  assert.equal(Math.round(s.reduce((a, p) => a + p.amount, 0) * 100) / 100, 180000);
  assert.ok(s.find(p => p.label.includes('Weatherproofing')).when.startsWith('On completion of weatherproofing'));
  assert.equal(s.find(p => p.label.includes('Weatherproofing')).date, '2027-03-07');
  // Payments fall due in programme order; a small later stage of another project (the chimney) rides with the one before.
  const stageDates = s.filter(p => p.kind === 'STAGE').map(p => p.date);
  assert.deepEqual(stageDates, [...stageDates].sort());
  assert.ok(s.find(p => p.label === 'Stage 8: Decoration').stages.includes('Chimney breast removal · Structural'));
});
