// Bathrooms and roofs priced part by part: only what is chosen is priced, and full refits / full re-roofs are unchanged.
import assert from 'node:assert/strict';
import { typescriptLoader } from './helpers/load-typescript.mjs';

const load = typescriptLoader();
const { calculateTakeoff } = load('app/lib/takeoff/engine.ts');
const { defaultTakeoffInput, newRoom, takeoffInputSchema } = load('app/lib/takeoff/schema.ts');

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok -', name); };
const calc = (patch = {}) => { const i = defaultTakeoffInput(); return calculateTakeoff(takeoffInputSchema.parse({ ...i, ...patch, property: { ...i.property, ...patch.property }, prelims: { ...i.prelims, ...patch.prelims }, commercial: { ...i.commercial, ...patch.commercial } }), {}); };
const bath = (works, dims = {}) => calc({ packages: {}, rooms: [{ ...newRoom('BATHROOM'), name: 'Bathroom', length: 2.4, width: 1.8, height: 2.4, ...dims, works: { bathroomRefit: true, bathScope: 'PARTS', ...works } }] });
const roof = (values, patch = {}) => calc({ packages: { roofing: { enabled: true, values: { shape: 'GABLE', length: 8, depth: 7, pitch: 35, covering: 'CONCRETE', chimneys: 0, rainwater: false, ...values } } }, rooms: [], ...patch });
const is = (l, k) => l.rateKey === k || l.rateKey === `labour:${k}`;
const has = (r, k) => r.lines.some(l => is(l, k));
const qty = (r, k) => Math.round(r.lines.filter(l => is(l, k)).reduce((s, l) => s + l.quantity, 0) * 100) / 100;
const work = r => r.lines.filter(l => !/(Preliminaries|Running the job|Welfare|Waste|Scaffold|Snagging)/i.test(l.stage)).reduce((s, l) => s + l.total, 0);
const show = [];
const note = (name, r) => show.push(`${name.padEnd(62)} £${r.totals.gross.toFixed(2).padStart(10)}   (work £${work(r).toFixed(2)})`);

// ---------------------------------------------------------------- Bathroom
test('bathroom: floor only – old tiles up, new tiled floor, nothing else touched', () => {
  const r = bath({ bpRemoveFloor: 'TILES', bpFloor: 'TILES' });
  note('Bathroom – floor tiles only (2.4 × 1.8 m)', r);
  assert.equal(qty(r, 'tile_remove'), 4.32);
  assert.ok(has(r, 'tile_porcelain_600x600') && has(r, 'floor_tiling'));
  for (const k of ['sanitary_remove', 'sanitary_fit', 'shower_fit', 'plumb_first_fix_point', 'plumb_test', 'tanking_kit', 'suite_mid', 'extractor_fan']) assert.ok(!has(r, k), `no ${k}`);
  assert.ok(!r.lines.some(l => l.stage.endsWith('Decoration')), 'no painting');
  assert.ok(!r.lines.some(l => l.stage.endsWith('First fix') && /elec|socket|downlight/i.test(l.rateKey)), 'no electrics');
});

test('bathroom: wall tiles only – take off full height, board and re-tile', () => {
  const r = bath({ bpRemoveWallTiles: 'FULL', bpWallsAfter: 'BOARD', bpWallTiling: 'FULL' });
  note('Bathroom – wall tiles only, full height, re-boarded', r);
  const walls = 2 * (2.4 + 1.8) * 2.4 - 1.6;
  assert.ok(Math.abs(qty(r, 'tile_remove') - walls) < 0.01);
  assert.ok(!has(r, 'sanitary_fit') && !has(r, 'sanitary_remove') && !has(r, 'plumb_test'));
  assert.ok(has(r, 'plasterboard_moisture'), 'moisture board where the tiles came off');
});

test('bathroom: just a new basin, same place – no tiles, floor or tanking', () => {
  const r = bath({ bpRemoveBasin: true, bpBasin: 'VANITY' });
  note('Bathroom – swap the basin for a vanity unit', r);
  assert.equal(qty(r, 'sanitary_remove'), 1);
  assert.equal(qty(r, 'sanitary_fit'), 1);
  assert.ok(has(r, 'vanity_550') && has(r, 'basin_mixer'));
  assert.ok(!has(r, 'plumb_first_fix_point'), 'same position: reconnection only');
  for (const k of ['tile_remove', 'tanking_kit', 'tile_backer_board', 'wc_pack_cc', 'bath_acrylic_1700']) assert.ok(!has(r, k), `no ${k}`);
});

