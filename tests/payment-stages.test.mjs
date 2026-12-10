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
  // Not a loft or extension: those have their own 17-payment plan (tested below).
  return paymentSchedule(c, { ...base, packages: {}, terms: { ...rest, ...terms } }, rows, '2027-01-10');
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

test('lofts and extensions: 17 payments (deposit, 15 stages, final); deposit due 7 days after signing, others in 3', () => {
  const { BIG_PROJECT_PAYMENTS, dueDaysFor, evenChunks } = load('app/lib/takeoff/documents.ts');
  const many = Array.from({ length: 30 }, (_, i) => ({ stage: `Loft · Step ${i + 1}`, label: `Step ${i + 1}`, days: 2, startDay: i * 2, endDay: i * 2 + 1, start: `2027-04-${String(i + 1).padStart(2, '0')}`, end: `2027-04-${String(i + 1).padStart(2, '0')}` }));
  const c = { gross: 240000, sections: many.map((r, i) => ({ stage: r.stage, package: 'Loft', days: 2, net: 4000 + (i % 5) * 1500 })), scopeItems: [], scope: [] };
  for (const pkg of ['loft', 'extension']) {
    const base = defaultTakeoffInput();
    const s = paymentSchedule(c, { ...base, packages: { [pkg]: { enabled: true, values: {} } }, terms: { ...base.terms, depositPercent: 10, finalPercent: 5 } }, many, '2027-01-10');
    assert.equal(s.length, BIG_PROJECT_PAYMENTS, pkg);
    assert.equal(s.filter(p => p.kind === 'STAGE').length, 15);
    assert.equal(Math.round(s.reduce((a, p) => a + p.amount, 0) * 100) / 100, 240000);
    // No stage payment is much bigger than an even share.
    assert.ok(Math.max(...s.filter(p => p.kind === 'STAGE').map(p => p.amount)) < 240000 * 0.85 / 15 * 2);
    assert.match(s[0].when, /when we confirm your start date, payable within 7 days/);
  }
  assert.equal(dueDaysFor('DEPOSIT'), 7);
  assert.equal(dueDaysFor('STAGE'), 3);
  assert.equal(dueDaysFor('FINAL'), 3);
  // Fewer steps than payments: one payment per step; every step in exactly one payment, in order.
  assert.equal(evenChunks(many.slice(0, 5), () => 1, 15).length, 5);
  const ch = evenChunks(many, () => 1, 15);
  assert.equal(ch.length, 15);
  assert.deepEqual(ch.flat().map(r => r.stage), many.map(r => r.stage));
});

test('split the biggest stage payment in two when asked: paid half-way and on completion, still 17 payments', () => {
  const steps = Array.from({ length: 18 }, (_, i) => ({ stage: `Loft · Step ${i + 1}`, label: i === 5 ? 'Roof structure' : `Step ${i + 1}`, days: 4, startDay: i * 4, endDay: i * 4 + 3, start: `2027-05-${String(i + 1).padStart(2, '0')}`, end: `2027-05-${String(i + 4).padStart(2, '0')}` }));
  const c = { gross: 132000, sections: steps.map((r, i) => ({ stage: r.stage, package: 'Loft', days: 4, net: i === 5 ? 16000 : 5000 })), scopeItems: [], scope: [] };
  const base = defaultTakeoffInput();
  const plan = split => paymentSchedule(c, { ...base, packages: { loft: { enabled: true, values: {} } }, terms: { ...base.terms, depositPercent: 10, finalPercent: 5, splitBigStages: split } }, steps, '2027-01-10');
  const off = plan(undefined), on = plan(true);
  assert.equal(off.length, 17); assert.equal(on.length, 17);
  assert.ok(off.some(p => p.label.endsWith('Roof structure')));
  const h1 = on.find(p => /Roof structure – half-way/.test(p.label)), h2 = on.find(p => /Roof structure – completed/.test(p.label));
  assert.ok(h1 && h2, 'two roof structure payments');
  assert.ok(Math.abs(h1.amount - h2.amount) < 1, 'equal halves');
  assert.ok(!h1.stages && h1.date, 'half-way is invoiced on its date');
  assert.deepEqual(h2.stages, ['Loft · Step 6']);
  assert.equal(Math.round(on.reduce((a, p) => a + p.amount, 0) * 100) / 100, 132000);
  assert.ok(Math.max(...on.filter(p => p.kind === 'STAGE').map(p => p.amount)) < Math.max(...off.filter(p => p.kind === 'STAGE').map(p => p.amount)));
});

test('the deposit invoice waits until the start date is confirmed', () => {
  const { invoicesDue } = load('app/lib/takeoff/jobs.ts');
  const schedule = [{ n: 1, label: 'Deposit', when: '', amount: 1000, percent: 10, kind: 'DEPOSIT' }, { n: 2, label: 'Variation 1', when: '', amount: 200, percent: 0, kind: 'VARIATION' }];
  assert.deepEqual(invoicesDue(schedule, [], 'ACTIVE', '2027-01-01', new Set(), false).map(r => r.n), [2]);
  assert.deepEqual(invoicesDue(schedule, [], 'ACTIVE', '2027-01-01', new Set(), true).map(r => r.n), [1, 2]);
});

test('documents sent with a quote: the ones picked, or quotation, contract and cancellation form', async () => {
  const { BEFORE_SIGNING, CLIENT_DOCS } = load('app/lib/takeoff/doc-kinds.ts');
  assert.deepEqual(BEFORE_SIGNING, ['quote', 'contract', 'cancellation']);
  assert.ok(CLIENT_DOCS.some(([k, l]) => k === 'guarantee' && /10-year warranty/.test(l)));
});
