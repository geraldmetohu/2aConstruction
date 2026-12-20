// Takeoff calculator: formulas per project and room, labour price list, painting,
// tiles, roofline, material choices, client supplies, phases, pricing priority and
// the customer projection. Pure modules only – no database or network.
import assert from 'node:assert/strict';
import { typescriptLoader } from './helpers/load-typescript.mjs';

const load = typescriptLoader();
const { calculateTakeoff, customerTakeoff } = load('app/lib/takeoff/engine.ts');
const { defaultTakeoffInput, newRoom, takeoffInputSchema } = load('app/lib/takeoff/schema.ts');
const { loftGeometry } = load('app/lib/takeoff/modules/loft.ts');
const { workPackages } = load('app/lib/takeoff/modules/index.ts');
const { roomFields, roomGeometry } = load('app/lib/takeoff/modules/rooms.ts');
const { readValues, toSpec } = load('app/lib/takeoff/package.ts');
const { defaultRateBook, mergeRateBook, materialVariants, variantGroupOf } = load('app/lib/takeoff/ratebook.ts');
const { takeoffToQuoteLines } = load('app/lib/takeoff/quote-lines.ts');
const { mergeMaterials } = load('app/lib/takeoff/merge-view.ts');
const { WORK_PHASES } = load('app/lib/takeoff/types.ts');
const { phaseOf } = load('app/lib/takeoff/engine.ts');
const { quoteLineSchema } = load('app/lib/quotes/schema.ts');
const { buildDocuments, workingDate } = load('app/lib/takeoff/documents.ts');
const { defaultCompany } = load('app/lib/takeoff/company.ts');

let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok -', name); };
const base = () => defaultTakeoffInput();
const calc = (patch = {}, prices = {}, rates) => {
  const i = base();
  const input = takeoffInputSchema.parse({ ...i, ...patch, property: { ...i.property, ...patch.property }, prelims: { ...i.prelims, ...patch.prelims }, commercial: { ...i.commercial, ...patch.commercial } });
  return calculateTakeoff(input, prices, rates);
};
const run = (packages, patch = {}, prices = {}) => calc({ ...patch, packages }, prices);
const loft = (values = {}, patch = {}) => run({ loft: { enabled: true, values } }, patch);
const only = (id, values = {}, patch = {}) => run({ [id]: { enabled: true, values } }, patch);
const room = (type, works = {}, extra = {}) => ({ ...newRoom(type), works, ...extra });
const rooms = (list, patch = {}, prices = {}) => calc({ ...patch, packages: {}, rooms: list }, prices);
const lines = (r, pred) => r.lines.filter(pred);
const key = (r, k, stage) => r.lines.find(l => l.rateKey === k && (!stage || l.stage.endsWith(stage)));
const byDesc = (r, text) => r.lines.find(l => l.description.includes(text));
const sum = (xs, f) => xs.reduce((s, x) => s + f(x), 0);
const near = (a, b, msg, eps = 0.02) => assert.ok(Math.abs(a - b) <= eps, `${msg ?? ''} ${a} ≠ ${b}`);

// ---------------- Loft (company rules) ----------------
test('loft geometry follows the company formulas', () => {
  const g = loftGeometry(5, 7, 2.4);
  assert.equal(g.floorJoists, 23);
  near(g.rafterLength, 2.4 / Math.sin(Math.PI / 4), '', 1e-6);
  near(g.flatRoofLength, 4.6, '', 1e-6);
  assert.equal(loftGeometry(5.1, 7, 2.4).floorJoists, 24);
});

test('company demolition price and days depend on house type (one price by house type)', () => {
  for (const [type, price, days] of [['TERRACED', 2700, 3], ['SEMI_OR_END', 3300, 4], ['DETACHED', 4200, 5]]) {
    const d = key(loft({ pricing: 'COMPANY' }, { property: { houseType: type } }), `labour:demolition_${type}`);
    assert.equal(d.total, price); assert.equal(d.days, days);
  }
});

test('hip to gable: tile-hung timber gable, front slope re-tiled where needed, scaffold to the side and front', () => {
  const opts = { property: { houseType: 'SEMI_OR_END', width: 5.6, length: 7.8, storeys: 2 } };
  const tile = loft({ loftType: 'HIP_TO_GABLE', gables: 1, loftHeight: 2.3, gableFinish: 'TIMBER_TILE' }, opts);
  assert.equal(key(tile, 'plain_tile', 'Roof structure').quantity, Math.ceil(Math.round(7.8 * 2.3 / 2 * 100) / 100 * 60 * 1.05), 'gable area × 60 plain tiles + 5%, whole tiles');
  assert.ok(!key(tile, 'clad_tile_hanging'), 'tile hanging is bought as real products, not one m² line');
  assert.ok(key(tile, 'labour:tile_hanging', 'Roof structure') && !key(tile, 'render_krend'), 'tile hung, not rendered');
  assert.ok(!key(tile, 'timber_gable_kit') && key(tile, 'hardie_backer_12'), 'timber frame bought as studs, ply, membrane, board & insulation');
  const rear = loft({ loftType: 'REAR_DORMER' }, opts);
  const scaff = r => key(r, 'scaffold_area').quantity;
  assert.ok(scaff(tile) > scaff(rear), 'hip to gable scaffolds the side elevation too');
  assert.ok(!key(tile, 'labour:roof_tiling_concrete', 'Front roof re-tiling'));
  const re = loft({ loftType: 'HIP_TO_GABLE', gables: 1, loftHeight: 2.3, gableFinish: 'TIMBER_TILE', frontRetile: true, retileNewTiles: 30 }, opts);
  const slope = 2.3 / Math.sin(Math.PI / 4);
  // The new slope where the hip was is built and tiled with the roof structure: only the existing front slope is re-tiled.
  const front = 5.6 * slope - (7.8 / 2) * slope / 2;
  near(key(re, 'labour:roof_tiling_concrete', 'Front roof re-tiling').quantity, front, 'front slope', 0.02);
  near(key(re, 'labour:strip_roof_cover', 'Front roof re-tiling').quantity, front, 'stripped', 0.02);
  assert.equal(key(re, 'tile_concrete', 'Front roof re-tiling').quantity, Math.ceil(Math.round(front * 100) / 100 * 10 * 0.3 * 1.05), '30% new tiles + 5%');
  for (const k of ['breather_membrane', 'batten_25x50', 'ridge_tile', 'fascia_200', 'soffit_200', 'gutter_halfround', 'labour:fascia_gutter']) assert.ok(key(re, k, 'Front roof re-tiling'), k);
  assert.ok(!key(re, 'hip_iron', 'Front roof re-tiling'), 'a semi has no hip left after the hip to gable');
  assert.ok(scaff(re) > scaff(tile), 'front elevation scaffolded for the re-tiling');
  assert.ok(re.scope.some(x => /Front roof/.test(x)));
});

test('the same material or job twice in one stage is one line (order list), quantities added', () => {
  const r = loft({ loftType: 'REAR_DORMER', fitOut: true, ensuite: false });
  const pb = lines(r, l => l.rateKey === 'plasterboard_125' && l.stage.endsWith('Plastering'));
  assert.equal(pb.length, 1, 'one plasterboard line'); assert.match(pb[0].formula, / \+ /);
  assert.equal(lines(r, l => l.rateKey === 'multifinish' && l.stage.endsWith('Plastering')).length, 1, 'one plaster line');
  const skim = lines(r, l => l.rateKey === 'labour:skim' && l.stage.endsWith('Plastering'));
  assert.equal(skim.length, 1, 'one skim labour line');
  near(skim[0].total, skim[0].quantity * skim[0].unitPrice, 'skim total', 0.02);
  for (const l of r.lines) assert.ok(Number.isFinite(l.total) && l.total >= 0, l.description);
});

test('radiators and towel rails: every common size can be chosen, at retail prices', () => {
  const { materialVariants: mv } = { materialVariants };
  const rad = variantGroupOf('radiator'), rail = variantGroupOf('towel_rail');
  assert.ok(rad.keys.length > 60 && rad.keys.includes('rad_t22_600x1600') && rad.keys.includes('rad_t11_600x600') && rad.keys.includes('rad_t21_500x1000'));
  assert.ok(rail.keys.length > 20 && rail.keys.includes('towel_rail_black_500x1200'));
  const rb = defaultRateBook;
  assert.ok(rb.materials.radiator.price > 100, 'type 22 600 × 1000 at the retail price');
});

test('steel beams: cut, holes, one cleat per joint, anchors, packers and primer are priced', () => {
  const v = { beams: true, beamCount: 2, beam1Size: '203x203', beam1Length: 6, beam1EndA: 'PADSTONE_PLATE', beam1EndB: 'PADSTONE_PLATE', beam2Size: '152x152', beam2Length: 4, beam2EndA: 'PLATE', beam2EndB: 'STEEL' };
  const r = loft(v);
  assert.equal(key(r, 'steel_cut').quantity, 2);
  assert.equal(key(r, 'steel_hole').quantity, Math.ceil(6 / 0.6) + Math.ceil(4 / 0.6) + 4, 'plate bolt holes + 4 per steel joint');
  assert.equal(lines(r, l => l.rateKey === 'steel_cleat').length, 1, 'cleat priced once'); assert.equal(key(r, 'steel_cleat').quantity, 1); assert.equal(lines(r, l => l.rateKey === 'labour:steel_connection').length, 1, 'joint bolted once');
  assert.equal(key(r, 'resin_stud_m12').quantity, Math.ceil(3 * 2 / 5), '3 plate ends × 2 studs');
  for (const k of ['steel_packers', 'steel_primer', 'chemical_anchor_300']) assert.ok(key(r, k), k);
  assert.equal(key(r, 'beam_203x203').unitPrice, 94.5, 'stockist price per metre');
});

test('roof strip-out by parts: measured from the roof that comes off, a hip end adds its own parts', () => {
  const opts = { property: { houseType: 'SEMI_OR_END', width: 5.6, length: 7.8 } };
  const dormer = loft({ loftType: 'REAR_DORMER', loftHeight: 2.3 }, opts);
  const hip = loft({ loftType: 'HIP_TO_GABLE', gables: 1, loftHeight: 2.3 }, opts);
  assert.ok(!key(dormer, 'labour:demolition_SEMI_OR_END'), 'no lump price when priced by parts');
  const slant = Math.sqrt(3.9 ** 2 + 2.3 ** 2), rear = Math.round(5.6 * slant * 100) / 100, hipA = Math.round(7.8 * slant / 2 * 100) / 100;
  near(key(dormer, 'labour:strip_roof_cover').quantity, rear, 'rear slope', 0.011);
  near(key(hip, 'labour:strip_roof_cover').quantity, rear + hipA, 'rear slope + hip end', 0.011);
  assert.ok(!key(dormer, 'labour:strip_hip_end') && key(hip, 'labour:strip_hip_end').quantity === 1);
  assert.ok(key(hip, 'labour:gable_frame') && !key(hip, 'labour:hip_to_gable'), 'the hip is not paid for twice');
  assert.ok(key(loft({ loftType: 'HIP_TO_GABLE', pricing: 'COMPANY' }, opts), 'labour:hip_to_gable'));
  near(key(hip, 'labour:strip_eaves').quantity, 5.6 + 7.8, 'eaves', 0.011);
  for (const k of ['strip_loft_clear', 'strip_protect', 'strip_roof_structure', 'strip_temp_weathering']) assert.ok(key(dormer, `labour:${k}`), k);
  const strip = r => r.lines.filter(l => /::labour:strip_/.test(l.lineId ?? '')).reduce((s, l) => s + l.total, 0);
  assert.ok(strip(hip) > strip(dormer) + 1500, `hip to gable strip-out costs more (${strip(hip)} vs ${strip(dormer)})`);
  // Parts can be left out.
  const lean = loft({ loftType: 'REAR_DORMER', stripLoftClear: false, stripProtect: false, stripWeathering: false }, opts);
  assert.ok(!key(lean, 'labour:strip_loft_clear') && !key(lean, 'labour:strip_temp_weathering'));
});

test('loft beams: each beam has its own size and length (0 = width + 20 cm)', () => {
  const r = loft({ beamCount: 2, beam1Size: '203x203', beam2Size: '152x152', beam2Length: 4 });
  assert.equal(key(r, 'beam_203x203').quantity, 5.2);
  assert.equal(key(r, 'beam_152x152').quantity, 4);
  assert.equal(key(r, 'padstone', 'Beam preparation').quantity, 4);
  assert.equal(key(r, 'beam_transport').total, 200);
  assert.equal(key(r, 'beam_bolts').quantity, Math.ceil(5.2 / 0.6) + Math.ceil(4 / 0.6));
  assert.equal(key(r, 'intumescent').quantity, 9.2);
  const c = loft({ pricing: 'COMPANY', beamCount: 2, beam1Size: '203x203', beam2Size: '152x152', beam2Length: 4 });
  assert.equal(key(c, 'labour:beam_prep_small').total, 600);
  assert.equal(key(c, 'labour:beam_install').total, 1450);
  assert.equal(key(loft({ pricing: 'COMPANY', beamCount: 5 }), 'labour:beam_prep_large').total, 1200);
  // By parts: each beam end into masonry, each beam lifted and fixed.
  assert.equal(key(r, 'labour:beam_pocket').quantity, 4);
  assert.equal(key(r, 'labour:beam_lift').quantity, 2);
  assert.equal(key(r, 'labour:beam_lift_heavy').quantity, 1, 'the 203 × 203 is heavy');
  assert.equal(key(r, 'labour:beam_fix').quantity, 2);
  const steelEnd = loft({ beamCount: 1, beam1EndB: 'STEEL' });
  assert.equal(key(steelEnd, 'labour:beam_pocket').quantity, 1, 'an end bolted to another steel needs no pocket');
});

test('floor joists, boarding sheets +2 and labour', () => {
  const r = loft({ joistSize: '47x150', boarding: 'PLYWOOD' });
  assert.equal(byDesc(r, 'Floor joists –').quantity, 161);
  assert.equal(key(r, 'plywood_18').quantity, Math.ceil(35 / 2.88) + 2);
  assert.equal(key(loft(), 'floorboard_18').quantity, Math.ceil(35 / 0.72) + 2);
  const c = loft({ pricing: 'COMPANY', joistSize: '47x150', boarding: 'PLYWOOD' });
  assert.equal(key(c, 'labour:floor_joists').total, 4300);
  assert.equal(key(c, 'labour:floor_boarding').total, 800);
  // By parts: per joist, per m² of boarding, strutting and straps.
  assert.equal(key(r, 'labour:joist_fit').quantity, 23);
  assert.equal(key(r, 'labour:floor_board_fit').quantity, 35);
  assert.ok(key(r, 'labour:strutting_fit') && key(r, 'labour:restraint_fit') && key(r, 'labour:floor_level_check'));
  assert.ok(!key(r, 'labour:floor_joists'));
});

test('a single-storey roof (side extension) gets its own low scaffold, not the whole house', () => {
  const values = { where: 'SINGLE', shape: 'MONO', length: 6.5, depth: 2.4, pitch: 30, covering: 'CONCRETE', chimneys: 0 };
  const r = run({ roofing: { enabled: true, values } }, { property: { houseType: 'SEMI_OR_END', width: 5.7, length: 7.8, storeys: 2 } });
  const own = r.lines.find(l => l.rateKey === 'scaffold_area' && l.stage.endsWith('Roof scaffold'));
  assert.equal(own.quantity, Math.ceil((6.5 + 1.2) * 3.7));
  assert.ok(!r.lines.find(l => l.rateKey === 'scaffold_area' && l.stage.endsWith(' · Scaffolding')), 'no house scaffold for a single-storey roof on its own');
  const main = run({ roofing: { enabled: true, values: { ...values, where: 'MAIN' } } }, { property: { houseType: 'SEMI_OR_END', width: 5.7, length: 7.8, storeys: 2 } });
  assert.ok(main.lines.find(l => l.rateKey === 'scaffold_area' && l.stage.endsWith(' · Scaffolding')));
});

test('roof structure by parts: m² of slope, flat roof and dormer walls instead of days', () => {
  const r = loft({ loftType: 'REAR_DORMER' });
  assert.ok(key(r, 'labour:rafter_frame') && key(r, 'labour:flat_roof_frame') && key(r, 'labour:dormer_wall_frame'));
  assert.ok(!key(r, 'labour:roof_structure_day'));
  assert.ok(key(loft({ pricing: 'COMPANY' }), 'labour:roof_structure_day'));
});

test('roof structure: rafters, flat roof joists, firrings, sheets ÷ 2.8', () => {
  const r = loft({ frontWindows: 2, flatWindows: 1 });
  assert.ok(byDesc(r, 'Front roof rafters').formula.includes('25 rafters'));
  assert.equal(byDesc(r, 'Flat roof joists').quantity, 124.2);
  for (const k of ['osb_12', 'pir_150', 'osb_18']) assert.equal(key(r, k, 'Roof structure').quantity, 9);
});

test('loft fit-out adds stairs, fire safety, plaster and paint; shell only does not', () => {
  const r = loft(), shell = loft({ fitOut: false });
  for (const k of ['staircase', 'door_fire', 'smoke_alarm', 'multifinish']) assert.ok(key(r, k), `missing ${k}`);
  assert.ok(!key(shell, 'staircase'));
  assert.ok(shell.totals.gross < r.totals.gross);
});

// ---------------- Extension ----------------
test('extension 5 × 6: foundations take well over 5 labour days, spoil is loaded and removed', () => {
  const r = only('extension', { width: 5, depth: 6 });
  const found = r.stages.find(s => s.stage === 'Extension · Foundations');
  assert.ok(found.days >= 5, `foundations ${found.days} days`);
  assert.ok(key(r, 'labour:load_spoil'), 'barrowing / loading spoil is labour');
  assert.ok(key(r, 'mini_digger'), 'digger hire when there is access');
});

test('extension without digger access: hand dig, slower and dearer', () => {
  const dig = only('extension', { width: 5, depth: 6, diggerAccess: true });
  const hand = only('extension', { width: 5, depth: 6, diggerAccess: false });
  const dug = lines(hand, l => l.rateKey === 'labour:excavate_hand');
  assert.ok(!key(hand, 'mini_digger') && dug.length === 1, 'one hand dig line for the stage');
  assert.match(dug[0].description, /foundations.*floor slab/i, 'naming both parts');
  const days = r => r.stages.find(s => s.stage === 'Extension · Foundations').days;
  assert.ok(days(hand) > days(dig));
  assert.ok(hand.totals.net > dig.totals.net);
});

test('extension spoil: skips at 4.5 m³ each or grab loads at 8 m³', () => {
  const skips = only('extension', { width: 5, depth: 6, spoilRemoval: 'SKIPS' });
  const loose = key(skips, 'labour:load_spoil').quantity;
  assert.equal(byDesc(skips, 'Skips for spoil').quantity, Math.ceil(loose / 4.5));
  const grab = only('extension', { width: 5, depth: 6, spoilRemoval: 'GRAB' });
  assert.equal(key(grab, 'muck_away').quantity, Math.ceil(key(grab, 'labour:load_spoil').quantity / 8));
});

test('extension rooflights: each with its own size, trimmers, kerb and fitting', () => {
  const r = only('extension', { rooflightCount: 2, rooflight1: 'rooflight_1000x2000', rooflight2: 'lantern_3000x1000' });
  assert.ok(key(r, 'rooflight_1000x2000') && key(r, 'lantern_3000x1000'));
  assert.equal(key(r, 'labour:rooflight_fit').quantity, 2);
  assert.equal(lines(r, l => l.rateKey === 'timber_47x150' && /Roof/.test(l.stage)).length <= 2, true, 'the same material in one stage is one line');
  assert.match(lines(r, l => l.rateKey === 'osb_18')[0].formula, / \+ /, 'both rooflight kerbs counted');
});

test('extension custom steels: each steel has its own size and length', () => {
  const r = only('extension', { customSteels: true, steelCount: 2, steel1Size: '203x133', steel1Length: 4.3, steel2Size: '152x152', steel2Length: 3 });
  assert.equal(key(r, 'beam_203x133').quantity, 4.3);
  assert.equal(key(r, 'beam_152x152').quantity, 3);
});

// ---------------- Rooms ----------------
test('room geometry: walls net of doors & windows, skirting net of doors', () => {
  const g = roomGeometry({ length: 4, width: 3.5, height: 2.5, doors: 1, windows: 1 });
  assert.equal(g.floor, 14); assert.equal(g.perimeter, 15);
  assert.equal(g.walls, 15 * 2.5 - 1.9 - 1.5);
  assert.equal(g.skirting, 14.1);
});

test('each room is its own area with its own data; duplicate names stay separate', () => {
  const r = rooms([room('BEDROOM', { walls: 'SKIM' }, { name: 'Bedroom' }), room('BEDROOM', {}, { name: 'Bedroom', length: 5 })]);
  const names = r.areas.map(a => a.area);
  assert.ok(names.includes('Bedroom') && names.includes('Bedroom (2)'));
  assert.ok(lines(r, l => l.area === 'Bedroom' && l.rateKey === 'multifinish').length === 1);
  assert.ok(!lines(r, l => l.area === 'Bedroom (2)' && l.rateKey === 'multifinish').length);
});