test('bathroom: client supplies the WC – fit only, no WC bought', () => {
  const r = bath({ bpRemoveWc: true, bpWc: 'CLIENT' });
  note('Bathroom – client\'s own WC fitted', r);
  assert.ok(!has(r, 'wc_pack_cc'));
  assert.equal(qty(r, 'sanitary_fit'), 1);
});

test('bathroom: bath out, walk-in shower in, moved – first fix, tanking only behind the shower', () => {
  const r = bath({ bpRemoveBath: true, bpRemoveWallTiles: 'WET_ZONES', bpShower: 'WALK_IN', bpPositions: 'MOVED', bpWallTiling: 'WET_ZONES', bpExtractor: true, bpDecorate: 'CEILING_WALLS' });
  note('Bathroom – bath out, walk-in shower in (new position)', r);
  assert.ok(has(r, 'shower_premium') && has(r, 'shower_fit'));
  assert.equal(qty(r, 'plumb_first_fix_point'), 1);
  assert.ok(qty(r, 'tile_backer') > 0 && qty(r, 'tile_backer') <= 4.2 + 0.01, 'tanking limited to the shower walls');
  assert.ok(has(r, 'extractor_fan'));
  assert.ok(r.lines.some(l => l.stage.endsWith('Decoration')));
  assert.ok(!has(r, 'bath_acrylic_1700'));
});

test('bathroom: make good again – everything out and back new, part by part', () => {
  const r = bath({ bpRemoveBath: true, bpRemoveBasin: true, bpRemoveWc: true, bpRemoveWallTiles: 'FULL', bpRemoveFloor: 'TILES', bpWallsAfter: 'BOARD',
    bpBath: 'NEW', bpShower: 'OVER_BATH', bpBasin: 'PEDESTAL', bpWc: 'NEW', bpTowelRail: 'NEW', bpWallTiling: 'FULL', bpFloor: 'TILES', bpCeiling: 'SKIM', bpExtractor: true, bpDecorate: 'CEILING' });
  note('Bathroom – everything out & new (by parts)', r);
  assert.equal(qty(r, 'sanitary_remove'), 3);
  assert.equal(qty(r, 'sanitary_fit'), 4);
  assert.ok(has(r, 'bath_screen') && has(r, 'shower_fit') && has(r, 'towel_rail') && has(r, 'wc_pack_cc') && has(r, 'basin_pedestal'));
});

test('bathroom: the full refit is exactly as before', () => {
  const full = calc({ packages: {}, rooms: [{ ...newRoom('BATHROOM'), name: 'Bathroom', length: 2.4, width: 1.8, height: 2.4, works: { bathroomRefit: true } }] });
  const same = calc({ packages: {}, rooms: [{ ...newRoom('BATHROOM'), name: 'Bathroom', length: 2.4, width: 1.8, height: 2.4, works: { bathroomRefit: true, bathScope: 'FULL', bpBath: 'NEW', bpFloor: 'TILES' } }] });
  note('Bathroom – full refit (unchanged)', full);
  assert.equal(full.totals.gross, same.totals.gross, 'part fields are ignored on a full refit');
  assert.ok(has(full, 'suite_mid'));
});

test('bathroom: nothing taken out – no skip for the bathroom', () => {
  const r = bath({ bpBasin: 'CLIENT' });
  assert.ok(!r.lines.some(l => l.rateKey === 'skip_8yd'), r.lines.filter(l => /skip/.test(l.rateKey)).map(l => l.description).join(' | '));
});

test('job library: bathroom by parts prices only what is ticked', () => {
  const r = calc({ packages: {}, rooms: [], smallJobs: [{ id: 'b', job: 'bathroom_parts', values: { length: 2, width: 1.7, bpRemoveFloor: 'NONE', bpFloor: 'NONE', bpRemoveShower: true, bpShower: 'TRAY' } }] });
  note('Job library – old shower out, new tray & door (2 × 1.7 m)', r);
  assert.ok(has(r, 'shower_tray_1200') && has(r, 'shower_door_1200'));
  assert.ok(!has(r, 'tile_remove'));
});

