// Internal work plan: stages in order with their trades, tasks and materials; materials sorted by order-by date
// from lead times (steel and made-to-measure windows weeks ahead, merchant stock two working days ahead).
import assert from 'node:assert/strict';
import test from 'node:test';
import { typescriptLoader } from './helpers/load-typescript.mjs';

const { workPlan, leadTime, addWorkingDays, workingDaysBetween } = typescriptLoader()('app/lib/takeoff/work-plan.ts');
const line = (stage, kind, rateKey, description, quantity, unit, total, extra = {}) => ({ key: `${stage}-${rateKey}`, area: 'Extension', package: 'Extension', stage, kind, rateKey, description, quantity, unit, unitPrice: 0, total, formula: '', source: 'COMPANY_RATE', confirmed: true, phase: 'FIRST_FIX', ...extra });
const lines = [
  line('Structure', 'LABOUR', 'knock_through', 'Form structural opening', 3, 'm', 1680, { gang: [{ trade: 'GENERAL_BUILDER', n: 2 }, { trade: 'LABOURER', n: 1 }], days: 3 }),
  line('Structure', 'MATERIAL', 'beam_203x133', '203 × 133 UB', 3.3, 'm', 300),
  line('Structure', 'SUPPORTING', 'padstone', 'Padstone', 2, 'each', 20),
  line('Windows', 'MATERIAL', 'bifold_alu', 'Aluminium bi-fold doors', 1, 'set', 4500),
  line('Windows', 'LABOUR', 'bifold_install', 'Fit bi-folds', 1, 'set', 600, { gang: [{ trade: 'CARPENTER', n: 2 }], days: 1 }),
  line('Windows', 'MATERIAL', 'tile_porcelain_600x600', 'Client tiles', 10, 'm2', 300, { clientSupplied: true }),
  line('Decoration', 'MATERIAL', 'paint_trade_10l', 'Trade emulsion 10 L', 2, 'tub', 80),
  line('Decoration', 'MATERIAL', 'paint_trade_10l', 'Trade emulsion 10 L', 1, 'tub', 40),
];
const programme = [
  { stage: 'Structure', label: 'Structure', days: 3, startDay: 1, endDay: 3, start: '2027-03-01', end: '2027-03-03' },
  { stage: 'Windows', label: 'Windows & doors', days: 1, startDay: 4, endDay: 4, start: '2027-03-04', end: '2027-03-04' },
  { stage: 'Empty', label: 'Nothing', days: 0, startDay: 5, endDay: 5 },
  { stage: 'Decoration', label: 'Decoration', days: 2, startDay: 5, endDay: 6, start: '2027-03-05', end: '2027-03-08' },
];

test('working days skip weekends', () => {
  assert.equal(addWorkingDays('2027-03-01', -1), '2027-02-26'); // Monday back to Friday
  assert.equal(addWorkingDays('2027-03-05', 1), '2027-03-08');
  assert.equal(workingDaysBetween('2027-02-26', '2027-03-01'), 1);
  assert.equal(workingDaysBetween('2027-03-01', '2027-02-26'), -1);
});

test('lead times by material', () => {
  assert.equal(leadTime('beam_203x133').days, 10);
  assert.equal(leadTime('Extension::bifold_alu').days, 25);
  assert.equal(leadTime('paint_trade_10l').days, 2);
});

test('steps keep programme order with trades, tasks and their own materials', () => {
  const plan = workPlan(lines, programme, { today: '2027-02-01', tradeNames: { GENERAL_BUILDER: 'General builder' }, stageStatus: { Structure: 'DONE' } });
  assert.deepEqual(plan.steps.map(s => s.label), ['Structure', 'Windows & doors', 'Decoration']);
  const st = plan.steps[0];
  assert.equal(st.status, 'DONE');
  assert.deepEqual(st.trades.map(t => [t.name, t.people, t.days]), [['General builder', 2, 3], ['Labourer', 1, 3]]);
  assert.match(st.tasks[0], /Form structural opening – 3 m/);
  assert.ok(st.before.some(b => /Engineer/.test(b)) && st.before.some(b => /10 working days/.test(b)));
  // Client-supplied items are not ours to order; the same material twice in a stage is added up.
  assert.equal(plan.steps[1].materials.length, 1);
  assert.equal(plan.steps[2].materials[0].quantity, 3);
});