test('skim includes PVA, multi-finish and beads; bond & skim adds grit primer and bonding', () => {
  const s = rooms([room('BEDROOM', { walls: 'SKIM', paintWalls: false, paintCeiling: false })]);
  for (const k of ['pva_bond', 'multifinish', 'angle_bead']) assert.ok(key(s, k), `skim missing ${k}`);
  const b = rooms([room('BEDROOM', { walls: 'BOND_SKIM' })]);
  for (const k of ['grit_primer', 'bonding_plaster', 'multifinish', 'labour:bonding_coat', 'labour:skim']) assert.ok(key(b, k), `bond missing ${k}`);
});

test('painting: choose elements; mist coat + 2 coats by default; 3 coats costs more', () => {
  const ceilingOnly = rooms([room('BEDROOM', { paintWalls: false, paintSkirting: false, paintDoors: false })]);
  assert.ok(key(ceilingOnly, 'labour:paint_ceilings') && !key(ceilingOnly, 'labour:paint_walls') && !key(ceilingOnly, 'labour:paint_door_old'));
  const two = rooms([room('BEDROOM', { walls: 'SKIM' })]);
  assert.ok(key(two, 'labour:mist_coat'), 'mist coat on new plaster by default');
  const three = rooms([room('BEDROOM', { walls: 'SKIM', coats: '3' })]);
  near(key(three, 'labour:paint_walls').total, key(two, 'labour:paint_walls').total * 1.5);
  const all = rooms([room('BEDROOM', { paintWindows: true, paintRadiators: true })]);
  // Existing door repaint, part by part: leaf 85 + frame 35 + architraves 30 = the old £150 per door.
  assert.equal(key(all, 'labour:paint_door_old').unitPrice + key(all, 'labour:paint_frame_old').unitPrice + key(all, 'labour:paint_architrave_old').unitPrice, 150);
  assert.ok(key(all, 'labour:paint_window') && key(all, 'labour:paint_radiator'));
});

test('tiles: count, boxes and consumables; tile size changes the price', () => {
  const r = rooms([room('BATHROOM', { bathroomRefit: true, wallTileSize: 'PORCELAIN_600x1200' })]);
  const wall = key(r, 'tile_porcelain_600x1200');
  const m2 = Number(wall.formula.match(/= ([\d.]+) m²/)[1]);
  assert.equal(wall.quantity, Math.ceil(m2 / 1.44));
  for (const k of ['tile_adhesive', 'grout', 'tile_primer', 'tile_spacers', 'tile_levelling', 'tile_trim_length']) assert.ok(key(r, k), `missing ${k}`);
  const small = rooms([room('BATHROOM', { bathroomRefit: true, wallTileSize: 'METRO_75x150' })]);
  assert.notEqual(small.totals.net, r.totals.net);
});

test('kitchen and bathroom refits live inside their room', () => {
  const r = rooms([room('KITCHEN', { kitchenRefit: true }, { name: 'Kitchen' }), room('BATHROOM', { bathroomRefit: true }, { name: 'Bathroom' })]);
  assert.ok(lines(r, l => l.area === 'Kitchen' && /^base_unit|^worktop/.test(l.rateKey)).length > 0);
  assert.ok(lines(r, l => l.area === 'Bathroom' && /^suite_/.test(l.rateKey)).length === 1);
});

// ---------------- Roofline ----------------
test('fascia, soffit and rainwater: every component counted', () => {
  const r = only('roofing');
  for (const k of ['fascia_joint', 'over_fascia_vent', 'gutter_bracket', 'gutter_union', 'gutter_stop_end', 'gutter_outlet', 'pipe_clip', 'pipe_socket', 'pipe_shoe', 'labour:fascia_soffit_fit', 'labour:gutter_fit'])
    assert.ok(key(r, k), `missing ${k}`);
  const g = lines(r, l => /^gutter_(halfround|square|deepflow|ogee)$/.test(l.rateKey))[0];
  assert.equal(key(r, 'gutter_union').quantity, g.quantity - 1);
  const angles = only('roofing', { angles90: 2, angles135: 1 });
  assert.equal(key(angles, 'gutter_angle_90').quantity, 2);
  assert.equal(key(angles, 'gutter_angle_135').quantity, 1);
  assert.equal(key(angles, 'gutter_bracket').quantity, key(r, 'gutter_bracket').quantity + 3);
  const wide = only('roofing', { fasciaWidth: '250' });
  assert.ok(key(wide, 'fascia_250'));
});

// ---------------- Material choices & client supplies ----------------
test('every variant group has same-unit members and maps back', () => {
  for (const g of materialVariants) {
    const units = new Set(g.keys.map(k => defaultRateBook.materials[k]?.unit));
    assert.equal(units.size, 1, `${g.id} units`);
    for (const k of g.keys) assert.equal(variantGroupOf(k).id, g.id);
  }
});

test('choosing another type/width for one line swaps that material only in that area', () => {
  const plain = rooms([room('BEDROOM', { newSkirting: true }, { name: 'Bed 1' }), room('BEDROOM', { newSkirting: true }, { name: 'Bed 2' })]);
  const sk = lines(plain, l => l.variantGroup === 'skirting' && l.area === 'Bed 1')[0];
  const other = materialVariants.find(g => g.id === 'skirting').keys.find(k => k !== sk.rateKey);
  const r = rooms([room('BEDROOM', { newSkirting: true }, { name: 'Bed 1' }), room('BEDROOM', { newSkirting: true }, { name: 'Bed 2' })], { materialChoices: { [sk.materialKey]: other } });
  assert.equal(lines(r, l => l.variantGroup === 'skirting' && l.area === 'Bed 1')[0].rateKey, other);
  assert.equal(lines(r, l => l.variantGroup === 'skirting' && l.area === 'Bed 2')[0].rateKey, sk.rateKey);
});

test('finishes are client-supplied by default: £0 in our price, listed to order; a line can be switched back', () => {
  const r = rooms([room('BATHROOM', { bathroomRefit: true })]);
  const tile = lines(r, l => /^tile_(ceramic|porcelain|metro|mosaic|stone)/.test(l.rateKey))[0];
  const suite = lines(r, l => /^suite_/.test(l.rateKey))[0];
  assert.equal(tile.total, 0); assert.ok(tile.clientSupplied && suite.clientSupplied);
  assert.ok(r.clientOrders.some(o => o.materialKey === tile.materialKey && o.quantity === tile.quantity));
  assert.ok(!lines(r, l => l.rateKey === 'tile_adhesive')[0].clientSupplied, 'adhesive is ours');
  const ours = rooms([room('BATHROOM', { bathroomRefit: true })], { clientSupply: { [tile.materialKey]: false } });
  assert.ok(ours.lines.find(l => l.materialKey === tile.materialKey).total > 0);
  assert.ok(ours.totals.net > r.totals.net);
  const off = rooms([room('BATHROOM', { bathroomRefit: true })], { finishesByClient: false });
  assert.equal(off.clientOrders.length, 0);
  assert.ok(customerTakeoff(r).clientOrders.length >= 2);
});

test('a line marked "not needed" stays visible at £0 and drops out of price, days and client list', () => {
  const r = rooms([room('BEDROOM', { walls: 'SKIM' })]);
  const pva = key(r, 'pva_bond'), skimL = key(r, 'labour:skim');
  const x = rooms([room('BEDROOM', { walls: 'SKIM' })], { excluded: { [pva.lineId]: true, [skimL.lineId]: true } });
  const pva2 = x.lines.find(l => l.lineId === pva.lineId), skim2 = x.lines.find(l => l.lineId === skimL.lineId);
  assert.ok(pva2.excluded && pva2.total === 0 && skim2.excluded && skim2.days === 0);
  // The work lines drop by exactly the two lines; the site costs follow the (smaller) job.
  const work = res => sum(res.lines.filter(l => l.kind !== 'PRELIM' && l.kind !== 'HEALTH_SAFETY' && !l.rateKey.startsWith('labour:minimum_')), l => l.total);
  near(work(x), work(r) - pva.total - skimL.total, 'work lines', 0.01);
  assert.ok(x.totals.net < r.totals.net);
  assert.ok(lines(x, l => l.lineId === pva.lineId).length === 1, 'still listed');
});

test('line ids are stable when the quote changes elsewhere', () => {
  const a = rooms([room('BEDROOM', { walls: 'SKIM' }, { name: 'Bed 1' })]);
  const b = rooms([room('BEDROOM', { walls: 'SKIM' }, { name: 'Bed 1' }), room('KITCHEN', { kitchenRefit: true }, { name: 'Kitchen' })]);
  const id = key(a, 'multifinish').lineId;
  assert.ok(b.lines.some(l => l.lineId === id && l.rateKey === 'multifinish'));
});

// ---------------- Electrics ----------------
test('electrics are itemised: spotlights, pendants, switches, double sockets, spurs, isolators, cooker; typical per room type', () => {
  const k = rooms([room('KITCHEN', { kitchenRefit: true })]);
  assert.equal(key(k, 'socket_double').quantity, 6);
  assert.equal(key(k, 'fused_spur').quantity, 4);
  assert.equal(key(k, 'cooker_switch').quantity, 1);
  assert.equal(key(k, 'downlight').quantity, 6);
  assert.ok(key(k, 'cable_6') && key(k, 'cable_25') && key(k, 'back_box'));
  assert.equal(key(k, 'rcbo').quantity, 1, 'new cooker circuit in the existing board');
  const b = rooms([room('BATHROOM', { bathroomRefit: true })]);
  assert.equal(key(b, 'fan_isolator').quantity, 1); assert.equal(key(b, 'shaver_socket').quantity, 1);
  const custom = rooms([room('BEDROOM', { electrics: 'ADD', sockets: 2, pendants: 0, downlights: 5, switches: 1, data: 0, tv: 0 })]);
  assert.equal(key(custom, 'socket_double').quantity, 2); assert.equal(key(custom, 'downlight').quantity, 5);
  assert.ok(!key(custom, 'pendant_fitting'));
  assert.ok(!key(rooms([room('BEDROOM', {})]), 'socket_double'), 'no electrics unless chosen');
});

test('electrical certificate once per job; 16-way consumer unit with RCBOs when chosen', () => {
  const r = rooms([room('BEDROOM', { electrics: 'REWIRE' }), room('LIVING', { electrics: 'REWIRE' }), room('KITCHEN', { kitchenRefit: true })], { prelims: { consumerUnit: true } });
  assert.equal(lines(r, l => l.rateKey === 'labour:elec_certificate').length, 1);
  assert.equal(lines(r, l => l.rateKey === 'consumer_unit').length, 1);
  const sockets = sum(lines(r, l => l.rateKey === 'socket_double'), l => l.quantity);
  // A 16-way board with an RCBO on every circuit: never fewer than 12.
  assert.equal(key(r, 'rcbo', 'electrical testing').quantity, Math.max(12, 6 + Math.ceil(sockets / 12) + 1));
  assert.ok(key(r, 'labour:elec_strip_old') && key(r, 'labour:make_good_chases'), 'rewire strips old wiring and fills chases');
});

// ---------------- Loft types & lowered ceilings ----------------
test('loft types: rear dormer, L-shape, hip to gable, mansard, roof-light conversion', () => {
  const t = (loftType, extra = {}, patch = {}) => loft({ loftType, ...extra }, patch);
  const rear = t('REAR_DORMER');
  const ls = t('L_SHAPE', { outriggerWidth: 2.5, outriggerLength: 3.5 });
  assert.ok(key(ls, 'labour:strip_roof_cover') && !key(ls, 'labour:demolition_outrigger') && byDesc(ls, 'Floor joists over outrigger') && byDesc(ls, 'Outrigger flat roof joists'));
  assert.ok(ls.totals.net > rear.totals.net);
  const hg = t('HIP_TO_GABLE', { gables: 1 }, { property: { houseType: 'SEMI_OR_END' } });
  assert.ok(key(hg, 'labour:gable_frame') && byDesc(hg, 'gable'));
  assert.deepEqual(hg.warnings, []);
  assert.ok(t('HIP_TO_GABLE').warnings.some(w => /terraced/.test(w)), 'warns on a terraced house');
  const mz = t('MANSARD');
  assert.ok(key(mz, 'labour:mansard_frame') && key(mz, 'labour:party_wall_raise'));
  const vx = t('VELUX', { frontWindows: 2, rearRoofWindows: 2 });
  assert.ok(!key(vx, 'labour:demolition_TERRACED') && !byDesc(vx, 'Flat roof joists') && !key(vx, 'clad_tile_hanging'));
  assert.equal(key(vx, 'roof_window').quantity, 4);
  assert.ok(vx.totals.net < rear.totals.net);
  for (const r of [rear, ls, mz, vx]) assert.deepEqual(r.warnings, []);
});

test('lowered first floor ceilings: priced once – listed first floor rooms in the room, the rest in the loft', () => {
  const W = 5, L = 7, total = W * L * 0.85;
  const pulled = r => sum(lines(r, l => l.rateKey === 'labour:ceiling_pull_down'), l => l.quantity);
  const alone = loft({ lowerCeiling: true });
  near(pulled(alone), total, 'whole first floor', 0.01);
  const ff = (type, name, works = {}) => room(type, works, { name, floor: 'FIRST', length: 3, width: 3 });
  const withRooms = calc({ packages: { loft: { enabled: true, values: { lowerCeiling: true } } }, rooms: [ff('BEDROOM', 'Bed 2', { ceiling: 'SKIM' }), ff('BATHROOM', 'Bath', { bathroomRefit: true })] });
  near(pulled(withRooms), total, 'same area, no double count', 0.01);
  assert.ok(lines(withRooms, l => l.area === 'Bed 2' && l.rateKey === 'labour:ceiling_pull_down').length === 1);
  assert.ok(!lines(withRooms, l => l.area === 'Bed 2' && l.rateKey === 'pva_bond').length, 'ceiling is renewed, not skimmed');
  assert.ok(key(withRooms, 'labour:elec_reposition'));
  const ground = calc({ packages: { loft: { enabled: true, values: { lowerCeiling: true } } }, rooms: [room('LIVING', {}, { floor: 'GROUND' })] });
  assert.ok(!lines(ground, l => l.area === 'Living room' && l.rateKey === 'labour:ceiling_pull_down').length, 'ground floor untouched');
});

// ---------------- Extension types ----------------
test('extension types: rear, side return, wraparound, double storey', () => {
  const e = (extType, extra = {}) => only('extension', { extType, width: 4, depth: 3, ...extra });
  const rear = e('REAR'), side = e('SIDE_RETURN', { width: 2, depth: 5 }), wrap = e('WRAPAROUND', { sideWidth: 2, sideLength: 4 }), dbl = e('DOUBLE');
  assert.ok(key(side, 'labour:excavate_foundations').formula.includes('= 7 m'), 'side return: boundary wall + end wall');
  assert.ok(key(wrap, 'labour:excavate_foundations').formula.includes(`= ${2 * 3 + 4 + 4 + 2} m`));
  const fj = lines(wrap, l => /Flat roof joists/.test(l.description));
  assert.ok(fj.length === 1 && / \+ /.test(fj[0].formula), 'rear and side roofs on one line');
  assert.ok(key(dbl, 'labour:floor_joists_new') && dbl.scaffolding.included);
  assert.ok(dbl.totals.net > rear.totals.net && wrap.totals.net > rear.totals.net);
  for (const r of [rear, side, wrap, dbl]) assert.deepEqual(r.warnings, []);
});

// ---------------- Roof types ----------------
test('re-roof types: coverings, re-lay existing, one slope', () => {
  const r = (v = {}) => only('roofing', v);
  const full = r({ covering: 'SLATE' });
  const reuse = r({ covering: 'SLATE', work: 'REUSE' });
  assert.ok(key(reuse, 'labour:roof_strip_reuse') && !key(reuse, 'labour:roof_strip'));
  assert.ok(key(reuse, 'slate_natural').quantity < key(full, 'slate_natural').quantity * 0.3);
  const front = r({ covering: 'FIBRE_SLATE', slopes: 'FRONT' });
  near(key(front, 'labour:roof_tiling_fibre_slate').quantity, key(full, 'labour:roof_tiling_slate').quantity / 2, 'half area', 0.02);
  for (const c of ['CONCRETE', 'CONCRETE_PLAIN', 'CLAY', 'PANTILE']) assert.deepEqual(r({ covering: c }).warnings, [], c);
  const extra = r({ valleys: 4, valleyType: 'LEAD', rafterRepair: 10, chimneyRepoint: 1 });
  assert.ok(key(extra, 'lead_valley') && key(extra, 'labour:rafter_repair') && key(extra, 'labour:chimney_repoint'));
});

// ---------------- Plumbing ----------------
test('plumbing: every fixture lists its pipe, 90° / 45° fittings, valves, wastes, traps and soil', () => {
  const r = rooms([room('BATHROOM', { bathroomRefit: true, layout: 'BATH_SHOWER', supplyRun: 5, soilRun: 3 })]);
  for (const k of ['pipe_cu_15', 'elbow90_15_cu', 'elbow45_15_cu', 'tee_15_cu', 'isolating_valve_15', 'flexi_connector', 'tap_connector_bath', 'trap_bottle_32', 'basin_waste',
    'trap_bath_40', 'bath_waste_overflow', 'shower_waste_90', 'waste_32', 'waste_40', 'bend90_40', 'bend45_40', 'soil_110', 'bend90_110', 'bend45_110', 'pan_connector', 'wc_fixing_kit', 'pipe_clip_15', 'solvent_cement', 'extract_duct_kit'])
    assert.ok(key(r, k), `missing ${k}`);
  // basin 2 + WC 1 + bath 2 + shower 2 + towel rail 2 connections × 5 m
  assert.equal(key(r, 'pipe_cu_15').quantity, Math.ceil(9 * 5 * 1.1));
  assert.ok(!key(r, 'plumbing_sundries'), 'no lump-sum sundries');
  const pex = rooms([room('BATHROOM', { bathroomRefit: true, pipe: 'PEX' })]);
  assert.ok(key(pex, 'pipe_pex_15') && key(pex, 'elbow90_15_pf') && key(pex, 'pipe_insert_15') && !key(pex, 'elbow90_15_cu'));
  const k = rooms([room('KITCHEN', { kitchenRefit: true })]);
  for (const x of ['trap_sink_40', 'sink_waste_kit', 'washer_valve', 'standpipe_40', 'hood_duct_kit', 'worktop_joint_kit']) assert.ok(key(k, x), `kitchen missing ${x}`);
  assert.equal(key(k, 'washer_valve').quantity, 2, 'dishwasher + washing machine');
  const u = rooms([room('UTILITY', {})]);
  assert.ok(key(u, 'labour:utility_plumbing') && key(u, 'standpipe_40'));
  const rad = rooms([room('BEDROOM', { newRadiators: 2 })]);
  assert.equal(key(rad, 'rad_valves').quantity, 2); assert.ok(key(rad, 'inhibitor'));
  const main = calc({ packages: {}, rooms: [room('BEDROOM', {})], prelims: { waterMainRun: 12, outsideTaps: 1 } });
  assert.ok(key(main, 'mdpe_25') && key(main, 'stopcock_22') && key(main, 'outside_tap_kit'));
});

test('supporting items: window fixings, door fixings & fire door kit, skirting fixings, thresholds & beading', () => {
  const r = rooms([room('BEDROOM', { newWindows: 1, newDoors: 1, doorType: 'door_fire', newSkirting: true, flooring: 'LAMINATE' })]);
  for (const k of ['frame_fixers_10', 'frame_fixers_8', 'fire_smoke_strip', 'door_closer', 'skirting_fixings', 'threshold_strip', 'floor_beading']) assert.ok(key(r, k), `missing ${k}`);
});

// ---------------- Documents ----------------
const docsFor = (patch = {}) => {
  const input = takeoffInputSchema.parse({ ...base(), rooms: [room('BATHROOM', { bathroomRefit: true, tileColour: 'Warm grey' }, { name: 'Bathroom', floor: 'FIRST' })], ...patch });
  const r = calculateTakeoff(input, {});
  const c = customerTakeoff(r, input);
  return { r, c, d: buildDocuments({ customer: c, input, company: defaultCompany, client: { name: 'Jo Bloggs', email: 'jo@example.com', siteAddress: '12 Test Road, London' }, reference: 'Q-1', version: 1, issueDate: '2026-11-02' }) };
};