// ---------------------------------------------------------------- Roof
test('roof: front slope only, tiles only – no membrane, battens, ridge or scaffold at the back', () => {
  const r = roof({ slopes: 'FRONT', battens: 'KEEP', ridge: 'KEEP', structure: 'SOUND' });
  note('Roof – front slope, tiles only, nothing else touched', r);
  for (const k of ['breather_membrane', 'eaves_protector', 'ridge_tile', 'rafter_repair', 'loft_wool_270', 'pir_100']) assert.ok(!has(r, k), `no ${k}`);
  assert.ok(!has(r, 'batten_25x50'), 'no battens');
  const sc = r.lines.find(l => is(l, 'scaffold_area'));
  assert.ok(sc && /^front:/.test(sc.formula) && !/rear/.test(sc.formula), `front scaffold only: ${sc?.formula}`);
});

test('roof: one slope with new rafters and insulation between them', () => {
  const r = roof({ slopes: 'REAR', structure: 'RENEW', rafterInsulation: 'BETWEEN' });
  note('Roof – rear slope, new rafters, PIR between rafters', r);
  assert.ok(has(r, 'roof_restructure') && has(r, 'pir_100') && has(r, 'insulation_fit') && has(r, 'breather_membrane'));
});

test('roof: warm roof insulation over the rafters, ridge re-bedded', () => {
  const r = roof({ rafterInsulation: 'OVER', ridge: 'REBED' });
  note('Roof – whole roof, warm-roof PIR, ridge re-bedded', r);
  assert.ok(has(r, 'pir_120') && has(r, 'ridge_rebed') && !has(r, 'ridge_tile'));
});

test('roof: the default re-roof is exactly as before', () => {
  const a = roof({}), b = roof({ battens: 'RENEW', ridge: 'RENEW', rafterInsulation: 'NONE' });
  note('Roof – whole roof, standard re-roof (unchanged)', a);
  assert.equal(a.totals.gross, b.totals.gross);
});

test('job library: re-roof tiles only and with insulation', () => {
  const only = calc({ packages: {}, rooms: [], smallJobs: [{ id: 'r', job: 'reroof', values: { area: 30, battens: 'KEEP', ridgeWork: 'KEEP' } }] });
  const ins = calc({ packages: {}, rooms: [], smallJobs: [{ id: 'r', job: 'reroof', values: { area: 30, insulation: 'BETWEEN', rafters: 12 } }] });
  note('Job library – 30 m² tiles only', only);
  note('Job library – 30 m² re-roof + PIR + 12 m rafters', ins);
  assert.ok(!has(only, 'breather_membrane') && !has(only, 'ridge_tile'));
  assert.ok(has(ins, 'pir_100') && has(ins, 'rafter_repair'));
});

// ---------------------------------------------------------------- Kitchen
const kit = (works, dims = {}) => calc({ packages: {}, rooms: [{ ...newRoom('KITCHEN'), name: 'Kitchen', length: 4, width: 3, height: 2.4, ...dims, works: { kitchenRefit: true, kitchenScope: 'PARTS', ...works } }] });
test('kitchen: worktops only – old tops off, new laminate on, nothing else', () => {
  const r = kit({ kpStrip: 'WORKTOPS', kpWorktops: 'NEW', baseRun: 4 });
  note('Kitchen – worktops only (4 m laminate)', r);
  assert.ok(has(r, 'worktop_laminate') && has(r, 'worktop_fit'));
  for (const k of ['base_unit_mid', 'wall_unit_mid', 'sink_tap', 'kitchen_plumbing', 'hood_duct_kit', 'strip_kitchen', 'appliance_fit']) assert.ok(!has(r, k), `no ${k}`);
  assert.ok(!r.lines.some(l => /elec_|socket/.test(l.rateKey)), 'no electrics');
});
test('kitchen: new doors & handles on the existing units', () => {
  const r = kit({ kpDoors: 'NEW', kpDoorCount: 18 });
  note('Kitchen – 18 new doors & fronts with handles', r);
  assert.equal(qty(r, 'kitchen_front'), 18); assert.equal(qty(r, 'kitchen_door_swap'), 18); assert.ok(has(r, 'cabinet_handle'));
  assert.ok(!has(r, 'worktop_laminate') && !has(r, 'base_unit_mid'));
});
test('kitchen: new tap only, and sink with splashback', () => {
  const tap = kit({ kpSink: 'TAP' });
  note('Kitchen – new tap only', tap);
  assert.ok(has(tap, 'kitchen_mixer') && has(tap, 'tap_replace') && !has(tap, 'sink_tap'));
  const sink = kit({ kpSink: 'NEW', kpSplashback: 'RUN', kpStripTiles: true });
  note('Kitchen – new sink & tap + new splashback', sink);
  assert.ok(has(sink, 'sink_tap') && has(sink, 'tile_remove'));
});
test('kitchen: the full kitchen is exactly as before', () => {
  const room = w => calc({ packages: {}, rooms: [{ ...newRoom('KITCHEN'), name: 'Kitchen', length: 4, width: 3, height: 2.4, works: { kitchenRefit: true, ...w } }] });
  assert.equal(room({}).totals.gross, room({ kpWorktops: 'NEW', kpDoors: 'NEW', kpSink: 'TAP' }).totals.gross);
});

