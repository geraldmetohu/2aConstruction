// "Describe the job": plain words → rooms, conversions, walls, projects and library jobs; then priced without errors.
import assert from 'node:assert/strict';
import { typescriptLoader } from './helpers/load-typescript.mjs';

const load = typescriptLoader();
const { describeJob, applyDescribe } = load('app/lib/takeoff/describe.ts');
const { calculateTakeoff } = load('app/lib/takeoff/engine.ts');
const { defaultTakeoffInput, takeoffInputSchema } = load('app/lib/takeoff/schema.ts');
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok -', name); };
const rooms = s => s.filter(x => x.room).map(x => x.room);
const price = text => { const s = describeJob(text); const i = applyDescribe(defaultTakeoffInput(), s); const r = calculateTakeoff(takeoffInputSchema.parse(i), {}); assert.ok(!r.warnings.some(w => /Missing (labour|material) rate|no longer in the job library/.test(w)), r.warnings.join(' | ')); assert.ok(r.totals.gross > 0, text); return { s, r }; };

test('conversion and a load-bearing knock-through', () => {
  const s = describeJob("Convert the bathroom into a bedroom and knock through from the kitchen to the dining room, it's a load bearing wall");
  const r = rooms(s);
  assert.deepEqual(r.find(x => x.name === 'Bedroom').works.convertFrom, 'BATHROOM');
  assert.equal(r.find(x => x.name === 'Kitchen').works.openUp, 'STEEL');
  assert.ok(!r.find(x => x.name === 'Kitchen').works.kitchenRefit, 'knocking through is not a new kitchen');
});
test('whole-house rewire, new kitchen, front roof tiles only', () => {
  const s = describeJob('New kitchen, rewire the house, re-tile the front of the roof only, tiles only nothing else');
  assert.ok(rooms(s).filter(r => r.works.electrics === 'REWIRE').length >= 6);
  assert.equal(rooms(s).find(r => r.name === 'Kitchen').works.kitchenRefit, true);
  const roof = s.find(x => x.pkg?.id === 'roofing'); assert.equal(roof.pkg.values.slopes, 'FRONT'); assert.equal(roof.pkg.values.battens, 'KEEP');
});
test('bathroom parts carry on to the next words', () => {
  const w = rooms(describeJob('Replace the bathroom floor tiles only and fit a new vanity basin'))[0].works;
  assert.equal(w.bathScope, 'PARTS'); assert.equal(w.bpFloor, 'TILES'); assert.equal(w.bpBasin, 'VANITY');
});
test('kitchen parts: quartz worktops and a tap', () => {
  const w = rooms(describeJob('kitchen worktops only, quartz, and new tap'))[0].works;
  assert.equal(w.kitchenScope, 'PARTS'); assert.equal(w.worktop, 'QUARTZ'); assert.equal(w.kpSink, 'TAP');
});
test('projects, windows and library jobs', () => {
  const s = describeJob('Rear dormer loft conversion, a double storey rear extension with bi-fold doors. Replace 6 windows, new front door. Vault the ceiling in the bedroom. Fix a leak and an extra skip');
  const ids = s.map(x => x.pkg?.id ?? x.job?.id ?? x.room?.name);
  for (const k of ['loft', 'extension', 'windows', 'vaulted_ceiling', 'leak_repair', 'skip']) assert.ok(ids.includes(k), `${k} in ${ids}`);
  assert.equal(s.find(x => x.pkg?.id === 'extension').pkg.values.extType, 'DOUBLE');
  assert.equal(s.find(x => x.pkg?.id === 'windows').pkg.values.windows, 6);
});
test('every description prices without missing rates', () => {
  for (const t of ['Convert the bathroom into a bedroom and knock through from the kitchen to the dining room, it\'s load bearing',
    'Turn the utility into a kitchen. Paint the hallway and landing. Fit 2 new radiators in the living room',
    'Split the bedroom with a stud wall, new carpet and skim the walls', 'change sockets and switches in the living room to black, new laminate floor',
    're-roof with new rafters and insulation', 'raise the roof of the back room by 0.6m', 'new bathroom with walk in shower']) price(t);
});
test('adding to a quote keeps what is there and names stay unique', () => {
  const base = applyDescribe(defaultTakeoffInput(), describeJob('new bathroom'));
  const more = applyDescribe(base, describeJob('bathroom floor tiles only'));
  assert.equal(more.rooms.filter(r => r.type === 'BATHROOM').length, 1, 'same bathroom updated, not doubled');
});
console.log(`\n${passed} describe-the-job tests passed`);