test('documents: payment schedule adds up to the total, deposit and final as set, dates on working days', () => {
  const { d, c } = docsFor({ terms: { startDate: '2027-01-11', depositPercent: 15, finalPercent: 5, stagePayments: 4 } });
  near(d.payments.reduce((s, p) => s + p.amount, 0), c.gross, 'sum', 0.01);
  assert.equal(d.payments[0].label, 'Deposit'); near(d.payments[0].amount, c.gross * 0.15, 'deposit', 0.01);
  assert.equal(d.payments.at(-1).label, 'Final payment'); near(d.payments.at(-1).amount, c.gross * 0.05, 'final', 0.02);
  // A loft: 17 payments in all (deposit, 15 stages, final) whatever the fixed number says; extra time is not a stage.
  assert.equal(d.payments.length, 17); assert.equal(d.payments.filter(p => p.kind === 'STAGE').length, 15);
  assert.ok(!d.payments.some(p => /extra time/i.test(p.label)));
  for (const p of d.payments.slice(1)) { const day = new Date(p.date + 'T00:00:00Z').getUTCDay(); assert.ok(day !== 0, `${p.date} is not a Sunday`); }
  // The deposit has no fixed date: it is due 7 days after the contract is signed.
  assert.equal(d.payments[0].date, undefined); assert.match(d.payments[0].when, /when we confirm your start date, payable within 3 days/);
  const dates = d.payments.slice(1).map(p => p.date); assert.deepEqual([...dates].sort(), dates, 'in date order');
  assert.equal(workingDate('2026-12-24', 1), '2026-12-29', 'skips Christmas and Boxing Day substitute');
  assert.equal(workingDate('2027-01-08', 1, true), '2027-01-09', 'Saturday is a working day when chosen');
  assert.equal(workingDate('2027-01-09', 1, true), '2027-01-11', 'never Sunday');
  assert.equal(workingDate('2027-01-08', 1), '2027-01-11', 'Mon–Fri when Saturdays are off');
});

test('programme: 10% extra time at the end by default, or a fixed number of weeks, never Sundays', () => {
  const a = docsFor({ terms: { startDate: '2027-01-11' } });
  const p = a.c.programme;
  assert.ok(p.bufferDays >= 1, 'contingency days added');
  assert.equal(p.workingDays, Math.ceil(Math.ceil(p.workDays) * 1.1));
  assert.ok(a.d.programme.some(r => /Extra time/.test(r.label)), 'extra time row in the programme');
  for (const r of a.d.programme) for (const k of ['start','end']) if (r[k]) assert.notEqual(new Date(r[k] + 'T00:00:00Z').getUTCDay(), 0, `${r[k]} not Sunday`);
  const b = docsFor({ terms: { startDate: '2027-01-11', programmeWeeks: 30, workSaturdays: false } });
  assert.equal(b.c.programme.weeks, 30); assert.equal(b.c.programme.workingDays, 150); assert.equal(b.c.programme.daysPerWeek, 5);
});

test('documents: scope in programme order, client supplies specified, H&S pack from the activities', () => {
  const { d } = docsFor({ terms: { startDate: '2027-01-11' } });
  assert.match(d.scope[0].heading, /^1\. (.+ – )?Site preparation$/, 'each project starts with its site preparation');
  assert.ok(/Snagging & handover|Completion|electrical testing/i.test(d.scope.at(-1).heading), d.scope.at(-1).heading);
  const tile = d.supplies.find(s => /Bathroom wall/.test(s.item));
  assert.ok(tile && /Warm grey/.test(tile.spec) && /^by /.test(tile.neededBy));
  for (const id of ['DEMOLITION', 'STRUCTURAL_STEEL', 'ROOFING', 'ELECTRICAL', 'PLUMBING', 'TILING']) assert.ok(d.methods.some(m => m.id === id), `method ${id}`);
  assert.ok(d.risks.some(r => r.id === 'HEIGHT') && d.risks.some(r => r.id === 'ASBESTOS'));
  assert.ok(d.contract.some(s => /cancel/i.test(s.heading)));
  // The 10-year warranty on every contract: tiers, issued after Building Control sign-off once paid in full.
  assert.equal(d.guarantee.years, 10);
  const w = d.contract.find(s => /10-year warranty/i.test(s.heading));
  assert.ok(w && w.items.some(x => /structural work.*10 years/.test(x) && /roof coverings.*5 years/.test(x) && /electrical and plumbing.*2 years/.test(x) && /carpentry.*1 year/.test(x)));
  assert.ok(w.items.some(x => /within 14 days after we receive the Building Control sign-off/.test(x) && /paid in full/.test(x)));
  // Late completion: £250 off for each full week of our delay, capped; the website is binding; we are the contractor.
  const all = d.contract.flatMap(s => [...(s.items ?? []), ...(s.paragraphs ?? [])]).join(' ');
  assert.match(all, /£250\.00 for each full week of delay/);
  assert.match(all, /write, confirm, accept or sign through the Website/);
  assert.match(all, /signed through your client area on our website \(2aconstruction\.co\.uk\)/);
  assert.match(all, /We are the contractor you appoint, not an agent/);
  assert.match(all, /preferred start date/);
  assert.ok(d.guarantee.sections.some(s => /Materials and items supplied by you/.test(s.heading)));
  // Owner makes the planning and building regulations applications (we help) and serves party wall notices; Saturdays 08:00–13:00.
  assert.match(all, /you, as the owner, make the building regulations application .* with our help when needed/);
  assert.match(all, /you, as the owner, serve the party wall notices/);
  assert.match(all, /08:00–13:00 (on )?Saturday/);
  assert.doesNotMatch(all, /Do not offer work directly to our employees/);
  // The office's own wording: hide a section, replace points with placeholders, add a section, by project type; re-numbered.
  const { applyDocEdits } = load('app/lib/takeoff/documents.ts');
  const edited = applyDocEdits(d.contract, 'contract', { ALL: { contract: { sections: { 'Complaints and disputes': { hide: true } } } }, loft: { contract: { sections: { 'The parties': { items: ['Between {contractor} and {client}.'] } }, extra: [{ title: 'Loft extras', items: ['Dormer at {site}.'] }] } } }, ['ALL', 'loft'], { '{contractor}': 'Us Ltd', '{client}': 'Jo', '{site}': '1 Road' });
  assert.equal(edited.length, d.contract.length);
  assert.ok(!edited.some(s => /Disputes/.test(s.heading)));
  assert.deepEqual(edited.find(s => /parties/.test(s.heading)).items, ['Between Us Ltd and Jo.']);
  assert.equal(edited.at(-1).heading, `${edited.length}. Loft extras`);
  assert.deepEqual(edited.at(-1).items, ['Dormer at 1 Road.']);
  assert.equal(applyDocEdits(d.contract, 'contract', { extension: { contract: { sections: { 'The parties': { hide: true } } } } }, ['ALL', 'loft'], {}).length, d.contract.length, 'other project types do not apply');
  assert.ok(d.cpp.length >= 6);
});

test('documents carry no costs, rates or margins', () => {
  const { d } = docsFor();
  const json = JSON.stringify(d);
  for (const leak of ['unitPrice', 'rateKey', 'markup', 'contingency', 'formula', 'dayRate']) assert.ok(!json.includes(leak), `leak ${leak}`);
});

// ---------------- Summaries ----------------
test('phases (first fix, second fix, site) add up to the direct cost', () => {
  const r = calc({ packages: { extension: { enabled: true, values: {} } }, rooms: [room('BATHROOM', { bathroomRefit: true })] });
  near(sum(r.phases, p => p.total), sum(r.lines, l => l.total), 'phases');
  assert.ok(r.phases.some(p => p.phase === 'FIRST_FIX') && r.phases.some(p => p.phase === 'SECOND_FIX'));
});

test('scaffolding included flag and cost', () => {
  const roof = only('roofing');
  assert.equal(roof.scaffolding.included, true); assert.ok(roof.scaffolding.cost > 0);
  const none = rooms([room('BEDROOM', { walls: 'SKIM' })]);
  assert.equal(none.scaffolding.included, false);
  assert.equal(only('roofing', {}, { prelims: { scaffold: false } }).scaffolding.included, false);
});

test('labour: days = qty ÷ output; trade days reconcile with labour lines', () => {
  const r = only('extension');
  const ex = key(r, 'labour:excavate_foundations');
  near(ex.days, Math.max(1, ex.quantity / defaultRateBook.labour.excavate_foundations.perDay), 'days');
  near(sum(r.trades, t => t.cost ?? 0), sum(lines(r, l => l.kind === 'LABOUR'), l => l.total), 'trade cost', 1);
});

test('totals: waste, contingency, markup and VAT in order', () => {
  const r = only('roofing', {}, { commercial: { wastePercent: 10, contingencyPercent: 5, markupPercent: 15, vatPercent: 20 } });
  const t = r.totals;
  near(t.net * 0.2, t.vat, 'vat'); near(t.net + t.vat, t.gross, 'gross');
  assert.ok(t.net > sum(r.lines, l => l.total));
});

test('every project builds without warnings and within sane ranges (inc VAT)', () => {
  const ranges = { loft: [45000, 140000], extension: [40000, 130000], roofing: [8000, 40000], external: [6000, 25000], garden: [5000, 30000], cleaning: [200, 2000], demolition: [3000, 30000], conversion: [12000, 40000], outbuilding: [12000, 45000],
    heating: [3000, 9000], energy: [7000, 20000], damp: [2500, 12000], basement: [15000, 60000], windows: [6000, 25000], internal: [3000, 15000], aircon: [3000, 9000], joinery: [1500, 8000], exteriorPainting: [3000, 25000] };
  const sample = { garden: { patio: 25, fencing: 12, turf: 40 }, cleaning: { windows: 12, jetWash: 40, gutters: 20 }, demolition: { kitchens: 1, bathrooms: 1, partitions: 15, chimneyBreasts: 1 },
    energy: { panels: 10, battery: '5' }, damp: { dpc: 15, replaster: 15 }, windows: { windows: 8, front: 'COMPOSITE' }, internal: { stairs: 'REPLACE', fireDoors: 3 }, exteriorPainting: { windows: 8, doors: 2, fascia: 20 } };
  for (const p of workPackages) {
    const r = only(p.id, sample[p.id]);
    assert.deepEqual(r.warnings, [], `${p.id} warnings`);
    const [lo, hi] = ranges[p.id];
    assert.ok(r.totals.gross > lo && r.totals.gross < hi, `${p.id} £${r.totals.gross}`);
  }
  for (const t of ['BEDROOM', 'KITCHEN', 'BATHROOM', 'HALL']) assert.deepEqual(rooms([room(t, { walls: 'SKIM', bathroomRefit: true, kitchenRefit: true })]).warnings, [], t);
});


test('heating, energy, damp, basement, windows and alterations: priced, H&S activities, VAT relief and building control', () => {
  // Heat pump + solar: the energy-saving lines are zero-rated, the EV charger and boiler work are not.
  const eco = run({ heating: { enabled: true, values: { boiler: 'NONE', heatPump: true, hpSize: '11', controls: false } }, energy: { enabled: true, values: { panels: 12, battery: '10', ev: true } } });
  assert.deepEqual(eco.warnings, []);
  assert.ok(key(eco, 'heat_pump_11kw') && key(eco, 'cylinder_heatpump') && key(eco, 'battery_10') && key(eco, 'solar_panel').quantity === 12);
  assert.equal(key(eco, 'heat_pump_11kw').vatPercent, 0); assert.equal(key(eco, 'solar_panel').vatPercent, 0);
  assert.equal(key(eco, 'ev_charger').vatPercent, undefined, 'EV chargers are standard rated');
  assert.ok(eco.assumptions.some(a => /zero-rated/.test(a)));
  assert.ok(lines(eco, l => l.rateKey.startsWith('scaffold_')).length > 0, 'solar needs scaffold');
  const boiler = only('heating', { boiler: 'COMBI_SWAP' });
  assert.ok(lines(boiler, l => l.vatPercent === 0).length === 0, 'a boiler is standard rated');
  assert.ok(!key(boiler, 'final_clean') && !key(boiler, 'building_control'), 'no builders clean or BC fee for a boiler swap');
  const acts = (r, input) => customerTakeoff(r, input).activities;
  assert.ok(acts(boiler).includes('GAS_HEATING') && acts(eco).includes('SOLAR') && acts(eco).includes('ELECTRICAL'));
  // Damp, basement, windows, alterations
  const damp = only('damp', { dpc: 10, membrane: 20, sump: true, lintels: 1 });
  assert.ok(key(damp, 'damp_survey') && key(damp, 'labour:dpc_injection').quantity === 10 && key(damp, 'sump_pump'));
  assert.ok(acts(damp).includes('DAMP_PROOFING') && acts(damp).includes('STRUCTURAL_STEEL'));
  const bas = only('basement', { floorArea: 30, lowerBy: 0.5, partyWall: 1500 });
  near(key(bas, 'labour:basement_dig').quantity, 15, 'dig volume');
  assert.equal(key(bas, 'party_wall_surveyor').total, 1500, 'provisional sum at cost');
  assert.ok(key(bas, 'building_control') && key(bas, 'structural_engineer'));
  const win = only('windows', { type: 'ALU', windows: 4, large: 1, rear: 'BIFOLD', rearWidth: 3.5 });
  assert.equal(key(win, 'window_alu').quantity, 4); assert.equal(key(win, 'window_alu_large').quantity, 1); near(key(win, 'bifold_alu').quantity, 3.5, 'bifold m');
  assert.ok(acts(win).includes('GLAZING'));
  const fire = only('internal', { alarm: 'GRADE_A', devices: 10, fireDoors: 4, emergency: 3 });
  assert.ok(key(fire, 'fire_panel') && key(fire, 'fire_device').quantity === 10 && key(fire, 'door_fire').quantity === 4 && key(fire, 'door_closer').quantity >= 4);
  assert.ok(acts(fire).includes('FIRE_SAFETY') && !key(fire, 'building_control'));
  assert.ok(key(only('internal', { stairs: 'REPLACE' }), 'building_control'), 'a new staircase is notifiable');
  // Every new rate key the packages use exists in the rate book (no "Missing rate" warnings across options).
  for (const [id, v] of [['heating', { boiler: 'SYSTEM', gasRun: 3, radiators: 4, newSystem: 4 }], ['heating', { boiler: 'CONVERT_COMBI', grade: 'PREMIUM' }], ['energy', { loftArea: 40, boarding: 10, cavityArea: 60, battery: '13' }],
    ['damp', { tanking: 10, timber: 20, joistEnds: 2, cracks: 3, wallTies: 30, repoint: 30, airBricks: 2, engineer: true }], ['basement', { newDig: true, lightwells: 1, stairs: true }],
    ['windows', { type: 'SASH', windows: 2, large: 2, triple: true, front: 'TIMBER', rear: 'SLIDING', porch: 2.5, canopy: true }], ['internal', { stairs: 'REPLACE_WINDER', oak: true, partitions: 10, doorways: 1, acoustic: 12, alarm: 'LD2', fireStopping: 5 }]])
    assert.ok(!only(id, v).warnings.some(w => /Missing/.test(w)), `${id} ${JSON.stringify(v)}`);
});

test('electrics: wall lights & LED strips bought by the client (fitted by us), USB / outdoor sockets, fans, alarms; electric UFH complete', () => {
  const r = rooms([room('LIVING', { electrics: 'ADD', wallLights: 4, ledStrips: 1, pendants: 1, usbSockets: 2, outdoorSockets: 1, extractFans: 1, smokeAlarms: 1, dimmers: 2, floorHeating: true })]);
  assert.deepEqual(r.warnings, []);
  const wl = key(r, 'wall_light_fitting');
  assert.ok(wl.clientSupplied && wl.total === 0 && wl.quantity === 4, 'wall light fittings bought by the client');
  assert.ok(key(r, 'labour:elec_wall_light').total > 0 && key(r, 'back_box').total > 0, 'we wire and fit them');
  assert.ok(key(r, 'pendant_fitting').clientSupplied && key(r, 'led_strip').clientSupplied);
  for (const k of ['socket_usb', 'outdoor_socket', 'extractor_fan', 'smoke_alarm', 'dimmer_switch']) assert.ok(key(r, k), k);
  assert.ok(key(r, 'ufh_mat') && key(r, 'ufh_insulation') && key(r, 'ufh_thermostat').quantity === 1 && key(r, 'labour:elec_ufh_connect'), 'UFH mat, boards, thermostat with floor sensor');
  assert.ok(customerTakeoff(r).clientOrders.some(o => /Wall light fitting/.test(o.description)), 'on the client shopping list');
  const ours = rooms([room('LIVING', { electrics: 'ADD', wallLights: 2, fittingsBy: 'US' })]);
  assert.ok(!key(ours, 'wall_light_fitting').clientSupplied && key(ours, 'wall_light_fitting').total > 0);
  const bath = rooms([room('BATHROOM', { bathroomRefit: true, ufh: true })]);
  assert.ok(key(bath, 'ufh_thermostat') && key(bath, 'ufh_insulation'), 'bathroom UFH has its thermostat & sensor');
});

test('room jobs: price only what the client asked for (floor only, floor + paint); kitchen full / install only / make ready', () => {
  const roomLines = r => lines(r, l => l.area === 'Bedroom' || l.area === 'Kitchen');
  const floorOnly = rooms([room('BEDROOM', { jobs: 'FLOOR', flooring: 'LAMINATE', walls: 'SKIM', electrics: 'ADD', newRadiators: 1 })]);
  const fl = roomLines(floorOnly);
  assert.ok(fl.length > 0 && fl.every(l => /laminate|underlay|threshold|beading|scotia|flooring|floor|skirting|labour:/i.test(`${l.rateKey} ${l.description}`)), fl.map(l => l.rateKey).join());
  assert.ok(!key(floorOnly, 'labour:skim') && !key(floorOnly, 'labour:paint_walls') && !key(floorOnly, 'socket_double') && !key(floorOnly, 'radiator'), 'other jobs left out even if their fields were set');
  const floorPaint = rooms([room('BEDROOM', { jobs: 'FLOOR,PAINT', flooring: 'CARPET' })]);
  assert.ok(lines(floorPaint, l => /paint/i.test(l.rateKey)).length > 0 && lines(floorPaint, l => /carpet/i.test(l.rateKey)).length > 0 && !key(floorPaint, 'labour:skim'));
  assert.ok(floorPaint.totals.net > floorOnly.totals.net * 0.8);
  // Kitchen
  const k = scope => rooms([room('KITCHEN', { kitchenRefit: true, kitchenScope: scope })]);
  const full = k('FULL'), inst = k('INSTALL'), ready = k('READY');
  assert.ok(key(full, 'base_unit_mid') && key(full, 'labour:kitchen_units') && lines(full, l => l.stage.endsWith('First fix')).length > 0);
  assert.ok(key(inst, 'base_unit_mid') && key(inst, 'labour:kitchen_units') && !key(inst, 'labour:duct_fit') && !key(inst, 'labour:elec_socket') && !key(inst, 'labour:skim'), 'install only: no new services or plastering');
  assert.ok(!key(ready, 'base_unit_mid') && !key(ready, 'labour:kitchen_units') && key(ready, 'labour:kitchen_plumbing') && key(ready, 'labour:duct_fit'), 'make ready: services, no units');
  assert.ok(ready.assumptions.some(a => /ready for fitting/.test(a)) && inst.assumptions.some(a => /Install only/.test(a)));
  assert.ok(inst.totals.net < full.totals.net && ready.totals.net < full.totals.net);
  // Kitchen job only: no decorating unless painting / plastering is also picked
  const kOnly = rooms([room('KITCHEN', { jobs: 'KITCHEN', kitchenRefit: true })]);
  assert.ok(!lines(kOnly, l => /^labour:paint/.test(l.rateKey)).length && key(kOnly, 'labour:kitchen_units'));
});

test('project parts: structure only (finishes left out) – lines, scope and price drop, the rest unchanged', () => {
  const all = only('extension', {});
  const shell = only('extension', { _skip: 'First fix,Plastering,Decoration,Second fix' });
  assert.ok(!lines(shell, l => /· (First fix|Plastering|Decoration|Second fix)$/.test(l.stage) && l.package === 'Extension').length, 'finishing stages gone');
  assert.ok(lines(shell, l => l.stage === 'Extension · Foundations').length && lines(shell, l => l.stage === 'Extension · Roof').length, 'structure kept');
  assert.ok(shell.totals.net < all.totals.net && shell.assumptions.some(a => /part of the project only/.test(a)));
  const parsed = takeoffInputSchema.parse({ ...defaultTakeoffInput(), packages: { loft: { enabled: true, values: { _skip: 'Decoration' } } } });
  assert.equal(parsed.packages.loft.values._skip, 'Decoration', 'kept when saved');
});

test('loft: chimney breasts & stacks, posts under a ridge beam, smaller loft than the house (hips kept), double hip to gable', () => {
  const r = run({ loft: { enabled: true, values: { chimneyBreasts: 3, breastSupport: 'GALLOWS', chimneyStacks: 1, beams: true, beamCount: 2, beamPosts: 2 } } });
  assert.equal(key(r, 'labour:chimney_breast_remove').quantity, 3); assert.equal(key(r, 'gallows_brackets').quantity, 3);
  assert.ok(key(r, 'labour:chimney_stack_remove') && key(r, 'chimney_scaffold'), 'stack needs chimney scaffold');
  assert.equal(key(r, 'timber_post_150x100').quantity, 2); assert.ok(key(r, 'labour:beam_post_fit'));
  const big = run({ loft: { enabled: true, values: {} } }, { property: { houseType: 'DETACHED', width: 7.9, length: 8.8 } });
  const small = run({ loft: { enabled: true, values: { loftWidth: 5.6, loftLength: 6.6 } } }, { property: { houseType: 'DETACHED', width: 7.9, length: 8.8 } });
  assert.ok(small.totals.net < big.totals.net, 'a smaller loft costs less');
  const dual = run({ loft: { enabled: true, values: { loftType: 'HIP_TO_GABLE', gables: 2 } } }, { property: { houseType: 'DETACHED', width: 7.9, length: 8.8 } });
  assert.ok(dual.scope.some(x => /2 hips/.test(x)), 'double hip to gable');
});