// ---------------------------------------------------------------- Electrics
test('electrics: change fittings only – faceplates & light fittings, no cables or chasing', () => {
  const r = calc({ packages: {}, rooms: [{ ...newRoom('LIVING'), name: 'Living room', works: { jobs: 'ELECTRICS', electrics: 'SWAP', swapFinish: 'socket_black', sockets: 6, switches: 2, pendants: 1, downlights: 4 } }] });
  note('Living room – 6 sockets, 2 switches, 5 lights changed (black)', r);
  assert.equal(qty(r, 'socket_black'), 6); assert.equal(qty(r, 'switch_black'), 2);
  assert.equal(qty(r, 'elec_accessory_swap'), 8); assert.equal(qty(r, 'light_fitting_swap'), 5);
  assert.ok(!has(r, 'elec_socket') && !has(r, 'cable_25'), 'no new points or cable');
});

// ---------------------------------------------------------------- Windows
const win = values => calc({ packages: { windows: { enabled: true, values } }, rooms: [] });
test('windows: glass only and sash overhaul – frames kept', () => {
  const r = win({ glassOnly: 4, sashOverhaul: 2 });
  note('Windows – 4 misted units + 2 sashes overhauled', r);
  assert.equal(qty(r, 'sealed_unit'), 4); assert.equal(qty(r, 'sash_overhaul'), 2); assert.ok(!has(r, 'window_replace'));
});
test('windows: mixed types, new boards, re-plastered reveals', () => {
  const r = win({ type: 'SASH', windows: 3, type2: 'UPVC', windows2: 4, boards: 'NEW', reveals: 'PLASTER', egress: 2 });
  note('Windows – 3 sash front + 4 uPVC rear, boards & reveals', r);
  assert.equal(qty(r, 'window_sash'), 3); assert.equal(qty(r, 'window_upvc'), 4); assert.equal(qty(r, 'window_board_fit'), 7);
  const plain = win({ windows: 7 }), same = win({ windows: 7, boards: 'KEEP', reveals: 'SEAL', type2: 'NONE', windows2: 5 });
  assert.equal(plain.totals.gross, same.totals.gross, 'defaults unchanged');
});

// ---------------------------------------------------------------- Ceilings & roof height
const job = (id, values) => calc({ packages: {}, rooms: [], smallJobs: [{ id: 'j', job: id, values }] });
test('vaulted ceiling: collar ties or steel ridge, insulated, gables plastered', () => {
  const c = job('vaulted_ceiling', { length: 4, width: 3.5, pitch: 40 });
  const st = job('vaulted_ceiling', { length: 4, width: 3.5, pitch: 40, support: 'STEEL', roofWindows: 2 });
  note('Vault a 4 × 3.5 m ceiling – collar ties', c);
  note('Vault a 4 × 3.5 m ceiling – steel ridge + 2 Veluxes', st);
  assert.ok(has(c, 'collar_tie_fit') && has(c, 'pir_plasterboard_52') && has(c, 'ceiling_joist_remove'));
  assert.ok(has(st, 'beam_203x133') && has(st, 'roof_window') && !has(st, 'collar_tie_fit'));
});
test('raise a roof: walls built up, new flat or pitched roof, inside made good', () => {
  const flat = job('raise_roof', { length: 4, width: 3, raise: 0.6, walls: 10 });
  const pitched = job('raise_roof', { length: 4, width: 3, raise: 0.9, walls: 10, roof: 'PITCHED', wallType: 'RENDER' });
  note('Raise a 4 × 3 m room by 0.6 m – brick, EPDM flat roof', flat);
  note('Raise a 4 × 3 m room by 0.9 m – rendered, tiled lean-to', pitched);
  assert.equal(qty(flat, 'facing_brickwork'), 6); assert.ok(has(flat, 'epdm_system') && has(flat, 'flat_roof_structure') && has(flat, 'cavity_tray_fit'));
  assert.ok(has(pitched, 'rafter_frame') && has(pitched, 'render_beads') && !has(pitched, 'epdm_system'));
});