test('order list sorts by order-by date and counts what is due or late', () => {
  const plan = workPlan(lines, programme, { today: '2027-02-15' });
  assert.deepEqual(plan.orderList.map(m => m.description), ['Aluminium bi-fold doors', '203 × 133 UB', 'Padstone', 'Trade emulsion 10 L']);
  const bifold = plan.orderList[0];
  assert.equal(bifold.orderBy, '2027-01-28'); // 25 working days before Thursday 4 March
  assert.ok(bifold.daysLeft < 0);
  assert.equal(plan.orderList[1].orderBy, '2027-02-15');
  assert.equal(plan.late, 1);
  assert.equal(plan.orderNow, 2); // bi-folds (late) and steel (today); padstone is due 25 Feb, 8 working days away
  const done = workPlan(lines, programme, { today: '2027-02-15', materials: [{ stage: 'Windows', label: '', stageStatus: 'NOT_STARTED', open: 0, confirmed: 1, total: 1, items: [{ itemKey: 'x', stage: 'Windows', description: 'Aluminium bi-fold doors', unit: 'set', quantity: 1, status: 'ORDERED' }] }] });
  assert.equal(done.orderList[0].status, 'ORDERED');
  assert.equal(done.late, 0);
});

test('without a start date the plan counts in programme days', () => {
  const plan = workPlan(lines, programme.map(({ start, end, ...r }) => r), { today: '2027-02-15' });
  assert.equal(plan.dated, false);
  assert.equal(plan.orderList[0].orderBy, undefined);
  assert.equal(plan.orderList[0].description, 'Aluminium bi-fold doors'); // 25 days before day 4 comes first
  assert.equal(plan.orderNow, 0);
});

test('progress moves with work ticked and materials bought, by value; 100% makes the stage done', () => {
  const load = typescriptLoader();
  const { autoProgress, taskKey } = load('app/lib/takeoff/work-plan.ts');
  const { stageProgress } = load('app/lib/takeoff/jobs.ts');
  const L = (stage, kind, description, total, quantity = 1, unit = 'm2', extra = {}) => ({ stage, kind, description, total, quantity, unit, rateKey: 'x', ...extra });
  const ls = [L('A', 'LABOUR', 'Board walls', 600, 20), L('A', 'MATERIAL', 'Plasterboard', 300, 10, 'sheet'), L('A', 'LABOUR', 'Skim', 100, 20),
    L('A', 'MATERIAL', 'Client tiles', 900, 5, 'm2', { clientSupplied: true }), L('B', 'LABOUR', 'Paint', 500)];
  const rows = [{ stage: 'A', label: 'Plastering', days: 2, startDay: 0, endDay: 1 }, { stage: 'B', label: 'Decorating', days: 2, startDay: 2, endDay: 3 }];
  const some = autoProgress(ls, [{ stage: 'A', task: taskKey(ls[0]) }], [{ stage: 'A', description: 'Plasterboard', unit: 'sheet', status: 'ORDERED' }]);
  assert.equal(some.get('A'), 90); // £600 work + £300 bought of £1,000 (client's tiles don't count)
  const p = stageProgress(rows, [], '2027-01-01', some);
  assert.deepEqual(p.stages.map(s => [s.status, s.percent]), [['IN_PROGRESS', 90], ['NOT_STARTED', 0]]);
  assert.equal(p.percent, 45);
  const all = autoProgress(ls, [{ stage: 'A', task: taskKey(ls[0]) }, { stage: 'A', task: taskKey(ls[2]) }], [{ stage: 'A', description: 'Plasterboard', unit: 'sheet', status: 'DELIVERED' }]);
  assert.equal(stageProgress(rows, [], '2027-01-01', all).stages[0].status, 'DONE');
  // Marked done by hand stays done; a hand-set percentage higher than the ticks is kept.
  const hand = stageProgress(rows, [{ stage: 'B', status: 'IN_PROGRESS', percent: 40, note: '' }, { stage: 'A', status: 'DONE', percent: 100, note: '' }], '2027-01-01', new Map([['B', 10]]));
  assert.deepEqual(hand.stages.map(s => [s.status, s.percent]), [['DONE', 100], ['IN_PROGRESS', 40]]);
});