// ---------------- Quote types, scaffold, conversions, garden buildings, more materials ----------------
test('quote mode and 30-day validity are part of the input', () => {
  const d = takeoffInputSchema.parse({ property: { houseType: 'TERRACED', width: 5, length: 7 }, prelims: {}, commercial: {} });
  assert.equal(d.mode, 'ROOMS'); assert.equal(d.terms.validityDays, 30); assert.equal(d.terms.finalPercent, 5);
  assert.equal(takeoffInputSchema.parse({ ...d, mode: 'TRADE', terms: { validityDays: 365 } }).terms.validityDays, 365);
  assert.throws(() => takeoffInputSchema.parse({ ...d, terms: { validityDays: 400 } }));
});

test('scaffold priced per m² of elevation; always / never / auto', () => {
  const roof = only('roofing', {}, { property: { houseType: 'SEMI_OR_END', width: 6, length: 8, storeys: 2 } });
  const s = key(roof, 'scaffold_area');
  // front + rear + one side: (6+1.2)×2 + (8+1.2) = 23.6 m × (2×2.7+1) = 6.4 m → 152 m²
  assert.equal(s.quantity, 152);
  assert.ok(roof.scaffolding.included && roof.scaffolding.cost > 0);
  const rear = only('roofing', {}, { prelims: { scaffoldElevations: ['REAR'], scaffoldWeeks: 6 } });
  assert.ok(key(rear, 'scaffold_area').quantity < s.quantity);
  assert.ok(!key(rear, 'scaffold_area_hire'), 'first 3 months of hire are free');
  const long = only('roofing', {}, { prelims: { scaffoldElevations: ['REAR'], scaffoldWeeks: 16 } });
  assert.equal(key(long, 'scaffold_area_hire').quantity, 3, '16 weeks − 13 free = 3 weeks');
  assert.equal(key(long, 'scaffold_area_hire').total, 900, '£300 a week');
  assert.equal(only('roofing', {}, { prelims: { scaffoldMode: 'NO' } }).scaffolding.included, false);
  assert.equal(only('garden', { patio: 20 }, { prelims: { scaffoldMode: 'YES' } }).scaffolding.included, true);
  assert.ok(key(only('roofing', { chimneyRemove: 1 }), 'chimney_scaffold'));
});

test('garage conversion: infill wall, floor, lining, fire door, building control', () => {
  const r = only('conversion', {});
  for (const k of ['labour:garage_infill', 'labour:infill_footing', 'labour:floor_raise', 'labour:insulated_lining', 'door_fire', 'smoke_alarm', 'garage_window', 'building_control', 'dpm'])
    assert.ok(key(r, k), k);
  assert.ok(r.assumptions.some(a => /Building Regulations/.test(a)));
  const bif = only('conversion', { infill: 'BIFOLD', wc: true, macerator: true, garageType: 'DETACHED', heating: 'PANEL' });
  for (const k of ['bifold_alu', 'wc_cloakroom', 'macerator', 'sub_board', 'panel_heater', 'extractor_fan']) assert.ok(key(bif, k), k);
  assert.ok(!key(bif, 'garage_window'));
  assert.ok(only('conversion', { use: 'BEDROOM', infill: 'WALL_SOLID' }).warnings.some(w => /escape window/.test(w)));
});

test('garden buildings: bespoke frame or kit, base, power, annexe needs building control', () => {
  const r = only('outbuilding', {});
  for (const k of ['labour:outbuilding_base_screws', 'osb_12', 'clad_composite', 'epdm_system', 'swa_cable', 'labour:swa_connect', 'panel_heater', 'bifold_alu'])
    assert.ok(key(r, k), k);
  assert.ok(!key(r, 'building_control') && !key(r, 'final_clean'), 'garden room: no building control, no builders clean');
  const kit = only('outbuilding', { build: 'KIT', insulated: false, power: false, type: 'SUMMER_HOUSE' });
  assert.ok(key(kit, 'outbuilding_kit_mat') && !key(kit, 'osb_12') && !key(kit, 'swa_cable'));
  assert.ok(key(only('outbuilding', { type: 'ANNEXE', habitable: true }), 'building_control'));
});

test('more material choices: every option exists with the same unit; new floor finishes', () => {
  for (const g of materialVariants) {
    const units = new Set(g.keys.map(k => { assert.ok(defaultRateBook.materials[k], `${g.id}: ${k}`); return defaultRateBook.materials[k].unit; }));
    assert.equal(units.size, 1, `${g.id} units`);
  }
  assert.ok(materialVariants.find(g => g.id === 'skirting').keys.length >= 20);
  assert.ok(materialVariants.find(g => g.id === 'door').keys.length >= 12);
  for (const [type, k] of [['SOLID_WOOD', 'floor_solid_oak'], ['VINYL', 'floor_vinyl'], ['RESIN', 'resin_floor']])
    assert.ok(key(rooms([room('LIVING', { flooring: type })]), k), type);
  const pick = rooms([room('LIVING', { flooring: 'LAMINATE' })], { materialChoices: {} });
  const lam = key(pick, 'floor_laminate');
  assert.equal(lam.variantGroup, 'laminate');
});


test('every steel end has its own bearing: padstone, plate, cast, brick, column or steel', () => {
  const r = only('loft', { beamCount: 2, beam1EndA: 'PLATE', beam1EndB: 'CAST', beam2EndA: 'COLUMN', beam2EndB: 'STEEL' });
  assert.equal(key(r, 'bearing_plate').quantity, 1);
  assert.equal(key(r, 'padstone_cast_mix').quantity, 1); assert.ok(key(r, 'labour:bearing_cast'));
  assert.equal(key(r, 'steel_cleat').quantity, 1); assert.ok(key(r, 'labour:steel_connection'));
  assert.ok(!key(r, 'padstone'), 'no padstones chosen');
  assert.ok(r.scope.some(x => /spreader plate/.test(x) && /cast-in-place/.test(x)));
  const std = only('loft', { beamCount: 3 });
  assert.equal(key(std, 'padstone').quantity, 6);
  const ext = only('extension', { knockThrough: true, openingSteelEndA: 'PADSTONE_PLATE', openingSteelEndB: 'ENG_BRICK' });
  assert.ok(key(ext, 'bearing_plate') && key(ext, 'labour:bearing_brick'));
  assert.equal(only('demolition', { loadBearing: 2, wallSteelEndA: 'PLATE', wallSteelEndB: 'PLATE' }).lines.filter(l => l.rateKey === 'bearing_plate').reduce((s, l) => s + l.quantity, 0), 4);
});

test('project pack: a RAMS per activity with its own risks, permits, regulations and hold points', () => {
  const input = takeoffInputSchema.parse({ property: { houseType: 'TERRACED', width: 5, length: 8 }, packages: { loft: { enabled: true }, extension: { enabled: true } }, prelims: {}, commercial: {}, terms: { nearestHospital: 'North Middlesex Hospital' } });
  const r = calculateTakeoff(input);
  const d = buildDocuments({ customer: customerTakeoff(r, input), input, company: defaultCompany, client: { name: 'A B', email: 'a@b.com', siteAddress: '1 Road' }, reference: 'Q', version: 1, issueDate: '2026-11-10' });
  const p = d.pack;
  const ids = p.rams.map(x => x.id);
  for (const id of ['SCAFFOLD', 'STRUCTURAL_STEEL', 'EXCAVATION', 'ELECTRICAL', 'ROOFING']) assert.ok(ids.includes(id), id);
  const steel = p.rams.find(x => x.id === 'STRUCTURAL_STEEL');
  assert.ok(steel.scope.some(x => /steel beams/.test(x)) && steel.permits.some(x => /Temporary works/.test(x)) && steel.regs.some(x => /Part A/.test(x)));
  assert.ok(steel.risks.length >= 3 && steel.ppe.every(x => x.standard));
  assert.notDeepEqual(steel.specific, p.rams.find(x => x.id === 'ROOFING').specific);
  assert.ok(p.people.hospital.includes('North Middlesex'));
  assert.ok(p.permits.some(x => x.id === 'HOT_WORK') && p.permits.some(x => x.id === 'DIG'));
  assert.ok(p.registers.some(x => /Scaffold inspection/.test(x.title)) && p.registers.some(x => /Excavation/.test(x.title)));
  assert.ok(p.buildingRegs.stages.length >= 5 && p.toolbox.length === p.rams.length && p.tempWorks && p.lifting);
  assert.equal(p.f10.notifiable, false);
  assert.ok(p.completion.certificates.some(x => /Electrical Installation Certificate/.test(x)));
  const garden = only('garden', { patio: 20 });
  const gd = buildDocuments({ customer: customerTakeoff(garden), input: takeoffInputSchema.parse({ property: { houseType: 'TERRACED', width: 5, length: 7 }, packages: { garden: { enabled: true, values: { patio: 20 } } }, prelims: {}, commercial: {} }), company: defaultCompany, client: { name: 'A', email: 'a@b.com', siteAddress: '' }, reference: 'Q', version: 1, issueDate: '2026-11-10' });
  assert.ok(!gd.pack.rams.some(x => x.id === 'STRUCTURAL_STEEL') && !gd.pack.tempWorks?.some(x => /needles/.test(x)));
});

// ---------------- Prices ----------------
test('price priority: per-quote edit > live/catalogue price > rate book', () => {
  const k = 'multifinish';
  const def = key(rooms([room('BEDROOM', { walls: 'SKIM' })]), k);
  assert.equal(def.unitPrice, defaultRateBook.materials[k].price);
  const live = key(rooms([room('BEDROOM', { walls: 'SKIM' })], {}, { [k]: { price: 9.99, source: 'LIVE_SUPPLIER', label: 'Selco', imageUrl: 'https://www.selcobw.com/x.jpg' } }), k);
  assert.equal(live.unitPrice, 9.99); assert.equal(live.imageUrl, 'https://www.selcobw.com/x.jpg');
  const edit = key(calc({ packages: {}, rooms: [room('BEDROOM', { walls: 'SKIM' })], priceEdits: { [k]: 7 } }, { [k]: { price: 9.99, source: 'LIVE_SUPPLIER' } }), k);
  assert.equal(edit.unitPrice, 7);
});

test('company labour price list overrides price and output', () => {
  const rates = mergeRateBook(defaultRateBook, { labour: { paint_door: { price: 180 }, skim: { perDay: 20 } } });
  const r = calc({ packages: {}, rooms: [room('BEDROOM', { walls: 'SKIM' })] }, {}, rates);
  // The old all-in door price scales the door / frame / architrave parts.
  near(key(r, 'labour:paint_door_old').unitPrice + key(r, 'labour:paint_frame_old').unitPrice + key(r, 'labour:paint_architrave_old').unitPrice, 180);
  const skim = key(r, 'labour:skim');
  near(skim.days, skim.quantity / 20, 'skim days');
});

// ---------------- Public & customer views ----------------
test('public values: only public fields accepted, others defaulted', () => {
  const v = readValues({ fields: roomFields }, { walls: 'SKIM', coats: '3', electrics: 'REWIRE' }, true);
  assert.equal(v.walls, 'SKIM'); assert.equal(v.electrics, 'REWIRE');
  assert.equal(v.coats, '2', 'coats is not public');
});

test('public form specs carry no prices or formulas', () => {
  const json = JSON.stringify([...workPackages.map(p => toSpec(p, true)), toSpec({ id: 'room', label: 'Room', description: '', usesProperty: false, fields: roomFields }, true)]);
  assert.ok(!/"price"|perDay|dayRate|formula/.test(json));
});

test('customer projection hides costs, sums to the net price and lists choices', () => {
  const input = takeoffInputSchema.parse({ ...base(), packages: { loft: { enabled: true, values: {} } }, rooms: [room('BATHROOM', { bathroomRefit: true })] });
  const r = calculateTakeoff(input, {});
  const c = customerTakeoff(r, input);
  near(sum(c.areas, a => a.net), r.totals.net, 'areas');
  near(sum(c.sections, a => a.net), r.totals.net, 'sections');
  const json = JSON.stringify(c);
  for (const leak of ['unitPrice', 'formula', 'dayRate', '"waste":', 'markup', 'rateKey']) assert.ok(!json.includes(leak), `leak ${leak}`);
  assert.ok(c.clientChoices.some(x => x.key === 'tileColour'));
  assert.ok(c.rooms.length === 1);
});

test('takeoff lines are valid quote-builder lines', () => {
  const r = calc({ packages: { extension: { enabled: true, values: {} } }, rooms: [room('KITCHEN', { kitchenRefit: true })] });
  for (const l of takeoffToQuoteLines(r, '00000000-0000-4000-8000-000000000001')) quoteLineSchema.parse(l);
});

// ---------------- Painting by condition, trades, custom jobs, formats ----------------
test('door painting depends on condition: new doors cost more than a repaint; mixed counts', () => {
  const old = rooms([room('BEDROOM', { paintDoors: true }, { doors: 2 })]);
  const fitted = rooms([room('BEDROOM', { paintDoors: true, newDoors: 1 }, { doors: 2 })]);
  assert.equal(key(fitted, 'labour:paint_door_new').quantity, 1, 'the new door is painted as new');
  assert.equal(key(fitted, 'labour:paint_door_old').quantity, 1, 'the other door is a repaint');
  assert.ok(key(fitted, 'labour:paint_frame_new') && key(fitted, 'labour:paint_architrave_new'));
  const allNew = rooms([room('BEDROOM', { paintDoors: true, doorLeaves: 'NEW', doorFrames: 'NEW', architraves: 'NEW' }, { doors: 2 })]);
  assert.ok(sum(lines(allNew, l => /paint_(door|frame|architrave)_new/.test(l.rateKey)), l => l.total) > sum(lines(old, l => /paint_(door|frame|architrave)_old/.test(l.rateKey)), l => l.total));
  assert.ok(key(allNew, 'knotting_primer'), 'bare joinery gets knotting & primer');
  const mixed = rooms([room('BEDROOM', { paintDoors: true, doorLeaves: 'MIXED', doorLeavesNew: 2, doorFrames: 'EXISTING' }, { doors: 3 })]);
  assert.equal(key(mixed, 'labour:paint_door_new').quantity, 2);
  assert.equal(key(mixed, 'labour:paint_door_old').quantity, 1);
  assert.equal(key(mixed, 'labour:paint_frame_old').quantity, 3);
  const win = rooms([room('BEDROOM', { paintWindows: true, windowCondition: 'STRIP' }, { windows: 2 })]);
  assert.equal(key(win, 'labour:paint_window_strip').quantity, 2);
});

test('external walls: render with or without insulation; EWI costs more and adds boards, fixings and sills', () => {
  const plain = only('external', { area: 80, system: 'SILICONE' });
  const ewi = only('external', { area: 80, system: 'SILICONE', insulation: true, board: 'ewi_eps_100', sills: 5 });
  assert.ok(!key(plain, 'ewi_eps_100') && key(ewi, 'ewi_eps_100') && key(ewi, 'ewi_fixings') && key(ewi, 'ewi_sill'));
  assert.ok(ewi.totals.net > plain.totals.net);
  assert.ok(key(plain, 'scaffold_area'), 'two storeys needs scaffold');
  const paintOnly = only('external', { area: 50, system: 'PAINT_ONLY', storeys: 'ONE' });
  assert.ok(key(paintOnly, 'labour:masonry_paint_apply') && !key(paintOnly, 'scaffold_area'));
  const hack = only('external', { area: 50, system: 'SAND_CEMENT', hackOff: true });
  assert.ok(key(hack, 'labour:render_hack_off') && hack.assumptions.some(a => /Approved Document L/.test(a)));
});

test('garden and cleaning packages price only what is measured', () => {
  const g = only('garden', { patio: 20, fencing: 15, artificial: 30, driveway: 25, driveType: 'RESIN', treesSmall: 2, maintenance: 4 });
  for (const k of ['labour:patio_lay', 'paving_porcelain', 'labour:fence_closeboard', 'artificial_turf_30', 'labour:resin_drive', 'labour:tree_fell_small', 'labour:garden_maintenance', 'muck_away']) assert.ok(key(g, k), `garden missing ${k}`);
  assert.ok(!key(g, 'scaffold_area') && !key(g, 'final_clean'), 'no scaffold or builders clean for a garden');
  assert.ok(g.lines.filter(l => l.kind === 'LABOUR').every(l => l.trade), 'every labour line has a trade');
  const c = only('cleaning', { windows: 12, visits: 4, jetWash: 40, gutters: 20 });
  near(key(c, 'labour:window_clean').quantity, 12 * (1 + 3 * 0.9), 'repeat visits at the contract rate');
  assert.ok(key(c, 'labour:jet_wash') && key(c, 'labour:gutter_clean'));
  assert.equal(key(c, 'labour:window_clean').trade, 'CLEANER');
});

test('trade filter keeps only the chosen trades (site set-up stays)', () => {
  const list = [room('BEDROOM', { walls: 'SKIM', electrics: 'ADD', flooring: 'LAMINATE' })];
  const full = rooms(list);
  const elec = rooms(list, { trades: ['ELECTRICIAN'] });
  assert.ok(elec.lines.filter(l => l.phase !== 'SITE').every(l => l.trade === 'ELECTRICIAN'));
  assert.ok(key(elec, 'socket_double') && !key(elec, 'labour:skim') && !key(elec, 'multifinish'));
  assert.ok(elec.totals.net < full.totals.net);
  assert.ok(full.lines.every(l => l.phase === 'SITE' || l.trade), 'every non-site line has a trade');
});

test('custom jobs: client price lands back on the client total; cost price gets margins', () => {
  const item = { id: 'c1', title: 'Bespoke alcove shelving', description: 'Two oak shelves', trade: 'CARPENTER', price: 1200, priceMode: 'CLIENT', days: 2 };
  const base0 = rooms([room('BEDROOM')]);
  const withItem = rooms([room('BEDROOM')], { customItems: [item] });
  const c = customerTakeoff(withItem, takeoffInputSchema.parse({ ...defaultTakeoffInput(), packages: {}, rooms: [room('BEDROOM')], customItems: [item] }));
  const row = c.layout.groups.flatMap(g => g.rows).find(r => r.title === 'Bespoke alcove shelving');
  near(row.net, 1200, 'client price', 0.05);
  assert.ok(withItem.scope.some(s => s.includes('Two oak shelves')));
  assert.equal(key(withItem, 'custom:c1').trade, 'CARPENTER');
  const cost = rooms([room('BEDROOM')], { customItems: [{ ...item, priceMode: 'COST' }] });
  assert.ok(cost.totals.net - base0.totals.net > 1200, 'cost price is marked up');
});

test('quote formats: rows add up to the net; simple has no items, normal no prices, itemised prices', () => {
  const mk = (format, extra = {}) => {
    const input = takeoffInputSchema.parse({ ...defaultTakeoffInput(), packages: { garden: { enabled: true, values: { patio: 20 } } }, rooms: [room('BEDROOM', { walls: 'SKIM' })], terms: { format, ...extra } });
    return customerTakeoff(calculateTakeoff(input, {}), input);
  };
  for (const f of ['SIMPLE', 'NORMAL', 'ITEMISED']) {
    const c = mk(f);
    const rows = c.layout.groups.flatMap(g => g.rows);
    near(sum(rows, r => r.net), c.net, f);
    assert.equal(c.layout.groups[0].rows[0].phase, 'Site preparation', 'each project starts with its site preparation');
    assert.ok(c.layout.groups.every(g => g.rows.every((r, i) => i === 0 || WORK_PHASES.findIndex(([, l]) => l === r.phase) >= WORK_PHASES.findIndex(([, l]) => l === g.rows[i - 1].phase))), 'rows in phase order');
    assert.ok(rows.every(r => r.text), `${f}: every row is described`);
    if (f === 'SIMPLE') assert.ok(rows.every(r => !r.items));
    if (f === 'NORMAL') assert.ok(rows.some(r => r.items?.length) && rows.every(r => (r.items ?? []).every(i => i.net === undefined)));
    if (f === 'ITEMISED') { assert.ok(rows.every(r => (r.items ?? []).every(i => i.byClient || typeof i.net === 'number'))); near(sum(rows.flatMap(r => r.items), i => i.net ?? 0), c.net, 'items'); }
  }
  const byTrade = mk('SIMPLE', { groupBy: 'TRADE' });
  // Trade prices are for the office only: the client's layout is always by project / room, even when set to trade.
  assert.equal(byTrade.layout.groupBy, 'AREA');
  assert.ok(!byTrade.layout.groups.some(g => g.title === 'Plasterer' || /Landscaper/.test(g.title)));
  // Several projects: site set-up, H&S and the like once at the start; final clean and snagging once at the end.
  const L = byTrade.layout;
  assert.match(L.groups[0].title, /for the whole job/);
  assert.match(L.groups.at(-1).title, /snagging & handover – for the whole job/i);
  const titles = L.groups.flatMap(g => g.rows.map(r => r.title));
  for (const t of ['Health & safety', 'Snagging & handover']) assert.ok(titles.filter(x => x === t).length <= 1, `${t} once`);
  near(sum(byTrade.layout.groups, g => g.net), byTrade.net, 'by trade');
});