// ---------------------------------------------------------------- Rooms: doors, radiators, part walls
const roomOnly = (type, works) => calc({ packages: {}, rooms: [{ ...newRoom(type), name: 'Room', length: 4, width: 3.5, height: 2.4, works }] });
test('doors: client buys oak doors, hung in the existing frames', () => {
  const r = roomOnly('BEDROOM', { jobs: 'JOINERY', newSkirting: false, newDoors: 2, doorType: 'door_oak_solid', doorBy: 'CLIENT', doorFit: 'KEEP' });
  note('2 client doors hung in existing frames', r);
  assert.equal(qty(r, 'door_hang_only'), 2); assert.ok(!has(r, 'door_oak_solid') && !has(r, 'door_lining') && !has(r, 'handle_set'));
  const ours = roomOnly('BEDROOM', { jobs: 'JOINERY', newSkirting: false, newDoors: 2, doorType: 'door_oak_solid' });
  note('2 new solid oak doors with linings', ours);
  assert.equal(qty(ours, 'door_oak_solid'), 2); assert.ok(has(ours, 'door_lining') && has(ours, 'door_hang'));
});
test('radiators: swap like for like, or new position with the chosen radiator', () => {
  const sw = roomOnly('BEDROOM', { jobs: 'HEATING', newRadiators: 1, radWork: 'SWAP', radType: 'rad_t22_600x800' });
  note('Swap 1 radiator (600 × 800) like for like', sw);
  assert.equal(qty(sw, 'radiator_replace'), 1); assert.ok(has(sw, 'rad_t22_600x800') && !has(sw, 'pipe_cu_15'));
  const nw = roomOnly('BEDROOM', { jobs: 'HEATING', newRadiators: 1, radType: 'radiator_column' });
  assert.ok(has(nw, 'radiator_column') && has(nw, 'pipe_cu_15') && !has(nw, 'radiator'));
  const def = roomOnly('BEDROOM', { jobs: 'HEATING', newRadiators: 1 });
  assert.ok(has(def, 'radiator'), 'default unchanged');
});
test('plastering & painting: one wall only', () => {
  const one = roomOnly('LIVING', { jobs: 'PLASTER,PAINT', walls: 'SKIM', ceiling: 'NONE', wallsArea: 8.4, paintWallsArea: 8.4, paintCeiling: false, paintSkirting: false, paintDoors: false });
  note('Skim & paint one wall (8.4 m²)', one);
  assert.ok(one.lines.some(l => /skim/i.test(l.rateKey) && Math.abs(l.quantity - 8.4) < 0.01), 'skim 8.4 m²');
  const all = roomOnly('LIVING', { jobs: 'PLASTER,PAINT', walls: 'SKIM', ceiling: 'NONE' });
  assert.ok(all.totals.gross > one.totals.gross);
});

test('no two questions share a name (rooms, projects, job library)', () => {
  const { roomFields } = load('app/lib/takeoff/modules/rooms.ts'); const { SMALL_JOBS } = load('app/lib/takeoff/small-jobs.ts'); const { workPackages } = load('app/lib/takeoff/modules/index.ts');
  const dup = fs => fs.map(f => f.key).filter((k, i, a) => a.indexOf(k) !== i);
  assert.deepEqual(dup(roomFields), []);
  for (const j of SMALL_JOBS) assert.deepEqual(dup(j.fields), [], j.id);
  for (const p of workPackages) assert.deepEqual(dup(p.fields), [], p.id);
});