test('wording edits: new titles and text, hidden rows fold into the group, options and notes', () => {
  const input0 = takeoffInputSchema.parse({ ...defaultTakeoffInput(), packages: {}, rooms: [room('BEDROOM', { walls: 'SKIM', flooring: 'LAMINATE' }, { name: 'Bed 1' })] });
  const c0 = customerTakeoff(calculateTakeoff(input0, {}), input0);
  const g = c0.layout.groups.find(x => x.title === 'Bed 1');
  const [first, second] = g.rows;
  const input = takeoffInputSchema.parse({ ...input0, wording: { intro: 'Hello', notes: 'PC sum £500', options: [{ title: 'Oak floor upgrade', price: 900 }],
    rows: { [first.key]: { title: 'Walls', text: 'Skim all walls.' }, [second.key]: { hidden: true } } } });
  const c = customerTakeoff(calculateTakeoff(input, {}), input);
  const g2 = c.layout.groups.find(x => x.title === 'Bed 1');
  assert.equal(g2.rows.length, g.rows.length - 1);
  assert.equal(g2.rows[0].title, 'Walls'); assert.equal(g2.rows[0].text, 'Skim all walls.');
  near(g2.net, g.net, 'hidden row price stays in');
  assert.equal(c.layout.intro, 'Hello'); assert.equal(c.layout.options[0].price, 900); assert.equal(c.layout.notes, 'PC sum £500');
});

// ---------------- VAT, discounts, labour only, extras, conditions ----------------
test('EWI is zero-rated for VAT; other work and scaffold stay at 20%', () => {
  const r = only('external', { area: 60, system: 'SILICONE', insulation: true });
  const site = l => l.kind === 'PRELIM' || l.kind === 'HEALTH_SAFETY' || l.workPhase === 'SITE_PREP' || l.workPhase === 'SNAGGING' || l.rateKey === 'skip_8yd';
  assert.ok(r.lines.filter(l => l.area === 'External walls & render' && !site(l)).every(l => l.vatPercent === 0), 'the installation is zero-rated');
  assert.ok(r.lines.filter(l => site(l)).every(l => l.vatPercent === undefined), "the project's site set-up stays at 20%");
  assert.ok(key(r, 'scaffold_area').vatPercent === undefined);
  assert.equal(r.totals.vatBreakdown.length, 2);
  near(sum(r.totals.vatBreakdown, v => v.net), r.totals.net, 'breakdown nets');
  assert.ok(r.totals.vat < r.totals.net * 0.2);
  const off = only('external', { area: 60, system: 'SILICONE', insulation: true }, { commercial: { esmZeroRate: false } });
  near(off.totals.vat, off.totals.net * 0.2, 'relief off', 0.05);
  const plain = only('external', { area: 60, system: 'SILICONE' });
  assert.equal(plain.totals.vatBreakdown.length, 1);
});

test('discount comes off before VAT; the scope table still adds up', () => {
  const list = [room('BEDROOM', { walls: 'SKIM' })];
  const full = rooms(list), disc = rooms(list, { commercial: { discountPercent: 5, discountAmount: 100, discountLabel: 'Goodwill' } });
  near(disc.totals.discount, full.totals.net * 0.05 + 100);
  near(disc.totals.net, full.totals.net - disc.totals.discount);
  near(disc.totals.vat, disc.totals.net * 0.2, 'vat on discounted net', 0.05);
  const input = takeoffInputSchema.parse({ ...defaultTakeoffInput(), packages: {}, rooms: list, commercial: { ...defaultTakeoffInput().commercial, discountPercent: 5 } });
  const c = customerTakeoff(calculateTakeoff(input, {}), input);
  near(sum(c.layout.groups, g => g.net), c.discount.netBeforeDiscount, 'rows before discount');
  near(c.discount.netBeforeDiscount - c.discount.amount, c.net);
});

test('labour only: every material is listed for the client and left out of the price', () => {
  const list = [room('BEDROOM', { walls: 'SKIM', flooring: 'LAMINATE' })];
  const r = rooms(list, { labourOnly: true });
  assert.ok(r.lines.filter(l => l.kind === 'MATERIAL' || l.kind === 'SUPPORTING').every(l => l.clientSupplied && l.total === 0));
  assert.ok(r.clientOrders.length > 3);
  assert.ok(r.totals.net < rooms(list).totals.net);
});

test('custom jobs: materials part, own VAT rate and provisional sums', () => {
  const item = { id: 'p1', title: 'Making good after rewire', trade: 'PLASTERER', price: 400, materialPrice: 100, priceMode: 'CLIENT', provisional: true, vatPercent: 0 };
  const input = takeoffInputSchema.parse({ ...defaultTakeoffInput(), packages: {}, rooms: [room('BEDROOM')], customItems: [item] });
  const r = calculateTakeoff(input, {});
  assert.ok(key(r, 'custom:p1') && key(r, 'custom:p1:materials'));
  assert.ok(r.assumptions.some(a => /provisional sum/.test(a)));
  const c = customerTakeoff(r, input);
  const row = c.layout.groups.flatMap(g => g.rows).find(x => x.title === 'Making good after rewire');
  near(row.net, 500, 'client price incl materials', 0.05);
  assert.equal(row.provisional, true); assert.equal(row.vatPercent, 0);
});

test('optional extras chosen by the client are priced in', () => {
  const base0 = takeoffInputSchema.parse({ ...defaultTakeoffInput(), packages: {}, rooms: [room('BEDROOM')], wording: { options: [{ title: 'Oak floor', price: 900 }] } });
  const chosen = takeoffInputSchema.parse({ ...base0, wording: { ...base0.wording, options: [{ title: 'Oak floor', price: 900, chosen: true }] } });
  const a = calculateTakeoff(base0, {}), b = calculateTakeoff(chosen, {});
  near(b.totals.net - a.totals.net, 900, 'extra at its price', 0.05);
  assert.ok(customerTakeoff(b, chosen).layout.groups.some(g => g.title === 'Optional extras'));
});

test('trade filter drops sentences that describe other trades', () => {
  const r = rooms([room('BEDROOM', { walls: 'SKIM', electrics: 'ADD' }, { name: 'Bed 1' })], { trades: ['ELECTRICIAN'] });
  assert.ok(!r.scope.some(s => /skim/.test(s)));
});

test('render on extensions and dormers uses the chosen render system', () => {
  const e = only('extension', { walls: 'BLOCK_RENDER', renderSystem: 'MONOCOUCHE' });
  assert.ok(key(e, 'labour:render_mono') && key(e, 'render_bead') && !key(e, 'clad_render'));
  const l = loft({ cladding: 'RENDER' });
  assert.ok(key(l, 'labour:render_thincoat') && !key(l, 'clad_render'));
  const newDoor = loft({});
  assert.ok(!key(newDoor, 'labour:paint_door_new') && !key(newDoor, 'labour:paint_door'), 'doors are never painted by us');
  // Doors: one per loft bedroom (fire doors) and one for the en-suite, hung by us, supplied by the client.
  const beds = num => lines(loft({ bedrooms: num, ensuite: true }), l => l.rateKey === 'labour:door_hang').reduce((a, l) => a + l.quantity, 0);
  assert.equal(beds(2), 3);
  assert.ok(lines(loft({ bedrooms: 2 }), l => /^door_(fire|standard)$/.test(l.rateKey)).every(l => l.clientSupplied), 'door leaves supplied by the client');
});

test('condition of the floor, old tiles, lath walls and refitted joinery are priced', () => {
  const r = rooms([room('LIVING', { flooring: 'LAMINATE', subfloor: 'PLY', oldTiles: 6, walls: 'LATH', refitSkirting: true, refitArchitraves: true })]);
  for (const k of ['labour:ply_overlay', 'ply_6', 'labour:tile_remove', 'labour:lath_strip', 'labour:plasterboard', 'labour:skirting_refit', 'labour:architrave_refit']) assert.ok(key(r, k), `missing ${k}`);
  const lev = rooms([room('LIVING', { flooring: 'LVT', subfloor: 'LEVEL' })]);
  assert.ok(key(lev, 'latex_leveller'));
});

test('garden extras: fence heights, retaining walls, lights; cleaning contract rate', () => {
  const low = only('garden', { fencing: 10, fenceHeight: '1.2' }), high = only('garden', { fencing: 10 });
  assert.ok(key(low, 'featheredge_board') && low.totals.net < high.totals.net);
  const g = only('garden', { retaining: 5, retainingType: 'BLOCK', steps: 3, lights: 4, lightCable: 20, irrigation: 2, shedBase: 9, pergolas: 1 });
  for (const k of ['labour:retaining_block', 'labour:garden_steps', 'garden_light', 'labour:swa_trench', 'labour:irrigation_zone', 'labour:shed_base', 'labour:pergola_build', 'labour:elec_certificate']) assert.ok(key(g, k), `missing ${k}`);
  const c = only('cleaning', { windows: 10, visits: 12, solar: 8 });
  near(key(c, 'labour:window_clean').quantity, 10 * (1 + 11 * 0.9));
  assert.ok(key(c, 'labour:solar_clean'));
});

test('variations: price written and read back; only approved ones count', () => {
  const { variationDetail, variationPrice, approvedVariations } = load('app/lib/takeoff/variations.ts');
  const detail = variationDetail(1250, 20, 'Extra double socket in the loft');
  assert.deepEqual(variationPrice(detail), { net: 1250, vatPercent: 20, gross: 1500 });
  const v = approvedVariations([
    { kind: 'VARIATION', title: 'A', detail, response: 'APPROVED', status: 'ANSWERED' },
    { kind: 'VARIATION', title: 'B', detail, response: 'DECLINED', status: 'ANSWERED' },
    { kind: 'VARIATION', title: 'C', detail, response: '', status: 'OPEN' },
  ]);
  assert.equal(v.list.length, 1); assert.equal(v.gross, 1500);
});

// ---------------- Loft cladding & fit-out, extension options, roofs, demolition ----------------
test('dormer cladding: composite, timber, brick and render on carrier board', () => {
  assert.ok(key(loft({ cladding: 'COMPOSITE' }), 'clad_composite'));
  assert.ok(key(loft({ cladding: 'TIMBER' }), 'clad_timber'));
  const brick = loft({ cladding: 'BRICK', dormerBrick: 'facing_brick_stock' });
  assert.ok(key(brick, 'facing_brick_stock') && key(brick, 'labour:facing_brickwork'));
  const rend = loft({ cladding: 'RENDER', renderSystem: 'ACRYLIC' });
  assert.ok(key(rend, 'osb_12') && key(rend, 'labour:render_board_fit') && key(rend, 'render_acrylic'));
});

test('loft fitted out room by room: shell in the loft, finishes from the loft rooms; hatch & ladder option', () => {
  const lr = [room('BEDROOM', { flooring: 'CARPET', electrics: 'ADD' }, { floor: 'LOFT', name: 'Loft bed', doors: 0 }), room('ENSUITE', { bathroomRefit: true, layout: 'SHOWER' }, { floor: 'LOFT', name: 'Loft en-suite', doors: 0 })];
  const input = takeoffInputSchema.parse({ ...defaultTakeoffInput(), packages: { loft: { enabled: true, values: { fitOutBy: 'ROOMS' } } }, rooms: lr });
  const r = calculateTakeoff(input, {});
  assert.ok(!r.lines.some(l => l.area === 'Loft conversion' && /floor_carpet|suite_/.test(l.rateKey)), 'no whole-loft flooring or en-suite');
  assert.ok(key(r, 'labour:staircase_fit') && r.lines.some(l => l.area === 'Loft bed' && l.rateKey === 'floor_carpet'));
  assert.ok(r.lines.some(l => l.area === 'Loft en-suite' && /suite_/.test(l.rateKey)));
  const hatch = loft({ staircase: false, hatch: true });
  assert.ok(key(hatch, 'loft_ladder') && !key(hatch, 'staircase'));
  assert.ok(key(loft({ stairType: 'SPACE_SAVER' }), 'staircase_spacesaver'));
});

test('one consumer unit and one certificate when loft and extension both ask for a board', () => {
  const input = takeoffInputSchema.parse({ ...defaultTakeoffInput(), packages: { loft: { enabled: true, values: { consumerUnit: true } }, extension: { enabled: true, values: { consumerUnit: true } } } });
  const r = calculateTakeoff(input, {});
  assert.equal(key(r, 'consumer_unit').quantity, 1);
  assert.equal(lines(r, l => l.rateKey === 'labour:elec_certificate').length, 1);
});

test('extension: types, foundations, walls & DPC, floors, UFH, manholes, columns, rooflight sizes', () => {
  for (const t of ['SIDE', 'DOUBLE_SIDE', 'WRAP_DOUBLE_REAR', 'WRAP_DOUBLE_SIDE']) {
    const r = only('extension', { extType: t });
    assert.ok(r.totals.net > 20000, t);
    if (t !== 'SIDE') assert.ok(key(r, 'scaffold_area') && lines(r, l => l.stage.includes('First floor')).length, `${t} has a first floor`);
  }
  const wrapRear = only('extension', { extType: 'WRAP_DOUBLE_REAR' }), dbl = only('extension', { extType: 'DOUBLE' });
  assert.ok(wrapRear.totals.net > dbl.totals.net * 0.9);
  assert.ok(key(only('extension', { foundation: 'RAFT' }), 'labour:raft_slab'));
  const piled = only('extension', { foundation: 'PILED' });
  assert.ok(key(piled, 'labour:pile_mini') && key(piled, 'pile_rig') && key(piled, 'labour:ground_beam'));
  const misc = only('extension', { underpin: 4, columns: 2, moveManhole: 1, buildOver: true, breakOut: 10, houseFloor: 12, cavityTrays: 4, brick: 'facing_brick_stock' });
  for (const k of ['labour:underpin', 'labour:pad_foundation', 'labour:manhole_move', 'build_over', 'labour:break_out_concrete', 'cavity_tray', 'facing_brick_stock', 'engineering_brick']) assert.ok(key(misc, k), `missing ${k}`);
  assert.ok(key(only('extension', { floorType: 'BEAM_BLOCK' }), 'beam_block'));
  assert.ok(key(only('extension', { floorType: 'TIMBER' }), 'labour:sleeper_wall'));
  const wet = only('extension', { ufh: true, ufhType: 'WET', screedType: 'LIQUID' });
  assert.ok(key(wet, 'ufh_wet_kit') && key(wet, 'ufh_manifold') && key(wet, 'screed_liquid'));
  const rl = only('extension', { rooflightCount: 2, rooflight1: 'CUSTOM_LANTERN', rooflight1W: 1.5, rooflight1L: 3, rooflight2: 'TBC' });
  near(key(rl, 'lantern_custom').quantity, 4.5);
  assert.ok(rl.assumptions.some(a => /size to be confirmed|until you confirm/.test(a)));
  assert.ok(key(only('extension', { walls: 'CLAD_COMPOSITE' }), 'clad_composite'));
  assert.ok(key(only('extension', { roof: 'FLAT_EPDM' }), 'epdm_system'));
});

test('kitchen in an extension: hob circuit, sockets, spurs, extract and boiler move; who fits it', () => {
  const k = only('extension', { kitchen: true, kFitBy: 'US', kBoilerMove: true, kBoilerRun: 5, kHoodType: 'CEILING' });
  for (const x of ['cooker_switch', 'labour:boiler_move', 'labour:boiler_move_extra', 'base_unit_mid', 'hood_duct_kit']) assert.ok(key(k, x), `missing ${x}`);
  near(key(k, 'labour:boiler_move_extra').quantity, 2);
  const client = only('extension', { kitchen: true, kFitBy: 'CLIENT' });
  assert.ok(!key(client, 'base_unit_mid') && !key(client, 'labour:kitchen_units') && key(client, 'cooker_switch'));
  const weFit = only('extension', { kitchen: true, kFitBy: 'WE_FIT' });
  assert.ok(!key(weFit, 'base_unit_mid') && key(weFit, 'labour:kitchen_units'));
});

test('systems are bought as real products in whole rolls, tins and packs', () => {
  const felt = loft({ roofFinish: 'FELT' });
  assert.ok(!key(felt, 'felt_system'), 'no m² felt line');
  for (const k of ['torch_underlay', 'torch_capsheet', 'bitumen_primer_1l', 'felt_drip_trim']) {
    const l = key(felt, k); assert.ok(l, k); assert.equal(l.quantity, Math.round(l.quantity), `${k} whole`);
  }
  // A supplier link's pack size decides the rolls: 60 m² of membrane on 50 m² rolls = 2 rolls (100 m²).
  const linked = loft({ roofFinish: 'FELT' }, {}, );
  const vcl = linked.lines.filter(l => l.rateKey === 'vcl' && l.area === 'Loft conversion');
  assert.equal(Math.round(sum(vcl, l => l.quantity) % 50), 0, 'vcl in whole 50 m² rolls');
  const withPack = calc({ packages: { loft: { enabled: true, values: {} } } }, { vcl: { price: 1, source: 'LIVE_SUPPLIER', pack: 25 } });
  assert.equal(Math.round(sum(withPack.lines.filter(l => l.rateKey === 'vcl'), l => l.quantity) % 25), 0, 'link pack size wins');
  // The company's own price for the whole system keeps it as one m² line.
  const own = calc({ packages: { loft: { enabled: true, values: {} } } }, { grp_system: { price: 30, source: 'COMPANY_RATE' } });
  assert.ok(key(own, 'grp_system') && !key(own, 'grp_roof_kit'));
});

test('no duplicate lines in any project, option or room; roofing is structure, not second fix', () => {
  const check = (r, label) => {
    const seen = new Set();
    for (const l of r.lines) {
      const k = `${l.area}|${l.stage}|${l.process}|${l.rateKey}|${l.clientSupplied ? 'c' : 'u'}`;
      assert.ok(!seen.has(k), `${label}: ${k} twice`); seen.add(k);
      assert.ok(Number.isFinite(l.total) && l.total >= 0 && Number.isFinite(l.quantity), `${label}: ${l.rateKey} bad number`);
      if (/roof|re-tiling/i.test(l.stage.split(' · ').pop())) assert.notEqual(l.phase, 'SECOND_FIX', `${label}: ${l.stage}`);
      assert.ok(l.workPhase && l.process, `${label}: ${l.rateKey} has a phase and a process`);
    }
    assert.ok(!r.warnings.some(w => /Missing/.test(w)), `${label}: ${r.warnings.join('; ')}`);
  };
  for (const p of workPackages) {
    check(run({ [p.id]: { enabled: true, values: {} } }), p.id);
    for (const f of p.fields ?? []) {
      if (f.type === 'select') for (const [o] of f.options) check(run({ [p.id]: { enabled: true, values: { [f.key]: o } } }), `${p.id} ${f.key}=${o}`);
      if (f.type === 'boolean') check(run({ [p.id]: { enabled: true, values: { [f.key]: !f.default } } }), `${p.id} ${f.key}`);
      if (f.type === 'number' || f.type === 'int') check(run({ [p.id]: { enabled: true, values: { [f.key]: Math.max(2, (f.default ?? 0) + 2) } } }), `${p.id} ${f.key}`);
    }
  }
  check(run(Object.fromEntries(workPackages.map(p => [p.id, { enabled: true, values: {} }]))), 'every project');
  for (const t of ['BEDROOM', 'LIVING', 'KITCHEN', 'BATHROOM', 'ENSUITE', 'WC', 'HALL', 'STAIRS', 'UTILITY']) check(rooms([room(t)]), t);
  assert.equal(phaseOf('Loft · Front roof re-tiling'), 'FIRST_FIX');
  assert.equal(phaseOf('Extension · Windows & doors'), 'FIRST_FIX');
  assert.equal(phaseOf('Windows & doors · Doors'), 'SECOND_FIX');
  assert.equal(phaseOf('Rooms · Tiling'), 'SECOND_FIX');
  assert.equal(phaseOf('Loft · En-suite tiling'), 'SECOND_FIX');
});

test('project → phase → process: each project in turn, phases in order, its own site set-up and snagging', () => {
  const r = run({ loft: { enabled: true, values: { loftType: 'HIP_TO_GABLE', gables: 1, gableFinish: 'TIMBER_TILE', frontRetile: true } },
    demolition: { enabled: true, values: { asbestosSurvey: false, isolate: false, chimneyBreasts: 1, breastSupport: 'STEEL', breastSteelLength: 3.7, breastSteelSize: '152x152', breastBearing: 'PLATE', waste: 'SITE' } } },
    { property: { houseType: 'SEMI_OR_END', width: 5.7, length: 7.8, storeys: 2 } });
  const areas = [...new Set(r.lines.map(l => l.area))];
  assert.deepEqual(areas.slice(0, 2), ['Loft conversion', 'Chimney breast removal'], 'the loft (bigger) first, then the chimney');
  const order = WORK_PHASES.map(([k]) => k);
  for (const a of areas.slice(0, 2)) {
    const ls = r.lines.filter(l => l.area === a);
    for (let i = 1; i < ls.length; i++) assert.ok(order.indexOf(ls[i].workPhase) >= order.indexOf(ls[i - 1].workPhase), `${a}: ${ls[i - 1].process} before ${ls[i].process}`);
    assert.equal(ls[0].workPhase, 'SITE_PREP', `${a} starts with its site preparation`);
    assert.equal(ls.at(-1).workPhase, 'SNAGGING', `${a} ends with snagging`);
    assert.ok(ls.some(l => l.rateKey === 'labour:snagging'), `${a} has its snagging visit`);
  }
  const proc = (a, p) => r.lines.filter(l => l.area === a && l.process === p);
  // Loft: beam preparation before the steels, floor, pitched & flat roof, partitions; roof weathered; first fix split up.
  const loftProcs = [...new Set(r.lines.filter(l => l.area === 'Loft conversion').map(l => l.process))];
  const at = p => loftProcs.indexOf(p);
  for (const p of ['Scaffolding', 'Roof strip-out', 'Temporary roof cover', 'Skips & waste removal', 'Beam preparation', 'Steel beams', 'Floor structure', 'Pitched roof structure', 'Flat roof structure', 'Side & back partitions',
    'Tile hanging', 'Front roof re-tiling', 'Flat roof covering', 'Fascias, gutters & downpipes', 'Floor boarding', 'Windows & outside doors', 'Electrical first fix', 'Plumbing & heating first fix', 'Insulation', 'Plasterboard', 'Plastering', 'Staircase', 'Final clean', 'Snagging & handover']) assert.ok(at(p) >= 0, `loft has ${p}`);
  assert.ok(at('Beam preparation') < at('Steel beams') && at('Steel beams') < at('Floor structure') && at('Floor structure') < at('Pitched roof structure') && at('Flat roof structure') < at('Side & back partitions'));
  assert.ok(at('Plasterboard') < at('Plastering') && at('Plastering') < at('Staircase'));
  assert.ok(proc('Loft conversion', 'Plasterboard').some(l => l.rateKey === 'labour:plasterboard') && proc('Loft conversion', 'Plastering').every(l => !/plasterboard/.test(l.rateKey)));
  // Chimney removal: protection & dust, breast out, steel & temporary works, waste, making good, plastering.
  for (const p of ['Welfare & protection', 'Chimney breast removal', 'Steel beam & temporary works', 'Skips & waste removal', 'Making good', 'Plastering', 'Snagging & handover']) assert.ok(proc('Chimney breast removal', p).length, `chimney has ${p}`);
  assert.ok(proc('Chimney breast removal', 'Welfare & protection').some(l => l.rateKey === 'dust_control'), 'dust control in a lived-in home');
  // Things done once for the house are in the first project only.
  assert.equal(r.lines.filter(l => l.rateKey === 'scaffold_area').length, 1);
  assert.ok(!r.lines.some(l => l.area === 'Chimney breast removal' && /skip_8yd|party_wall|consumer_unit/.test(l.rateKey)));
  // The quote sets out the same: project groups, phase headings in order.
  const c = customerTakeoff(r, takeoffInputSchema.parse({ ...defaultTakeoffInput() }));
  assert.ok(c.layout.groups[0].rows[0].phase === 'Site preparation');
  // A set order wins over size.
  const flipped = run({ loft: { enabled: true, values: {} }, demolition: { enabled: true, values: { chimneyBreasts: 1 } } }, { projectOrder: ['Demolition & strip-out', 'Loft conversion'] });
  assert.equal(flipped.lines[0].area, 'Chimney breast removal');
});

test('the same material at several steps is one line to buy, showing where each part goes', () => {
  const r = loft({ loftType: 'HIP_TO_GABLE', gables: 1, gableFinish: 'TIMBER_TILE' });
  const order = new Map(r.stages.map((s, i) => [s.stage, i]));
  const { merged, hidden } = mergeMaterials(r.lines, s => order.get(s) ?? 999);
  const timber = [...merged.values()].find(m => m.line.rateKey === 'timber_47x175' && m.line.area === 'Loft conversion');
  assert.ok(timber && timber.parts.length >= 2, 'joist timber needed for several steps');
  near(timber.quantity, sum(timber.parts, l => l.quantity), 'total to buy');
  assert.equal(timber.line.lineId, timber.parts[0].lineId);
  for (const p of timber.parts.slice(1)) assert.ok(hidden.has(p.lineId));
  // Nothing is lost: every material line is either shown or part of a merged line.
  const shown = r.lines.filter(l => !hidden.has(l.lineId));
  near(sum(shown, l => merged.get(l.lineId)?.total ?? l.total), sum(r.lines, l => l.total), 'same cost', 0.05);
  // The client's quote keeps each step separate.
  assert.ok(r.lines.filter(l => l.rateKey === 'timber_47x175' && l.area === 'Loft conversion').length >= 2);
});

test('re-roof shapes, valleys, ventilation, structure and stacks', () => {
  const mono = only('roofing', { shape: 'MONO', length: 6, depth: 3 });
  assert.ok(key(mono, 'labour:mono_abutment') && !key(mono, 'ridge_tile'));
  const cx = only('roofing', { shape: 'COMPLEX', roofArea: 150, valleys: 8 });
  near(key(cx, 'breather_membrane').quantity, Math.ceil(150 * 1.1 / 50) * 50, 'membrane in whole 50 m² rolls');
  assert.ok(key(cx, 'grp_valley'));
  assert.ok(key(only('roofing', { structure: 'RENEW' }), 'labour:roof_restructure'));
  assert.ok(key(only('roofing', { chimneyRemove: 1, ventTiles: 3, loftInsulation: true }), 'labour:chimney_stack_remove'));
});

test('demolition package: structural items, asbestos, waste route', () => {
  const d = only('demolition', { kitchens: 1, partitions: 20, loadBearing: 1, chimneyBreasts: 2, breastSupport: 'STEEL', concrete: 20, asbestosSum: 2000, waste: 'GRAB' });
  for (const k of ['asbestos_survey', 'labour:services_isolate', 'labour:strip_kitchen', 'labour:remove_partition', 'labour:knock_through', 'labour:chimney_breast_remove', 'labour:break_out_concrete', 'asbestos_licensed', 'muck_away', 'building_control', 'structural_engineer']) assert.ok(key(d, k), `missing ${k}`);
  assert.equal(key(d, 'asbestos_licensed').total, 2000);
  const bld = only('demolition', { building: 60 });
  assert.ok(key(bld, 'demolition_notice') && key(bld, 'utility_disconnect'));
});

test("chimney breast on the engineer's steel: size from the calcs, pockets, props, fire protection, waste in the site skips", () => {
  const d = only('demolition', { asbestosSurvey: false, isolate: false, chimneyBreasts: 1, breastSupport: 'STEEL', breastSteelLength: 3.7, breastSteelSize: '152x152', breastBearing: 'PLATE', waste: 'SITE' });
  near(key(d, 'beam_152x152').quantity, 3.7, "engineer's 152 × 152 × 23 UC, 3.7 m");
  assert.ok(!key(d, 'beam_203x133'), 'not the rule-of-thumb size');
  assert.equal(key(d, 'bearing_plate').quantity, 2);
  for (const k of ['labour:chimney_breast_remove', 'labour:beam_propping', 'labour:beam_pocket', 'labour:beam_fix', 'plasterboard_fire', 'labour:skim', 'props_hire', 'beam_transport', 'labour:load_spoil']) assert.ok(key(d, k), `missing ${k}`);
  assert.equal(key(d, 'labour:beam_pocket').quantity, 2);
  assert.ok(!key(d, 'skip_8yd'), 'waste goes in the skips already on site');
  assert.ok(only('demolition', { chimneyBreasts: 1, breastSupport: 'STEEL', breastSteelLength: 3.7 }).lines.some(l => l.rateKey === 'beam_203x133'), 'auto size still works');
});

test('acrylic and polymer renders in the external walls project', () => {
  assert.ok(key(only('external', { system: 'ACRYLIC' }), 'render_acrylic'));
  assert.ok(key(only('external', { system: 'POLYMER' }), 'render_polymer'));
  const ewi = only('external', { system: 'ACRYLIC', insulation: true });
  assert.ok(key(ewi, 'ewi_eps_90') && ewi.totals.vatBreakdown.length === 2);
});

test('Emerson Drive items: timber gable, trimmers, roof alterations, Velux sizes, air con and boiler move', () => {
  const semi = { property: { houseType: 'SEMI_OR_END' } };
  const brick = loft({ loftType: 'HIP_TO_GABLE', gables: 1 }, semi);
  const timber = loft({ loftType: 'HIP_TO_GABLE', gables: 1, gableFinish: 'TIMBER_RENDER', trimmers: 8, flitchBeams: 1, crownRoof: 12, cutRetile: 10, leadValleys: 8, supalux: 6,
    frontWindows: 2, roofWindowSize: 'PK08', largeRoofWindows: 1 }, semi);
  assert.deepEqual(timber.warnings, []);
  assert.ok(key(timber, 'hardie_backer_12') && key(timber, 'labour:render_apply') && !key(timber, 'thermal_block') && key(brick, 'thermal_block'), 'timber gable has no masonry inner leaf');
  assert.equal(key(timber, 'timber_trimmer_2x47x170').quantity, 20.8);
  assert.equal(key(timber, 'labour:trimmer_fit').quantity, 8);
  assert.ok(key(timber, 'flitch_plate') && key(timber, 'labour:crown_roof_build') && key(timber, 'labour:roof_cut_retile') && key(timber, 'labour:lead_valley') && key(timber, 'supalux_9'));
  assert.equal(key(timber, 'roof_window_uk08').quantity, 1);
  assert.equal(key(timber, 'roof_window_pk08').quantity, 1);
  assert.ok(!key(timber, 'roof_window'));
  assert.ok(timber.scope.some(s => /timber-framed/.test(s.text ?? s)) || JSON.stringify(timber.scope).includes('timber-framed'));

  const ac = only('aircon', { wallUnits: 5, cassettes: 0 });
  assert.deepEqual(ac.warnings, []);
  assert.equal(key(ac, 'ac_wall_head').quantity, 5);
  assert.equal(key(ac, 'ac_outdoor_5').quantity, 1);
  assert.equal(key(ac, 'labour:ac_outdoor_fit').quantity, 1);
  const two = only('aircon', { wallUnits: 5, outdoorUnits: 2 });
  assert.ok(key(two, 'ac_outdoor_3') && key(two, 'ac_outdoor_2'), 'split 3 + 2');
  const single = only('aircon', { system: 'SINGLE', wallUnits: 2, cassettes: 1 });
  assert.equal(key(single, 'aircon_unit').quantity, 2);
  assert.equal(key(single, 'ac_outdoor_single').quantity, 1);
  assert.equal(key(single, 'labour:ac_outdoor_fit').quantity, 3);

  const mv = only('heating', { boiler: 'NONE', controls: false, boilerMove: true, boilerMoveRun: 7 });
  assert.deepEqual(mv.warnings, []);
  assert.ok(key(mv, 'labour:boiler_move') && key(mv, 'labour:boiler_move_extra').quantity === 4);
});

test('Joinery: wardrobes, sliding, alcoves, floating shelves, fit-only — boards, hardware and labour measured', () => {
  const w = only('joinery', { items: 1, j1Type: 'WARDROBE', j1Room: 'Bedroom 1', j1W: 2.4, j1Drawers: 2 });
  assert.deepEqual(w.warnings, []);
  assert.equal(key(w, 'mdf_18_mr').quantity, 8);
  assert.equal(key(w, 'hinge_softclose').quantity, 20, '4 doors x 5 hinges at 2.3 m');
  assert.equal(key(w, 'drawer_runner_set').quantity, 2);
  assert.ok(key(w, 'hanging_rail') && key(w, 'cabinet_handle') && key(w, 'labour:joinery_build') && key(w, 'labour:joinery_paint') && key(w, 'mdf_6'));
  const sl = only('joinery', { items: 1, j1Type: 'SLIDING', j1W: 3 });
  assert.equal(key(sl, 'labour:joinery_sliding_fit').quantity, 3);
  assert.ok(key(sl, 'sliding_door_panel') && key(sl, 'sliding_track') && !key(sl, 'hinge_softclose') && !key(sl, 'cabinet_handle'));
  const al = only('joinery', { items: 1, j1Type: 'ALCOVE', j1W: 1.1, j1Qty: 2 });
  assert.equal(key(al, 'hinge_softclose').quantity, 8, '2 units x 2 doors x 2 hinges');
  const fl = only('joinery', { items: 1, j1Type: 'FLOATING', j1W: 1.2, j1Shelves: 4, j1Finish: 'OAK' });
  assert.equal(key(fl, 'floating_shelf_bracket').quantity, 12);
  assert.equal(key(fl, 'labour:joinery_shelf_fit').quantity, 4);
  assert.ok(key(fl, 'oak_shelf_30') && key(fl, 'hardwax_oil'));
  const fac = only('joinery', { items: 1, j1Type: 'BASE_RUN', j1W: 2.4, j1Finish: 'FACTORY' });
  assert.ok(key(fac, 'mfc_18_white') && key(fac, 'joinery_fronts') && key(fac, 'worktop_laminate') && key(fac, 'edging_abs') && !key(fac, 'labour:joinery_paint') || key(fac, 'labour:joinery_paint').quantity < 2);
  const fit = only('joinery', { items: 1, j1Type: 'WARDROBE', j1W: 3, j1Build: 'FIT_ONLY' });
  assert.ok(key(fit, 'labour:joinery_flatpack_fit') && !key(fit, 'labour:joinery_build') && !key(fit, 'hinge_softclose'));
  const us = only('joinery', { items: 1, j1Type: 'UNDERSTAIRS', j1W: 2.4, j1Drawers: 4 });
  assert.equal(key(us, 'pullout_hardware').quantity, 4);
  const media = only('joinery', { items: 2, j1Type: 'MEDIA', j1W: 3.2, j1Led: true, j2Type: 'WINDOW_SEAT', j2W: 1.6, strip: 1 });
  assert.ok(key(media, 'labour:joinery_frame') && key(media, 'led_strip_kit') && key(media, 'lid_stay_set') && key(media, 'labour:strip_wardrobe'));
});

// ---------------- Labour both ways, job size, overheads, permits, regulations ----------------
test('every labour line is priced by unit and by day rates; the quote, a project, a process or a line can choose', () => {
  const r = loft();
  const lab = lines(r, l => l.kind === 'LABOUR' && l.byUnit !== undefined && !l.excluded);
  assert.ok(lab.length > 10);
  for (const l of lab) {
    near(l.byDay, Math.round(l.chargedDays * l.gangDayCost * 100) / 100, l.rateKey, l.gangDayCost * 0.006 + 0.011); // split first/second fix lines round their days
    assert.equal(l.basis, 'UNIT'); assert.equal(l.total, l.byUnit);
  }
  near(r.totals.labourByUnit, sum(lab, l => l.byUnit) + sum(lines(r, l => l.kind === 'LABOUR' && l.byUnit === undefined), l => l.total), 'unit total', 1);
  const d = loft({}, { commercial: { labourBasis: 'DAY' } });
  for (const l of lines(d, l => l.kind === 'LABOUR' && l.byUnit !== undefined && !l.excluded)) assert.equal(l.total, l.byDay);
  const h = loft({}, { commercial: { labourBasis: 'HIGHER' } });
  for (const l of lines(h, l => l.kind === 'LABOUR' && l.byUnit !== undefined && !l.excluded)) assert.equal(l.total, Math.max(l.byUnit, l.byDay));
  // One process by days, the rest by unit.
  const one = lab.find(l => l.process === 'Floor structure') ?? lab[0];
  const p = loft({}, { labourBasisBy: { [`${one.area}::${one.process}`]: 'DAY' } });
  for (const l of lines(p, l => l.kind === 'LABOUR' && l.byUnit !== undefined && !l.excluded)) assert.equal(l.basis, l.process === one.process && l.area === one.area ? 'DAY' : 'UNIT');
  // One line by days with its days set by hand.
  const x = loft({}, { labourBasisBy: { [one.lineId]: 'DAY' }, daysEdits: { [one.lineId]: 3 } });
  const xl = x.lines.find(l => l.lineId === one.lineId);
  assert.equal(xl.chargedDays, 3); near(xl.total, 3 * xl.gangDayCost, 'edited days', 0.011);
});

test('hard jobs are charged for more days than they take on day rates; quote day rates change the day price', () => {
  const r = calc({ packages: {}, rooms: [room('LIVING', { electrics: 'ADD' })], prelims: { consumerUnit: true } });
  const cu = key(r, 'labour:consumer_unit_fit');
  assert.equal(cu.difficulty, 2); assert.equal(cu.days, 1); assert.equal(cu.chargedDays, 2);
  near(cu.byDay, 2 * defaultRateBook.trades.ELECTRICIAN.dayRate, 'fuse board = 2 electrician days', 0.01);
  const own = calc({ packages: {}, rooms: [room('LIVING', { electrics: 'ADD' })], prelims: { consumerUnit: true }, tradeRates: { ELECTRICIAN: 400 } });
  near(key(own, 'labour:consumer_unit_fit').byDay, 800, 'this quote\'s rate', 0.01);
  assert.ok(own.dayworks.find(d => d.trade === 'ELECTRICIAN').rate > r.dayworks.find(d => d.trade === 'ELECTRICIAN').rate);
});

test('a small job is not a project: per-room protection and clean, no site toilet, no supervision, no snagging', () => {
  const r = rooms([room('LIVING', { paintWalls: true, paintCeiling: true })]);
  assert.ok(key(r, 'site_protection_room')); assert.ok(!key(r, 'site_protection'));
  for (const k of ['welfare', 'final_clean', 'dust_control', 'site_supervision', 'labour:snagging', 'fire_safety', 'ppe_first_aid']) assert.ok(!key(r, k), k);
  const site = sum(lines(r, l => l.kind === 'PRELIM' || l.kind === 'HEALTH_SAFETY'), l => l.total);
  assert.ok(site < 150, `small job site costs £${site}`);
  // A loft is a project: full set-up, supervision a day a week, van, plant, deliveries, snagging.
  const L = loft();
  for (const k of ['site_protection', 'welfare', 'final_clean', 'site_supervision', 'van_travel', 'small_plant', 'delivery_charge', 'labour:snagging']) assert.ok(key(L, k), k);
  near(key(L, 'site_supervision').quantity, Math.round(L.programme.workingDays / L.programme.daysPerWeek * 2) / 2, 'a day a week', 1);
});

test('minimum charge: a trade on site is paid at least half a day', () => {
  const r = rooms([room('BEDROOM', { newRadiators: 1 })]);
  const tap = lines(r, l => l.kind === 'LABOUR' && l.gang?.[0]?.trade === 'PLUMBER' && !l.rateKey.startsWith('labour:minimum'));
  const min = key(r, 'labour:minimum_PLUMBER');
  const half = defaultRateBook.trades.PLUMBER.dayRate / 2;
  assert.ok(tap.length, 'plumber on site');
  if (sum(tap, l => l.total) < half) { assert.ok(min); near(sum(tap, l => l.total) + min.total, half, 'half a day', 0.02); }
  else assert.ok(!min);
  // A big job never needs it.
  assert.ok(!lines(loft(), l => l.rateKey.startsWith('labour:minimum_') && l.gang[0].trade === 'CARPENTER').length);
});

test('permits & parking follow the site: skip licences, bay suspensions, scaffold licence, parking, congestion charge', () => {
  const street = loft({}, { property: { parking: 'PERMIT', houseType: 'TERRACED', postcode: 'SW1P 3AB' } });
  assert.ok(key(street, 'skip_permit')); assert.ok(key(street, 'bay_suspension')); assert.ok(key(street, 'suspension_admin'));
  assert.ok(key(street, 'parking_daily')); assert.ok(key(street, 'congestion_charge'));
  const drive = loft({}, { property: { parking: 'DRIVEWAY', houseType: 'TERRACED', postcode: 'RM11 1XH' } });
  for (const k of ['skip_permit', 'bay_suspension', 'parking_daily', 'congestion_charge', 'scaffold_licence']) assert.ok(!key(drive, k), k);
  const front = loft({ frontRetile: true }, { property: { parking: 'STREET', houseType: 'TERRACED' } });
  assert.ok(key(front, 'scaffold_licence'), 'front scaffold on the pavement');
  const off = loft({}, { property: { parking: 'PERMIT', postcode: 'SW1P 3AB' }, prelims: { permits: false } });
  for (const k of ['skip_permit', 'bay_suspension', 'parking_daily', 'congestion_charge']) assert.ok(!key(off, k), k);
});