// ---------------------------------------------------------------- Conversions, joining & splitting rooms, no repeats
const conv = (type, works, extra = {}) => calc({ packages: {}, rooms: [{ ...newRoom(type), name: 'Room', length: 3, width: 2.5, height: 2.4, ...extra, works }], ...extra.patch });
test('bathroom → bedroom: suite out, tiles off, services capped, then made good as a bedroom', () => {
  const r = conv('BEDROOM', { convertFrom: 'BATHROOM', walls: 'SKIM', flooring: 'CARPET' });
  note('Bathroom → bedroom (strip, cap, skim, carpet, paint)', r);
  assert.ok(has(r, 'strip_bathroom') && has(r, 'services_cap') && has(r, 'tile_remove'));
  assert.ok(r.lines.some(l => /skim/.test(l.rateKey)) && has(r, 'carpet') || r.lines.some(l => /carpet/i.test(l.description)));
});
test('bedroom → bathroom: new soil connection, fittings get new supplies', () => {
  const r = conv('BATHROOM', { convertFrom: 'DRY', bathroomRefit: true, bathScope: 'PARTS', bpShower: 'TRAY', bpBasin: 'PEDESTAL', bpWc: 'NEW', bpWallTiling: 'WET_ZONES', bpFloor: 'LVT', bpExtractor: true });
  note('Bedroom → shower room (by parts)', r);
  assert.ok(has(r, 'soil_stack_extend'));
  assert.equal(qty(r, 'plumb_first_fix_point'), 3, 'new positions for shower, basin, WC');
  assert.ok(!has(r, 'strip_bathroom') && !has(r, 'services_cap'));
});
test('utility → kitchen: old units out once, the new kitchen fitted', () => {
  const r = conv('KITCHEN', { convertFrom: 'UTILITY', kitchenRefit: true, strip: 'FULL' });
  note('Utility → kitchen (full kitchen)', r);
  assert.equal(qty(r, 'strip_kitchen'), 1);
  assert.ok(!r.lines.some(l => l.rateKey === 'labour:strip_out' && /old kitchen/.test(l.formula)), 'kitchen not stripped twice');
  assert.ok(!has(r, 'services_cap'), 'services stay for a kitchen');
});
test('kitchen → dining room: units out, services capped', () => {
  const r = conv('DINING', { convertFrom: 'KITCHEN', walls: 'MAKE_GOOD' });
  assert.ok(has(r, 'strip_kitchen') && has(r, 'services_cap'));
});
test('join two rooms: take down a stud wall or a load-bearing wall with a steel', () => {
  const stud = conv('LIVING', { jobs: 'WALLS', openUp: 'PARTITION', openUpLength: 3.5 });
  const steel = conv('LIVING', { jobs: 'WALLS', openUp: 'STEEL', openUpLength: 3.5 });
  note('Join two rooms – take down a 3.5 m stud wall', stud);
  note('Join two rooms – 3.5 m load-bearing wall out, steel in', steel);
  assert.ok(stud.lines.some(l => l.area === 'Room' && /remove_partition|wall_remove|stud/.test(l.rateKey)));
  assert.ok(steel.lines.some(l => l.area === 'Room' && /^beam_|^ub_|^uc_/.test(l.rateKey)), 'steel beam in the room');
});
test('split a room: new partition with a doorway & door', () => {
  const r = conv('BEDROOM', { jobs: 'WALLS', openUp: 'NONE', newWall: 3, newWallDoor: true });
  note('Split a room – 3 m stud wall with a door', r);
  assert.ok(has(r, 'stud_wall') && has(r, 'door_lining'));
});
test('no repeats: one drain-down for all the plumbing, one ceiling pull-down per room', () => {
  const two = calc({ packages: {}, rooms: [
    { ...newRoom('BATHROOM'), name: 'Bathroom', works: { bathroomRefit: true, bathScope: 'PARTS', bpRemoveBasin: true, bpBasin: 'VANITY' } },
    { ...newRoom('ENSUITE'), name: 'En-suite', works: { bathroomRefit: true, bathScope: 'PARTS', bpRemoveWc: true, bpWc: 'NEW' } }] });
  assert.equal(two.lines.filter(l => l.rateKey === 'labour:plumb_test').length, 1, 'one drain-down');
  assert.ok(two.assumptions.some(a => /drained down, tested and refilled once/.test(a)));
  const lowered = calc({ packages: { loft: { enabled: true, values: { lowerCeiling: true } } }, rooms: [{ ...newRoom('BATHROOM'), name: 'Bath', floor: 'FIRST', works: { bathroomRefit: true, bathScope: 'PARTS', bpRemoveCeiling: true } }] });
  assert.equal(lowered.lines.filter(l => l.area === 'Bath' && l.rateKey === 'labour:ceiling_pull_down').length, 1, 'ceiling pulled down once');
});
test('no repeats: a library job that repeats the room\'s own work is flagged', () => {
  const r = calc({ packages: {}, rooms: [{ ...newRoom('BATHROOM'), name: 'Bathroom', works: { bathroomRefit: true } }], smallJobs: [{ id: 's', job: 'bathroom_strip', area: 'Bathroom', values: {} }] });
  assert.ok(r.warnings.some(w => /already priced in the room's own work/.test(w)), r.warnings.join(' | '));
});

console.log(`\n${passed} customisable-job tests passed\n`);
console.log(show.join('\n'));