test('waste by material type and contingency by project risk', () => {
  const r = rooms([room('BATHROOM', { bathroomRefit: true })]);
  const tile = r.lines.find(l => /^(wall_tile_|floor_tile)/.test(l.rateKey) && l.total > 0);
  if (tile) assert.equal(tile.wastePercent, 12);
  for (const l of lines(r, l => l.kind === 'LABOUR')) assert.equal(l.wastePercent, 0);
  const L = loft();
  const struct = L.lines.find(l => l.area === 'Loft conversion' && l.kind === 'LABOUR');
  assert.equal(struct.contingencyPercent, 10, 'loft: 5% × 2');
  const site = L.lines.find(l => l.kind === 'PRELIM');
  assert.equal(site.contingencyPercent, 2.5, 'site costs: 5% × 0.5');
  const flat = loft({}, { commercial: { contingencyMode: 'FLAT', wasteMode: 'FLAT' } });
  near(flat.totals.contingency, (flat.totals.costSubtotal) * 0.05, 'flat contingency', 0.05);
  near(flat.totals.waste, (flat.totals.material + flat.totals.supporting) * 0.10, 'flat waste', 0.05);
  // VAT and the scope prices still add up to the net.
  near(sum(L.totals.vatBreakdown, v => v.net), L.totals.net, 'vat nets', 0.02);
});

test('regulations: asbestos survey before disturbing an old house, planning fee, neighbour surveyors, loft escape route, hold points', () => {
  const L = loft({}, { property: { age: '1919_1945' } });
  assert.ok(key(L, 'asbestos_survey'), 'survey on a 1930s loft');
  assert.ok(!key(loft({}, { property: { age: 'POST_2000' } }), 'asbestos_survey'));
  const P = loft({}, { prelims: { planning: 'LDC', partyWallNeighbours: 1, partyWallSurveyors: 'OWN' } });
  assert.equal(key(P, 'ldc_fee').total, 274); assert.ok(key(P, 'party_wall_neighbour'));
  assert.ok(P.holdPoints.some(h => /Building Control inspections/.test(h)));
  assert.ok(P.holdPoints.some(h => /Party wall notices/.test(h)));
  const K = loft({ kitchenOpen: true });
  assert.ok(key(K, 'heat_alarm')); assert.ok(K.warnings.some(w => /escape route/.test(w)));
  const docs = customerTakeoff(P, takeoffInputSchema.parse({ ...base(), packages: { loft: { enabled: true, values: {} } } }));
  assert.ok(docs.holdPoints.length > 2 && docs.dayworks.length >= 2);
});

test('processes: labour only (client buys the materials) and left out (by others), electrics and radiators split first / second fix', () => {
  const L = loft();
  const elec2 = lines(L, l => l.process === 'Electrical second fix');
  assert.ok(elec2.some(l => l.rateKey === 'socket_double') && elec2.some(l => l.rateKey === 'labour:elec_socket'), 'sockets fitted at second fix');
  const s1 = L.lines.find(l => l.rateKey === 'labour:elec_socket' && l.process === 'Electrical first fix'), s2 = elec2.find(l => l.rateKey === 'labour:elec_socket');
  near(s1.total + s2.total, s1.quantity * defaultRateBook.labour.elec_socket.price, 'split adds up', 0.02);
  assert.ok(lines(L, l => l.process === 'Radiators').some(l => l.rateKey === 'radiator'), 'radiators hung at second fix');
  const lo = loft({}, { processes: { 'Loft conversion::Electrical second fix': 'LABOUR_ONLY', 'Loft conversion::Radiators': 'LABOUR_ONLY' } });
  for (const l of lines(lo, l => (l.process === 'Electrical second fix' || l.process === 'Radiators') && (l.kind === 'MATERIAL' || l.kind === 'SUPPORTING'))) { assert.ok(l.clientSupplied, l.rateKey); assert.equal(l.total, 0); }
  assert.ok(lo.clientOrders.some(o => /radiator/i.test(o.description)));
  assert.ok(lines(lo, l => l.process === 'Radiators' && l.kind === 'LABOUR' && l.total > 0).length, 'we still fit them');
  assert.ok(lo.totals.net < L.totals.net);
  const out = loft({}, { processes: { 'Loft conversion::Electrical second fix': 'OUT' } });
  assert.ok(!lines(out, l => l.process === 'Electrical second fix' && l.rateKey !== 'labour:elec_certificate').length, 'only the test & certificate for the whole job stays');
  assert.ok(out.byOthers.some(b => b.work === 'Electrical second fix'));
  assert.ok(out.toFinish.some(f => /socket/i.test(f.item)), 'the accessories are listed for the client');
  assert.ok(out.assumptions.some(a => /not included – by you or others: electrical second fix/.test(a)));
});

test('project names: a chimney-only demolition is "Chimney breast removal"; a name set on the quote wins; keys still work', () => {
  const r = run({ demolition: { enabled: true, values: { chimneyBreasts: 1 } } });
  assert.ok(r.lines.every(l => l.area !== 'Demolition & strip-out'));
  assert.ok(r.lines.some(l => l.area === 'Chimney breast removal'));
  assert.equal(r.projectNames.demolition, 'Chimney breast removal');
  const n = run({ demolition: { enabled: true, values: { chimneyBreasts: 1 } } }, { projectNames: { demolition: 'Living room chimney' } });
  assert.ok(n.lines.some(l => l.area === 'Living room chimney'));
  const proc = n.lines.find(l => l.area === 'Living room chimney' && l.process === 'Plastering');
  const out = run({ demolition: { enabled: true, values: { chimneyBreasts: 1 } } }, { projectNames: { demolition: 'Living room chimney' }, processes: { 'Living room chimney::Plastering': 'OUT' } });
  assert.ok(proc && !out.lines.some(l => l.process === 'Plastering' && l.area === 'Living room chimney'), 'process keys use the name on the quote');
  assert.ok(run({ demolition: { enabled: true, values: { chimneyBreasts: 1, partitions: 2 } } }).lines.some(l => l.area === 'Demolition & strip-out'), 'mixed demolition keeps its name');
});

test('stage days set by hand drive the programme and the finish; site costs by the week follow', () => {
  const L = loft();
  const big = L.stages.filter(s => s.days > 2).sort((a, b) => b.days - a.days)[0];
  const x = loft({}, { stageDays: { [big.stage]: 1 }, terms: { programmeBufferPercent: 0 } });
  const st = x.stages.find(s => s.stage === big.stage);
  assert.equal(st.days, 1); assert.equal(st.workedDays, big.days);
  assert.ok(x.programme.workingDays < L.programme.workingDays);
  assert.ok(key(x, 'welfare').quantity <= key(L, 'welfare').quantity);
});

test('to finish the job: paint for plaster that is not decorated, flooring for boarded floors, items taken out', () => {
  const L = loft({ decorate: false, flooring: 'NONE' });
  assert.ok(L.toFinish.some(f => /Paint for the new plaster/.test(f.item) && f.unit === 'litre'));
  assert.ok(L.byOthers.some(b => b.work === 'Decoration'));
  const docs = customerTakeoff(L, takeoffInputSchema.parse({ ...base(), packages: { loft: { enabled: true, values: { decorate: false, flooring: 'NONE' } } } }));
  assert.ok(docs.toFinish.length && docs.toFinish.every(f => f.estimate === undefined), 'client sees items, not our estimates');
  const room1 = rooms([room('BEDROOM', { walls: 'SKIM', ceiling: 'SKIM', paintWalls: false, paintCeiling: false, paintWoodwork: false, paintDoors: false })]);
  assert.ok(room1.toFinish.some(f => /Paint/.test(f.item)), 'a skimmed room without painting needs paint');
  const painted = rooms([room('BEDROOM', { walls: 'SKIM', ceiling: 'SKIM', paintWalls: true, paintCeiling: true })]);
  assert.ok(!painted.toFinish.some(f => /Paint/.test(f.item)), 'painted room: nothing to add');
});

test('job library: every job prices on its own from its measurements, with no missing rates', () => {
  const { SMALL_JOBS } = load('app/lib/takeoff/small-jobs.ts');
  assert.ok(SMALL_JOBS.length >= 90);
  assert.equal(new Set(SMALL_JOBS.map(j => j.id)).size, SMALL_JOBS.length, 'ids unique');
  for (const j of SMALL_JOBS) {
    const r = calc({ packages: {}, rooms: [], smallJobs: [{ id: 'a', job: j.id, values: {} }] });
    assert.ok(!r.warnings.some(w => /Missing (labour|material) rate/.test(w)), `${j.id}: ${r.warnings.join(' ')}`);
    assert.ok(r.lines.some(l => l.total > 0), j.id);
    assert.ok(r.totals.gross > 0, j.id);
  }
});

test('job library: search finds jobs by everyday words', () => {
  const { searchJobs } = load('app/lib/takeoff/small-jobs.ts');
  const first = q => searchJobs(q, 3).map(j => j.id);
  assert.ok(first('insulate ceiling').includes('ceiling_insulate'));
  assert.ok(first('remove wall').includes('wall_remove'));
  assert.ok(first('extra skip').includes('skip'));
  assert.ok(first('velux').includes('roof_window'));
  assert.ok(first('fuse box').includes('consumer_unit'));
});

test('job library: measurements drive quantities; a job can go into a project as a variation; small works get a small site set-up', () => {
  const wall = v => calc({ packages: {}, rooms: [], smallJobs: [{ id: 'w', job: 'stud_wall_build', values: v }] });
  const a = wall({ length: 3, height: 2.4 }), b2 = wall({ length: 6, height: 2.4 });
  assert.equal(key(a, 'labour:stud_wall').quantity, 7.2); assert.equal(key(b2, 'labour:stud_wall').quantity, 14.4);
  assert.ok(key(b2, 'plasterboard_125').quantity > key(a, 'plasterboard_125').quantity);
  assert.ok(a.lines.some(l => l.area === 'Small works'));
  assert.ok(key(a, 'site_protection_room') && !key(a, 'site_protection') && !key(a, 'labour:snagging'), 'small job, small set-up');
  // Into the loft as a variation: no second site set-up.
  const L = run({ loft: { enabled: true, values: {} } }, { smallJobs: [{ id: 'v', job: 'loft_hatch', area: 'Loft conversion', values: { count: 1 } }] });
  assert.ok(L.lines.some(l => l.area === 'Loft conversion' && l.rateKey === 'labour:loft_hatch_fit'));
  assert.ok(!L.lines.some(l => l.area === 'Small works'));
  // Two of the same job are kept apart.
  const two = calc({ packages: {}, rooms: [], smallJobs: [{ id: 'a', job: 'skip', values: { count: 1 } }, { id: 'b', job: 'skip', values: { count: 2 } }] });
  assert.equal(sum(lines(two, l => l.rateKey === 'skip_8yd'), l => l.quantity), 3);
  assert.ok(new Set(lines(two, l => l.rateKey === 'skip_8yd').map(l => l.stage)).size === 2);
});

test('day work follows the trade day rate; roles: steel posts and chimney breasts by builders, render by renderers', () => {
  const r = calc({ packages: {}, rooms: [], smallJobs: [{ id: 'd', job: 'day_work', values: { trade: 'PLUMBER', people: 2, days: 1.5 } }], tradeRates: { PLUMBER: 400 } });
  const d = key(r, 'labour:day_plumber');
  assert.equal(d.quantity, 3); near(d.total, 1200, 'plumber at this quote\'s £400', 0.01);
  assert.equal(defaultRateBook.labour.beam_post_fit.gang[0].trade, 'GENERAL_BUILDER');
  assert.equal(defaultRateBook.labour.chimney_breast_remove.gang[0].trade, 'GENERAL_BUILDER');
  assert.equal(defaultRateBook.labour.render.gang[0].trade, 'RENDERER');
  for (const k of ['beam_pocket', 'beam_bearing_set', 'beam_propping', 'beam_lift', 'beam_fix', 'steel_connection', 'beam_prep_small']) assert.equal(defaultRateBook.labour[k].gang[0].trade, 'GENERAL_BUILDER', k);
});

test('waste is not added twice where the quantity already allows for cuts', () => {
  const r = calc({ packages: {}, rooms: [], smallJobs: [{ id: 't', job: 'tile_floor', values: { area: 10 } }, { id: 'b', job: 'board_skim', values: { area: 20 } }] });
  for (const l of lines(r, l => /^tile_porcelain|^plasterboard_/.test(l.rateKey))) assert.equal(l.wastePercent, 0, l.rateKey);
  assert.ok(lines(r, l => l.rateKey === 'tile_adhesive')[0].wastePercent > 0, 'adhesive still gets its waste');
});

test('leadwork: chimneys, valleys, aprons, heads and step flashings use real lead sizes and hard-job labour', () => {
  const job = (id, values = {}) => calc({ packages: {}, rooms: [], smallJobs: [{ id: 'l', job: id, values }] });
  const ch = job('chimney_repair', { count: 1 });
  for (const k of ['lead_c4_390', 'lead_c4_150', 'lead_c4_240', 'lead_c5_450', 'labour:chimney_flashing', 'lead_sundries']) assert.ok(key(ch, k), `chimney ${k}`);
  assert.ok(key(ch, 'labour:chimney_flashing').difficulty >= 1.5, 'leadwork is a hard job');
  const leadCost = lines(ch, l => /^lead_|chimney_flashing/.test(l.rateKey)).reduce((a, l) => a + l.total, 0);
  assert.ok(leadCost > 800, `re-leading a chimney is not cheap (£${leadCost})`);
  const st = job('lead_step_flashing', { length: 3 });
  assert.ok(key(st, 'labour:lead_step_flashing') && key(st, 'lead_c4_240'), 'step flashing');
  assert.ok(key(job('lead_window_head', { width: 1.5, count: 2, sill: true }), 'labour:lead_apron'), 'apron under the window');
  assert.ok(key(job('lead_valley', { length: 4 }), 'lead_valley'), 'valley lead');
  assert.ok(key(job('lead_bay_roof', { area: 2.5 }), 'lead_sheet_c5'), 'bay roof in code 5 sheet');
  // A loft dormer gets its apron and cover flashings priced as leadwork, not just a roll of lead.
  const loft = calc({ rooms: [], packages: { loft: { enabled: true, values: {} } } });
  assert.ok(lines(loft, l => l.rateKey === 'labour:lead_apron' || l.rateKey === 'labour:lead_flashing_fit').length > 0, 'dormer leadwork labour');
});

test('job library: each job can be priced by unit or by day rates', () => {
  const r = basis => calc({ packages: {}, rooms: [], smallJobs: [{ id: 'w', job: 'stud_wall_build', basis, values: { length: 4 } }] });
  const u = r('UNIT'), d = r('DAY');
  const lab = (x, k) => key(x, k);
  assert.equal(lab(u, 'labour:stud_wall').basis, 'UNIT'); assert.equal(lab(d, 'labour:stud_wall').basis, 'DAY');
  assert.equal(lab(d, 'labour:stud_wall').total, lab(d, 'labour:stud_wall').byDay);
  assert.equal(lab(u, 'labour:stud_wall').total, lab(u, 'labour:stud_wall').byUnit);
  assert.ok(lab(u, 'labour:stud_wall').byDay > 0 && lab(u, 'labour:stud_wall').byUnit > 0, 'both prices are always worked out');
});

test('price sources: every material is a product, a kit of real parts, or a quote item; kits expand into their parts', () => {
  const { QUOTE_KEYS, priceSourceOf } = load('app/lib/takeoff/price-sources.ts');
  const { defaultRateBook, MATERIAL_KITS, FORMULA_LINKS } = load('app/lib/takeoff/ratebook.ts');
  for (const k of QUOTE_KEYS) assert.ok(defaultRateBook.materials[k], `${k} is a material`);
  for (const k of FORMULA_LINKS) assert.ok(defaultRateBook.materials[k], `${k} (formula link) is a material`);
  for (const [k, kit] of Object.entries(MATERIAL_KITS)) { assert.ok(defaultRateBook.materials[k], `${k} kit is a material`); for (const [part] of kit(10)) assert.ok(defaultRateBook.materials[part], `${k} part ${part} exists`); }
  assert.equal(priceSourceOf('suite_mid'), 'PRODUCT'); assert.equal(priceSourceOf('concrete_c25'), 'KIT'); assert.equal(priceSourceOf('worktop_quartz'), 'QUOTE');
  // A fence per metre is bought as panels, posts, gravel boards and postcrete.
  const r = calc({ packages: {}, rooms: [], smallJobs: [{ id: 'f', job: 'fence', values: { length: 10 } }] });
  const fenceParts = lines(r, l => /fence_lap|concrete_post|gravel_board|featheredge|arris|postcrete/.test(l.rateKey));
  assert.ok(fenceParts.length >= 3, 'fence kit expands into real products');
});

test('rates: who does a job (any trades, any number of people) can be changed and prices by day rates', () => {
  const job = { packages: {}, rooms: [], smallJobs: [{ id: 'b', job: 'board_skim', basis: 'DAY', values: { area: 20 } }] };
  const plain = calc(job), crewed = calc(job, {}, mergeRateBook(defaultRateBook, { labour: { plasterboard: { price: defaultRateBook.labour.plasterboard.price, gang: [{ trade: 'PLASTERER', n: 3 }, { trade: 'LABOURER', n: 1 }] } } }));
  const a = key(plain, 'labour:plasterboard'), b = key(crewed, 'labour:plasterboard');
  assert.deepEqual(b.gang, [{ trade: 'PLASTERER', n: 3 }, { trade: 'LABOURER', n: 1 }]);
  assert.ok(b.byDay > a.byDay, 'a bigger gang costs more by day rates');
  // Unknown trades are dropped; an empty gang keeps the default.
  assert.deepEqual(mergeRateBook(defaultRateBook, { labour: { plasterboard: { gang: [{ trade: 'WIZARD', n: 2 }] } } }).labour.plasterboard.gang, defaultRateBook.labour.plasterboard.gang);
});

test('materials: timber grades & sizes, steel sections, columns with base and cap plates of any thickness, sorted by category', () => {
  const { materialCategory } = load('app/lib/takeoff/material-categories.ts');
  for (const g of materialVariants) for (const k of g.keys) assert.ok(defaultRateBook.materials[k], `${g.id}: ${k} exists`);
  for (const k of ['timber_c24_47x125', 'timber_c16_47x100', 'timber_pse_18x94', 'glulam_115x270', 'ub_305x165x40', 'uc_254x254x73', 'pfc_150x75', 'shs_100x100x5', 'plate_250x250x15', 'plate_200x200x8']) assert.ok(defaultRateBook.materials[k], k);
  const r = calc({ packages: {}, rooms: [], smallJobs: [{ id: 'c', job: 'steel_column', values: { count: 2, height: 2.5, section: 'shs_120x120x6_3', baseSize: '300', baseT: '20', capSize: '200', capT: '10' } }] });
  assert.equal(key(r, 'shs_120x120x6_3').quantity, 5);
  assert.equal(key(r, 'plate_300x300x20').quantity, 2, 'base plates');
  assert.equal(key(r, 'plate_200x200x10').quantity, 2, 'cap plates');
  assert.ok(key(r, 'plate_300x300x20').unitPrice > key(r, 'plate_200x200x10').unitPrice, 'thicker, bigger plate costs more');
  assert.equal(materialCategory('timber_c24_47x150'), 'Timber'); assert.equal(materialCategory('ub_254x146x37'), 'Steel & metalwork');
  assert.equal(materialCategory('tile_concrete'), 'Roofing'); assert.equal(materialCategory('cable_25'), 'Electrical'); assert.equal(materialCategory('pipe_cu_15'), 'Plumbing');
  assert.equal(Object.keys(defaultRateBook.materials).filter(k => materialCategory(k, defaultRateBook.materials[k].name) === 'Other').length, 0, 'every material has a category');
});

test('exterior painting (labour only): walls by elevation and floors, windows, seals, ironwork, with a difficulty factor', () => {
  const base = defaultTakeoffInput();
  const run = values => calculateTakeoff(takeoffInputSchema.parse({ ...base, rooms: [], packages: { exteriorPainting: { enabled: true, values } } }), {});
  const easy = run({ floors: 2, condition: 'GOOD', access: 'SCAFFOLD', windows: 6, gates: 1 });
  const hard = run({ floors: 4, condition: 'POOR', access: 'LADDER', windows: 6, gates: 1 });
  const q = (r, k) => r.lines.filter(l => l.rateKey === `labour:${k}`).reduce((a, l) => a + l.quantity, 0);
  assert.ok(q(easy, 'ext_paint_smooth') > 0 && q(easy, 'ext_window_timber') === 6 && q(easy, 'ext_gate') === 1);
  assert.ok(q(hard, 'ext_window_timber') > 6 * 1.8, 'height, ladders and poor paint raise the labour');
  assert.ok(q(hard, 'ext_prep_heavy') > 0 && q(easy, 'ext_prep_heavy') === 0);
  assert.ok(!easy.lines.some(l => l.kind === 'MATERIAL' && /paint/i.test(l.rateKey)), 'labour only – no paint priced');
  assert.ok(easy.assumptions.some(a => /labour only/i.test(a)));
  const sides = run({ floors: 2, front: true, side1: true, side2: true, back: true });
  assert.ok(q(sides, 'ext_paint_smooth') > q(run({ floors: 2, front: true, back: false }), 'ext_paint_smooth') * 3);
});

test('quantities can be set by hand on any line; the board has its own main switch and SPD lines', () => {
  const i = base();
  const r1 = calculateTakeoff(i, {});
  const sock = r1.lines.find(l => /^socket/.test(l.rateKey) && !l.excluded);
  const lab = r1.lines.find(l => l.kind === 'LABOUR' && !l.excluded && l.quantity > 2 && !l.customId);
  assert.ok(sock && lab);
  const r2 = calculateTakeoff({ ...i, qtyEdits: { [sock.lineId]: sock.quantity + 5, [lab.lineId]: 1 } }, {});
  const s2 = r2.lines.find(l => l.lineId === sock.lineId), l2 = r2.lines.find(l => l.lineId === lab.lineId);
  assert.equal(s2.quantity, sock.quantity + 5);
  assert.match(s2.formula, /quantity set by hand/);
  assert.equal(l2.quantity, 1);
  assert.ok(l2.days < lab.days && l2.byUnit < lab.byUnit, 'labour days and price follow the quantity');
  const cu = calculateTakeoff({ ...i, prelims: { ...i.prelims, consumerUnit: true } }, {});
  for (const k of ['consumer_unit', 'cu_main_switch', 'cu_spd', 'rcbo']) assert.ok(cu.lines.some(l => l.rateKey === k), k);
});

test('lines left out of the client lists disappear from the documents; the price does not change; planning already granted', () => {
  const { clientItemKey } = load('app/lib/takeoff/documents.ts');
  const i = base();
  const { d, c } = docsFor({});
  const a0 = d.assumptions[0];
  const f0 = d.toFinish[0];
  const hide = [clientItemKey('assume', a0), ...(f0 ? [clientItemKey('finish', `${f0.area}: ${f0.item}`)] : [])];
  const { d: d2, c: c2 } = docsFor({ terms: { ...i.terms, hideClientItems: hide } });
  assert.ok(!d2.assumptions.includes(a0));
  if (f0) assert.ok(!d2.toFinish.some(f => f.item === f0.item && f.area === f0.area));
  assert.equal(c2.gross, c.gross);
  const g = calculateTakeoff({ ...i, prelims: { ...i.prelims, planning: 'GRANTED' } }, {});
  assert.ok(g.assumptions.some(x => /already been granted/.test(x)));
  assert.ok(!g.lines.some(l => /planning_fee|ldc_fee|prior_approval_fee/.test(l.rateKey)));
});

test('scope says who supplies and fits windows and electrics, as the quote is set', () => {
  const loftIn = (patch = {}) => takeoffInputSchema.parse({ ...base(), packages: { loft: { enabled: true, values: { loftType: 'REAR_DORMER', rearWindows: 2, frontWindows: 1, roofWindowSize: 'PK08' } } }, ...patch });
  const txt = i => calculateTakeoff(i, {}).scope.join(' ');
  assert.match(txt(loftIn()), /Supply and fit 1 roof window/);
  const t = txt(loftIn({ clientSupply: { 'Loft conversion::roof_window_pk08': true }, excluded: { 'Loft conversion::Dormer & windows::window_upvc::1': true, 'Loft conversion::Dormer & windows::labour:window_fit::1': true }, processes: { 'Loft conversion::Electrical second fix': 'OUT' } }));
  assert.match(t, /Fit 1 roof window supplied by you/);
  assert.match(t, /The 2 dormer windows are not in this price/);
  assert.match(t, /wired in ready for the second fix/);
  assert.doesNotMatch(t, /standard white sockets and switches/);
  assert.match(txt(loftIn({ processes: { 'Loft conversion::Electrical second fix': 'LABOUR_ONLY' } })), /you supply the sockets, switches and light fittings and we fit them/);
});

test('dormer leadwork has its own scope text, and the windows text sits with the windows', () => {
  const i = takeoffInputSchema.parse({ ...base(), packages: { loft: { enabled: true, values: { loftType: 'REAR_DORMER', rearWindows: 2, frontWindows: 1, cladding: 'TILE' } } } });
  const items = calculateTakeoff(i, {}).scopeItems;
  const lead = items.find(s => /^Leadwork round the dormer/.test(s.text)), win = items.find(s => /roof window/.test(s.text) && /dormer window/.test(s.text));
  assert.ok(lead && win);
  assert.equal(lead.process, 'Leadwork');
  assert.notEqual(win.process, 'Leadwork');
});

test('a separate job next to a loft is paid in its own stages', () => {
  const input = takeoffInputSchema.parse({ ...base(), packages: { loft: { enabled: true, values: { loftType: 'REAR_DORMER' } } },
    rooms: [room('BATHROOM', { bathroomRefit: true }, { name: 'Ground floor shower room', floor: 'GROUND' })], terms: { ...base().terms, startDate: '2027-03-01', depositPercent: 10, finalPercent: 5, paymentPlan: 'BY_SIZE' } });
  const r = calculateTakeoff(input, {}); const c = customerTakeoff(r, input);
  const d = buildDocuments({ customer: c, input, company: defaultCompany, client: { name: 'A B', email: 'a@b.com', siteAddress: '1 Road' }, reference: 'Q', version: 1, issueDate: '2026-12-01' });
  const job = d.payments.filter(p => /Ground floor shower room/.test(p.label));
  assert.ok(job.length >= 2, `shower room payments: ${job.length}`);
  assert.ok(d.payments.filter(p => p.kind === 'STAGE' && !/Ground floor shower room/.test(p.label)).every(p => !(p.stages ?? []).some(s => /^Rooms/.test(s))));
  assert.equal(Math.round(d.payments.reduce((a, p) => a + p.amount, 0) * 100), Math.round(c.gross * 100));
});

test('a room done alongside a loft shares the loft site set-up; the loft handover closes the job', () => {
  const input = takeoffInputSchema.parse({ ...base(), packages: { loft: { enabled: true, values: { loftType: 'REAR_DORMER' } } },
    rooms: [room('BATHROOM', { bathroomRefit: true }, { name: 'Shower room', floor: 'GROUND' })] });
  const r = calculateTakeoff(input, {});
  const site = r.lines.filter(l => /^Rooms/.test(l.area) && !l.excluded).map(l => l.rateKey);
  for (const k of ['site_supervision', 'van_travel', 'small_plant', 'welfare', 'site_protection', 'dust_control', 'ppe_first_aid', 'fire_safety', 'final_clean', 'final_clean_room', 'labour:snagging'])
    assert.ok(!site.includes(k), `no second ${k}`);
  assert.ok(r.lines.some(l => l.area === 'Loft conversion' && l.rateKey === 'labour:snagging'));
  const order = r.lines.filter(l => !l.excluded).map(l => l.area + '|' + l.workPhase);
  assert.ok(order.lastIndexOf('Shower room|SECOND_FIX') < order.indexOf('Loft conversion|SNAGGING'), 'loft snagging after the room');
});

test('short lintel opening: one day, beams side by side, no knock-through minimum', () => {
  const input = takeoffInputSchema.parse({ ...base(), smallJobs: [{ id: 'l3', job: 'lintel_opening', area: 'Shower room', title: 'L3', values: { width: 1, beam: 'beam_152x89', steels: 2, fireProtect: true } }] });
  const r = calculateTakeoff(input, {});
  const beam = r.lines.find(l => l.rateKey === 'beam_152x89'), lab = r.lines.find(l => l.rateKey === 'labour:lintel_opening');
  near(beam.quantity, 2.6, 'two beams of 1.3 m');
  assert.equal(lab.quantity, 1); assert.ok(!r.lines.some(l => l.rateKey === 'labour:knock_through'));
});

test('scaffold cover sheets: no separate temporary roof, and the scaffold says so', () => {
  const loft = v => takeoffInputSchema.parse({ ...base(), packages: { loft: { enabled: true, values: { loftType: 'REAR_DORMER', demolition: true } } }, prelims: { tempRoof: v } });
  const sheets = calculateTakeoff(loft('SCAFFOLD_SHEETS'), {}), sep = calculateTakeoff(loft('SEPARATE'), {});
  assert.ok(!sheets.lines.some(l => /temp_weatherproofing|edge_protection/.test(l.rateKey)));
  assert.ok(sheets.scope.some(s => /cover sheets over the top/.test(s)));
  assert.ok(sep.lines.some(l => l.rateKey === 'temp_weatherproofing'));
});

// ---- Chimney supports, bays, porches and soakers (15 Dec)
const job = (jobId, values, extra = {}) => calculateTakeoff(takeoffInputSchema.parse({ ...base(), ...extra, smallJobs: [{ id: 'j1', job: jobId, area: 'Lounge', title: jobId, values }] }), {});
const has = (r, k) => r.lines.some(l => l.rateKey === k && !l.excluded);
test('chimney breast: every way of holding up the chimney is priced', () => {
  const g = job('chimney_breast', { count: 1, support: 'GALLOWS' });
  assert.ok(has(g, 'gallows_brackets') && has(g, 'labour:gallows_fit') && has(g, 'resin_stud_m12'), 'gallows: brackets, fixings, fitting');
  const col = job('chimney_breast', { count: 1, support: 'STEEL_COLUMN', length: 1.8, floor: 'FIRST' });
  assert.ok(has(col, 'shs_100x100x5') && has(col, 'labour:pad_foundation') && has(col, 'labour:column_fit') && has(col, 'padstone'), 'column side + padstone side');
  near(key(col, 'shs_100x100x5').quantity, 5.1, 'first floor: column runs down two storeys');
  const two = job('chimney_breast', { count: 1, support: 'STEEL_TWO_COLUMNS' });
  assert.equal(key(two, 'labour:column_fit').quantity, 2);
  const piers = job('chimney_breast', { count: 1, support: 'STEEL_PIERS' });
  assert.ok(has(piers, 'labour:brick_pier') && has(piers, 'facing_brick'));
  const ts = job('chimney_breast', { count: 1, support: 'TWO_STEELS', length: 1.6, length2: 1.2 });
  assert.ok(has(ts, 'labour:steel_connection'));
  const loft = job('chimney_breast', { count: 1, support: 'LOFT_STEEL', loftSpan: 3.5, floors: 2 });
  assert.equal(key(loft, 'labour:chimney_breast_remove').quantity + (loft.lines.filter(l => l.rateKey === 'labour:chimney_breast_remove').length > 1 ? 1 : 0), 2, 'breast out on both floors');
  const hearth = job('chimney_breast', { count: 1, support: 'GALLOWS', hearth: true, floor: 'GROUND' });
  assert.ok(hearth.lines.some(l => /^(concrete_c25|ballast_bulk|dpm)$/.test(l.rateKey) && /hearth|1.5/.test((l.formula ?? '') + (l.description ?? '') + l.quantity)) || hearth.totals.gross > job('chimney_breast', { count: 1, support: 'GALLOWS', floor: 'GROUND' }).totals.gross, 'hearth infill');
});
test('roof soakers: plain tiles and slates get them, interlocking tiles don\'t', () => {
  const porch = c => job('porch', { type: 'BRICK', roof: 'GABLE', covering: c, width: 2, depth: 1.2 });
  const slate = porch('SLATE'), conc = porch('CONCRETE');
  const soak = r => r.lines.some(l => l.rateKey === 'lead_c4_150' && /lead soakers/i.test(l.description ?? ''));
  assert.ok(soak(slate), 'slate porch has soakers');
  assert.ok(!soak(conc), 'interlocking porch has none');
  assert.ok(has(slate, 'labour:lead_step_flashing') && has(conc, 'labour:lead_step_flashing'), 'both get step flashings up the slopes');
  const roof = c => calculateTakeoff(takeoffInputSchema.parse({ ...base(), packages: { roofing: { enabled: true, values: { covering: c, abutRaking: 4 } } } }), {});
  assert.ok(soak(roof('CLAY'))); assert.ok(!soak(roof('CONCRETE')));
});
test('bay window and porch: every type builds a sensible price', () => {
  const before = calculateTakeoff(takeoffInputSchema.parse(base()), {}).totals.gross;
  for (const shape of ['CANTED', 'SQUARE', 'BOW']) for (const walls of ['CAVITY', 'SOLID', 'BRICK_TIMBER', 'TIMBER']) for (const roof of ['LEAD', 'TILED', 'GRP']) for (const work of ['NEW', 'REBUILD']) {
    const r = job('bay_window', { shape, walls, roof, work, storeys: '2', head: 'STEEL_FRAME', covering: 'SLATE' });
    const add = r.totals.gross - before;
    assert.ok(add > 8000 && add < 90000, `${shape}/${walls}/${roof}/${work}: £${add}`);
    assert.ok(has(r, work === 'NEW' ? 'labour:knock_through' : 'labour:bay_take_down'));
  }
  for (const type of ['BRICK', 'GLAZED', 'TIMBER', 'OPEN']) for (const roof of ['LEANTO', 'GABLE', 'HIP', 'GRP', 'LEAD', 'POLY']) {
    const r = job('porch', { type, roof, covering: 'CLAY' });
    const add = r.totals.gross - before;
    assert.ok(add > 2500 && add < 40000, `${type}/${roof}: £${add}`);
  }
});
test('consumer unit: size, protection, extra boards and moving it', () => {
  const r = job('consumer_unit', { ways: '10', protection: 'DUAL_RCD', circuits: 8, move: 2, subBoards: 1, subWays: '4', subCircuits: 3, subRoute: 'BURIED', subFeed: 15 });
  assert.ok(has(r, 'cu_board_10') && has(r, 'cu_board_4'), 'main 10-way and a 4-way extra board');
  assert.equal(key(r, 'cu_rcd').quantity, 3, '2 RCDs split load + 1 RCD incomer on the outbuilding board');
  assert.equal(key(r, 'mcb_b').quantity, 11, '8 + 3 MCBs');
  assert.equal(key(r, 'labour:circuit_extend').quantity, 8, 'every circuit extended');
  assert.ok(has(r, 'meter_isolator'), 'tails over 3 m get an isolator');
  assert.ok(has(r, 'swa_cable') && has(r, 'labour:swa_trench') && has(r, 'earth_rod_kit'));
  const std = job('consumer_unit', {});
  assert.ok(has(std, 'consumer_unit') && key(std, 'rcbo').quantity === 12 && has(std, 'cu_spd') && has(std, 'cu_main_switch'), 'default: 16-way, 12 RCBOs, SPD, main switch');
  // The standard board from a loft tick isn't priced again when the detailed job is on the quote.
  const both = calculateTakeoff(takeoffInputSchema.parse({ ...base(), prelims: { ...base().prelims, consumerUnit: true }, smallJobs: [{ id: 'cu', job: 'consumer_unit', area: 'Lounge', title: 'CU', values: {} }] }), {});
  assert.equal(both.lines.filter(l => l.rateKey === 'consumer_unit' && !l.excluded).length, 1);
});
test('boiler move: new boiler in the loft, vertical flue, condensate pump', () => {
  const r = job('boiler_move', { boiler: 'boiler_combi_std', where: 'LOFT', distance: 6, flue: 'VERTICAL', condensate: 'PUMP', condensateRun: 4 });
  assert.ok(has(r, 'boiler_combi_std') && has(r, 'labour:boiler_remove_old') && has(r, 'flue_vertical_kit') && has(r, 'condensate_pump') && has(r, 'frost_stat'));
  near(key(r, 'labour:boiler_move_extra').quantity, 3, '6 m − 3 m included');
  const ext = job('boiler_swap', { flue: 'EXTENDED', flueLength: 3.5 });
  assert.equal(key(ext, 'flue_extension').quantity, 3);
});

test('loft: trussed roof – props, trusses cut out, extra steel; conservation area – rooflights, warnings, planning', () => {
  const opts = { property: { houseType: 'TERRACED', width: 5, length: 8 } };
  const base = loft({ loftType: 'REAR_DORMER' }, opts);
  assert.ok(!base.lines.some(l => /truss_|site_prop_hire|rooflight_conservation/.test(l.rateKey)), 'nothing new by default');
  const t = loft({ loftType: 'REAR_DORMER', roofConstruction: 'TRUSSED' }, opts);
  near(key(t, 'labour:truss_prop').quantity, 10, '5 m ÷ 0.6 → 9 + 1 trusses');
  near(key(t, 'labour:truss_cut_out').quantity, 10);
  near(key(t, 'site_prop_hire').quantity, 7, '⌈10 ÷ 2⌉ + 2 props');
  assert.ok(t.lines.some(l => l.stage.endsWith('Trussed roof') && l.rateKey === 'ub_203x133' || (l.stage.endsWith('Trussed roof') && /beam_203x133|203x133/.test(l.rateKey))), 'extra steel');
  const extra = t.totals.net - base.totals.net;
  assert.ok(extra > 2500 && extra < 8000, `trussed roof adds a realistic amount (£${extra.toFixed(0)})`);
  assert.ok(t.programme.workingDays > base.programme.workingDays, 'and time');
  assert.ok(t.assumptions.some(a => /trussed/.test(a)));
  const none = loft({ loftType: 'REAR_DORMER', roofConstruction: 'TRUSSED', trussSteels: 0 }, opts);
  assert.ok(!none.lines.some(l => l.stage.endsWith('Trussed roof') && l.rateKey === 'labour:beam_fix'));

  const c = loft({ loftType: 'REAR_DORMER', conservationArea: true, frontWindows: 2, cladding: 'RENDER' }, opts);
  near(key(c, 'rooflight_conservation_extra').quantity, 2);
  assert.ok(c.assumptions.some(a => /not permitted development/.test(a)));
  assert.ok(c.warnings.some(w => /tile or slate/.test(w)) && c.warnings.some(w => /uPVC/.test(w)));
  const tim = loft({ loftType: 'REAR_DORMER', conservationArea: true, windowType: 'TIMBER_SASH', cladding: 'SLATE' }, opts);
  assert.ok(key(tim, 'window_timber_sash') && !tim.warnings.some(w => /Conservation/.test(w)));
  assert.ok(tim.totals.net > base.totals.net);
});

test('loft: a Juliet balcony prices the French doors as well as the balustrade, in the window material', () => {
  const opts = { property: { houseType: 'TERRACED', width: 5, length: 8 } };
  const base = loft({ loftType: 'REAR_DORMER', rearWindows: 0 }, opts);
  const j = loft({ loftType: 'REAR_DORMER', rearWindows: 0, juliet: true }, opts);
  near(key(j, 'french_upvc').quantity, 1.5, 'default 1.5 m of uPVC French doors');
  assert.ok(key(j, 'juliet_balcony') && key(j, 'labour:juliet_door_fit'));
  const extra = j.totals.net - base.totals.net;
  assert.ok(extra > 1500 && extra < 3500, `doors + balustrade + fitting is realistic (£${extra.toFixed(0)})`);
  assert.ok(j.scope.some(x => /French doors/.test(x) && /Juliet/.test(x)), 'the scope says doors');
  const t = loft({ loftType: 'REAR_DORMER', rearWindows: 0, juliet: true, julietWidth: 1.8, windowType: 'TIMBER' }, opts);
  near(key(t, 'french_timber').quantity, 1.8); assert.ok(!t.lines.some(l => l.rateKey === 'french_upvc'));
  assert.ok(key(loft({ loftType: 'REAR_DORMER', juliet: true, windowType: 'ALU' }, opts), 'french_alu'));
});

test('loft: dormer set in from the side walls – narrower dormer, both cheeks clad with soakers, roof kept either side made good', () => {
  const opts = { property: { houseType: 'TERRACED', width: 4.8, length: 8.8 } };
  const v = { loftType: 'REAR_DORMER', roofCovering: 'SLATE', cladding: 'SLATE' };
  const wall = loft(v, opts), set = loft({ ...v, dormerSetIn: 0.4 }, opts);
  assert.ok(!wall.lines.some(l => l.rateKey === 'labour:roof_cut_retile'), 'wall to wall: nothing kept');
  assert.ok(key(set, 'labour:roof_cut_retile').quantity > 0, 'roof either side made good');
  const flatW = key(wall, 'labour:flat_roof_frame').quantity, flatS = key(set, 'labour:flat_roof_frame').quantity;
  near(flatS / flatW, 4.0 / 4.8, 'flat roof is 4.0 m wide, not 4.8 m');
  assert.ok(set.scope.some(x => /set in 0.4 m/.test(x)) && set.scope.some(x => /both cheeks/.test(x)), 'soakers down both cheeks');
  const none = loft({ ...v, dormerSetIn: 0 }, opts);
  near(none.totals.net, wall.totals.net, '0 = exactly as before');
});

test('loft: EPDM flat roof and a basic electrics spec', () => {
  const opts = { property: { houseType: 'TERRACED', width: 5, length: 8 } };
  const e = loft({ loftType: 'REAR_DORMER', roofFinish: 'EPDM' }, opts);
  assert.ok(key(e, 'epdm_system') && !e.lines.some(l => l.rateKey === 'grp_system'));
  assert.ok(e.scope.some(x => /EPDM rubber flat roof/.test(x)));
  const std = loft({ loftType: 'REAR_DORMER', bedrooms: 1, ensuite: true, loftSpotlights: 4 }, opts);
  const basic = loft({ loftType: 'REAR_DORMER', bedrooms: 1, ensuite: true, loftSpotlights: 4, electricSpec: 'BASIC' }, opts);
  assert.ok(basic.totals.net < std.totals.net, 'basic is cheaper');
  assert.ok(!basic.lines.some(l => /data_point|tv_point|shaver/.test(l.rateKey)), 'no TV, data or shaver points');
});

console.log(`\n${passed} takeoff tests passed`);
