/**
 * Job library: any job on its own, priced from its own measurements – a wall taken down or built, insulation in one
 * wall or ceiling, a window swapped, an extra skip, a tradesman for a day. Each job builds its materials and labour
 * with the same helpers and rates the projects use, so a small job, a variation or a trades-only job is priced the
 * same way as a whole project. No house sizes needed: only what the job itself needs.
 */
import type { Ctx } from "./engine";
import { readValues, type Field, type Values } from "./package";
import type { Trade } from "./types";
import { fmt, qty2 } from "./util";
import {
  boardAndSkim, bondAndSkim, electricsItems, fitWindows, flooring, flooringOptions, makeGood, newDoors, paint, paintSystemOptions,
  leadwork, radiators, skim, skirting, stripOut, tileOptions, tiles,
} from "./modules/common";
import { beamSizes } from "./ratebook";
import { buildBathroomParts } from "./modules/bathroom";
import { renderNewWall } from "./modules/external";
import { bathroomPartFields } from "./modules/rooms";
import { boilerPosition, boilerWhereOptions, condensateOptions, flueOptions } from "./modules/heating";
import { brickPiers, chimneyFloorMakeGood, chimneySupport, chimneySupportFields, chimneySupportOptions, covering, roofAbutments, roofCoveringOptions, smallPitchedRoof, steelColumns } from "./modules/structure";

export interface SmallJob {
  id: string;
  label: string;
  group: string;
  /** Extra words people search with. */
  keywords: string;
  description: string;
  fields: Field[];
  /** Site set-up hints: dusty inside work, outside only, structural (engineer / Building Control). */
  dusty?: boolean;
  outdoor?: boolean;
  structural?: boolean;
  build(ctx: Ctx, v: Values): void;
}

const ceil = (x: number) => Math.ceil(x - 1e-9);
const SHEET = 2.88;
const n = (v: Values, k: string) => Number(v[k]) || 0;
const b = (v: Values, k: string) => v[k] === true;
const s = (v: Values, k: string) => String(v[k] ?? "");

// ---------------------------------------------------------------- Field shorthands
const m = (key: string, label: string, def: number, max = 200, hint?: string): Field => ({ key, label, type: "number", default: def, min: 0, max, unit: "m", hint });
const m2 = (key: string, label: string, def: number, max = 2000, hint?: string): Field => ({ key, label, type: "number", default: def, min: 0, max, unit: "m²", hint });
const cnt = (key: string, label: string, def = 1, max = 100, hint?: string): Field => ({ key, label, type: "int", default: def, min: 0, max, hint });
const yes = (key: string, label: string, def = true, hint?: string): Field => ({ key, label, type: "boolean", default: def, hint });
const pick = (key: string, label: string, options: [string, string][], def?: string, hint?: string): Field => ({ key, label, type: "select", default: def ?? options[0][0], options, hint });
const LENGTH = m("length", "Length", 3), HEIGHT = m("height", "Height", 2.4, 10), AREA = m2("area", "Area", 10);

const boardOptions: [string, string][] = [["standard", "Standard 12.5 mm"], ["moisture", "Moisture resistant (bathrooms)"], ["fire", "Fire-rated (30 min)"]];
const doorOptions: [string, string][] = [
  ["door_flush_white", "Flush white"], ["door_moulded_4p", "Moulded 4 panel white"], ["door_moulded_6p", "Moulded 6 panel white"],
  ["door_shaker_1p", "Shaker 1 panel white primed"], ["door_shaker_glazed", "Shaker glazed"], ["door_cottage_pine", "Cottage ledged pine"],
  ["door_oak_veneer", "Oak veneer pre-finished"], ["door_oak_solid", "Solid oak"], ["door_grey_laminate", "Grey laminate pre-finished"],
  ["door_industrial_glazed", "Black framed industrial glazed"], ["door_fire", "FD30 fire door"], ["door_fire_oak", "FD30 fire door – oak"],
];
const windowOptions: [string, string][] = [
  ["window_upvc", "uPVC ~1.2 × 1.2 m"], ["window_upvc_large", "uPVC large ~1.8 × 1.4 m"], ["window_upvc_a", "uPVC A-rated / Georgian / coloured"],
  ["window_upvc_sash", "uPVC flush sash"], ["window_alu", "Aluminium ~1.2 × 1.2 m"], ["window_alu_large", "Aluminium large"],
  ["window_timber", "Timber casement"], ["window_sash", "Timber sliding sash"], ["window_sash_large", "Timber sliding sash – large"],
];
const radOptions: [string, string][] = [
  ["rad_t22_600x600", "600 × 600 double"], ["rad_t22_600x800", "600 × 800 double"], ["radiator", "600 × 1000 double"],
  ["rad_t22_600x1400", "600 × 1400 double"], ["rad_t22_400x1000", "400 × 1000 double"], ["rad_t22_300x1200", "300 × 1200 double (low)"],
  ["radiator_single_600x800", "600 × 800 single"], ["towel_rail", "Heated towel rail 500 × 1200"],
];
const skirtingOptions: [string, string][] = [
  ["skirting_mdf", "MDF 119 mm"], ["skirting_torus_144", "MDF torus 144 mm"], ["skirting_ogee_144", "MDF ogee 144 mm"], ["skirting_mdf_169", "MDF 169 mm"],
  ["skirting_ogee_219", "MDF Victorian ogee 219 mm"], ["skirting_pine_119", "Pine 119 mm"], ["skirting_oak_119", "Oak veneered 119 mm"], ["skirting_mr_119", "Moisture-resistant MDF 119 mm"],
];
const tradeOptions: [string, string][] = [
  ["GENERAL_BUILDER", "General builder"], ["LABOURER", "Labourer"], ["CARPENTER", "Carpenter"], ["BRICKLAYER", "Bricklayer"], ["PLASTERER", "Plasterer"], ["DRYLINER", "Dryliner"],
  ["ELECTRICIAN", "Electrician"], ["PLUMBER", "Plumber"], ["ROOFER", "Roofer"], ["TILER", "Tiler"], ["DECORATOR", "Decorator"], ["GROUNDWORKER", "Groundworker"],
  ["KITCHEN_FITTER", "Kitchen fitter"], ["RENDERER", "Renderer"], ["LANDSCAPER", "Landscaper"], ["CLEANER", "Cleaner"],
];

/** The bathroom-by-parts job starts as a typical small job: old floor tiles up, new tiled floor. Change any part. */
const BATH_PART_START = { bpRemoveFloor: "TILES", bpFloor: "TILES" };

// ---------------------------------------------------------------- Shared pieces
/** Board only (no skim): sheets, screws, scrim, labour. */
function boardOnly(ctx: Ctx, S: string, area: number, label: string, board = "standard") {
  if (area <= 0) return;
  const a = qty2(area), sheets = ceil(a * 1.1 / SHEET);
  const key = board === "moisture" ? "plasterboard_moisture" : board === "fire" ? "plasterboard_fire" : "plasterboard_125";
  ctx.material(S, key, sheets, `${fmt(a)} m² × 1.1 waste ÷ ${SHEET} m² per board`, `${ctx.rates.materials[key].name} – ${label}`);
  ctx.material(S, "drywall_screws", ceil(sheets * 32 / 1000), `${sheets} boards × 32 screws ÷ 1000`);
  ctx.labour(S, "plasterboard", a, `${label} ${fmt(a)} m²`);
}
/** Waste to the skip: volume in m³ barrowed & loaded. */
function spoil(ctx: Ctx, S: string, m3: number, what: string) {
  if (m3 <= 0) return;
  ctx.labour(S, "load_spoil", qty2(Math.max(0.25, m3)), `${what}: ≈ ${fmt(qty2(m3))} m³ to the skip`);
}
/** Mortar for brick / block work: 1 bag cement + 0.12 t sand per ≈ 4 m² of blockwork (≈ 1 per 1.5 m² of brickwork). */
function mortar(ctx: Ctx, S: string, bags: number, what: string) {
  const c = Math.max(1, ceil(bags));
  ctx.material(S, "mortar_cement", c, what);
  ctx.material(S, "mortar_sand", qty2(Math.max(0.1, c * 0.12)), `${c} bags × 0.12 t`);
  ctx.material(S, "mortar_plasticiser", Math.max(1, ceil(c / 20)), "1 tub per 20 bags");
}
const skipLine = (ctx: Ctx, S: string, skips: number, what = "") => { if (skips > 0) ctx.material(S, "skip_8yd", skips, `${skips} skip${skips > 1 ? "s" : ""}${what ? ` – ${what}` : ""}`); };

// ---------------------------------------------------------------- The jobs
const J: SmallJob[] = [
  // ======== Walls & partitions
  { id: "stud_wall_build", label: "Build a stud partition wall", group: "Walls & partitions", keywords: "partition stud wall new wall divide room timber frame plasterboard", dusty: true,
    description: "New timber stud wall: frame, insulation, plasterboard and skim, with door openings, skirting and paint if you want them.",
    fields: [LENGTH, HEIGHT, pick("sides", "Boarded", [["2", "Both sides"], ["1", "One side"]]), pick("board", "Board", boardOptions), yes("insulate", "Acoustic insulation inside"),
      yes("skim", "Skim to a plaster finish"), cnt("openings", "Door openings (lined)", 0, 10), pick("doorType", "Doors in the openings", [["NONE", "No doors – openings only"], ...doorOptions], "NONE"),
      yes("skirting", "Skirting both sides", true), yes("paint", "Paint the wall", false)],
    build(ctx, v) {
      const L = n(v, "length"), H = n(v, "height"), sides = Number(v.sides), a = qty2(L * H), door = n(v, "openings"), faces = qty2(Math.max(0, a - door * 1.9) * sides);
      const S = "Partitions", label = `${fmt(L)} m × ${fmt(H)} m wall`, studs = ceil(L / 0.4) + 1 + door * 2;
      ctx.material(S, "timber_47x100", qty2(studs * H + 3 * L + door * 1), `${studs} studs × ${fmt(H)} m + head, sole & noggins 3 × ${fmt(L)} m${door ? ` + ${door} door heads` : ""}`, "Stud wall timber 47 × 100");
      if (b(v, "insulate")) ctx.material(S, "acoustic_wool", ceil(a), `${fmt(a)} m²`);
      ctx.labour(S, "stud_wall", a, label);
      const P = "Plastering";
      if (b(v, "skim")) boardAndSkim(ctx, P, faces, label, { board: s(v, "board") as "standard" }); else boardOnly(ctx, P, faces, label, s(v, "board"));
      if (door) { if (s(v, "doorType") === "NONE") { ctx.material(S, "door_lining", door, `${door} openings`); ctx.material(S, "door_fixings", door, `${door} openings`); } else newDoors(ctx, "Doors & carpentry", door, s(v, "doorType"), { label: "new wall" }); }
      if (b(v, "skirting")) skirting(ctx, "Doors & carpentry", qty2(L * sides - door * 0.9 * sides));
      if (b(v, "paint")) paint(ctx, "Decoration", { label, walls: faces, newPlaster: b(v, "skim") ? faces : 0, rooms: 0 });
    } },
  { id: "block_wall_build", label: "Build a block wall (inside)", group: "Walls & partitions", keywords: "blockwork block wall masonry partition dense thermalite", dusty: true,
    description: "New 100 / 140 mm blockwork wall tied into the existing walls, plastered and skimmed.",
    fields: [LENGTH, HEIGHT, pick("block", "Blocks", [["dense_block", "Dense concrete 100 mm"], ["thermal_block", "Aircrete / thermal 100 mm"], ["block_dense_140", "Dense concrete 140 mm"]]),
      pick("finish", "Plaster", [["2", "Both sides"], ["1", "One side"], ["0", "None (fair faced)"]]), cnt("openings", "Door openings (lintel & lining)", 0, 10)],
    build(ctx, v) {
      const L = n(v, "length"), H = n(v, "height"), door = n(v, "openings"), a = qty2(Math.max(0, L * H - door * 1.9)), S = "Masonry", label = `${fmt(L)} m × ${fmt(H)} m block wall`;
      ctx.material(S, s(v, "block"), ceil(a * 10), `${fmt(a)} m² × 10 blocks a m²`);
      mortar(ctx, S, a / 4, `${fmt(a)} m² ÷ 4 m² a bag`);
      ctx.material(S, "wall_ties", ceil(2 * H / 0.45), `tied in at both ends every 450 mm`, "Wall starter ties / profiles");
      if (door) { ctx.material(S, "lintel", qty2(door * 1.2), `${door} × 1.2 m lintel`); ctx.material(S, "door_lining", door, `${door} openings`); }
      ctx.labour(S, "blockwork", a, label);
      const sides = Number(v.finish); if (sides) bondAndSkim(ctx, "Plastering", qty2(a * sides), label, door * 2 * sides);
    } },
  { id: "brick_wall_build", label: "Build a brick wall (facing brick)", group: "Walls & partitions", keywords: "brickwork facing brick wall build garden boundary", outdoor: true,
    description: "Facing brick wall on a concrete footing, half-brick or one-brick thick, pointed both sides.",
    fields: [LENGTH, m("height", "Height", 1, 3), pick("thick", "Thickness", [["1", "Half brick (single skin, with piers)"], ["2", "One brick (double skin)"]], "2"),
      pick("brick", "Brick", [["facing_brick", "Facing brick"], ["facing_brick_stock", "London yellow stock"], ["facing_brick_red", "Red multi stock"], ["facing_brick_wirecut", "Wirecut"], ["facing_brick_handmade", "Handmade"], ["facing_brick_reclaimed", "Reclaimed London stock"]]),
      yes("footing", "Dig and pour a concrete footing"), yes("coping", "Brick-on-edge coping")],
    build(ctx, v) {
      const L = n(v, "length"), H = n(v, "height"), sk = Number(v.thick), a = qty2(L * H), S = "Masonry", label = `${fmt(L)} m × ${fmt(H)} m brick wall`;
      const piers = sk === 1 ? ceil(L / 3) + 1 : 0, bricks = ceil(a * 60 * sk + piers * H * 30 + (b(v, "coping") ? L * 13 * sk : 0));
      ctx.material(S, s(v, "brick"), bricks, `${fmt(a)} m² × 60 a m² × ${sk} skin${sk > 1 ? "s" : ""}${piers ? ` + ${piers} piers` : ""}${b(v, "coping") ? " + coping" : ""}`);
      mortar(ctx, S, bricks / 90, `${bricks} bricks ÷ 90 a bag`);
      ctx.material(S, "dpc", ceil(L), `${fmt(L)} m`);
      if (b(v, "footing")) {
        const c = qty2(L * 0.45 * 0.3);
        ctx.material("Groundworks", "concrete_c25", c, `${fmt(L)} m × 0.45 m × 0.3 m deep`);
        ctx.labour("Groundworks", "excavate_hand", qty2(L * 0.45 * 0.6), `trench ${fmt(L)} m × 0.45 × 0.6 m`);
      }
      ctx.labour(S, "facing_brickwork", qty2(a * sk + piers * H * 0.2), label);
    } },
  { id: "garden_wall", label: "Garden wall 900 mm (all in)", group: "Garden & outside", keywords: "garden wall low wall front wall boundary brick coping", outdoor: true,
    description: "Brick garden wall about 900 mm high on a footing, with coping – priced per metre all in.",
    fields: [LENGTH],
    build(ctx, v) { const L = n(v, "length"); ctx.material("Masonry", "brick_wall_mat", qty2(L), `${fmt(L)} m`); ctx.labour("Masonry", "garden_wall", qty2(L), `${fmt(L)} m`); } },
  { id: "wall_remove", label: "Take down a non-load-bearing wall", group: "Walls & partitions", keywords: "remove wall knock down demolish partition stud wall block wall open plan", dusty: true,
    description: "Take out a stud or block partition and make good the ceiling, walls and floor where it stood.",
    fields: [LENGTH, HEIGHT, pick("type", "Wall", [["STUD", "Stud (timber & plasterboard)"], ["BLOCK", "Block / brick"]]), yes("makeGood", "Make good ceiling, walls & floor"),
      cnt("skips", "Skips", 0, 10, "Leave 0 if the waste goes in a skip already on the job")],
    build(ctx, v) {
      const L = n(v, "length"), H = n(v, "height"), a = qty2(L * H), S = "Strip-out", label = `${fmt(L)} m × ${fmt(H)} m wall`;
      ctx.labour(S, "remove_partition", a, label);
      spoil(ctx, S, a * (v.type === "BLOCK" ? 0.13 : 0.05), "wall waste");
      if (b(v, "makeGood")) { ctx.labour("Making good", "partition_make_good", qty2(L), `${fmt(L)} m`); ctx.labour("Making good", "floor_make_good", qty2(L), `${fmt(L)} m`); ctx.material("Making good", "multifinish", ceil(L / 2), `${fmt(L)} m ÷ 2 m a bag`); ctx.material("Making good", "floorboard_18", ceil(L * 0.3 / 0.72), `infill ${fmt(L)} m × 0.3 m`); }
      skipLine(ctx, "Waste", n(v, "skips"));
    } },
  { id: "structural_opening", label: "Remove a load-bearing wall (steel beam)", group: "Walls & partitions", keywords: "knock through load bearing wall steel beam rsj opening open plan structural", dusty: true, structural: true,
    description: "Structural opening: props and needles, steel beam on padstones, dry-pack, fire protection and making good. To the engineer's design.",
    fields: [m("width", "Opening width", 3, 12), pick("beam", "Steel", [["beam_152x89", "152 × 89 UB"], ["beam_178x102", "178 × 102 UB"], ["ub_203x102x23", "203 × 102 × 23 UB"], ["beam_203x133", "203 × 133 × 25 UB"], ["ub_203x133x30", "203 × 133 × 30 UB"], ["beam_152x152", "152 × 152 × 23 UC"], ["uc_152x152x30", "152 × 152 × 30 UC"], ["beam_203x203", "203 × 203 × 46 UC"], ["beam_254x146", "254 × 146 × 31 UB"], ["ub_254x146x37", "254 × 146 × 37 UB"], ["ub_305x165x40", "305 × 165 × 40 UB"], ["ub_356x171x45", "356 × 171 × 45 UB"], ["ub_406x178x54", "406 × 178 × 54 UB"], ["pfc_150x75", "150 × 75 PFC (channel)"], ["glulam_115x270", "Glulam 115 × 270"], ["lvl_45x240", "LVL 45 × 240"]], "beam_203x133"),
      pick("bearing", "Bearings", [["padstone", "Precast padstones"], ["padstone_cast_mix", "Cast-in padstones"]]), cnt("steels", "Beams side by side", 1, 3, "e.g. 2 for “2 No. 152 × 89 UB” in the engineer's calcs"), yes("fireProtect", "Fire-board the steel"), cnt("skips", "Skips", 1, 10)],
    build(ctx, v) {
      const W = n(v, "width"), k = Math.max(1, n(v, "steels") || 1), beam = qty2((W + 0.3) * k), S = "Structural", label = `${fmt(W)} m opening`;
      ctx.material(S, s(v, "beam"), beam, `${k > 1 ? `${k} × ` : ""}(${fmt(W)} m + 2 × 150 mm bearings)`);
      ctx.material(S, "beam_transport", 1, "delivery");
      ctx.material(S, s(v, "bearing"), 2, "2 ends");
      ctx.material(S, "dry_pack", 2, "2 ends");
      ctx.material(S, "props_hire", 1, "1 week");
      ctx.labour(S, "knock_through", qty2(W), label);
      if (b(v, "fireProtect")) { ctx.labour("Making good", "steel_fire_protect", qty2(W), `${fmt(W)} m of steel`); ctx.material("Making good", "plasterboard_fire", ceil(W * 0.8 / SHEET * 2), "2 layers round the steel"); }
      spoil(ctx, S, W * 2.4 * 0.23, "masonry");
      skipLine(ctx, "Waste", n(v, "skips"));
      ctx.warn(`${label}: needs a structural engineer's design and Building Control approval before work starts.`);
    } },
  { id: "lintel_opening", label: "Form an opening with a steel lintel (up to 1.5 m)", group: "Walls & partitions", keywords: "lintel steel opening short span load bearing wall rsj ub engineer doorway widen", dusty: true, structural: true,
    description: "A short opening in a load-bearing wall: props, cut out, steel lintel (one or more beams side by side) on padstones, dry-pack, fire protection and making good both sides. To the engineer's design.",
    fields: [m("width", "Opening width", 1, 1.5), pick("beam", "Steel", [["beam_152x89", "152 × 89 UB"], ["beam_178x102", "178 × 102 UB"], ["ub_203x102x23", "203 × 102 × 23 UB"], ["beam_203x133", "203 × 133 × 25 UB"], ["ub_203x133x30", "203 × 133 × 30 UB"], ["beam_152x152", "152 × 152 × 23 UC"], ["uc_152x152x30", "152 × 152 × 30 UC"], ["beam_203x203", "203 × 203 × 46 UC"], ["beam_254x146", "254 × 146 × 31 UB"], ["ub_254x146x37", "254 × 146 × 37 UB"], ["ub_305x165x40", "305 × 165 × 40 UB"], ["ub_356x171x45", "356 × 171 × 45 UB"], ["ub_406x178x54", "406 × 178 × 54 UB"], ["pfc_150x75", "150 × 75 PFC (channel)"], ["glulam_115x270", "Glulam 115 × 270"], ["lvl_45x240", "LVL 45 × 240"]], "beam_152x89"),
      pick("bearing", "Bearings", [["padstone", "Precast padstones"], ["padstone_cast_mix", "Cast-in padstones"]]), cnt("steels", "Beams side by side", 1, 3, "e.g. 2 for “2 No. 152 × 89 UB” in the engineer's calcs"), yes("fireProtect", "Fire-board the steel"), cnt("skips", "Skips", 0, 10)],
    build(ctx, v) {
      const W = n(v, "width"), k = Math.max(1, n(v, "steels") || 1), S = "Structural", label = `${fmt(W)} m opening`;
      ctx.material(S, s(v, "beam"), qty2((W + 0.3) * k), `${k > 1 ? `${k} × ` : ""}(${fmt(W)} m + 2 × 150 mm bearings)`);
      ctx.material(S, s(v, "bearing"), 2, "2 ends");
      ctx.material(S, "dry_pack", 2, "2 ends");
      ctx.material(S, "props_hire", 1, "1 week");
      ctx.labour(S, "lintel_opening", 1, label);
      if (b(v, "fireProtect")) { ctx.labour("Making good", "steel_fire_protect", qty2(W), `${fmt(W)} m of steel`); ctx.material("Making good", "plasterboard_fire", ceil(W * 0.8 / SHEET * 2), "2 layers round the steel"); }
      spoil(ctx, S, W * 2.1 * 0.23, "masonry");
      skipLine(ctx, "Waste", n(v, "skips"));
      ctx.warn(`${label}: needs a structural engineer's design and Building Control approval before work starts.`);
    } },
  { id: "doorway_new", label: "Form a new doorway", group: "Walls & partitions", keywords: "new doorway opening door opening cut wall lintel", dusty: true,
    description: "Cut a new doorway in a wall: lintel, lining and making good both sides.",
    fields: [cnt("count", "Doorways", 1, 10), pick("door", "Door in it", [["NONE", "No door – opening only"], ...doorOptions], "NONE")],
    build(ctx, v) {
      const c = n(v, "count"), S = "Structural";
      ctx.material(S, "lintel", qty2(c * 1.2), `${c} × 1.2 m`); ctx.material(S, "door_lining", c, `${c}`); ctx.material(S, "multifinish", c * 2, `${c} × 2 bags`);
      ctx.labour(S, "doorway_form", c, `${c} doorway${c > 1 ? "s" : ""}`);
      spoil(ctx, S, c * 0.5, "masonry");
      if (s(v, "door") !== "NONE") newDoors(ctx, "Doors & carpentry", c, s(v, "door"), { lining: false, label: "new doorway" });
    } },
  { id: "doorway_block", label: "Block up a doorway", group: "Walls & partitions", keywords: "close up doorway fill in door opening block up", dusty: true,
    description: "Close up a doorway – framed and boarded in a stud wall, or blocked in masonry – plastered both sides with skirting.",
    fields: [cnt("count", "Doorways", 1, 10), pick("wall", "Wall", [["STUD", "Stud wall"], ["BLOCK", "Masonry wall"]])],
    build(ctx, v) {
      const c = n(v, "count"), S = "Partitions";
      if (v.wall === "STUD") { ctx.material(S, "timber_47x100", c * 8, `${c} × 8 m`); ctx.material(S, "plasterboard_125", c * 2, `${c} × 2 boards`); ctx.material(S, "acoustic_wool", c * 2, `${c} × 2 m²`); ctx.material(S, "multifinish", c, `${c} bag`); ctx.labour(S, "door_close_stud", c, `${c}`); }
      else { ctx.material(S, "dense_block", c * 22, `${c} × 22 blocks`); mortar(ctx, S, c * 0.5, `${c} doorway`); ctx.material(S, "wall_ties", c * 8, `${c} × 8`); ctx.material(S, "bonding_plaster", c * 2, `${c} × 2 bags`); ctx.material(S, "multifinish", c, `${c} bag`); ctx.labour(S, "door_close_block", c, `${c}`); }
      skirting(ctx, "Doors & carpentry", c * 1.8);
    } },
  { id: "window_block", label: "Block up a window", group: "Walls & partitions", keywords: "close window opening brick up window fill in", dusty: true,
    description: "Block up a window opening: blockwork inside, matching brick or render outside, tied in and plastered.",
    fields: [cnt("count", "Windows", 1, 10)],
    build(ctx, v) {
      const c = n(v, "count"), S = "Masonry";
      ctx.material(S, "dense_block", c * 18, `${c} × 18 blocks`); ctx.material(S, "facing_brick", c * 90, `${c} × 90 bricks`); mortar(ctx, S, c * 1.2, `${c} opening`);
      ctx.material(S, "wall_ties", c * 10, `${c} × 10`); ctx.material(S, "cavity_insulation", c * 2, `${c} × 2 m²`); ctx.material(S, "bonding_plaster", c * 2, `${c} × 2 bags`); ctx.material(S, "multifinish", c, `${c} bag`);
      ctx.labour(S, "window_close", c, `${c}`);
    } },
  { id: "wall_insulate_inside", label: "Insulate an outside wall from inside", group: "Insulation", keywords: "internal wall insulation thermal board insulated plasterboard dry line cold wall solid wall", dusty: true,
    description: "Insulate a cold outside wall from the inside: thermal laminate board dabbed on, or a stud lining with PIR and a vapour layer, then skimmed.",
    fields: [m2("area", "Wall area", 12), pick("system", "System", [["THERMAL_BOARD", "Insulated plasterboard 37.5 mm on dabs"], ["PIR_BOARD", "PIR insulated plasterboard 52.5 mm"], ["STUD_PIR", "Stud lining + 50 mm PIR + VCL + board"]]),
      yes("skim", "Skim to a plaster finish"), yes("sockets", "Extend sockets / switches on the wall", false), cnt("points", "How many", 2, 20)],
    build(ctx, v) {
      const a = qty2(n(v, "area")), S = "Insulation", sheets = ceil(a * 1.1 / SHEET), label = `${fmt(a)} m² outside wall`;
      if (v.system === "STUD_PIR") {
        ctx.material(S, "timber_47x50", qty2(a * 3), `${fmt(a)} m² × 3 m of batten a m²`); ctx.material(S, "pir_50", sheets, `${fmt(a)} m² × 1.1 ÷ ${SHEET}`); ctx.material(S, "vcl", ceil(a * 1.1), `${fmt(a)} m² + laps`);
        ctx.material(S, "plasterboard_125", sheets, `${fmt(a)} m² × 1.1 ÷ ${SHEET}`); ctx.material(S, "drywall_screws", ceil(sheets * 32 / 1000), `${sheets} boards`);
        ctx.labour(S, "insulated_lining", a, label);
      } else {
        const key = v.system === "PIR_BOARD" ? "pir_plasterboard_52" : "plasterboard_thermal";
        ctx.material(S, key, sheets, `${fmt(a)} m² × 1.1 ÷ ${SHEET} m² a board`); ctx.material(S, "dab_adhesive", ceil(a / 3.5), `${fmt(a)} m² ÷ 3.5`); ctx.material(S, "insulation_fixings", ceil(sheets * 2 / 100), `2 mechanical fixings a board`);
        ctx.labour(S, "dot_and_dab", a, label);
      }
      if (b(v, "skim")) skim(ctx, "Plastering", a, label, { onBoard: true, beads: ceil(a / 6) });
      if (b(v, "sockets")) ctx.labour("Electrical first fix", "elec_socket_move", n(v, "points"), `${n(v, "points")} points brought forward`);
    } },
  { id: "wall_insulate_stud", label: "Insulate inside a stud wall", group: "Insulation", keywords: "acoustic insulation sound proof stud wall cavity wool rockwool",
    description: "Fill an open stud wall with acoustic / thermal wool.",
    fields: [m2("area", "Wall area", 10), pick("type", "Insulation", [["acoustic_wool", "Acoustic mineral wool 100 mm"], ["rockwool_sound_100", "Rockwool sound slab 100 mm"], ["pir_75", "PIR 75 mm (thermal)"]])],
    build(ctx, v) {
      const a = qty2(n(v, "area")), k = s(v, "type"), S = "Insulation";
      ctx.material(S, k, k === "acoustic_wool" ? ceil(a) : k === "pir_75" ? ceil(a * 1.05 / SHEET) : ceil(a / 2.88), `${fmt(a)} m²`);
      ctx.labour(S, "insulation_fit", a, `${fmt(a)} m²`);
    } },
  { id: "acoustic_wall", label: "Soundproof a wall (party wall upgrade)", group: "Insulation", keywords: "soundproof sound proof party wall noise acoustic resilient bars",
    description: "Acoustic upgrade: resilient bars, acoustic wool and acoustic board, skimmed.",
    fields: [m2("area", "Wall area", 10)],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.material("Insulation", "acoustic_materials", ceil(a), `${fmt(a)} m²`); ctx.labour("Insulation", "acoustic_wall", a, `${fmt(a)} m²`); skim(ctx, "Plastering", a, "acoustic wall", { onBoard: true }); } },
  { id: "cavity_fill", label: "Cavity wall insulation (injected)", group: "Insulation", keywords: "cavity wall insulation beads inject outside walls energy", outdoor: true,
    description: "Drill and inject bonded EPS bead insulation into the cavity, make good the holes.",
    fields: [m2("area", "Wall area (outside)", 60)],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.material("Insulation", "cavity_beads", ceil(a), `${fmt(a)} m²`); ctx.labour("Insulation", "cavity_wall_fill", a, `${fmt(a)} m²`); } },

  // ======== Plastering
  { id: "board_skim", label: "Plasterboard & skim (walls or ceiling)", group: "Plastering", keywords: "plasterboard board skim dry lining new ceiling boards", dusty: true,
    description: "Fix new plasterboard (screwed to timber or dabbed to masonry) and skim.",
    fields: [AREA, pick("board", "Board", boardOptions), pick("fixing", "Fixed to", [["screw", "Timber (screwed)"], ["dab", "Masonry (dot & dab)"]]), cnt("beads", "Angle beads (corners)", 0, 50)],
    build(ctx, v) { boardAndSkim(ctx, "Plastering", n(v, "area"), "new boards", { board: s(v, "board") as "standard", fixing: s(v, "fixing") as "screw", beads: n(v, "beads") }); } },
  { id: "skim", label: "Skim walls or ceilings", group: "Plastering", keywords: "skim plaster skimming walls ceiling artex cover", dusty: true,
    description: "Skim coat over existing plaster or artex (PVA bonded).",
    fields: [AREA, cnt("beads", "Angle beads (corners)", 0, 50)],
    build(ctx, v) { skim(ctx, "Plastering", n(v, "area"), "skim", { beads: n(v, "beads") }); } },
  { id: "replaster", label: "Hack off & re-plaster", group: "Plastering", keywords: "replaster hack off blown plaster re plaster bonding", dusty: true,
    description: "Hack off old plaster, bonding coat and skim.",
    fields: [AREA, cnt("beads", "Angle beads", 0, 50)],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.labour("Strip-out", "hack_off_plaster", a, `${fmt(a)} m²`); spoil(ctx, "Strip-out", a * 0.02, "old plaster"); bondAndSkim(ctx, "Plastering", a, "re-plaster", n(v, "beads")); } },
  { id: "patch_plaster", label: "Patch & make good plaster", group: "Plastering", keywords: "patch repair cracks holes make good filler plaster repair",
    description: "Fill, patch and make good areas of plaster.",
    fields: [m2("area", "Area to patch", 2, 200)],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.material("Plastering", "multifinish", ceil(a / 5), `${fmt(a)} m² ÷ 5`); ctx.material("Plastering", "bonding_plaster", ceil(a / 4), `${fmt(a)} m² ÷ 4`); ctx.labour("Plastering", "make_good", a, `${fmt(a)} m²`); } },
  { id: "ceiling_replace", label: "Replace a ceiling", group: "Ceilings & loft", keywords: "new ceiling take down ceiling lath and plaster collapse replace ceiling", dusty: true,
    description: "Pull down the old ceiling, clear it, new plasterboard and skim.",
    fields: [AREA, pick("board", "Board", boardOptions), cnt("skips", "Skips", 0, 5)],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.labour("Strip-out", "ceiling_pull_down", a, `${fmt(a)} m²`); spoil(ctx, "Strip-out", a * 0.04, "old ceiling"); boardAndSkim(ctx, "Plastering", a, "ceiling", { board: s(v, "board") as "standard" }); skipLine(ctx, "Waste", n(v, "skips")); } },
  { id: "ceiling_overboard", label: "Overboard a ceiling", group: "Ceilings & loft", keywords: "overboard ceiling artex cover cracked ceiling board over",
    description: "Screw new plasterboard through the old ceiling and skim (no pulling down).",
    fields: [AREA, yes("fire", "Fire-rated board", false)],
    build(ctx, v) {
      const a = qty2(n(v, "area")), sheets = ceil(a * 1.1 / SHEET), S = "Plastering", key = b(v, "fire") ? "plasterboard_fire" : "plasterboard_125";
      ctx.material(S, key, sheets, `${fmt(a)} m² × 1.1 ÷ ${SHEET}`); ctx.material(S, "drywall_screws", ceil(sheets * 40 / 1000), `${sheets} boards × 40 long screws`);
      ctx.material(S, "jointing_tape", ceil(a / 40), `${fmt(a)} m²`); ctx.material(S, "multifinish", ceil(a / 10), `${fmt(a)} m² ÷ 10`);
      ctx.labour(S, b(v, "fire") ? "fire_ceiling" : "ceiling_overboard", a, `${fmt(a)} m²`);
    } },
  { id: "coving", label: "Fit coving", group: "Plastering", keywords: "coving cornice ceiling edge",
    description: "Plaster coving, cut, fixed and caulked.",
    fields: [m("length", "Length (room perimeter)", 14)],
    build(ctx, v) { const L = qty2(n(v, "length")); ctx.material("Plastering", "coving", ceil(L * 1.1 / 3), `${fmt(L)} m × 1.1 ÷ 3 m`); ctx.material("Plastering", "coving_adhesive", ceil(L / 6), `${fmt(L)} m ÷ 6`); ctx.labour("Plastering", "coving_fit", L, `${fmt(L)} m`); } },

  // ======== Ceilings & loft
  { id: "ceiling_insulate", label: "Insulate a ceiling", group: "Ceilings & loft", keywords: "ceiling insulation insulate between joists sound insulation floor above",
    description: "Insulate between the ceiling joists – from the loft above, or from below while the ceiling is down.",
    fields: [AREA, pick("type", "Insulation", [["loft_wool_270", "Mineral wool 270 mm (loft)"], ["acoustic_wool", "Acoustic wool 100 mm (between floors)"], ["pir_100", "PIR 100 mm"]])],
    build(ctx, v) { const a = qty2(n(v, "area")), k = s(v, "type"); ctx.material("Insulation", k, k === "pir_100" ? ceil(a * 1.05 / SHEET) : ceil(a), `${fmt(a)} m²`); ctx.labour("Insulation", k === "loft_wool_270" ? "loft_insulation_lay" : "insulation_fit", a, `${fmt(a)} m²`); } },
  { id: "loft_insulation", label: "Top up loft insulation", group: "Ceilings & loft", keywords: "loft insulation 270 mm top up roll energy",
    description: "Lay mineral wool to 270 mm, cross-laid.",
    fields: [m2("area", "Loft floor area", 40)],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.material("Insulation", "loft_wool_270", ceil(a), `${fmt(a)} m²`); ctx.labour("Insulation", "loft_insulation_lay", a, `${fmt(a)} m²`); } },
  { id: "loft_boarding", label: "Board a loft for storage", group: "Ceilings & loft", keywords: "loft boarding loft legs storage boards",
    description: "Raised loft boarding on loft legs over the insulation.",
    fields: [m2("area", "Area to board", 15)],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.material("Floor boarding", "loft_legs", ceil(a), `${fmt(a)} m²`); ctx.labour("Floor boarding", "loft_boarding", a, `${fmt(a)} m²`); } },
  { id: "loft_hatch", label: "New loft hatch & ladder", group: "Ceilings & loft", keywords: "loft hatch ladder access loft",
    description: "Form a loft hatch, trim the opening and fit a folding ladder.",
    fields: [cnt("count", "Hatches", 1, 5)],
    build(ctx, v) { const c = n(v, "count"); ctx.material("Carpentry", "loft_ladder", c, `${c}`); ctx.labour("Carpentry", "loft_hatch_fit", c, `${c}`); } },

  // ======== Floors
  { id: "floor_lay", label: "Lay a floor (laminate, LVT, wood, carpet…)", group: "Floors", keywords: "flooring laminate lvt engineered oak carpet vinyl floor covering",
    description: "New floor covering with underlay, trims and thresholds.",
    fields: [AREA, pick("type", "Floor", flooringOptions.filter(([k]) => k !== "NONE"), "LAMINATE"), cnt("doors", "Doorways (threshold strips)", 1, 10), yes("skirting", "New skirting", false), m("perimeter", "Room perimeter", 13)],
    build(ctx, v) { flooring(ctx, "Flooring", n(v, "area"), s(v, "type"), { doors: n(v, "doors"), perimeter: n(v, "perimeter") }); if (b(v, "skirting")) skirting(ctx, "Doors & carpentry", n(v, "perimeter")); } },
  { id: "floor_relay", label: "Replace floorboards", group: "Floors", keywords: "floorboards replace floor relay chipboard creaky rotten floor joist repair",
    description: "Lift old floorboards, fix the joists and lay new 18 mm boards.",
    fields: [AREA, cnt("joistRepairs", "Joist end repairs", 0, 20)],
    build(ctx, v) { const a = qty2(n(v, "area")), S = "Floor boarding"; ctx.material(S, "floorboard_18", ceil(a * 1.05 / 0.72), `${fmt(a)} m² ÷ 0.72 m² a board`); ctx.material(S, "flooring_screws", ceil(a / 10), `${fmt(a)} m² ÷ 10`); ctx.labour(S, "floor_relay", a, `${fmt(a)} m²`); if (n(v, "joistRepairs")) ctx.labour("Floor structure", "joist_end_repair", n(v, "joistRepairs"), `${n(v, "joistRepairs")}`); } },
  { id: "floor_ply_overlay", label: "Ply overlay a floor (ready for tiles / vinyl)", group: "Floors", keywords: "ply overlay plywood floor prep tiles vinyl",
    description: "6 mm ply screwed over the old boards at 150 mm centres.",
    fields: [AREA],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.material("Floor boarding", "ply_6", ceil(a * 1.1 / 2.97), `${fmt(a)} m² × 1.1 ÷ 2.97 m²`); ctx.material("Floor boarding", "flooring_screws", ceil(a / 5), `${fmt(a)} m² ÷ 5`); ctx.labour("Floor boarding", "ply_overlay", a, `${fmt(a)} m²`); } },
  { id: "floor_insulate", label: "Insulate a suspended timber floor", group: "Insulation", keywords: "underfloor insulation timber floor insulate ground floor draughts",
    description: "Lift the boards, PIR between the joists on battens, new boards down.",
    fields: [AREA],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.material("Insulation", "pir_100", ceil(a * 1.1 / SHEET), `${fmt(a)} m² × 1.1 ÷ ${SHEET}`); ctx.material("Insulation", "timber_47x50", qty2(a * 2.5), `support battens ${fmt(a)} m² × 2.5 m`); ctx.labour("Insulation", "insulation_fit", a, `${fmt(a)} m²`); ctx.material("Floor boarding", "floorboard_18", ceil(a * 1.05 / 0.72), `${fmt(a)} m²`); ctx.labour("Floor boarding", "floor_relay", a, `${fmt(a)} m²`); } },
  { id: "screed", label: "Screed a floor", group: "Floors", keywords: "screed floor level concrete floor sand cement",
    description: "Sand & cement screed on a DPM.",
    fields: [AREA, m("depth", "Depth (mm)", 65, 120)],
    build(ctx, v) { const a = qty2(n(v, "area")), d = n(v, "depth") || 65; ctx.material("Floor structure", "screed_mix", qty2(a * d / 65), `${fmt(a)} m² at ${d} mm (mix priced at 65 mm)`); ctx.material("Floor structure", "dpm", ceil(a * 1.15), `${fmt(a)} m² + laps`); ctx.labour("Floor structure", "screed", a, `${fmt(a)} m²`); } },
  { id: "tile_floor", label: "Tile a floor", group: "Tiling", keywords: "floor tiles tiling porcelain kitchen floor bathroom floor",
    description: "Floor tiling with adhesive, grout and trims; backer board if needed.",
    fields: [AREA, pick("size", "Tiles", tileOptions, "PORCELAIN_600x600"), yes("backer", "Backer board first", false)],
    build(ctx, v) { const a = qty2(n(v, "area")); if (b(v, "backer")) { ctx.material("Tiling", "tile_backer_board", ceil(a / 0.72), `${fmt(a)} m² ÷ 0.72`); ctx.labour("Tiling", "tile_backer", a, `${fmt(a)} m²`); } tiles(ctx, "Tiling", { area: a, size: s(v, "size"), surface: "floor", label: "floor" }); } },
  { id: "tile_wall", label: "Tile a wall or splashback", group: "Tiling", keywords: "wall tiles splashback tiling kitchen bathroom shower",
    description: "Wall tiling with adhesive, grout and trims.",
    fields: [m2("area", "Area", 6), pick("size", "Tiles", tileOptions, "CERAMIC_300x600"), cnt("trims", "Tile trims (2.5 m)", 2, 30), yes("tanking", "Tank it (wet area)", false)],
    build(ctx, v) { const a = qty2(n(v, "area")); if (b(v, "tanking")) { ctx.material("Tiling", "tanking_kit", ceil(a / 6), `${fmt(a)} m² ÷ 6`); } tiles(ctx, "Tiling", { area: a, size: s(v, "size"), surface: "wall", label: "wall", trims: n(v, "trims") }); } },
  { id: "tile_remove", label: "Remove old tiles", group: "Strip-out", keywords: "remove tiles take off tiles strip tiles", dusty: true,
    description: "Take off old tiles and make good the surface.",
    fields: [AREA],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.labour("Strip-out", "tile_remove", a, `${fmt(a)} m²`); spoil(ctx, "Strip-out", a * 0.02, "tiles"); } },

  // ======== Doors, windows & joinery
  { id: "door_internal", label: "Fit new internal doors", group: "Doors & windows", keywords: "internal door hang door new door oak door fire door lining",
    description: "New doors hung with lining, architrave, hinges and handles; painted if you want.",
    fields: [cnt("count", "Doors", 1, 30), pick("type", "Door", doorOptions, "door_shaker_1p"), yes("lining", "New linings (frames)", false), yes("architrave", "New architrave", false), yes("paint", "Paint them", false)],
    build(ctx, v) { newDoors(ctx, "Doors & carpentry", n(v, "count"), s(v, "type"), { lining: b(v, "lining"), architrave: b(v, "architrave"), paint: b(v, "paint") }); } },
  { id: "fire_door_set", label: "Fit FD30 fire door sets", group: "Doors & windows", keywords: "fire door fd30 fd30s closer intumescent building control",
    description: "FD30S fire door sets with closers, seals and signs.",
    fields: [cnt("count", "Doors", 1, 30)],
    build(ctx, v) { const c = n(v, "count"); ctx.material("Doors & carpentry", "fire_door_set", c, `${c}`); ctx.labour("Doors & carpentry", "fire_door_fit", c, `${c}`); } },
  { id: "door_remove", label: "Take out a door", group: "Doors & windows", keywords: "remove door take out door open up",
    description: "Take out a door, lining and architraves and make good the opening.",
    fields: [cnt("count", "Doors", 1, 20)],
    build(ctx, v) { ctx.labour("Strip-out", "door_remove", n(v, "count"), `${n(v, "count")}`); } },
  { id: "door_ease", label: "Ease, adjust & rehang doors", group: "Doors & windows", keywords: "door sticking ease door adjust rehang plane",
    description: "Ease, adjust, fill and rehang existing doors.",
    fields: [cnt("count", "Doors", 1, 30)],
    build(ctx, v) { ctx.labour("Doors & carpentry", "door_refurb", n(v, "count"), `${n(v, "count")}`); } },
  { id: "window_replace", label: "Replace windows", group: "Doors & windows", keywords: "window replace new window upvc double glazing fensa sash",
    description: "Take out the old window, fit the new one, seal, trims and make good (FENSA).",
    fields: [cnt("count", "Windows", 1, 30), pick("type", "Window", windowOptions), yes("board", "New window boards", false)],
    build(ctx, v) { const c = n(v, "count"), S = "Windows & outside doors"; ctx.material(S, s(v, "type"), c, `${c}`); ctx.material(S, "window_fixings_kit", c, `${c}`); ctx.labour(S, "window_replace", c, `${c}`); if (b(v, "board")) { ctx.material(S, "window_board", c, `${c}`); ctx.labour(S, "window_board_fit", c, `${c}`); } } },
  { id: "front_door", label: "Replace the front door", group: "Doors & windows", keywords: "front door composite door external door entrance",
    description: "New front door and frame with hardware, fitted and sealed.",
    fields: [pick("type", "Door", [["door_composite", "Composite"], ["door_timber_front", "Hardwood"], ["door_alu_front", "Aluminium"]]), yes("canopy", "Door canopy", false)],
    build(ctx, v) { const S = "Windows & outside doors"; ctx.material(S, s(v, "type"), 1, "1"); ctx.labour(S, "front_door_replace", 1, "1"); if (b(v, "canopy")) { ctx.material(S, "door_canopy", 1, "1"); ctx.labour(S, "door_canopy_fit", 1, "1"); } } },
  { id: "patio_door", label: "Replace French / patio doors", group: "Doors & windows", keywords: "patio door french doors back door",
    description: "uPVC French / patio doors, fitted and sealed.",
    fields: [cnt("count", "Sets", 1, 5)],
    build(ctx, v) { const c = n(v, "count"), S = "Windows & outside doors"; ctx.material(S, "patio_door_upvc", c, `${c}`); ctx.material(S, "window_fixings_kit", c, `${c}`); ctx.labour(S, "patio_door_replace", c, `${c}`); } },
  { id: "bifold", label: "Fit bi-fold / sliding doors", group: "Doors & windows", keywords: "bifold bi-fold sliding doors aluminium",
    description: "Aluminium bi-fold / sliding doors into a ready opening (the opening itself is a separate job).",
    fields: [m("width", "Width", 3, 8)],
    build(ctx, v) { const w = qty2(n(v, "width")), S = "Windows & outside doors"; ctx.material(S, "bifold_alu", w, `${fmt(w)} m`); ctx.labour(S, "bifold_install", w, `${fmt(w)} m`); } },
  { id: "roof_window", label: "Fit a roof window (Velux)", group: "Roof", keywords: "velux roof window skylight rooflight", structural: false,
    description: "Cut in, trim and flash a roof window, line the reveals.",
    fields: [cnt("count", "Windows", 1, 10), pick("size", "Size", [["roof_window", "MK08 78 × 140"], ["roof_window_pk08", "PK08 94 × 140"], ["roof_window_uk08", "UK08 134 × 140"]])],
    build(ctx, v) { const c = n(v, "count"), S = "Roof windows"; ctx.material(S, s(v, "size"), c, `${c}`); ctx.material(S, "timber_47x150", c * 6, `${c} × 6 m trimmers`); ctx.labour(S, "roof_window_fit", c, `${c}`); ctx.labour(S, "roof_window_trim", c, `${c}`); } },
  { id: "skirting", label: "New skirting & architrave", group: "Doors & windows", keywords: "skirting board architrave trim",
    description: "New skirting fitted, glued, pinned and caulked; architrave sets if wanted.",
    fields: [m("length", "Skirting length", 14), pick("type", "Skirting", skirtingOptions), cnt("architrave", "Architrave sets (one side of a door)", 0, 40)],
    build(ctx, v) {
      const L = qty2(n(v, "length")), S = "Doors & carpentry", lengths = ceil(L * 1.1 / 4.2);
      if (L > 0) { ctx.material(S, s(v, "type"), lengths, `${fmt(L)} m × 1.1 ÷ 4.2 m`); ctx.material(S, "gripfill", ceil(lengths / 4), "1 tube per 4 lengths"); ctx.material(S, "skirting_fixings", ceil(L / 10), `${fmt(L)} m ÷ 10`); ctx.labour(S, "skirting_fit", L, `${fmt(L)} m`); }
      const a = n(v, "architrave"); if (a) { ctx.material(S, "architrave_set", a, `${a}`); ctx.labour(S, "skirting_fit", a * 5, `${a} sets × 5 m`); }
    } },
  { id: "box_in", label: "Box in pipes", group: "Doors & windows", keywords: "box in pipes boxing soil pipe",
    description: "Battens, board & skim or MDF boxing round pipework, ready to paint.",
    fields: [m("length", "Length", 2.4, 50)],
    build(ctx, v) { const L = qty2(n(v, "length")); ctx.material("Carpentry", "timber_47x50", qty2(L * 3), `${fmt(L)} m × 3`); ctx.material("Carpentry", "mdf_18_mr", ceil(L * 0.5 / 2.97), `${fmt(L)} m × 0.5 m girth`); ctx.labour("Carpentry", "box_in_pipes", L, `${fmt(L)} m`); } },
  { id: "staircase_refurb", label: "Refurbish a staircase", group: "Doors & windows", keywords: "staircase stairs banister spindles handrail newel",
    description: "New handrail, spindles and newel caps.",
    fields: [cnt("count", "Staircases", 1, 3)],
    build(ctx, v) { ctx.labour("Staircase", "staircase_refurb", n(v, "count"), `${n(v, "count")}`); } },

  // ======== Electrics
  { id: "elec_points", label: "Add electrical points", group: "Electrics", keywords: "sockets lights switches downlights spotlights electrics points extra socket outside socket data tv",
    description: "New sockets, switches, lights and outlets: cable runs, back boxes, accessories, chases made good; minor works certificate.",
    fields: [cnt("sockets", "Double sockets", 2, 50), cnt("switches", "Light switches", 0, 50), cnt("downlights", "Downlights", 0, 50), cnt("pendants", "Pendant light points", 0, 30),
      cnt("wallLights", "Wall lights", 0, 30), cnt("spurs", "Fused spurs", 0, 20), cnt("outdoorSockets", "Outdoor sockets", 0, 10), cnt("outside", "Outside lights", 0, 10),
      cnt("data", "Data points", 0, 20), cnt("tv", "TV points", 0, 20), cnt("usbSockets", "USB sockets", 0, 20), yes("fittingsByClient", "Client supplies the light fittings", true)],
    build(ctx, v) {
      const S = "Electrical first fix", spec = { sockets: n(v, "sockets"), switches: n(v, "switches"), downlights: n(v, "downlights"), pendants: n(v, "pendants"), wallLights: n(v, "wallLights"), spurs: n(v, "spurs"), outdoorSockets: n(v, "outdoorSockets"), outside: n(v, "outside"), data: n(v, "data"), tv: n(v, "tv"), usbSockets: n(v, "usbSockets") };
      electricsItems(ctx, S, spec, { label: "new points", fittingsByClient: b(v, "fittingsByClient") });
      const chases = Object.values(spec).reduce((a, x) => a + x, 0); if (chases) { ctx.labour("Making good", "make_good_chases", chases, `${chases} points`); ctx.material("Making good", "bonding_plaster", Math.max(1, ceil(chases / 15)), "1 bag per 15 chases"); }
    } },
  { id: "consumer_unit", label: "Consumer unit (fuse board): new, replaced, moved or extra boards", group: "Electrics", keywords: "consumer unit fuse box fuse board rcbo rcd mcb spd afdd main switch split load sub board move fuse box tails earthing outbuilding garage",
    description: "A consumer unit of the size you need (2 to 24 ways) filled with RCBOs, or RCDs and MCBs, a main switch, surge protection and arc-fault devices as chosen; extra boards for each floor, a loft or an outbuilding; moving the board with every circuit extended; tails, isolator, bonding and earthing. Tested and certified.",
    fields: [pick("work", "Work", [["REPLACE", "Replace the existing board"], ["NEW", "A new board (new supply / new build)"]]),
      pick("ways", "Board size", [["2", "2-way"], ["4", "4-way"], ["6", "6-way"], ["8", "8-way"], ["10", "10-way"], ["12", "12-way"], ["14", "14-way"], ["16", "16-way"], ["18", "18-way"], ["20", "20-way"], ["22", "22-way"], ["24", "24-way (dual row)"]], "16"),
      pick("protection", "How the circuits are protected", [["RCBO", "An RCBO on every circuit (best – a fault only trips that circuit)"], ["DUAL_RCD", "Split load: 2 RCDs + MCBs"], ["HIGH_INTEGRITY", "High integrity: 3 RCDs + MCBs"], ["MAIN_RCD", "One RCD incomer + MCBs (garage / outbuilding)"], ["MCB_ONLY", "MCBs only (fed from an RCBO at the main board)"]]),
      cnt("circuits", "Circuits", 12, 24, "Lights, sockets, cooker, shower, immersion, boiler, smoke alarms, EV…"),
      cnt("afdd", "Arc fault devices (AFDD) instead of RCBOs", 0, 24, "Recommended for bedrooms and HMOs"),
      yes("spd", "Surge protection (SPD Type 2)", true), yes("mainSwitch", "100 A main switch", true),
      yes("isolator", "Meter isolator switch & new tails", false), m("tails", "Meter tails (meter to board)", 1.5, 10),
      yes("bonding", "Main earth bonding to gas & water", true), yes("earthRod", "Earth rod (TT system / outbuilding)", false),
      m("move", "Move the board – distance", 0, 20, "Every circuit is extended to the new position"),
      cnt("subBoards", "Extra boards (per floor, loft, garage, outbuilding)", 0, 4),
      { ...pick("subWays", "Extra board size", [["2", "2-way"], ["4", "4-way"], ["6", "6-way"], ["8", "8-way"], ["10", "10-way"], ["12", "12-way"]], "6"), when: [{ key: "subBoards", gt: 0 }] },
      { ...cnt("subCircuits", "Circuits on each extra board", 4, 12), when: [{ key: "subBoards", gt: 0 }] },
      { ...m("subFeed", "Cable run to each extra board", 10, 60), when: [{ key: "subBoards", gt: 0 }] },
      { ...pick("subRoute", "Run to the extra boards", [["INSIDE", "Inside the house (clipped / through floors)"], ["BURIED", "Buried armoured cable (garden / outbuilding)"]]), when: [{ key: "subBoards", gt: 0 }] },
      yes("oldFuses", "The old board has rewireable fuses (asbestos check)", false)],
    build(ctx, v) {
      const S = "Fuse board & electrical testing", ways = Number(s(v, "ways")) || 16, circ = Math.min(ways, Math.max(1, n(v, "circuits") || 12)), afdd = Math.min(circ, n(v, "afdd")), prot = s(v, "protection") || "RCBO";
      const board = (w: number) => (w === 16 ? "consumer_unit" : `cu_board_${w}`);
      // Fill a board: RCBOs, or RCDs + MCBs; a main switch unless an RCD is the incomer; blanks for the spare ways.
      const fill = (w: number, c: number, kind: string, label: string, af = 0) => {
        ctx.material(S, board(w), 1, `${w}-way`, `${ctx.rates.materials[board(w)].name} – ${label}`);
        if (af) ctx.material(S, "cu_afdd", af, `${af} AFDD`);
        if (kind === "RCBO") ctx.material(S, "rcbo", c - af, `${label}: an RCBO on each of ${c - af} circuit${c - af === 1 ? "" : "s"}`);
        else {
          const rcds = kind === "HIGH_INTEGRITY" ? 3 : kind === "DUAL_RCD" ? 2 : kind === "MAIN_RCD" ? 1 : 0;
          if (rcds) ctx.material(S, kind === "MAIN_RCD" ? "cu_rcd" : "cu_rcd", rcds, `${label}: ${rcds} RCD${rcds > 1 ? "s" : ""}`);
          ctx.material(S, "mcb_b", c - af, `${label}: ${c - af} MCBs`);
        }
        if (c < w) ctx.material(S, "cu_blank", 1, `${w - c} spare way${w - c > 1 ? "s" : ""}`);
      };
      fill(ways, circ, prot, "main board", afdd);
      if (b(v, "mainSwitch") && prot !== "MAIN_RCD") ctx.material(S, "cu_main_switch", 1, "1");
      if (b(v, "spd")) ctx.material(S, "cu_spd", 1, "1");
      if (ways <= 8) ctx.labour(S, "cu_small_fit", 1, `${ways}-way board`); else ctx.labour(S, "consumer_unit_fit", 1, `${ways}-way board`);
      if (ways > 16) ctx.labour(S, "cu_extra_ways", ways - 16, `${ways - 16} ways over 16`);
      // Moving it: every circuit extended with a maintenance-free joint, the tails lengthened.
      const mv = n(v, "move"); let tails = n(v, "tails") || 1.5, isolator = b(v, "isolator");
      if (mv > 0) {
        ctx.labour(S, "board_move", 1, `${fmt(mv)} m`); ctx.labour(S, "circuit_extend", circ, `${circ} circuits`);
        ctx.material(S, "mf_junction_box", circ, `${circ} joints`); ctx.material(S, "cable_25", ceil(circ * (mv + 1) * 1.1), `${circ} circuits × (${fmt(mv)} m + 1 m) + 10%`, "Cable to extend the circuits");
        tails += mv;
        if (tails > 3) isolator = true;
      }
      if (isolator) { ctx.material(S, "meter_isolator", 1, "1"); ctx.labour(S, "meter_isolator_fit", 1, "1"); }
      if (isolator || mv > 0 || s(v, "work") === "NEW") ctx.material(S, "meter_tails_25", qty2(tails), `${fmt(tails)} m`);
      if (b(v, "bonding")) ctx.material(S, "main_bonding", 1, "gas & water");
      if (b(v, "earthRod")) { ctx.material(S, "earth_rod_kit", 1, "1"); ctx.labour(S, "earth_rod_fit", 1, "1"); }
      // Extra boards: each fed from the main board by its own RCBO / MCB and a sub-main.
      const sb = n(v, "subBoards");
      if (sb) {
        const sw = Number(s(v, "subWays")) || 6, sc = Math.min(sw, Math.max(1, n(v, "subCircuits") || 4)), feed = n(v, "subFeed") || 10, buried = s(v, "subRoute") === "BURIED";
        for (let i = 0; i < sb; i++) fill(sw, sc, buried ? "MAIN_RCD" : "MCB_ONLY", `extra board ${i + 1}`);
        ctx.material(S, "rcbo", sb, `${sb} feed${sb > 1 ? "s" : ""} at the main board`);
        ctx.labour(S, "sub_board_fit", sb, `${sb} board${sb > 1 ? "s" : ""}`);
        if (buried) { ctx.material(S, "swa_cable", ceil(sb * feed * 1.1), `${sb} × ${fmt(feed)} m + 10%`); ctx.material(S, "swa_gland_kit", sb, `${sb}`); ctx.labour(S, "swa_trench", qty2(sb * feed), `${sb} × ${fmt(feed)} m`); ctx.labour(S, "swa_connect", sb, `${sb}`); if (!b(v, "earthRod")) { ctx.material(S, "earth_rod_kit", sb, `${sb}`); ctx.labour(S, "earth_rod_fit", sb, `${sb}`); } }
        else { ctx.material(S, "cable_10", ceil(sb * feed * 1.1), `${sb} × ${fmt(feed)} m + 10%`, "Sub-main cable"); ctx.labour(S, "sub_main_run", qty2(sb * feed), `${sb} × ${fmt(feed)} m`); }
      }
      ctx.labour(S, "elec_certificate", 1, "EIC");
      ctx.scope(`Fuse board: ${s(v, "work") === "NEW" ? "a new" : "replace the old board with a new"} ${ways}-way consumer unit${mv > 0 ? `, moved ${fmt(mv)} m with every circuit extended` : ""}, ${prot === "RCBO" ? "an RCBO on every circuit" : prot === "DUAL_RCD" ? "split load with two RCDs" : prot === "HIGH_INTEGRITY" ? "high integrity with three RCDs" : prot === "MAIN_RCD" ? "an RCD incomer" : "MCB circuits"}${afdd ? `, ${afdd} arc fault device${afdd > 1 ? "s" : ""}` : ""}${b(v, "spd") ? ", surge protection" : ""}${sb ? `, and ${sb} extra board${sb > 1 ? "s" : ""}` : ""}; ${b(v, "bonding") ? "main earth bonding checked / renewed; " : ""}labelled, tested and certified (EIC).`, S);
      if (b(v, "oldFuses")) ctx.warn("Old rewireable fuse board: may contain asbestos – test before removal (licensed removal is extra if found).");
      if (tails > 3) ctx.warn("Board more than 3 m from the meter: a switch-fuse / isolator is fitted at the meter; the energy supplier may need to move the meter or service head (their charge).");
      if (n(v, "circuits") > ways) ctx.warn(`Consumer unit: ${n(v, "circuits")} circuits won't fit a ${ways}-way board – priced as ${ways}; pick a bigger board or add an extra board.`);
    } },
  { id: "extractor_fan", label: "Fit an extractor fan", group: "Electrics", keywords: "extractor fan bathroom fan kitchen extract ventilation",
    description: "Core drill, duct, isolator, wire and fit an extractor fan.",
    fields: [cnt("count", "Fans", 1, 10)],
    build(ctx, v) { const c = n(v, "count"), S = "Electrical second fix"; ctx.material(S, "extractor_fan", c, `${c}`); ctx.material(S, "extract_duct_short", c, `${c}`); ctx.material(S, "fan_isolator", c, `${c}`); ctx.labour(S, "elec_fan_fit", c, `${c}`); } },
  { id: "socket_move", label: "Move sockets or switches", group: "Electrics", keywords: "move socket move switch reposition",
    description: "Extend the cable, new box and make good.",
    fields: [cnt("count", "Points", 1, 30)],
    build(ctx, v) { ctx.labour("Electrical first fix", "elec_socket_move", n(v, "count"), `${n(v, "count")}`); } },
  { id: "eicr", label: "Electrical test & certificate (EICR)", group: "Electrics", keywords: "eicr electrical test certificate inspection landlord",
    description: "Test, inspect and certify the installation.",
    fields: [],
    build(ctx) { ctx.labour("Fuse board & electrical testing", "elec_certificate", 1, "1"); } },
  { id: "smoke_alarms", label: "Fit mains smoke / heat alarms", group: "Electrics", keywords: "smoke alarm heat alarm fire alarm interlinked",
    description: "Mains interlinked smoke and heat alarms.",
    fields: [cnt("count", "Alarms", 3, 20)],
    build(ctx, v) { const c = n(v, "count"); ctx.material("Electrical second fix", "smoke_alarm", c, `${c}`); ctx.labour("Electrical second fix", "smoke_alarms_fit", 1, `${c} alarms`); } },

  // ======== Plumbing & heating
  { id: "radiator_new", label: "Add a new radiator", group: "Plumbing & heating", keywords: "new radiator extra radiator heating",
    description: "New radiator teed into the heating with valves, pipework, refill and inhibitor.",
    fields: [cnt("count", "Radiators", 1, 20), m("run", "Pipe run each", 4, 30)],
    build(ctx, v) { radiators(ctx, "Plumbing & heating first fix", n(v, "count"), n(v, "run")); } },
  { id: "radiator_replace", label: "Replace radiators", group: "Plumbing & heating", keywords: "replace radiator swap radiator new radiator valves",
    description: "Drain, swap the radiator and valves, refill and balance.",
    fields: [cnt("count", "Radiators", 1, 20), pick("size", "Radiator", radOptions, "radiator")],
    build(ctx, v) { const c = n(v, "count"), S = "Radiators"; ctx.material(S, s(v, "size"), c, `${c}`); ctx.material(S, "rad_valves", c, `${c}`); ctx.material(S, "inhibitor", 1, "refill"); ctx.labour(S, "radiator_replace", c, `${c}`); } },
  { id: "radiator_move", label: "Move a radiator", group: "Plumbing & heating", keywords: "move radiator reposition",
    description: "New pipework to the new position, refit, refill and balance.",
    fields: [cnt("count", "Radiators", 1, 10)],
    build(ctx, v) { const c = n(v, "count"), S = "Radiators"; ctx.material(S, "pipe_cu_15", c * 6, `${c} × 6 m`); ctx.material(S, "elbow90_15_cu", c * 6, `${c} × 6`); ctx.labour(S, "radiator_move", c, `${c}`); } },
  { id: "radiator_remove", label: "Remove a radiator", group: "Plumbing & heating", keywords: "remove radiator cap off",
    description: "Take out a radiator and cap the pipework.",
    fields: [cnt("count", "Radiators", 1, 10)],
    build(ctx, v) { ctx.labour("Radiators", "radiator_remove", n(v, "count"), `${n(v, "count")}`); } },
  { id: "sanitary", label: "Replace a toilet, basin or bath", group: "Plumbing & heating", keywords: "toilet wc basin sink bath replace swap sanitaryware",
    description: "Swap sanitaryware like for like: disconnect, fit, connect, seal.",
    fields: [cnt("wc", "Toilets", 1, 10), cnt("basin", "Basins (with tap)", 0, 10), cnt("bath", "Baths (with tap)", 0, 5)],
    build(ctx, v) {
      const S = "Sanitaryware", wc = n(v, "wc"), basin = n(v, "basin"), bath = n(v, "bath");
      if (wc) { ctx.material(S, "wc_pack_cc", wc, `${wc}`); ctx.material(S, "wc_fixing_kit", wc, `${wc}`); }
      if (basin) { ctx.material(S, "basin_pedestal", basin, `${basin}`); ctx.material(S, "basin_mixer", basin, `${basin}`); ctx.material(S, "basin_waste", basin, `${basin}`); }
      if (bath) { ctx.material(S, "bath_steel_1700", bath, `${bath}`); ctx.material(S, "bath_shower_mixer", bath, `${bath}`); ctx.material(S, "bath_waste_overflow", bath, `${bath}`); }
      const items = wc + basin + bath * 2; if (items) { ctx.material(S, "silicone", Math.max(1, ceil(items / 2)), `${items} items`); ctx.labour(S, "sanitary_fit", items, `${items} items (a bath counts 2)`); }
    } },
  { id: "outside_tap", label: "Fit an outside tap", group: "Plumbing & heating", keywords: "outside tap garden tap",
    description: "Outside tap with double check valve.",
    fields: [cnt("count", "Taps", 1, 5)],
    build(ctx, v) { const c = n(v, "count"); ctx.material("Plumbing", "outside_tap_kit", c, `${c}`); ctx.labour("Plumbing", "outside_tap_fit", c, `${c}`); } },
  { id: "boiler_swap", label: "Replace a combi boiler", group: "Plumbing & heating", keywords: "boiler replace combi new boiler gas safe",
    description: "Like-for-like combi boiler swap with flue, commissioning and Gas Safe notification.",
    fields: [pick("boiler", "Boiler", [["boiler_combi_std", "Combi 30 kW (10-year warranty)"], ["boiler_combi_prem", "Premium combi 35 kW (12-year)"]]), yes("flush", "Power flush first", true), yes("thermostat", "Smart thermostat", false),
      pick("flue", "Flue", flueOptions), { ...m("flueLength", "Flue length", 2, 12), when: [{ key: "flue", is: "EXTENDED" }] },
      pick("condensate", "Condensate", condensateOptions), { ...m("condensateRun", "Condensate run", 3, 20), when: [{ key: "condensate", in: ["RUN", "PUMP"] }] }],
    build(ctx, v) { const S = "Plumbing & heating second fix"; ctx.material(S, s(v, "boiler"), 1, "1"); ctx.labour(S, "boiler_combi_swap", 1, "1");
      boilerPosition(ctx, S, { where: "SAME", flue: s(v, "flue") || "STANDARD", flueLength: n(v, "flueLength"), condensate: s(v, "condensate") || "NEAR", condensateRun: n(v, "condensateRun"), spur: false }); if (b(v, "flush")) ctx.labour(S, "powerflush", 1, "1"); if (b(v, "thermostat")) { ctx.material(S, "smart_thermostat", 1, "1"); ctx.labour(S, "heating_controls_fit", 1, "1"); } } },
  { id: "powerflush", label: "Power flush the heating", group: "Plumbing & heating", keywords: "power flush sludge radiators cold heating",
    description: "Power flush the system and add inhibitor.",
    fields: [],
    build(ctx) { ctx.labour("Plumbing & heating second fix", "powerflush", 1, "1"); } },
  { id: "silicone", label: "Renew silicone", group: "Plumbing & heating", keywords: "silicone reseal bath shower mastic",
    description: "Rake out and renew silicone to baths, showers or worktops.",
    fields: [m("length", "Length", 5, 100)],
    build(ctx, v) { const L = qty2(n(v, "length")); ctx.material("Sanitaryware", "silicone", ceil(L / 6), `${fmt(L)} m ÷ 6`); ctx.labour("Sanitaryware", "silicone_renew", L, `${fmt(L)} m`); } },

  // ======== Kitchens & bathrooms
  { id: "kitchen_fit", label: "Fit kitchen units & worktops", group: "Kitchens & bathrooms", keywords: "kitchen fit units worktop cabinets",
    description: "Fit base and wall units, worktops and sundries (units supplied by us or the client).",
    fields: [cnt("base", "Base units", 6, 40), cnt("wall", "Wall units", 4, 40), m("worktop", "Worktop", 4, 30), pick("grade", "Units", [["standard", "Standard"], ["mid", "Mid range"], ["premium", "Premium"], ["client", "Supplied by the client"]], "mid"),
      pick("top", "Worktop", [["worktop_laminate", "Laminate"], ["worktop_wood", "Solid wood"], ["worktop_quartz", "Quartz (templated by supplier)"]])],
    build(ctx, v) {
      const S = "Kitchen fit-out", bu = n(v, "base"), wu = n(v, "wall"), w = qty2(n(v, "worktop")), g = s(v, "grade");
      if (g !== "client") { if (bu) ctx.material(S, `base_unit_${g}`, bu, `${bu}`); if (wu) ctx.material(S, `wall_unit_${g}`, wu, `${wu}`); }
      if (bu + wu) { ctx.material(S, "kitchen_sundries", bu + wu, `${bu + wu} units`); ctx.labour(S, "kitchen_units", bu + wu, `${bu + wu} units`); }
      if (w) { ctx.material(S, s(v, "top"), w, `${fmt(w)} m`); if (v.top !== "worktop_quartz") ctx.labour(S, "worktop_fit", w, `${fmt(w)} m`); }
    } },
  { id: "kitchen_strip", label: "Strip out a kitchen", group: "Strip-out", keywords: "remove kitchen strip kitchen rip out", dusty: true,
    description: "Units, worktops and appliances out, services capped.",
    fields: [cnt("count", "Kitchens", 1, 3), cnt("skips", "Skips", 1, 5)],
    build(ctx, v) { const c = n(v, "count"); ctx.labour("Strip-out", "strip_kitchen", c, `${c}`); spoil(ctx, "Strip-out", c * 3, "kitchen"); skipLine(ctx, "Waste", n(v, "skips")); } },
  { id: "vaulted_ceiling", label: "Vault a ceiling – open the room up into the roof", group: "Ceilings & loft", dusty: true, structural: true,
    keywords: "vaulted ceiling raise ceiling open up ceiling cathedral ceiling remove ceiling joists collar ties ridge beam higher ceiling",
    description: "Take the flat ceiling down and open the room up to the roof slopes: collar ties or a steel ridge beam, insulation, boarding & skim, the gable ends plastered.",
    fields: [m("length", "Room length (along the ridge)", 4, 15), m("width", "Room width (eaves to eaves)", 3.5, 10), { ...cnt("pitch", "Roof pitch (°)", 40, 60), unit: "°" },
      pick("support", "Holding the roof once the ceiling joists go", [["COLLARS", "Raised collar ties (every other rafter)"], ["STEEL", "Steel ridge beam (engineer's design)"]]),
      pick("insulation", "Insulation", [["FULL", "100 mm PIR between rafters + 52.5 mm insulated board under"], ["BETWEEN", "100 mm PIR between rafters, plasterboard under"], ["NONE", "None – plasterboard & skim only"]]),
      yes("gables", "Plaster the gable-end walls above the old ceiling", true), cnt("roofWindows", "Roof windows (Velux)", 0, 6), cnt("lights", "Light points to move", 2, 12), yes("paint", "Decorate the new ceiling", true), cnt("skips", "Skips", 1, 4)],
    build(ctx, v) {
      const L = n(v, "length"), W = n(v, "width"), p = Math.min(60, Math.max(15, n(v, "pitch"))) * Math.PI / 180, A = qty2(L * W), As = qty2(A / Math.cos(p));
      const ends = b(v, "gables") ? qty2(W * W / 4 * Math.tan(p)) : 0, X = "Strip out", C = "Roof structure", P = "Plastering";
      ctx.labour(X, "ceiling_pull_down", A, `${fmt(L)} × ${fmt(W)} m`); ctx.labour(X, "ceiling_joist_remove", A, `${fmt(A)} m² ceiling joists`);
      if (s(v, "support") === "STEEL") {
        const len = qty2(L + 0.3);
        ctx.material(C, "beam_203x133", len, `${fmt(L)} m + 0.3 m bearings`, "Steel ridge beam 203 × 133 UB (to the engineer's design)");
        ctx.labour(C, "beam_pocket", 2, "2 bearings in the gables"); ctx.labour(C, "beam_bearing_set", 2, "2 padstones"); ctx.labour(C, "beam_propping", 2, "props while the beam goes in"); ctx.labour(C, "beam_fix", 1, "1 beam");
        ctx.labour(C, "steel_fire_protect", len, `${fmt(len)} m`); ctx.assume("A steel ridge beam needs a structural engineer's design and calculations; the fee is listed separately if needed.");
      } else {
        const ties = ceil(L / 0.8) + 1;
        ctx.material(C, "timber_47x150", qty2(ties * W * 0.6), `${ties} collars × ${fmt(W)} m × 0.6 (upper third)`, "Collar ties – C24 47 × 150"); ctx.material(C, "beam_bolts", ties * 2, `${ties} collars × 2`);
        ctx.labour(C, "collar_tie_fit", ties, `${ties} collars (every other rafter, ${fmt(L)} m)`);
      }
      const ins = s(v, "insulation");
      if (ins !== "NONE") { ctx.material(C, "pir_100", ceil(As * 1.05 / 2.88), `${fmt(As)} m² slopes + 5% ÷ 2.88 m²`, "PIR 100 mm – between rafters"); ctx.labour(C, "insulation_fit", As, `${fmt(As)} m² slopes`); }
      if (ins === "FULL") { ctx.material(P, "pir_plasterboard_52", ceil(As * 1.05 / 2.88), `${fmt(As)} m² + 5% ÷ 2.88 m²`); ctx.labour(P, "plasterboard", As, `${fmt(As)} m² insulated board`); skim(ctx, P, As, "vaulted ceiling", { onBoard: true }); }
      else boardAndSkim(ctx, P, As, "vaulted ceiling");
      if (ends) bondAndSkim(ctx, P, ends, "gable ends above the old ceiling");
      const rw = n(v, "roofWindows");
      if (rw) { ctx.material(C, "roof_window", rw, `${rw}`); ctx.labour(C, "roof_window_trim", rw, `${rw}`); ctx.labour(C, "roof_window_fit", rw, `${rw}`); }
      const lp = n(v, "lights"); if (lp) ctx.labour("Electrics", "elec_reposition", lp, `${lp} light points to the new ceiling`);
      if (b(v, "paint")) paint(ctx, "Decoration", { label: "vaulted ceiling", ceilings: As, walls: ends, newPlaster: As + ends });
      skipLine(ctx, "Waste", n(v, "skips"));
      ctx.scope(`Vault the ceiling (${fmt(L)} × ${fmt(W)} m): take down the flat ceiling and ceiling joists, ${s(v, "support") === "STEEL" ? "fit a steel ridge beam to the engineer's design" : "fit raised collar ties to every other rafter"}, ${ins === "FULL" ? "insulate between and under the rafters" : ins === "BETWEEN" ? "insulate between the rafters" : "no insulation"}, board and skim the slopes (${fmt(As)} m²)${ends ? ` and plaster the gable ends (${fmt(ends)} m²)` : ""}${rw ? `, ${rw} roof window${rw > 1 ? "s" : ""}` : ""}${lp ? `, move ${lp} light points` : ""}.`, P);
      ctx.assume("Vaulting a ceiling: Building Control approval is needed; the existing roof is assumed sound with rafters deep enough for the insulation shown.");
    } },
  { id: "raise_roof", label: "Raise the roof of a single-storey room / extension", group: "Roof", outdoor: true, structural: true,
    keywords: "raise roof higher ceiling increase height single storey extension garage rear room build walls up new roof flat pitched",
    description: "Take the old roof off, build the walls up, and put a new insulated roof on at the higher level; inside, the taller walls and new ceiling are plastered.",
    fields: [m("length", "Room length (outside)", 4, 15), m("width", "Room width (outside)", 3, 10), m("raise", "Raise the walls by", 0.6, 3, "Extra wall height"), m("walls", "Walls to build up (free sides)", 10, 40, "Usually length + 2 × width; less where it backs onto the house"),
      pick("old", "Existing roof", [["FLAT", "Flat roof"], ["PITCHED", "Pitched / lean-to tiled roof"]]),
      pick("wallType", "New wall", [["BRICK", "Facing brick outer + thermal block inner"], ["RENDER", "Block outer, rendered + thermal block inner"]]),
      pick("roof", "New roof", [["EPDM", "Flat – EPDM rubber"], ["GRP", "Flat – GRP fibreglass"], ["FELT", "Flat – torch-on felt"], ["PITCHED", "Lean-to / mono pitch – tiles"]]),
      pick("covering", "Tiles", roofCoveringOptions, "CONCRETE"), cnt("roofWindows", "Rooflights / roof windows", 0, 6),
      yes("inside", "Plaster the new wall height & new ceiling inside", true), yes("gutters", "New gutter & downpipe", true), cnt("skips", "Skips", 2, 6)],
    build(ctx, v) {
      const L = n(v, "length"), W = n(v, "width"), rise = n(v, "raise"), run = n(v, "walls"), A = qty2(L * W), X = "Roof strip-out", Wa = "Walls", R = "New roof";
      ctx.labour(X, "roof_strip", A, `${fmt(A)} m² old roof covering`); ctx.labour(X, "strip_roof_structure", A, `${fmt(A)} m² old roof structure`);
      const net = qty2(run * rise), brick = s(v, "wallType") === "BRICK";
      if (brick) { ctx.material(Wa, "facing_brick", ceil(net * 60 * 1.05), `${fmt(run)} m × ${fmt(rise)} m = ${fmt(net)} m² × 60 + 5%`); ctx.labour(Wa, "facing_brickwork", net, "outer leaf"); }
      else { ctx.material(Wa, "dense_block", ceil(net * 10 * 1.05), `${fmt(net)} m² × 10 + 5%`, "Dense blocks – outer leaf"); ctx.labour(Wa, "blockwork", net, "outer leaf"); renderNewWall(ctx, Wa, net, "SAND_CEMENT", "raised walls"); }
      ctx.material(Wa, "thermal_block", ceil(net * 10 * 1.05), `${fmt(net)} m² × 10 + 5%`, "Thermal blocks – inner leaf"); ctx.labour(Wa, "blockwork", net, "inner leaf");
      const mortar = net * (brick ? 0.04 : 0.02);
      ctx.material(Wa, "mortar_cement", ceil(mortar * 12), `${fmt(mortar)} m³ × 12 bags`); ctx.material(Wa, "mortar_sand", qty2(mortar * 1.6), `${fmt(mortar)} m³ × 1.6 t`);
      ctx.material(Wa, "wall_ties", ceil(net * 2.5 + 6), `${fmt(net)} m² × 2.5`); ctx.material(Wa, "cavity_insulation", ceil(net), `${fmt(net)} m²`);
      ctx.material(Wa, "wall_plate", qty2(run * 1.05), `${fmt(run)} m + 5%`);
      ctx.labour(Wa, "cavity_tray_fit", Math.min(L, run), `${fmt(Math.min(L, run))} m where the new roof meets the house`);
      const roof = s(v, "roof");
      if (roof === "PITCHED") {
        const ra = qty2(A / Math.cos(15 * Math.PI / 180));
        ctx.material(R, "roof_timber", ra, `${fmt(ra)} m² (15° lean-to)`); ctx.labour(R, "rafter_frame", ra, `${fmt(ra)} m²`);
        ctx.material(R, "pir_100", ceil(ra * 1.05 / 2.88), `${fmt(ra)} m² + 5% ÷ 2.88`, "PIR 100 mm – between rafters"); ctx.labour(R, "insulation_fit", ra, `${fmt(ra)} m²`);
        smallPitchedRoof(ctx, R, { area: ra, covering: s(v, "covering"), label: "raised lean-to roof" });
      } else {
        ctx.labour(R, "flat_roof_structure", A, `${fmt(A)} m² joists, firrings, deck & insulation`);
        ctx.material(R, `${roof.toLowerCase()}_system`, ceil(A * 1.1), `${fmt(A)} m² + upstands`); ctx.labour(R, `${roof.toLowerCase()}_roof`, A, `${fmt(A)} m²`);
        ctx.material(R, "roof_trims", qty2((L + 2 * W) * 1.05), `${fmt(L + 2 * W)} m edges + 5%`);
      }
      const rw = n(v, "roofWindows"); if (rw) { ctx.material(R, roof === "PITCHED" ? "roof_window" : "rooflight_800", rw, `${rw}`); ctx.labour(R, "roof_window_fit", rw, `${rw}`); }
      if (b(v, "gutters")) { ctx.material(R, "gutter_halfround", ceil(L * 1.05 / 4), `${fmt(L)} m ÷ 4 m lengths`); ctx.material(R, "downpipe", 1, "1 downpipe"); ctx.labour(R, "gutter_fit", L, `${fmt(L)} m`); }
      if (b(v, "inside")) { bondAndSkim(ctx, "Plastering", qty2(run * rise * 0.95), "raised walls inside"); boardAndSkim(ctx, "Plastering", A, "new ceiling"); paint(ctx, "Decoration", { label: "raised room", ceilings: A, walls: qty2(run * rise), newPlaster: A + run * rise }); }
      ctx.material("Scaffold", "scaffold_area", ceil((run + 1.2) * 3.7), `${fmt(run)} m + returns × 3.7 m`);
      skipLine(ctx, "Waste", n(v, "skips"));
      ctx.scope(`Raise the roof (${fmt(L)} × ${fmt(W)} m): strip the old ${s(v, "old") === "FLAT" ? "flat" : "pitched"} roof and build the walls up ${fmt(rise)} m in ${brick ? "facing brick" : "rendered block"} with thermal blocks, an insulated cavity, new wall plates and a cavity tray where the walls meet the house.`, Wa);
      ctx.scope(`New insulated ${roof === "PITCHED" ? "lean-to tiled roof on new rafters" : `flat roof (joists, firrings, deck & insulation) finished in ${roof === "EPDM" ? "EPDM rubber" : roof === "GRP" ? "GRP fibreglass" : "torch-on felt"} with edge trims`}${rw ? `, ${rw} roof light${rw > 1 ? "s" : ""}` : ""}${b(v, "gutters") ? ", new gutter & downpipe" : ""}.`, R);
      if (b(v, "inside")) ctx.scope("Inside: bond & skim the taller walls, board & skim the new ceiling, then decorate.", "Plastering");
      ctx.assume("Raising a roof usually needs planning permission and always Building Control; the walls and foundations below are assumed able to take the extra height (engineer to confirm).");
    } },
  { id: "elec_swap", label: "Change sockets, switches & light fittings (like for like)", group: "Electrics",
    keywords: "change sockets faceplates switches replace light fittings chrome black screwless upgrade accessories same place no rewire",
    description: "New faceplates and light fittings on the existing cables and boxes – nothing moved, no new circuits.",
    fields: [cnt("sockets", "Double sockets", 6, 80), cnt("switches", "Light switches", 4, 60), cnt("spurs", "Fused spurs", 0, 30), cnt("lights", "Light fittings to change", 0, 60),
      pick("finish", "Finish", [["socket_double", "White moulded"], ["socket_screwless", "Screwless flat white"], ["socket_chrome", "Brushed chrome"], ["socket_black", "Matt black"]]),
      pick("fittings", "Light fittings", [["CLIENT", "Client supplies – we fit"], ["PENDANT", "We supply standard pendants"], ["DOWNLIGHT", "We supply LED downlights"]]), yes("cert", "Electrical certificate", true)],
    build(ctx, v) {
      const S = "Electrics", fin = s(v, "finish"), sw = fin === "socket_double" ? "light_switch" : fin.replace("socket_", "switch_");
      const so = n(v, "sockets"), si = n(v, "switches"), sp = n(v, "spurs"), li = n(v, "lights"), acc = so + si + sp;
      if (so) ctx.material(S, fin, so, `${so}`); if (si) ctx.material(S, sw, si, `${si}`); if (sp) ctx.material(S, "fused_spur", sp, `${sp}`);
      if (acc) ctx.labour(S, "elec_accessory_swap", acc, `${acc} accessories`);
      if (li) { if (s(v, "fittings") === "PENDANT") ctx.material(S, "pendant_fitting", li, `${li}`); if (s(v, "fittings") === "DOWNLIGHT") ctx.material(S, "downlight", li, `${li}`); ctx.labour(S, "light_fitting_swap", li, `${li}`); }
      if (b(v, "cert")) ctx.labour(S, "elec_certificate", 1, "minor works certificate");
    } },
  { id: "glass_units", label: "Replace misted / broken window glass only", group: "Doors & windows",
    keywords: "misted window glass sealed unit double glazing broken pane condensation between glass reglaze",
    description: "New sealed glass units in the existing frames – frames, handles and trims stay.",
    fields: [cnt("count", "Glass units (≈ 1 m² each)", 2, 60)],
    build(ctx, v) { const c = n(v, "count"), S = "Window repairs"; ctx.material(S, "sealed_unit", c, `${c}`); ctx.labour(S, "sealed_unit_fit", c, `${c}`); ctx.assume("Sealed units are measured on site and made to order (about 1–2 weeks)."); } },
  { id: "sash_overhaul", label: "Overhaul timber sash windows", group: "Doors & windows",
    keywords: "sash window repair overhaul re-cord sash cords draught proof sticking sash rattling",
    description: "Re-cord, ease, draught-proof and re-putty existing timber sashes.",
    fields: [cnt("count", "Sash windows", 2, 30)],
    build(ctx, v) { const c = n(v, "count"), S = "Window repairs"; ctx.material(S, "sash_kit", c, `${c}`); ctx.labour(S, "sash_overhaul", c, `${c}`); } },
  { id: "bathroom_parts", label: "Bathroom – pick each part (take out / put in)", group: "Kitchens & bathrooms", dusty: true,
    keywords: "bathroom refit partial floor only wall tiles only basin only shower only toilet bath swap make good retile shower room en-suite",
    description: "Only what is ticked is priced: take out the bath, shower, basin, WC, wall tiles, floor or ceiling on their own, then put back whatever the client wants.",
    fields: [m("length", "Room length", 2.4, 10), m("width", "Room width", 1.8, 10), HEIGHT, ...bathroomPartFields.map(f => ({ ...f, default: (BATH_PART_START as Record<string, Field["default"]>)[f.key] ?? f.default, when: (f.when ?? []).filter(c => !c.key || !["roomType", "bathroomRefit", "bathScope"].includes(c.key)) })),
      pick("wallTileSize", "Wall tile size", tileOptions, "PORCELAIN_300x600"), pick("floorTileSize", "Floor tile size", tileOptions, "PORCELAIN_600x600"),
      yes("ufh", "Electric underfloor heating", false), m("supplyRun", "Distance to nearest hot & cold supply (moved fittings)", 4, 25), m("soilRun", "Distance to soil stack (moved fittings)", 2, 15)],
    build(ctx, v) {
      const sx = (k: string) => s(v, k) as never;
      buildBathroomParts(ctx, x => x, { length: n(v, "length"), width: n(v, "width"), height: n(v, "height"),
        removeBath: b(v, "bpRemoveBath"), removeShower: b(v, "bpRemoveShower"), removeBasin: b(v, "bpRemoveBasin"), removeWc: b(v, "bpRemoveWc"), removeTowelRail: b(v, "bpRemoveTowelRail"),
        removeWallTiles: sx("bpRemoveWallTiles"), removeWallTilesArea: n(v, "bpRemoveWallTilesArea"), removeFloor: sx("bpRemoveFloor"), removeCeiling: b(v, "bpRemoveCeiling"), wallsAfter: sx("bpWallsAfter"),
        bath: sx("bpBath"), bathType: sx("bpBathType"), shower: sx("bpShower"), showerBy: sx("bpShowerBy"), basin: sx("bpBasin"), wc: sx("bpWc"), towelRail: sx("bpTowelRail"), positions: sx("bpPositions"),
        wallTiling: sx("bpWallTiling"), wallTilingArea: n(v, "bpWallTilingArea"), floor: sx("bpFloor"), ceiling: sx("bpCeiling"), extractor: b(v, "bpExtractor"), ufh: b(v, "ufh"),
        decorate: sx("bpDecorate"), paintWalls: n(v, "bpPaintWalls"), wallTileSize: s(v, "wallTileSize"), floorTileSize: s(v, "floorTileSize"), supplyRun: n(v, "supplyRun"), wasteRun: n(v, "soilRun") }, "Bathroom");
    } },
  { id: "bathroom_strip", label: "Strip out a bathroom", group: "Strip-out", keywords: "remove bathroom strip bathroom rip out", dusty: true,
    description: "Suite, tiles and boxing out, services capped.",
    fields: [cnt("count", "Bathrooms", 1, 3), cnt("skips", "Skips", 1, 5)],
    build(ctx, v) { const c = n(v, "count"); ctx.labour("Strip-out", "strip_bathroom", c, `${c}`); spoil(ctx, "Strip-out", c * 2, "bathroom"); skipLine(ctx, "Waste", n(v, "skips")); } },

  // ======== Decorating
  { id: "paint", label: "Paint walls, ceilings & woodwork", group: "Decorating", keywords: "paint painting decorate decorating walls ceilings doors skirting emulsion",
    description: "Painting by area: walls, ceilings, doors, skirting, windows and radiators.",
    fields: [m2("walls", "Walls", 30), m2("ceilings", "Ceilings", 12), cnt("doors", "Doors (both sides + frame)", 0, 30), m("skirting", "Skirting", 0), cnt("windows", "Windows", 0, 30),
      cnt("radiators", "Radiators", 0, 30), m2("newPlaster", "New plaster (mist coat)", 0), pick("system", "Wall paint", paintSystemOptions), pick("prep", "Prep", [["STANDARD", "Normal"], ["HEAVY", "Heavy (lots of filling)"]])],
    build(ctx, v) { paint(ctx, "Decoration", { label: "painting", walls: n(v, "walls"), ceilings: n(v, "ceilings"), doors: n(v, "doors"), skirting: n(v, "skirting"), windows: n(v, "windows"), radiators: n(v, "radiators"), newPlaster: n(v, "newPlaster"), system: s(v, "system"), prep: s(v, "prep") as "STANDARD" }); } },
  { id: "wallpaper", label: "Strip or hang wallpaper", group: "Decorating", keywords: "wallpaper strip paper lining paper hang feature wall",
    description: "Strip, wash down and fill; hang lining or feature paper.",
    fields: [m2("strip", "Strip", 0), m2("hang", "Hang", 12)],
    build(ctx, v) { if (n(v, "strip")) ctx.labour("Decoration", "wallpaper_strip", qty2(n(v, "strip")), `${fmt(n(v, "strip"))} m²`); if (n(v, "hang")) ctx.labour("Decoration", "wallpaper_hang", qty2(n(v, "hang")), `${fmt(n(v, "hang"))} m² (paper supplied by the client)`); } },
  { id: "masonry_paint", label: "Paint the outside walls", group: "Decorating", keywords: "masonry paint outside walls render painting exterior", outdoor: true,
    description: "Masonry paint, two coats.",
    fields: [m2("area", "Wall area", 60)],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.material("Decoration", "masonry_paint", ceil(a * 2 / 50), `${fmt(a)} m² × 2 coats ÷ 50 m² a tin`); ctx.labour("Decoration", "masonry_paint_apply", a, `${fmt(a)} m²`); } },

  // ======== Roof & outside
  { id: "roof_tiles_replace", label: "Replace slipped / broken roof tiles", group: "Roof", keywords: "roof repair slipped tiles broken tiles leak roof",
    description: "Replace individual tiles or slates, refix and check the roof.",
    fields: [cnt("count", "Tiles / slates", 10, 200), pick("type", "Type", [["tile_concrete", "Concrete interlocking"], ["tile_clay_plain", "Clay plain"], ["slate_natural", "Natural slate"], ["slate_fibre_cement", "Fibre cement slate"]]), yes("access", "Roof access (tower / chimney scaffold)", true)],
    build(ctx, v) { const c = n(v, "count"), S = "Roof tiling"; ctx.material(S, s(v, "type"), c, `${c}`); ctx.material(S, "slate_nails", 1, "fixings"); ctx.labour(S, "roof_tile_replace", c, `${c}`); if (b(v, "access")) ctx.material("Scaffolding", "chimney_scaffold", 1, "roof access"); } },
  { id: "reroof", label: "Strip & re-tile a roof area", group: "Roof", keywords: "re roof retile new roof strip tiles membrane battens", outdoor: true,
    description: "Strip the covering, new membrane and battens, re-tile with new or matching tiles.",
    fields: [m2("area", "Roof area", 40, 2000, "One slope only? Enter just that slope's area"), pick("type", "Covering", [["CONCRETE", "Concrete interlocking tiles"], ["SLATE", "Natural slate"], ["PLAIN", "Clay plain tiles"]]),
      pick("battens", "Felt & battens", [["RENEW", "New membrane & battens"], ["KEEP", "Keep the existing felt & battens – tiles only"]]),
      pick("ridgeWork", "Ridge", [["RENEW", "New ridge tiles"], ["REBED", "Re-bed the existing ridge"], ["KEEP", "Leave the ridge"]]), m("ridge", "Ridge length", 6, 50),
      { ...pick("insulation", "Insulation at the rafters", [["NONE", "None"], ["BETWEEN", "100 mm PIR between the rafters"], ["OVER", "Warm roof: 120 mm PIR over the rafters + counter-battens"]]), when: [{ key: "battens", is: "RENEW" }] },
      m("rafters", "Rafters to sister / replace", 0, 200, "Total length, e.g. 3 rafters × 4 m = 12 m"), cnt("skips", "Skips", 2, 10)],
    build(ctx, v) {
      const a = qty2(n(v, "area")), t = s(v, "type"), S = "Roof tiling", keep = s(v, "battens") === "KEEP", rw = s(v, "ridgeWork") || "RENEW", ins = keep ? "NONE" : s(v, "insulation") || "NONE";
      const [key, per, lab] = t === "SLATE" ? ["slate_natural", 20, "roof_tiling_slate"] : t === "PLAIN" ? ["tile_clay_plain", 60, "roof_tiling_clay"] : ["tile_concrete", 10, "roof_tiling_concrete"];
      ctx.labour("Roof strip-out", "roof_strip", a, `${fmt(a)} m²`);
      ctx.material(S, key, ceil(a * per * 1.05), `${fmt(a)} m² × ${per} a m² + 5% breakages`);
      if (!keep) { ctx.material(S, "breather_membrane", ceil(a * 1.15), `${fmt(a)} m² + laps`); ctx.material(S, "batten_25x50", ceil(a * (t === "PLAIN" ? 10 : t === "SLATE" ? 5 : 3.2)), `${fmt(a)} m² × batten gauge`); }
      ctx.material(S, "slate_nails", ceil(a), `${fmt(a)} m²`); const r = n(v, "ridge");
      if (r && rw === "RENEW") ctx.material(S, "ridge_tile", ceil(r / 0.45), `${fmt(r)} m ÷ 0.45 m`);
      if (r && rw === "REBED") ctx.labour(S, "ridge_rebed", r, `${fmt(r)} m – existing ridge re-bedded`);
      const raft = n(v, "rafters");
      if (raft) { ctx.material(S, "timber_47x150", qty2(raft * 1.1), `${fmt(raft)} m + 10%`, "Rafter repairs – C24 47 × 150"); ctx.labour(S, "rafter_repair", raft, `${fmt(raft)} m`); }
      if (ins === "BETWEEN") { ctx.material(S, "pir_100", ceil(a * 1.05 / 2.88), `${fmt(a)} m² + 5% ÷ 2.88 m²`, "PIR 100 mm – between the rafters"); ctx.labour(S, "insulation_fit", a, `${fmt(a)} m² between rafters`); }
      if (ins === "OVER") {
        ctx.material(S, "pir_120", ceil(a * 1.05 / 2.88), `${fmt(a)} m² + 5% ÷ 2.88 m²`, "PIR 120 mm – over the rafters (warm roof)"); ctx.material(S, "insulation_fixings", ceil(a / 30), `${fmt(a)} m² ÷ 30 m² a box`);
        ctx.material(S, "batten_25x50", ceil(a * 2.2), `${fmt(a)} m² × 2.2 m counter-battens`, "Counter-battens 25 × 50 over the insulation"); ctx.labour(S, "insulation_fit", a, `${fmt(a)} m² over rafters`);
      }
      if (keep) ctx.labour(S, lab, qty2(a * 0.8), `${fmt(a)} m² × 80% – tiles only, the existing felt & battens kept`, `${ctx.rates.labour[lab].name.replace(/^Felt, batten & /, "")} – onto the existing battens`);
      else ctx.labour(S, lab, a, `${fmt(a)} m²`);
      if (keep) ctx.assume("Tiles only: the existing felt and battens are re-used as they are; if they are found rotten or torn, renewing them is an extra.");
      skipLine(ctx, "Waste", n(v, "skips"));
    } },
  { id: "flat_roof", label: "Re-cover a flat roof", group: "Roof", keywords: "flat roof felt epdm rubber grp fibreglass garage roof leak", outdoor: true,
    description: "Strip the old covering, new deck if needed, felt / EPDM / GRP with trims.",
    fields: [m2("area", "Roof area", 15), pick("system", "Covering", [["felt", "Torch-on felt (3 layer)"], ["epdm", "EPDM rubber"], ["grp", "GRP fibreglass"]]), yes("strip", "Strip the old covering"), yes("deck", "New OSB deck", false)],
    build(ctx, v) {
      const a = qty2(n(v, "area")), sys = s(v, "system"), S = "Flat roof covering";
      if (b(v, "strip")) { ctx.labour("Roof strip-out", "roof_strip", a, `${fmt(a)} m²`); }
      if (b(v, "deck")) { ctx.material(S, "osb_18", ceil(a * 1.1 / SHEET), `${fmt(a)} m² × 1.1 ÷ ${SHEET}`); ctx.labour(S, "ply_overlay", a, `${fmt(a)} m² deck`); }
      ctx.material(S, `${sys}_system`, ceil(a), `${fmt(a)} m²`); ctx.labour(S, `${sys}_roof`, a, `${fmt(a)} m²`);
    } },
  { id: "gutters", label: "Replace gutters & downpipes", group: "Roof", keywords: "gutter guttering downpipe rainwater leaking gutter", outdoor: true,
    description: "New uPVC guttering, brackets, joints, outlets and downpipes.",
    fields: [m("length", "Gutter length", 10, 100), cnt("downpipes", "Downpipes", 1, 10), m("height", "Downpipe height", 5, 15), pick("profile", "Profile", [["gutter_halfround", "Half round"], ["gutter_square", "Square"], ["gutter_deepflow", "Deep flow"], ["gutter_ogee", "Ogee"]])],
    build(ctx, v) {
      const L = qty2(n(v, "length")), d = n(v, "downpipes"), S = "Fascias, gutters & downpipes";
      ctx.material(S, s(v, "profile"), ceil(L / 4), `${fmt(L)} m ÷ 4 m`); ctx.material(S, "gutter_bracket", ceil(L / 0.8) + 1, `every 800 mm`); ctx.material(S, "gutter_union", Math.max(0, ceil(L / 4) - 1), "joints");
      ctx.material(S, "gutter_stop_end", 2, "2 ends"); if (d) { ctx.material(S, "gutter_outlet", d, `${d}`); ctx.material(S, "downpipe_round", ceil(d * n(v, "height") / 2.5), `${d} × ${fmt(n(v, "height"))} m ÷ 2.5 m`); }
      ctx.labour(S, "gutter_fit", L, `${fmt(L)} m`);
    } },
  { id: "fascia_soffit", label: "Replace fascias & soffits", group: "Roof", keywords: "fascia soffit roofline upvc boards", outdoor: true,
    description: "New uPVC fascia and soffit boards with joints and corners.",
    fields: [m("length", "Length", 10, 100), pick("fascia", "Fascia", [["fascia_150", "150 mm"], ["fascia_200", "200 mm"], ["fascia_225", "225 mm"]], "fascia_200"), pick("soffit", "Soffit", [["soffit_150", "150 mm"], ["soffit_200", "200 mm"], ["soffit_300", "300 mm"], ["NONE", "None"]])],
    build(ctx, v) { const L = qty2(n(v, "length")), S = "Fascias, gutters & downpipes", len = ceil(L * 1.05 / 5); ctx.material(S, s(v, "fascia"), len, `${fmt(L)} m ÷ 5 m`); if (v.soffit !== "NONE") ctx.material(S, s(v, "soffit"), len, `${fmt(L)} m ÷ 5 m`); ctx.material(S, "fascia_joint", len, "joints"); ctx.labour(S, "fascia_soffit_fit", L, `${fmt(L)} m`); } },
  { id: "chimney_repair", label: "Repoint & re-flash a chimney", group: "Roof", keywords: "chimney repoint flaunching lead flashing leak chimney stack re-lead", outdoor: true,
    description: "Repoint the stack, renew the flaunching, and re-lead it: front apron, soakers & step flashings both sides, code 5 back gutter. Chimney scaffold.",
    fields: [cnt("count", "Chimneys", 1, 4), yes("repoint", "Repoint & re-flaunch"), yes("flash", "Re-lead the chimney"), yes("scaffold", "Chimney scaffold")],
    build(ctx, v) { const c = n(v, "count"), S = "Leadwork"; if (b(v, "repoint")) { mortar(ctx, S, c * 2, `${c} stack`); ctx.labour(S, "chimney_repoint", c, `${c}`); } if (b(v, "flash")) leadwork(ctx, S, { label: "chimney", chimneys: c }); if (b(v, "scaffold")) ctx.material("Scaffolding", "chimney_scaffold", c, `${c}`); } },
  { id: "lead_flashing", label: "Renew lead cover flashing", group: "Leadwork", keywords: "lead flashing abutment leak lead cover flashing flat roof upstand wall", outdoor: true,
    description: "Cut a chase, dress new code 4 cover flashing over the upstand or abutment, wedge and point in. For flat roofs, lean-tos and porches against a wall.",
    fields: [m("length", "Length", 4, 50)],
    build(ctx, v) { leadwork(ctx, "Leadwork", { label: "abutment", cover: qty2(n(v, "length")) }); } },
  { id: "lead_step_flashing", label: "Lead step & cover flashing (pitched roof to wall)", group: "Leadwork", keywords: "step flashing soakers stepped lead sloping roof side wall abutment cheek", outdoor: true,
    description: "Where a pitched roof meets a wall up the slope: code 4 soakers under each tile course, stepped cover flashing cut into the bed joints.",
    fields: [m("length", "Length up the slope", 3, 40), yes("strip", "Strip & refix tiles along it", true)],
    build(ctx, v) { const L = qty2(n(v, "length")); if (b(v, "strip")) ctx.labour("Leadwork", "roof_tile_replace", ceil(L * 4), `≈ 4 tiles a metre lifted & refixed`); leadwork(ctx, "Leadwork", { label: "side abutment", steps: L }); } },
  { id: "lead_apron", label: "Lead apron (under a window / door, top of a roof)", group: "Leadwork", keywords: "apron flashing under window sill door threshold front apron roof to wall lead", outdoor: true,
    description: "Code 4 apron flashing: under a window or door onto a roof, or the bottom edge of a chimney / dormer face.",
    fields: [m("length", "Length", 1.5, 30), cnt("count", "How many", 1, 20)],
    build(ctx, v) { const L = qty2(n(v, "length") * Math.max(1, n(v, "count"))); leadwork(ctx, "Leadwork", { label: "apron", apron: L }); } },
  { id: "lead_window_head", label: "Lead head flashing over a window / door", group: "Leadwork", keywords: "head flashing over window above window tile hung lead window top", outdoor: true,
    description: "Code 4 lead over the head of a window or door in tile-hung or clad walls, dressed over the frame with stop ends.",
    fields: [m("width", "Window width + 300 mm", 1.5, 6), cnt("count", "Windows", 1, 20), yes("sill", "Apron under the window too", false)],
    build(ctx, v) { const c = Math.max(1, n(v, "count")), L = qty2(n(v, "width") * c); leadwork(ctx, "Leadwork", { label: "window", heads: L, apron: b(v, "sill") ? L : 0 }); } },
  { id: "lead_valley", label: "Re-lead a roof valley", group: "Leadwork", keywords: "valley lead valley leak roof valley boards", outdoor: true,
    description: "Strip the tiles each side, new valley boards, code 5 lead valley lined with laps, tiles cut & bedded back.",
    fields: [m("length", "Valley length", 4, 30), cnt("valleys", "Valleys", 1, 6)],
    build(ctx, v) { const L = qty2(n(v, "length") * Math.max(1, n(v, "valleys"))); ctx.labour("Leadwork", "roof_tile_replace", ceil(L * 8), `≈ 8 tiles a metre lifted, cut & rebedded`); ctx.material("Leadwork", "tile_concrete", ceil(L * 2), "≈ 2 cut tiles a metre spoilt", "Matching tiles for cut-ins"); leadwork(ctx, "Leadwork", { label: "roof", valleys: L }); } },
  { id: "lead_back_gutter", label: "Lead back gutter", group: "Leadwork", keywords: "back gutter behind chimney behind dormer lead box gutter", outdoor: true,
    description: "Code 5 back gutter on a timber layboard behind a chimney or upslope of an abutment.",
    fields: [cnt("count", "Back gutters", 1, 6)],
    build(ctx, v) { const c = n(v, "count"); ctx.material("Leadwork", "timber_47x100", qty2(c * 1.5), `${c} × 1.5 m bearers`, "Layboard bearers"); leadwork(ctx, "Leadwork", { label: "back", backGutters: c }); } },
  { id: "lead_dormer_cheek", label: "Lead-clad dormer cheeks", group: "Leadwork", keywords: "dormer cheeks lead clad sides of dormer lead sheet", outdoor: true,
    description: "Code 5 lead sheet on plywood to the dormer cheeks, wood-cored rolls / welts, with step flashing where the cheek meets the roof.",
    fields: [m2("area", "Cheek area (both sides)", 4, 40), m("steps", "Cheek-to-roof length (both sides)", 4, 20)],
    build(ctx, v) { leadwork(ctx, "Leadwork", { label: "dormer", cheeks: qty2(n(v, "area")), steps: qty2(n(v, "steps")) }); } },
  { id: "lead_bay_roof", label: "Lead bay / porch roof", group: "Leadwork", keywords: "bay window roof lead porch canopy lead roof", outdoor: true,
    description: "Strip the old covering, new ply deck, code 5 lead with rolls & drips, cover flashing to the wall.",
    fields: [m2("area", "Roof area", 2.5, 20), m("abutment", "Length against the wall", 2.5, 10)],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.labour("Strip-out", "roof_strip", a, `${fmt(a)} m² old covering`); leadwork(ctx, "Leadwork", { label: "bay", bays: a, cover: qty2(n(v, "abutment")) }); } },
  { id: "render", label: "Render an outside wall", group: "Outside walls", keywords: "render rendering outside wall sand cement monocouche silicone k rend", outdoor: true,
    description: "Render with beads: sand & cement, monocouche, or base coat + mesh + silicone thin coat.",
    fields: [m2("area", "Wall area", 30), pick("system", "Render", [["SC", "Sand & cement (painted)"], ["MONO", "Monocouche through-colour"], ["SILICONE", "Silicone thin coat on base & mesh"]]), yes("hackOff", "Hack off old render first", false), m("beads", "Beads (corners & reveals)", 10)],
    build(ctx, v) {
      const a = qty2(n(v, "area")), S = "Cladding & render", sys = s(v, "system");
      if (b(v, "hackOff")) { ctx.labour("Strip-out", "render_hack_off", a, `${fmt(a)} m²`); spoil(ctx, "Strip-out", a * 0.025, "old render"); }
      if (sys === "SC") { ctx.material(S, "render_sc_mix", ceil(a), `${fmt(a)} m²`); ctx.labour(S, "render_sand_cement", a, `${fmt(a)} m²`); }
      else if (sys === "MONO") { ctx.material(S, "render_mono_mix", ceil(a), `${fmt(a)} m²`); ctx.labour(S, "render_mono", a, `${fmt(a)} m²`); }
      else { for (const k of ["render_basecoat", "render_mesh", "render_primer", "render_silicone"]) ctx.material(S, k, ceil(a), `${fmt(a)} m²`); ctx.labour(S, "render_thincoat", a, `${fmt(a)} m²`); }
      const bd = n(v, "beads"); if (bd) ctx.material(S, "render_bead", ceil(bd / 2.5), `${fmt(bd)} m ÷ 2.5 m`);
      ctx.material(S, "render_sundries", 1, "masking & sheeting");
    } },
  { id: "repoint", label: "Repoint brickwork", group: "Outside walls", keywords: "repoint pointing brickwork mortar joints", outdoor: true,
    description: "Rake out and repoint brickwork.",
    fields: [m2("area", "Wall area", 10)],
    build(ctx, v) { const a = qty2(n(v, "area")); mortar(ctx, "Masonry", a / 8, `${fmt(a)} m² ÷ 8`); ctx.labour("Masonry", "repointing", a, `${fmt(a)} m²`); } },
  { id: "lintel", label: "Replace a failed lintel", group: "Outside walls", keywords: "lintel cracked lintel window lintel replace",
    description: "Prop, cut out, new lintel, make good brickwork.",
    fields: [cnt("count", "Lintels", 1, 10), pick("type", "Lintel", [["lintel_external_l10", "Single leaf L10"], ["lintel_solid_l9", "Solid wall L9"]])],
    build(ctx, v) { const c = n(v, "count"), S = "Masonry"; ctx.material(S, s(v, "type"), c, `${c}`); ctx.material(S, "props_hire", 1, "1 week"); mortar(ctx, S, c, `${c}`); ctx.labour(S, "lintel_replace", c, `${c}`); } },
  { id: "crack_stitch", label: "Stitch cracks in brickwork", group: "Outside walls", keywords: "crack stitching helical bars cracked wall", outdoor: true,
    description: "Helical bar crack stitching and repointing.",
    fields: [m("length", "Crack length", 3, 50)],
    build(ctx, v) { const L = qty2(n(v, "length")); ctx.material("Masonry", "helical_bar", ceil(L / 0.45), `bars every 450 mm along ${fmt(L)} m`); ctx.labour("Masonry", "crack_stitch", L, `${fmt(L)} m`); } },
  { id: "damp_dpc", label: "Damp-proof course (injected)", group: "Outside walls", keywords: "damp rising damp dpc injection",
    description: "Drill and inject DPC cream; replaster damp areas if needed.",
    fields: [m("length", "Wall length", 8, 100), m2("replaster", "Replaster to 1 m (salt-resistant)", 0)],
    build(ctx, v) { const L = qty2(n(v, "length")); ctx.material("Damp proofing", "dpc_cream", ceil(L / 6), `${fmt(L)} m ÷ 6 m a tube`); ctx.labour("Damp proofing", "dpc_injection", L, `${fmt(L)} m`); const r = n(v, "replaster"); if (r) ctx.labour("Damp proofing", "damp_hack_replaster", qty2(r), `${fmt(r)} m²`); } },
  { id: "air_brick", label: "Fit air bricks", group: "Outside walls", keywords: "air brick vent sub floor ventilation",
    description: "New or replacement air bricks with cavity sleeves.",
    fields: [cnt("count", "Air bricks", 2, 20)],
    build(ctx, v) { const c = n(v, "count"); ctx.material("Masonry", "air_brick", c, `${c}`); ctx.labour("Masonry", "air_brick_fit", c, `${c}`); } },

  // ======== Fireplaces & chimneys
  { id: "chimney_breast", label: "Remove a chimney breast", group: "Fireplaces & chimneys", keywords: "chimney breast removal remove fireplace knock out chimney gallows brackets steel beam column pier padstone partition loft", dusty: true, structural: true,
    description: "Take out a chimney breast and hold up what stays above to the engineer's design: steel on padstones, gallows brackets, a steel on a column or brick piers where one side is only a partition, two steels, or steels in the loft carrying the stack. Made good.",
    fields: [cnt("count", "Breasts", 1, 4), pick("support", "Support above", [["STEEL", "Steel beam on padstones (both walls)"], ...chimneySupportOptions.filter(([k]) => k !== "STEEL").map(([k, l]): [string, string] => [k, k === "NONE" ? "Removed full height (no support needed)" : l])]),
      { ...m("length", "Steel length", 1.6, 6, "From the engineer's drawing"), when: [{ key: "support", in: ["STEEL", "STEEL_COLUMN", "STEEL_TWO_COLUMNS", "STEEL_PIERS", "TWO_STEELS"] }] },
      { ...pick("size", "Steel size", [["AUTO", "Sized from the span (until the engineer's calcs)"], ...Object.entries(beamSizes).map(([k, bm]): [string, string] => [k, bm.label])], "AUTO"), when: [{ key: "support", in: ["STEEL", "STEEL_COLUMN", "STEEL_TWO_COLUMNS", "STEEL_PIERS", "TWO_STEELS", "LOFT_STEEL"] }] },
      ...chimneySupportFields("", "support", "").map(f => ({ ...f, key: f.key.charAt(0).toLowerCase() + f.key.slice(1), group: undefined })),
      { ...yes("hearth", "Fill in the floor where the hearth was", false, "Concrete infill on the ground floor; trimmed joists and boards upstairs") },
      cnt("skips", "Skips", 1, 5)],
    build(ctx, v) {
      const c = n(v, "count"), S = "Chimney breast removal", sup = s(v, "support");
      ctx.labour(S, "chimney_breast_remove", c, `${c}`); spoil(ctx, S, c * 2.5, "brick & rubble");
      // Steel on padstones defaults to a 152 × 152 UC, as this job always has, unless a size is picked.
      if (sup !== "NONE") chimneySupport(ctx, S, { count: c, method: sup, length: n(v, "length") || 1.6, size: sup === "STEEL" && (!s(v, "size") || s(v, "size") === "AUTO") ? "152x152" : s(v, "size"), floor: s(v, "floor"), length2: n(v, "length2"), column: s(v, "column"), storeyH: n(v, "storeyH"), loftSpan: n(v, "loftSpan"), floors: n(v, "floors") });
      if (b(v, "hearth")) chimneyFloorMakeGood(ctx, S, c, s(v, "floor") || "GROUND");
      boardAndSkim(ctx, "Making good", c * 3.5, "where the breast was", { fixing: "dab" });
      skipLine(ctx, "Waste", n(v, "skips"));
      if (sup !== "NONE") ctx.warn("Chimney breast removal: the chimney above needs the engineer's support design, Building Control and usually a party wall notice.");
      else ctx.warn("Chimney breast removed full height: the stack comes down too – add “Take down a chimney stack” for the roof work.");
    } },
  { id: "fireplace_open", label: "Open up a fireplace", group: "Fireplaces & chimneys", keywords: "open fireplace log burner opening",
    description: "Break out, new lintel, render inside and make good.",
    fields: [cnt("count", "Fireplaces", 1, 4)],
    build(ctx, v) { ctx.labour("Masonry", "fireplace_open", n(v, "count"), `${n(v, "count")}`); ctx.material("Masonry", "lintel", qty2(n(v, "count") * 1.2), `${n(v, "count")} × 1.2 m`); } },
  { id: "fireplace_close", label: "Block up a fireplace", group: "Fireplaces & chimneys", keywords: "close fireplace block up fireplace vent",
    description: "Blockwork or board, vent fitted, made good.",
    fields: [cnt("count", "Fireplaces", 1, 6)],
    build(ctx, v) { const c = n(v, "count"); ctx.material("Masonry", "dense_block", c * 8, `${c} × 8`); ctx.material("Masonry", "air_brick", c, `${c} vent`); ctx.labour("Masonry", "fireplace_close", c, `${c}`); } },

  // ======== Garden & outside
  { id: "fence", label: "New fence", group: "Garden & outside", keywords: "fence fencing panels close board garden boundary", outdoor: true,
    description: "Fence panels or close-board on concrete posts with gravel boards; old fence removed if wanted.",
    fields: [m("length", "Length", 10, 200), pick("type", "Fence", [["panel", "Panels"], ["closeboard", "Close-board"]]), pick("height", "Height", [["12", "1.2 m"], ["15", "1.5 m"], ["18", "1.8 m"]], "18"), yes("remove", "Take down the old fence", true), yes("stain", "Stain it", false)],
    build(ctx, v) {
      const L = qty2(n(v, "length")), S = "Garden", h = s(v, "height"), base = v.type === "closeboard" ? "fence_closeboard_kit" : "fence_panel_kit";
      if (b(v, "remove")) ctx.labour(S, "fence_remove", L, `${fmt(L)} m`);
      ctx.material(S, h === "18" ? base : `${base}_${h}`, L, `${fmt(L)} m`); ctx.labour(S, v.type === "closeboard" ? "fence_closeboard" : "fence_panel", L, `${fmt(L)} m`);
      if (b(v, "stain")) { ctx.material(S, "fence_stain_tin", ceil(L / 25), `${fmt(L)} m ÷ 25`); ctx.labour(S, "fence_stain", L, `${fmt(L)} m`); }
    } },
  { id: "patio", label: "Lay a patio", group: "Garden & outside", keywords: "patio paving slabs porcelain sandstone garden", outdoor: true,
    description: "Dig out, MOT sub-base, paving on a full mortar bed, primed and jointed.",
    fields: [m2("area", "Area", 20), pick("paving", "Paving", [["paving_porcelain", "Outdoor porcelain 20 mm"], ["paving_sandstone", "Indian sandstone"], ["paving_concrete", "Concrete slabs"]]), yes("dig", "Dig out & sub-base", true), cnt("skips", "Skips", 1, 10)],
    build(ctx, v) {
      const a = qty2(n(v, "area")), S = "Garden";
      if (b(v, "dig")) { ctx.labour("Groundworks", "excavate_reduce", a, `${fmt(a)} m² to 200 mm`); ctx.material("Groundworks", "hardcore_mot", qty2(a * 0.1 * 2), `${fmt(a)} m² × 100 mm × 2 t/m³`); ctx.labour("Groundworks", "sub_base_lay", a, `${fmt(a)} m²`); }
      ctx.material(S, s(v, "paving"), ceil(a * 1.05), `${fmt(a)} m² + 5% cuts`); mortar(ctx, S, a / 2, `${fmt(a)} m² ÷ 2`); if (v.paving !== "paving_concrete") ctx.material(S, "paving_primer", ceil(a), `${fmt(a)} m²`);
      ctx.material(S, "patio_jointing", ceil(a / 10), `${fmt(a)} m² ÷ 10`); ctx.labour(S, "patio_lay", a, `${fmt(a)} m²`); skipLine(ctx, "Waste", n(v, "skips"));
    } },
  { id: "turf", label: "Lay a lawn (turf or artificial)", group: "Garden & outside", keywords: "turf lawn grass artificial grass", outdoor: true,
    description: "Prepare, level and lay natural turf or artificial grass.",
    fields: [m2("area", "Area", 30), pick("type", "Lawn", [["turf_roll", "Natural turf"], ["artificial_turf_30", "Artificial 30 mm"], ["artificial_turf_40", "Artificial 40 mm premium"]])],
    build(ctx, v) {
      const a = qty2(n(v, "area")), S = "Garden", art = v.type !== "turf_roll";
      ctx.material(S, s(v, "type"), ceil(a * 1.08), `${fmt(a)} m² + joins`);
      if (art) { ctx.material(S, "weed_membrane", ceil(a), `${fmt(a)} m²`); ctx.material(S, "hardcore_mot", qty2(a * 0.05 * 2), `${fmt(a)} m² × 50 mm`); ctx.material(S, "turf_pins", ceil(a / 25), `${fmt(a)} m²`); ctx.labour(S, "artificial_turf_lay", a, `${fmt(a)} m²`); }
      else { ctx.material(S, "topsoil", ceil(a * 0.05 / 0.75), `${fmt(a)} m² × 50 mm ÷ 0.75 m³`); ctx.labour(S, "turf_lay", a, `${fmt(a)} m²`); }
    } },
  { id: "decking", label: "Build decking", group: "Garden & outside", keywords: "decking deck composite garden", outdoor: true,
    description: "Frame on posts and bearers, deck boards, fascia and an optional balustrade.",
    fields: [m2("area", "Area", 15), pick("boards", "Boards", [["deck_board_softwood", "Treated softwood"], ["deck_board_composite", "Composite"]]), m("rail", "Balustrade", 0, 50)],
    build(ctx, v) {
      const a = qty2(n(v, "area")), S = "Garden";
      ctx.material(S, "deck_frame_timber", ceil(a), `${fmt(a)} m²`); ctx.material(S, "weed_membrane", ceil(a), `${fmt(a)} m²`); ctx.material(S, s(v, "boards"), ceil(a * 1.05), `${fmt(a)} m² + 5%`); ctx.material(S, "deck_fixings", ceil(a), `${fmt(a)} m²`);
      ctx.labour(S, "deck_frame", a, `${fmt(a)} m²`); ctx.labour(S, "deck_board_fix", a, `${fmt(a)} m²`);
      const r = n(v, "rail"); if (r) { ctx.material(S, "deck_rail", qty2(r), `${fmt(r)} m`); ctx.labour(S, "deck_balustrade", qty2(r), `${fmt(r)} m`); }
    } },
  { id: "garden_clear", label: "Clear a garden", group: "Garden & outside", keywords: "garden clearance overgrown rubbish clear", outdoor: true,
    description: "Clear vegetation and rubbish, bag and remove.",
    fields: [m2("area", "Area", 30), cnt("loads", "Van loads away", 1, 10)],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.labour("Garden", "garden_clearance", a, `${fmt(a)} m²`); ctx.labour("Waste", "rubbish_removal", n(v, "loads"), `${n(v, "loads")}`); } },
  { id: "jet_wash", label: "Jet wash a patio or drive", group: "Garden & outside", keywords: "jet wash pressure wash patio drive clean", outdoor: true,
    description: "Jet wash patio, drive or paths.",
    fields: [m2("area", "Area", 30)],
    build(ctx, v) { ctx.labour("Cleaning", "jet_wash", qty2(n(v, "area")), `${fmt(n(v, "area"))} m²`); } },
  { id: "gutter_clean", label: "Clear gutters", group: "Garden & outside", keywords: "gutter clean clear blocked downpipe", outdoor: true,
    description: "Clear gutters and flush the downpipes.",
    fields: [m("length", "Gutter length", 20, 100)],
    build(ctx, v) { ctx.labour("Cleaning", "gutter_clean", qty2(n(v, "length")), `${fmt(n(v, "length"))} m`); } },
  { id: "drain_run", label: "Lay a drain run", group: "Garden & outside", keywords: "drain drainage pipe new drain inspection chamber", outdoor: true,
    description: "Dig, lay and connect a drain run with chambers, backfill.",
    fields: [m("length", "Length", 5, 100)],
    build(ctx, v) { ctx.labour("Groundworks", "drainage", qty2(n(v, "length")), `${fmt(n(v, "length"))} m`); } },
  { id: "concrete_break", label: "Break out concrete", group: "Garden & outside", keywords: "break out concrete patio remove slab", outdoor: true,
    description: "Break out concrete or an old patio and load it away.",
    fields: [m2("area", "Area", 10), m("depth", "Thickness (mm)", 100, 300), cnt("skips", "Skips", 1, 10)],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.labour("Groundworks", "break_out_concrete", a, `${fmt(a)} m²`); spoil(ctx, "Groundworks", a * n(v, "depth") / 1000 * 1.3, "concrete"); skipLine(ctx, "Waste", n(v, "skips")); } },

  // ======== Strip-out, waste & site
  { id: "strip_room", label: "Strip out a room", group: "Strip-out", keywords: "strip out gut room clear back to brick", dusty: true,
    description: "Strip a room back: fittings, coverings and finishes bagged and to the skip.",
    fields: [m2("area", "Floor area", 12), cnt("skips", "Skips", 1, 5)],
    build(ctx, v) { stripOut(ctx, "Strip-out", n(v, "area"), "room"); skipLine(ctx, "Waste", n(v, "skips")); } },
  { id: "asbestos_small", label: "Remove non-licensed asbestos", group: "Strip-out", keywords: "asbestos artex floor tiles cement sheet removal",
    description: "Remove non-licensed asbestos (artex, floor tiles, cement sheet) under controls, licensed disposal.",
    fields: [m2("area", "Area", 10), yes("survey", "Survey / sample first", true)],
    build(ctx, v) { const a = qty2(n(v, "area")); if (b(v, "survey")) ctx.material("Fees & approvals", "asbestos_survey", 1, "survey"); ctx.labour("Strip-out", "asbestos_nonlicensed", a, `${fmt(a)} m²`); ctx.material("Waste", "asbestos_disposal", 1, "licensed carrier"); } },
  { id: "skip", label: "Extra skip", group: "Waste & site", keywords: "skip extra skip waste rubbish", outdoor: true,
    description: "An extra 8-yard skip; council licence if it goes on the road.",
    fields: [cnt("count", "Skips", 1, 20), yes("road", "On the road (council licence)", false)],
    build(ctx, v) { const c = n(v, "count"); skipLine(ctx, "Waste", c); if (b(v, "road")) ctx.material("Waste", "skip_permit", c, `${c}`); } },
  { id: "rubbish_removal", label: "Rubbish removal (man & van)", group: "Waste & site", keywords: "rubbish removal waste clearance van load tip", outdoor: true,
    description: "Load and take away rubbish by van.",
    fields: [cnt("loads", "Van loads", 1, 20)],
    build(ctx, v) { ctx.labour("Waste", "rubbish_removal", n(v, "loads"), `${n(v, "loads")}`); } },
  { id: "scaffold", label: "Scaffold", group: "Waste & site", keywords: "scaffold scaffolding access tower", outdoor: true,
    description: "Scaffold to one elevation: erect, hire and dismantle.",
    fields: [m("length", "Elevation length", 8, 60), m("height", "Height", 6, 20), cnt("weeks", "Weeks", 2, 52)],
    build(ctx, v) { const a = qty2(n(v, "length") * n(v, "height")); ctx.material("Scaffolding", "scaffold_area", a, `${fmt(n(v, "length"))} m × ${fmt(n(v, "height"))} m (first 3 months)`); const w = n(v, "weeks") - 13; if (w > 0) ctx.material("Scaffolding", "scaffold_area_hire", w, `${w} weeks after 3 months`); } },
  { id: "clean", label: "Builders' clean", group: "Waste & site", keywords: "clean builders clean end of job",
    description: "Builders' clean of the rooms worked in.",
    fields: [cnt("rooms", "Rooms", 1, 30)],
    build(ctx, v) { ctx.material("Snagging & handover", "final_clean_room", n(v, "rooms"), `${n(v, "rooms")}`); } },
  { id: "day_work", label: "Tradesman by the day", group: "Waste & site", keywords: "day work day rate labourer tradesman hourly days",
    description: "A trade for a number of days, at their day rate – for work that can't be measured.",
    fields: [pick("trade", "Trade", tradeOptions), cnt("people", "People", 1, 10), m("days", "Days", 1, 100), { key: "what", label: "What for", type: "text", default: "" }],
    build(ctx, v) { const t = s(v, "trade").toLowerCase(), q = qty2(n(v, "people") * n(v, "days")); const what = s(v, "what"); ctx.labour("Day work", `day_${t}`, q, `${n(v, "people")} × ${fmt(n(v, "days"))} days${what ? ` – ${what}` : ""}`, what ? `${ctx.rates.labour[`day_${t}`]?.name ?? "Day work"} – ${what}` : undefined); } },
  // ======== More jobs: energy & renewables
  { id: "ev_charger", label: "Fit an EV charger", group: "Energy & renewables", keywords: "ev charger car charging point electric car 7kw zappi ohme pod point", outdoor: true,
    description: "7 kW smart charger on the wall, supply from the board with RCBO, earthing, DNO notification and certificate. Extra cable beyond 10 m priced per metre.",
    fields: [m("cable", "Cable run from the board", 10, 60), yes("charger", "We supply the charger", true), yes("trench", "Cable in a trench across the garden / drive", false), m("trenchLength", "Trench length", 0, 60)],
    build(ctx, v) { const S = "Solar & EV", c = n(v, "cable"); if (b(v, "charger")) ctx.material(S, "ev_charger", 1, "1"); ctx.material(S, "rcbo", 1, "dedicated circuit"); ctx.material(S, "ev_cable", qty2(c), `${fmt(c)} m`); ctx.labour(S, "ev_charger_fit", 1, "fit, test & notify DNO"); if (c > 10) ctx.labour(S, "ev_cable_run", qty2(c - 10), `${fmt(c - 10)} m over the first 10 m`); const t = n(v, "trenchLength"); if (b(v, "trench") && t) { ctx.material(S, "duct_sleeve", qty2(t), `${fmt(t)} m duct`); ctx.labour("Groundworks", "swa_trench", qty2(t), `${fmt(t)} m`); } } },
  { id: "solar_pv", label: "Solar panels (PV)", group: "Energy & renewables", keywords: "solar pv panels photovoltaic inverter roof solar", outdoor: true,
    description: "Panels on roof hooks & rails, hybrid inverter, AC connection, generation meter, MCS certificate and DNO notification. Scaffold priced separately.",
    fields: [cnt("panels", "Panels (≈ 430 W each)", 10, 40), yes("birdMesh", "Bird mesh round the array", true), pick("battery", "Battery", [["NONE", "No battery"], ["battery_5", "5 kWh"], ["battery_10", "10 kWh"], ["battery_13", "13.5 kWh"]], "NONE"), yes("scaffold", "Scaffold for the roof", true)],
    build(ctx, v) { const S = "Solar & EV", p = n(v, "panels"); ctx.material(S, "solar_panel", p, `${p}`); ctx.material(S, "solar_mounting", p, `${p} sets of hooks & rails`); ctx.material(S, "inverter_hybrid", 1, "1"); ctx.labour(S, "solar_install", p, `${p} panels`); ctx.labour(S, "solar_commission", 1, "inverter, AC side, MCS & DNO"); if (b(v, "birdMesh")) ctx.material(S, "bird_mesh", qty2(Math.sqrt(p) * 2 * 2.2), "round the array"); if (v.battery !== "NONE") { ctx.material(S, s(v, "battery"), 1, "1"); ctx.labour(S, "battery_fit", 1, "1"); } if (b(v, "scaffold")) ctx.material("Scaffolding", "scaffold_area", qty2(Math.max(30, p * 4)), "access to the roof (allowance)"); } },
  { id: "battery", label: "Home battery", group: "Energy & renewables", keywords: "battery storage home battery powerwall solar battery",
    description: "Home battery with hybrid inverter if there's no solar inverter yet, commissioned.",
    fields: [pick("battery", "Battery", [["battery_5", "5 kWh"], ["battery_10", "10 kWh"], ["battery_13", "13.5 kWh"]], "battery_10"), yes("inverter", "Needs a hybrid inverter", false)],
    build(ctx, v) { const S = "Solar & EV"; ctx.material(S, s(v, "battery"), 1, "1"); if (b(v, "inverter")) ctx.material(S, "inverter_hybrid", 1, "1"); ctx.labour(S, "battery_fit", 1, "1"); ctx.labour(S, "elec_certificate", 1, "certificate"); } },
  { id: "heat_pump", label: "Air source heat pump", group: "Energy & renewables", keywords: "heat pump air source ashp mcs boiler upgrade scheme", outdoor: true,
    description: "Heat pump on a base, cylinder, primary pipework, controls, electrics and MCS commissioning; radiators upsized where needed.",
    fields: [pick("size", "Heat pump", [["heat_pump_5kw", "5 kW (flat / small house)"], ["heat_pump_8kw", "8 kW (3-bed)"], ["heat_pump_11kw", "11 kW (4-bed)"], ["heat_pump_14kw", "14 kW (large)"]], "heat_pump_8kw"), yes("cylinder", "Heat-pump cylinder", true), cnt("rads", "Radiators to upsize", 4, 20)],
    build(ctx, v) { const S = "Plumbing & heating second fix", r = n(v, "rads"); ctx.material(S, s(v, "size"), 1, "1"); ctx.material(S, "heat_pump_kit", 1, "base, pipework & controls"); if (b(v, "cylinder")) ctx.material(S, "cylinder_heatpump", 1, "1"); ctx.labour(S, "heat_pump_fit", 1, "1"); ctx.labour(S, "heat_pump_electrics", 1, "1"); if (r) { ctx.material(S, "radiator_heatpump", r, `${r}`); ctx.material(S, "rad_valves", r, `${r} pairs`); ctx.labour(S, "radiator_replace", r, `${r}`); } ctx.material(S, "inhibitor", 1, "1"); } },
  { id: "aircon", label: "Air conditioning", group: "Energy & renewables", keywords: "air conditioning aircon ac split unit cooling heat pump f-gas",
    description: "Wall-mounted split units with outdoor condenser, refrigerant pipe runs, condensate and electrics; F-gas commissioned.",
    fields: [cnt("heads", "Indoor units", 1, 5), m("pipe", "Pipe run per unit", 5, 30), yes("pump", "Condensate pumps", false)],
    build(ctx, v) { const S = "Air conditioning", h = Math.max(1, n(v, "heads")), p = qty2(n(v, "pipe") * h); ctx.material(S, "ac_wall_head", h, `${h}`); ctx.material(S, h === 1 ? "ac_outdoor_single" : h === 2 ? "ac_outdoor_2" : h === 3 ? "ac_outdoor_3" : h === 4 ? "ac_outdoor_4" : "ac_outdoor_5", 1, `multi-split for ${h}`); ctx.material(S, "ac_bracket", 1, "1"); ctx.material(S, "ac_pipe", p, `${h} × ${fmt(n(v, "pipe"))} m`); ctx.material(S, "ac_supply_kit", 1, "supply & isolator"); if (b(v, "pump")) ctx.material(S, "ac_condensate_pump", h, `${h}`); ctx.labour(S, "ac_head_fit", h, `${h}`); ctx.labour(S, "ac_outdoor_fit", 1, "1"); ctx.labour(S, "ac_pipe_run", p, `${fmt(p)} m`); } },
  { id: "garden_power", label: "Power to an outbuilding (SWA)", group: "Electrics", keywords: "armoured cable swa garden office shed power supply sub board outbuilding", outdoor: true,
    description: "Armoured cable in a trench to a sub-board in the outbuilding, RCD protection, tested and certified.",
    fields: [m("length", "Cable / trench length", 15, 80), cnt("sockets", "Double sockets inside", 2, 10), cnt("lights", "Light points inside", 1, 10)],
    build(ctx, v) { const S = "Electrics", L = qty2(n(v, "length")); ctx.material(S, "swa_cable", L, `${fmt(L)} m`); ctx.material(S, "duct_sleeve", L, `${fmt(L)} m`); ctx.material(S, "sub_board", 1, "1"); ctx.labour("Groundworks", "swa_trench", L, `${fmt(L)} m`); ctx.labour(S, "swa_connect", 1, "1"); electricsItems(ctx, S, { sockets: n(v, "sockets"), pendants: n(v, "lights"), switches: n(v, "lights") ? 1 : 0 }, { label: "outbuilding" }); ctx.labour(S, "elec_certificate", 1, "certificate"); } },
  { id: "fire_alarm", label: "Fire alarm & emergency lights (HMO / flats)", group: "Electrics", keywords: "fire alarm ld2 grade d hmo emergency lighting detectors heat",
    description: "Mains interlinked detectors (Grade D1 LD2) and 3-hour emergency lights, tested and certified.",
    fields: [cnt("detectors", "Smoke / heat detectors", 4, 30), cnt("emergency", "Emergency lights", 0, 20)],
    build(ctx, v) { const S = "Electrics", d = n(v, "detectors"), e = n(v, "emergency"); if (d) { ctx.material(S, "smoke_detector_mains", d, `${d}`); ctx.labour(S, "fire_alarm_ld2", d, `${d}`); } if (e) { ctx.material(S, "emergency_light", e, `${e}`); ctx.labour(S, "emergency_light_fit", e, `${e}`); } ctx.labour(S, "elec_certificate", 1, "certificate"); } },
  { id: "ufh_electric", label: "Electric underfloor heating", group: "Plumbing & heating", keywords: "underfloor heating electric mat ufh bathroom kitchen floor warm",
    description: "Insulation boards, heating mat, thermostat, connected and tested – ready for tiles or flooring.",
    fields: [m2("area", "Heated area", 5, 60), yes("insulation", "Insulation boards under", true)],
    build(ctx, v) { const S = "Floors", a = qty2(n(v, "area")); if (b(v, "insulation")) ctx.material(S, "ufh_insulation", ceil(a), `${fmt(a)} m²`); ctx.material(S, "ufh_mat", ceil(a), `${fmt(a)} m²`); ctx.material(S, "ufh_thermostat", 1, "1"); ctx.labour(S, "ufh_fit", a, `${fmt(a)} m²`); ctx.labour(S, "elec_certificate", 1, "certificate"); } },
  { id: "ufh_wet", label: "Wet underfloor heating", group: "Plumbing & heating", keywords: "underfloor heating wet water ufh manifold screed",
    description: "Insulation, UFH pipe, manifold & pump, liquid screed over, commissioned with room thermostats.",
    fields: [m2("area", "Heated area", 25, 200), yes("screed", "Liquid screed over", true)],
    build(ctx, v) { const S = "Floors", a = qty2(n(v, "area")); ctx.material(S, "pir_75", ceil(a * 1.05 / 2.88), `${fmt(a)} m² ÷ 2.88`, "Insulation under UFH – 75 mm PIR"); ctx.material(S, "ufh_wet_kit", ceil(a), `${fmt(a)} m²`); ctx.material(S, "ufh_manifold", 1, "1"); ctx.labour(S, "ufh_wet_fit", a, `${fmt(a)} m²`); ctx.labour(S, "ufh_manifold_fit", 1, "1"); if (b(v, "screed")) { ctx.material(S, "screed_liquid", ceil(a), `${fmt(a)} m²`); ctx.labour(S, "screed_liquid_pour", a, `${fmt(a)} m²`); } } },
  // ======== Plumbing & heating
  { id: "boiler_system", label: "Convert to a combi / fit system boiler & cylinder", group: "Plumbing & heating", keywords: "boiler conversion combi conversion system boiler unvented cylinder tanks loft",
    description: "Remove tanks & old cylinder and fit a combi, or fit a system boiler with an unvented cylinder (G3).",
    fields: [pick("type", "Job", [["COMBI", "Convert to combi (remove tanks)"], ["SYSTEM", "System boiler + unvented cylinder"]]), yes("filter", "Magnetic filter & inhibitor", true)],
    build(ctx, v) { const S = "Plumbing & heating second fix"; if (v.type === "COMBI") { ctx.material(S, "boiler_combi_std", 1, "1"); ctx.labour(S, "boiler_conversion", 1, "1"); } else { ctx.material(S, "boiler_system_std", 1, "1"); ctx.material(S, "cylinder_unvented", 1, "1"); ctx.labour(S, "boiler_system_fit", 1, "1"); } if (b(v, "filter")) { ctx.material(S, "magnetic_filter", 1, "1"); ctx.material(S, "inhibitor", 1, "1"); } } },
  { id: "cylinder", label: "Replace a hot water cylinder", group: "Plumbing & heating", keywords: "cylinder hot water tank unvented megaflo immersion",
    description: "New unvented cylinder with G3 discharge, commissioned and notified.",
    fields: [],
    build(ctx) { const S = "Plumbing & heating second fix"; ctx.material(S, "cylinder_unvented", 1, "1"); ctx.labour(S, "cylinder_unvented_fit", 1, "1"); } },
  { id: "boiler_move", label: "Move a boiler (existing or new)", group: "Plumbing & heating", keywords: "boiler move relocate flue gas loft cupboard utility garage condensate pump new boiler position",
    description: "Move the boiler – the one there now, or a new one fitted in the new place: gas, flow & return and water pipework by the metre, the flue (through the wall, extended, through the roof or with a plume kit), condensate, the electrical supply, the old position made good. Gas Safe.",
    fields: [pick("boiler", "Boiler", [["EXISTING", "Move the existing boiler"], ["boiler_combi_std", "Fit a new combi 30 kW there"], ["boiler_combi_prem", "Fit a new premium combi 35 kW there"], ["boiler_system_std", "Fit a new system boiler there"]]),
      pick("where", "New position", boilerWhereOptions.filter(([k]) => k !== "SAME"), "CUPBOARD"),
      m("distance", "Pipe run to the new position", 3, 25, "Up to 3 m is in the move price; each metre after is extra"),
      { ...m("gas", "Gas pipe run (if different)", 0, 30, "Leave 0 to use the pipe run above"), },
      pick("flue", "Flue", flueOptions), { ...m("flueLength", "Flue length", 2, 12), when: [{ key: "flue", is: "EXTENDED" }] },
      pick("condensate", "Condensate", condensateOptions), { ...m("condensateRun", "Condensate run", 3, 20), when: [{ key: "condensate", in: ["RUN", "PUMP"] }] },
      yes("spur", "Move the electrical supply (fused spur)", true), yes("filter", "Magnetic filter & inhibitor", true), yes("makeGood", "Make good the old position (wall, flue hole, pipes capped)", true)],
    build(ctx, v) {
      const S = "Plumbing & heating second fix", d = n(v, "distance"), gas = n(v, "gas") || d, nb = s(v, "boiler") || "EXISTING";
      ctx.material(S, "heating_pipework", 2, "flow & return"); ctx.material(S, "gas_pipe", qty2(gas), `${fmt(gas)} m`);
      ctx.labour(S, "boiler_move", 1, "1"); if (d > 3) ctx.labour(S, "boiler_move_extra", qty2(d - 3), `${fmt(d - 3)} m over 3 m`);
      if (gas > d) ctx.labour(S, "gas_pipe_run", qty2(gas - d), `${fmt(gas - d)} m more gas pipe`);
      if (nb !== "EXISTING") { ctx.material(S, nb, 1, "1 new boiler"); ctx.labour(S, "boiler_remove_old", 1, "old boiler out"); }
      if (b(v, "filter")) { ctx.material(S, "magnetic_filter", 1, "1"); ctx.material(S, "inhibitor", 1, "1"); }
      const extra = boilerPosition(ctx, S, { where: s(v, "where"), flue: s(v, "flue") || "STANDARD", flueLength: n(v, "flueLength"), condensate: s(v, "condensate") || "NEAR", condensateRun: n(v, "condensateRun"), spur: b(v, "spur") });
      if (b(v, "makeGood")) makeGood(ctx, S, 1.5, "old boiler position");
      const where = boilerWhereOptions.find(([k]) => k === s(v, "where"))?.[1].toLowerCase() ?? "new position";
      ctx.scope(`Boiler: ${nb === "EXISTING" ? "move the existing boiler" : "take out the old boiler and fit a new one"} in the ${where}, ${fmt(d)} m of new gas, heating and water pipework${extra.length ? `, ${extra.join(", ")}` : ""}${b(v, "makeGood") ? "; the old position made good" : ""}. Commissioned and registered (Gas Safe).`, S);
      if (s(v, "where") === "LOFT") ctx.warn("Boiler in the loft: needs a fixed loft ladder, boarded walkway and light for servicing (add the loft ladder job if there isn't one).");
    } },
  { id: "gas_run", label: "New gas supply run (hob / fire)", group: "Plumbing & heating", keywords: "gas pipe hob gas fire cooker gas supply",
    description: "New gas pipe from the meter or existing supply, tested and certified.",
    fields: [m("length", "Length", 6, 40)],
    build(ctx, v) { const L = qty2(n(v, "length")); ctx.material("Plumbing & heating first fix", "gas_pipe", L, `${fmt(L)} m`); ctx.labour("Plumbing & heating first fix", "gas_pipe_run", L, `${fmt(L)} m`); } },
  { id: "thermostat", label: "Smart thermostat / heating controls", group: "Plumbing & heating", keywords: "thermostat smart hive nest tado controls wiring centre",
    description: "Smart thermostat and wiring centre fitted and set up.",
    fields: [],
    build(ctx) { const S = "Plumbing & heating second fix"; ctx.material(S, "smart_thermostat", 1, "1"); ctx.labour(S, "heating_controls_fit", 1, "1"); } },
  { id: "stopcock", label: "Move / renew a stopcock", group: "Plumbing & heating", keywords: "stopcock stop tap main valve water",
    description: "New internal stopcock or moved to a better place.",
    fields: [cnt("count", "Stopcocks", 1, 3)],
    build(ctx, v) { const c = n(v, "count"); ctx.material("Plumbing & heating first fix", "stopcock_22", c, `${c}`); ctx.labour("Plumbing & heating first fix", "stopcock_move", c, `${c}`); } },
  { id: "kitchen_plumbing", label: "Kitchen / utility plumbing", group: "Plumbing & heating", keywords: "kitchen sink plumbing dishwasher washing machine utility plumbing",
    description: "Supplies and wastes for the sink, dishwasher and washing machine.",
    fields: [pick("room", "Room", [["kitchen_plumbing", "Kitchen (sink, dishwasher, washer)"], ["utility_plumbing", "Utility (sink / washer)"]])],
    build(ctx, v) { const S = "Plumbing & heating first fix"; ctx.material(S, "plumbing_sundries", 1, "1"); ctx.material(S, "sink_waste_kit", 1, "1"); ctx.material(S, "washer_valve", 2, "2"); ctx.labour(S, s(v, "room"), 1, "1"); } },
  { id: "cloakroom", label: "Cloakroom WC (new)", group: "Bathrooms", keywords: "downstairs toilet cloakroom wc under stairs macerator",
    description: "New WC and basin: supplies, soil connection (or macerator), tiling splashback, extractor fan.",
    fields: [yes("macerator", "Macerator (no soil nearby)", false), yes("fan", "Extractor fan", true), yes("suite", "We supply the WC & basin", true)],
    build(ctx, v) { const S = "Bathroom"; if (b(v, "suite")) ctx.material(S, "wc_cloakroom", 1, "1"); if (b(v, "macerator")) ctx.material(S, "macerator", 1, "1"); else { ctx.material(S, "soil_110", 1, "1"); ctx.material(S, "pan_connector", 1, "1"); } ctx.material(S, "plumbing_sundries", 1, "1"); ctx.labour(S, "cloakroom_fit", 1, "1"); if (b(v, "fan")) { ctx.material(S, "extractor_fan", 1, "1"); ctx.labour(S, "elec_fan_fit", 1, "1"); } } },
  { id: "shower_fit", label: "Fit a shower (tray, valve, screen)", group: "Bathrooms", keywords: "shower tray enclosure screen mixer valve walk in shower over bath",
    description: "Shower tray or over-bath screen, concealed mixer valve, waste, tanking and tiles round it.",
    fields: [pick("kit", "Shower", [["shower_standard", "Standard"], ["shower_mid", "Mid range"], ["shower_premium", "Premium"]]), m2("tiles", "Tiling round it", 6, 30), pick("tile", "Tiles", tileOptions, "PORCELAIN_300x600")],
    build(ctx, v) { const S = "Bathroom", t = qty2(n(v, "tiles")); ctx.material(S, s(v, "kit"), 1, "1"); ctx.material(S, "shower_waste_90", 1, "1"); ctx.material(S, "tanking_kit", 1, "1"); ctx.labour(S, "plumb_first_fix_point", 1, "valve & waste first fix"); ctx.labour(S, "shower_fit", 1, "1"); if (t) { ctx.material(S, "tile_backer_board", ceil(t / 0.72), `${fmt(t)} m² ÷ 0.72`); ctx.labour(S, "tile_backer", t, `${fmt(t)} m²`); tiles(ctx, S, { area: t, size: s(v, "tile"), surface: "wall", label: "shower", trims: 2 }); } ctx.material(S, "silicone", 2, "2"); } },
  { id: "bathroom_refit", label: "Bathroom refit (whole room)", group: "Bathrooms", keywords: "bathroom refit new bathroom suite tiling full bathroom renovation",
    description: "Strip out, first fix plumbing, suite, tiling, extractor, towel rail – a whole bathroom priced from its sizes.",
    fields: [m2("floor", "Floor area", 5, 20), m2("walls", "Wall tiling", 18, 60), pick("wallTile", "Wall tiles", tileOptions, "CERAMIC_300x600"), pick("floorTile", "Floor tiles", tileOptions, "PORCELAIN_600x600"), pick("suite", "Suite", [["suite_standard", "Standard"], ["suite_mid", "Mid range"], ["suite_premium", "Premium"]]), pick("shower", "Shower", [["shower_standard", "Over bath / standard"], ["shower_mid", "Walk-in mid"], ["shower_premium", "Walk-in premium"], ["NONE", "No shower"]]), yes("rail", "Towel rail", true), yes("fan", "Extractor fan", true), yes("lights", "4 downlights", true)],
    build(ctx, v) { const S = "Bathroom", f = qty2(n(v, "floor")), w = qty2(n(v, "walls")); ctx.labour("Strip-out", "strip_bathroom", 1, "1"); skipLine(ctx, "Waste", 1); ctx.labour(S, "bathroom_first_fix", 1, "1"); ctx.material(S, s(v, "suite"), 1, "1"); ctx.labour(S, "sanitary_fit", 3, "WC, basin, bath / tray"); if (v.shower !== "NONE") { ctx.material(S, s(v, "shower"), 1, "1"); ctx.labour(S, "shower_fit", 1, "1"); ctx.material(S, "tanking_kit", 1, "1"); } ctx.material(S, "plumbing_sundries", 1, "1"); tiles(ctx, S, { area: w, size: s(v, "wallTile"), surface: "wall", label: "bathroom", trims: 4 }); tiles(ctx, S, { area: f, size: s(v, "floorTile"), surface: "floor", label: "bathroom" }); ctx.material(S, "tile_backer_board", ceil(w * 0.4 / 0.72), "wet zone ≈ 40% of the walls ÷ 0.72 m²"); ctx.labour(S, "tile_backer", qty2(w * 0.4), "wet zone"); if (b(v, "rail")) { ctx.material(S, "towel_rail", 1, "1"); ctx.labour(S, "radiator_fit", 1, "1"); } if (b(v, "fan")) { ctx.material(S, "extractor_fan", 1, "1"); ctx.labour(S, "elec_fan_fit", 1, "1"); } if (b(v, "lights")) electricsItems(ctx, S, { downlights: 4, switches: 1 }, { label: "bathroom" }); ctx.labour(S, "elec_certificate", 1, "certificate"); ctx.material(S, "silicone", 3, "3"); } },
  // ======== Carpentry & joinery
  { id: "staircase_replace", label: "Replace a staircase", group: "Carpentry & joinery", keywords: "staircase stairs new stairs replace oak stairs winder",
    description: "Take out the old flight, fit a new staircase with balustrade, trims and make good.",
    fields: [pick("kit", "Staircase", [["staircase_kit_straight", "Softwood straight"], ["staircase_kit_winder", "Softwood with winders"], ["staircase_kit_oak_straight", "Oak straight"], ["staircase_kit_oak_winder", "Oak with winders"]]), yes("balustrade", "New balustrade", true), yes("paint", "Paint it", true)],
    build(ctx, v) { const S = "Doors & carpentry"; ctx.material(S, s(v, "kit"), 1, "1"); if (b(v, "balustrade")) ctx.material(S, "balustrade_kit", 1, "1"); ctx.labour(S, "staircase_replace", 1, "1"); skipLine(ctx, "Waste", 0); if (b(v, "paint")) ctx.labour("Decoration", "paint_stairs", 1, "1"); } },
  { id: "wardrobe", label: "Fitted wardrobes", group: "Carpentry & joinery", keywords: "wardrobe fitted wardrobes built in alcove cupboard sliding wardrobe joinery",
    description: "Bespoke built-in wardrobes made on site, flat-pack units fitted, or sliding doors – priced by the front area.",
    fields: [m("width", "Width", 2.4, 10), m("height", "Height", 2.4, 3), pick("type", "Type", [["BESPOKE", "Bespoke, made on site"], ["FLATPACK", "Supplied units fitted"], ["SLIDING", "Sliding doors only"]]), yes("paint", "Spray / paint finish", true)],
    build(ctx, v) { const S = "Fitted joinery", a = qty2(n(v, "width") * n(v, "height")), doors = Math.max(2, ceil(n(v, "width") / 0.6)), t = s(v, "type");
      if (t === "BESPOKE") { ctx.material(S, "mfc_18_white", ceil(a * 1.2 / 2.97), `${fmt(a)} m² × 1.2 carcass ÷ 2.97`); ctx.material(S, "joinery_fronts", ceil(a), `${fmt(a)} m² fronts`); ctx.material(S, "hinge_softclose", doors * 2, `${doors} doors × 2`); ctx.material(S, "hanging_rail", qty2(n(v, "width")), `${fmt(n(v, "width"))} m`); ctx.material(S, "cabinet_handle", doors, `${doors}`); ctx.material(S, "joinery_sundries", ceil(n(v, "width") / 0.6), "per bay"); ctx.labour(S, "joinery_build", a, `${fmt(a)} m²`); if (b(v, "paint")) { ctx.material(S, "joinery_paint_system", ceil(a * 2), `${fmt(a)} m² × 2 faces`); ctx.labour(S, "joinery_paint", a, `${fmt(a)} m²`); } }
      else if (t === "FLATPACK") ctx.labour(S, "joinery_flatpack_fit", a, `${fmt(a)} m² (client's units)`);
      else { const d = Math.max(2, ceil(n(v, "width") / 0.9)); ctx.material(S, "sliding_door_panel", ceil(a), `${fmt(a)} m²`); ctx.material(S, "sliding_track", qty2(n(v, "width") * 2), "top & bottom"); ctx.labour(S, "joinery_sliding_fit", d, `${d} doors`); } } },
  { id: "shelves", label: "Shelves / alcove units", group: "Carpentry & joinery", keywords: "shelves floating shelves alcove shelving cupboard alcove units media wall",
    description: "Floating oak shelves, alcove cupboards with shelves above, or a media wall.",
    fields: [cnt("shelves", "Floating shelves", 4, 30), m("shelfLength", "Shelf length", 1, 3), m2("alcove", "Alcove cupboards (front area)", 0, 20), m2("media", "Media wall area", 0, 20)],
    build(ctx, v) { const S = "Fitted joinery", sh = n(v, "shelves"), L = n(v, "shelfLength"); if (sh) { ctx.material(S, "oak_shelf_30", qty2(sh * L), `${sh} × ${fmt(L)} m`); ctx.material(S, "floating_shelf_bracket", sh * Math.max(2, ceil(L / 0.6)), "brackets"); ctx.labour(S, "joinery_shelf_fit", sh, `${sh}`); } const a = qty2(n(v, "alcove")); if (a) { ctx.material(S, "mdf_18_mr", ceil(a * 1.3 / 2.97), `${fmt(a)} m² × 1.3`); ctx.material(S, "joinery_fronts", ceil(a), `${fmt(a)} m²`); ctx.labour(S, "joinery_build", a, `${fmt(a)} m²`); ctx.material(S, "joinery_paint_system", ceil(a * 2), `${fmt(a)} m² × 2`); ctx.labour(S, "joinery_paint", a, `${fmt(a)} m²`); } const md = qty2(n(v, "media")); if (md) { ctx.material(S, "timber_47x75", qty2(md * 3.5), `${fmt(md)} m² × 3.5 m/m²`); boardAndSkim(ctx, S, md * 1.3, "media wall"); ctx.labour(S, "joinery_frame", md, `${fmt(md)} m²`); } } },
  { id: "floor_sand", label: "Sand & seal floorboards", group: "Floors", keywords: "floor sanding floorboards sand varnish lacquer oil restore wooden floor",
    description: "Fill gaps, sand in three grits with edging, three coats of lacquer or hardwax oil.",
    fields: [m2("area", "Floor area", 15, 200), yes("gaps", "Fill gaps with slivers", false)],
    build(ctx, v) { const S = "Floors", a = qty2(n(v, "area")); ctx.material(S, "floor_lacquer", ceil(a), `${fmt(a)} m²`); ctx.material(S, "sander_hire", Math.max(1, ceil(a / 25)), `${fmt(a)} m² ÷ 25 m² a day`); ctx.labour(S, "floor_sand", a, `${fmt(a)} m²`); if (b(v, "gaps")) ctx.labour(S, "floor_gap_fill", a, `${fmt(a)} m²`); } },
  { id: "joist_repair", label: "Repair rotten joists", group: "Floors", keywords: "rotten joist repair floor joist end splice woodworm",
    description: "Lift boards, cut out and splice rotten joist ends, treat and re-lay.",
    fields: [cnt("count", "Joist ends", 2, 30), yes("treat", "Treat timbers", true)],
    build(ctx, v) { const S = "Floors", c = n(v, "count"); ctx.labour(S, "floor_lift", qty2(c * 1.5), `${c} × 1.5 m² boards lifted`); ctx.material(S, "joist_timber", c, `${c}`); ctx.labour(S, "joist_end_repair", c, `${c}`); if (b(v, "treat")) { ctx.material(S, "timber_treatment_fluid", 1, "1"); ctx.labour(S, "timber_treatment", qty2(c * 2), `${c} × 2 m²`); } } },
  { id: "door_canopy", label: "Front door canopy", group: "Doors & windows", keywords: "canopy porch roof over door front door canopy",
    description: "GRP / timber canopy over the front door, fixed and flashed.",
    fields: [yes("lead", "Lead cover flashing to the wall", true)],
    build(ctx, v) { const S = "Doors & carpentry"; ctx.material(S, "door_canopy", 1, "1"); ctx.labour(S, "door_canopy_fit", 1, "1"); if (b(v, "lead")) leadwork(ctx, "Leadwork", { label: "canopy", cover: 1.6 }); } },
  // ======== Bays & porches
  { id: "bay_window", label: "Build or rebuild a bay window", group: "Doors & windows", keywords: "bay window bay rebuild new bay canted square box bow two storey brick cavity timber frame foundation lintel bay roof lead tiled",
    description: "A bay built or rebuilt to the engineer's / architect's details: foundations, brick, cavity or timber-framed walls, bay lintel or steel frame, floor, roof (lead, tiled or flat), windows, roofline and making good inside.",
    structural: true,
    fields: [pick("work", "Work", [["NEW", "New bay in a flat wall (opening formed with a steel)"], ["REBUILD", "Take down and rebuild an existing bay"]]),
      pick("shape", "Shape", [["CANTED", "Canted – 3 sides at 45°"], ["SQUARE", "Square / box"], ["BOW", "Bow – curved"]]),
      m("width", "Width along the house", 2.4, 6), m("projection", "Projection out from the wall", 0.8, 2),
      pick("storeys", "Height", [["1", "Single storey"], ["2", "Two storeys"]]), m("height", "Height per storey", 2.5, 3.5),
      pick("walls", "Walls", [["CAVITY", "Cavity wall: facing brick, insulated cavity, block inner leaf"], ["SOLID", "Solid brick (215 mm, to match an old house)"], ["BRICK_TIMBER", "Brick up to the sill, timber-framed above"], ["TIMBER", "Timber-framed on a brick plinth"]]),
      { ...pick("clad", "Timber parts clad in", [["TILE", "Tile hanging"], ["RENDER", "Render on board"], ["TIMBER", "Timber cladding"]]), when: [{ key: "walls", in: ["BRICK_TIMBER", "TIMBER"] }] },
      pick("foundation", "Foundations", [["NEW", "New trench-fill foundation"], ["EXISTING", "Re-use the existing (checked sound)"], ["UNDERPIN", "Underpin the existing"]]),
      { ...m("depth", "Foundation depth", 1, 3), when: [{ key: "foundation", in: ["NEW", "UNDERPIN"] }] },
      pick("floor", "Floor", [["SUSPENDED", "Timber joists, insulated & boarded"], ["SLAB", "Insulated concrete slab"]]),
      pick("head", "Over the windows", [["BAY_LINTEL", "Galvanised bay lintel"], ["STEEL_FRAME", "Steel frame: beams round the bay on corner columns"]]),
      pick("roof", "Bay roof", [["LEAD", "Flat lead roof"], ["TILED", "Pitched hipped roof, tiled / slated"], ["GRP", "Flat GRP"], ["FELT", "Flat torch-on felt"]]),
      { ...pick("covering", "Roof covering", roofCoveringOptions), when: [{ key: "roof", is: "TILED" }] },
      pick("windows", "Windows", [["window_upvc", "uPVC"], ["window_upvc_sash", "uPVC sash"], ["window_timber", "Timber casement"], ["window_sash", "Timber sliding sash"], ["window_alu", "Aluminium"]]),
      cnt("panes", "Windows per storey", 3, 7, "Canted and square usually 3, bow 4–5"),
      yes("roofline", "Fascia, soffit & guttering", true), yes("inside", "Plaster inside, window board & ceiling", true), cnt("skips", "Skips", 1, 6)],
    build(ctx, v) {
      const S = "Bay window", W = n(v, "width"), P = n(v, "projection"), shape = s(v, "shape"), st = s(v, "storeys") === "2" ? 2 : 1, H = n(v, "height") || 2.5;
      const front = shape === "CANTED" ? Math.max(0.6, W - 2 * P) : W;
      const run = qty2(shape === "BOW" ? Math.sqrt(W * W + (16 / 3) * P * P) : shape === "CANTED" ? front + 2 * Math.SQRT2 * P : W + 2 * P);
      const area = qty2(shape === "BOW" ? (2 / 3) * W * P : shape === "CANTED" ? (W + front) / 2 * P : W * P);
      const corners = shape === "BOW" ? 0 : 2, label = `${shape === "BOW" ? "bow" : shape === "SQUARE" ? "square" : "canted"} bay ${fmt(W)} × ${fmt(P)} m`;
      const walls = s(v, "walls"), panes = Math.max(1, n(v, "panes") || 3);
      const parts: string[] = [];
      // Take down / open up
      if (s(v, "work") === "REBUILD") { ctx.labour(S, "bay_take_down", 1, label); ctx.material(S, "props_hire", st, `${st} week${st > 1 ? "s" : ""}`); parts.push(`prop the wall above and take down the old bay to its foundations`); }
      else {
        const bm = beamSizes[W <= 2.5 ? "152x89" : W <= 3.5 ? "178x102" : "203x133"];
        ctx.material(S, bm.key, qty2(st * (W + 0.3)), `${st} × (${fmt(W)} m + 2 × 150 mm)`, `Steel over the new opening (${bm.label})`);
        ctx.material(S, "padstone", st * 2, `${st} × 2 ends`); ctx.material(S, "dry_pack", st, `${st}`); ctx.material(S, "props_hire", st, `${st} week${st > 1 ? "s" : ""}`); ctx.material(S, "beam_transport", 1, "1 delivery");
        ctx.labour(S, "knock_through", qty2(st * W), `${st} opening${st > 1 ? "s" : ""} × ${fmt(W)} m in the house wall`);
        parts.push(`form ${st > 1 ? "an opening on each floor" : "the opening"} in the house wall on a ${bm.label} steel and padstones`);
      }
      ctx.labour(S, "bay_set_out", 1, "tie the new bay into the house");
      // Foundations
      const depth = n(v, "depth") || 1, f = s(v, "foundation");
      if (f === "NEW") {
        const vol = qty2((run + 0.6) * 0.6 * depth);
        ctx.labour(S, "excavate_foundations", vol, `(${fmt(run)} m + corners) × 0.6 × ${fmt(depth)} m`); ctx.material(S, "concrete_c25", vol, `${fmt(vol)} m³ trench fill`); ctx.material(S, "concrete_part_load", 1, "small load"); ctx.labour(S, "pour_concrete", vol, `${fmt(vol)} m³`);
        spoil(ctx, S, vol * 1.3, "foundation dig");
        parts.push(`new trench-fill foundations ${fmt(depth)} m deep`);
      } else if (f === "UNDERPIN") { ctx.labour(S, "underpin", run, `${fmt(run)} m`); ctx.material(S, "concrete_c25", qty2(run * 0.6 * depth), `${fmt(run)} × 0.6 × ${fmt(depth)} m`); parts.push("underpin the existing bay foundations"); }
      // Walls: below ground to DPC, then each storey (masonry where it's masonry, timber frame for the rest, glass for the windows)
      const sub = qty2(run * 0.75);
      ctx.material(S, "dense_block", ceil(sub * 2 * 10 * 1.05), `${fmt(sub)} m² × 2 leaves × 10 + 5%`, "Blocks below ground"); ctx.labour(S, "blockwork", qty2(sub * 2), "below ground, 2 leaves"); ctx.material(S, "dpc", qty2(run * 2.2), `${fmt(run)} m × 2 + laps`);
      let brick = 0, frame = 0, glass = 0;
      for (let i = 0; i < st; i++) {
        const face = run * H, gl = Math.min(face - run * 0.9, run * 1.35);
        glass += gl;
        if (walls === "CAVITY" || walls === "SOLID") brick += face - gl;
        else { const plinth = run * (walls === "BRICK_TIMBER" ? 0.8 : 0.45); brick += plinth; frame += Math.max(0, face - gl - plinth); }
      }
      brick = qty2(brick); frame = qty2(frame); glass = qty2(glass);
      if (brick > 0) {
        if (walls === "SOLID") { ctx.material(S, "facing_brick", ceil(brick * 120 * 1.05), `${fmt(brick)} m² × 120 (one brick thick) + 5%`); ctx.labour(S, "facing_brickwork", qty2(brick * 2), `${fmt(brick)} m² solid 215 mm`); }
        else {
          ctx.material(S, "facing_brick", ceil(brick * 60 * 1.05), `${fmt(brick)} m² × 60 + 5%`); ctx.material(S, "thermal_block", ceil(brick * 10 * 1.05), `${fmt(brick)} m² × 10 + 5%`);
          ctx.material(S, "wall_ties", ceil(brick * 2.5), `${fmt(brick)} m² × 2.5`); ctx.material(S, "cavity_insulation", ceil(brick), `${fmt(brick)} m²`); ctx.material(S, "cavity_closer", qty2(st * 2 * H * panes / 2), "window reveals");
          ctx.labour(S, "facing_brickwork", brick, `${fmt(brick)} m² outer leaf`); ctx.labour(S, "blockwork", brick, `${fmt(brick)} m² inner leaf`);
        }
        ctx.material(S, "mortar_cement", ceil(brick * (walls === "SOLID" ? 1 : 0.6)), `${fmt(brick)} m²`); ctx.material(S, "mortar_sand", qty2(brick * 0.08), `${fmt(brick)} m²`);
      }
      if (frame > 0) {
        ctx.labour(S, "timber_frame_wall", frame, `${fmt(frame)} m² timber-framed`); ctx.material(S, "timber_47x100", qty2(frame * 3.2), `${fmt(frame)} m² × 3.2 m studs & plates`); ctx.material(S, "osb_12", ceil(frame / 2.88 * 1.1), `${fmt(frame)} m² sheathing`); ctx.material(S, "pir_100", ceil(frame / 2.88 * 1.05), `${fmt(frame)} m² insulation`);
        const cl = s(v, "clad");
        if (cl === "TILE") { ctx.material(S, "clad_tile_hanging", ceil(frame * 1.05), `${fmt(frame)} m² + 5%`); ctx.labour(S, "tile_hanging", frame, `${fmt(frame)} m²`); }
        else if (cl === "RENDER") { ctx.material(S, "render_carrier", ceil(frame), `${fmt(frame)} m²`); ctx.material(S, "render_krend", ceil(frame), `${fmt(frame)} m²`); ctx.labour(S, "render_apply", frame, `${fmt(frame)} m²`); }
        else { ctx.material(S, "clad_timber", ceil(frame * 1.1), `${fmt(frame)} m² + 10%`); ctx.material(S, "clad_battens", ceil(frame), `${fmt(frame)} m²`); ctx.labour(S, "cladding_fit", frame, `${fmt(frame)} m²`); }
      }
      parts.push(`build the ${st > 1 ? "two-storey " : ""}bay walls in ${walls === "SOLID" ? "solid brick" : walls === "CAVITY" ? "insulated cavity wall with a facing brick outer leaf" : walls === "BRICK_TIMBER" ? "brick to the sill with insulated timber framing above" : "insulated timber framing on a brick plinth"}`);
      // Over the windows
      if (s(v, "head") === "STEEL_FRAME") {
        ctx.material(S, "beam_152x89", qty2(st * (run + 0.3)), `${st} × (${fmt(run)} m round the bay + bearings)`, "Steel frame round the bay – 152 × 89 UB");
        ctx.material(S, "steel_cleat", st * (corners + 2), "corner and end connections"); ctx.labour(S, "beam_fix", st * (corners + 1), "bay frame steels"); ctx.material(S, "padstone", st * 2, "ends on the house wall");
        if (corners) steelColumns(ctx, S, { count: corners, height: st * H, section: "shs_100x100x5", label: "bay corner", pad: f !== "EXISTING" });
        parts.push(`a steel frame round the bay${corners ? " on corner columns" : ""} to carry the wall above`);
      } else { ctx.material(S, "bay_lintel", qty2(st * (run + 0.3)), `${st} × (${fmt(run)} m + 2 × 150 mm)`); parts.push("galvanised bay lintels over the windows"); }
      // Floor
      if (s(v, "floor") === "SLAB") { ctx.labour(S, "small_slab", area, `${fmt(area)} m²`); ctx.material(S, "concrete_c25", qty2(area * 0.1), `${fmt(area)} m² × 100 mm`); ctx.material(S, "hardcore_mot", qty2(area * 0.3), `${fmt(area)} m² × 150 mm`); ctx.material(S, "dpm", qty2(area * 1.3), `${fmt(area)} m² + laps`); ctx.material(S, "pir_100", ceil(area / 2.88 * 1.1), `${fmt(area)} m²`); }
      else { ctx.labour(S, "floor_joists_new", area, `${fmt(area)} m²`); ctx.material(S, "timber_47x150", qty2((ceil(W / 0.4) + 1) * P), `${ceil(W / 0.4) + 1} joists × ${fmt(P)} m`); ctx.material(S, "floorboard_18", ceil(area / 0.72 * 1.1), `${fmt(area)} m² ÷ 0.72 + 10%`); ctx.material(S, "pir_100", ceil(area / 2.88 * 1.1), `${fmt(area)} m²`); ctx.material(S, "air_brick", 2, "under-floor ventilation"); }
      if (st > 1) { ctx.labour(S, "floor_joists_new", area, `first floor ${fmt(area)} m²`); ctx.material(S, "timber_47x150", qty2((ceil(W / 0.4) + 1) * P), "first floor joists"); ctx.material(S, "floorboard_18", ceil(area / 0.72 * 1.1), "first floor boards"); }
      // Roof
      const roof = s(v, "roof"), ra = qty2(area * 1.15 + run * 0.15);
      if (roof === "TILED") {
        const pa = qty2(ra / Math.cos(40 * Math.PI / 180));
        ctx.labour(S, "small_roof_frame", pa, `${fmt(pa)} m² hipped bay roof`); ctx.material(S, "timber_47x150", qty2(pa * 2.2), `${fmt(pa)} m² × 2.2 m rafters, hips & plates`, "Bay roof timbers");
        smallPitchedRoof(ctx, S, { area: pa, covering: s(v, "covering"), hips: corners ? qty2(2 * P * 1.5) : 0, label: "bay roof" });
        const ab = roofAbutments(ctx, S, { covering: s(v, "covering"), raking: shape === "BOW" ? 0 : qty2(2 * P / Math.cos(40 * Math.PI / 180)), top: qty2(Math.max(0.3, front)), label: "bay roof" });
        parts.push(`a hipped bay roof in ${covering(s(v, "covering")).label}${ab ? `, with ${ab}` : ""} and a lead cover flashing into the wall`);
      } else {
        ctx.labour(S, "small_roof_frame", ra, `${fmt(ra)} m² bay roof deck`);
        if (roof === "LEAD") leadwork(ctx, S, { label: "bay roof", bays: ra, cover: qty2(W + 0.2) });
        else { ctx.material(S, roof === "GRP" ? "grp_system" : "felt_system", qty2(ra * 1.2), `${fmt(ra)} m² + upstands`); ctx.labour(S, roof === "GRP" ? "grp_roof" : "felt_roof", ra, `${fmt(ra)} m²`); leadwork(ctx, S, { label: "bay roof", cover: qty2(W + 0.2) }); }
        parts.push(`a ${roof === "LEAD" ? "code 5 lead" : roof === "GRP" ? "GRP" : "torch-on felt"} bay roof on an insulated deck, flashed into the wall`);
      }
      ctx.material(S, "cavity_tray", qty2(W + 0.3), `${fmt(W)} m + ends`, "Cavity trays where the roof meets the house"); ctx.labour(S, "cavity_tray_fit", qty2(W + 0.3), `${fmt(W)} m`);
      if (b(v, "roofline")) { ctx.material(S, "fascia_soffit", qty2(run + 0.3), `${fmt(run)} m`); ctx.material(S, "gutter", qty2(run + 0.3), `${fmt(run)} m`); ctx.labour(S, "fascia_gutter", qty2(run + 0.3), `${fmt(run)} m`); }
      // Windows & inside
      fitWindows(ctx, S, panes * st, s(v, "windows"), `bay window${panes * st > 1 ? "s" : ""}`);
      if (b(v, "inside")) { bondAndSkim(ctx, S, qty2(Math.max(0, st * run * H - glass) + st * run * 0.3), "inside the bay walls & reveals"); boardAndSkim(ctx, S, qty2(area * st), "bay ceiling", { fixing: "screw" }); }
      if (st > 1) ctx.material("Scaffolding", "scaffold_area", ceil((run + 2) * (st * H + 1)), `(${fmt(run)} + 2 m) × ${fmt(st * H + 1)} m elevation`);
      skipLine(ctx, "Waste", n(v, "skips"));
      ctx.scope(`Bay window (${label}${st > 1 ? ", two storeys" : ""}): ${parts.join("; ")}; ${panes * st} new windows, ${b(v, "inside") ? "plastered inside with a window board, " : ""}made good to the house.`, S);
      ctx.warn("Bay window: structure to the engineer's details and Building Control; a new or larger bay at the front usually needs planning permission.");
    } },
  { id: "bay_lintel_replace", label: "Replace a failed bay lintel", group: "Damp & structure", keywords: "bay lintel cracked sagging bay window head replace timber bressummer",
    description: "Prop the bay, take out the old timber / failed lintel and the windows' head, fit a galvanised bay lintel (or steels to the engineer's design), rebuild the brickwork over and make good.",
    structural: true,
    fields: [m("run", "Lintel length round the bay", 3.5, 8), yes("windows", "Take out & refit the bay windows", true), yes("steel", "Steel instead of a bay lintel (engineer's design)", false)],
    build(ctx, v) {
      const S = "Bay window", L = n(v, "run");
      ctx.material(S, "props_hire", 1, "1 week"); ctx.labour(S, "lintel_replace", Math.max(1, ceil(L / 1.5)), `${fmt(L)} m in ${Math.max(1, ceil(L / 1.5))} sections`);
      if (b(v, "steel")) { ctx.material(S, "beam_152x89", qty2(L + 0.3), `${fmt(L)} m + bearings`); ctx.material(S, "steel_cleat", 2, "corner joints"); ctx.labour(S, "beam_fix", 1, "bay steels"); }
      else ctx.material(S, "bay_lintel", qty2(L + 0.3), `${fmt(L)} m + 2 × 150 mm`);
      ctx.material(S, "facing_brick", ceil(L * 0.45 * 60 * 1.1), `${fmt(L)} m × 0.45 m rebuilt over`); ctx.material(S, "mortar_cement", 2, "rebuilding");
      if (b(v, "windows")) ctx.labour(S, "window_fit", 3, "bay windows out & refitted");
      ctx.warn("Bay lintel: the cause (rot, movement) and the new lintel to the engineer's / Building Control's satisfaction.");
    } },
  { id: "porch", label: "Build a porch", group: "Doors & windows", keywords: "porch entrance lobby front porch brick porch glazed porch timber porch open porch canopy oak posts lean to",
    description: "A new porch: foundations and slab, brick, glazed-on-a-dwarf-wall or timber-framed walls (or an open porch on posts), a tiled, slated or flat roof flashed into the house, door, windows, lighting and finishes.",
    fields: [pick("type", "Porch", [["BRICK", "Brick-built (cavity walls)"], ["GLAZED", "Glazed frames on a brick dwarf wall"], ["TIMBER", "Timber-framed & clad on a brick plinth"], ["OPEN", "Open porch: roof on posts"]]),
      m("width", "Width (along the house)", 2, 5), m("depth", "Depth (out from the house)", 1.2, 3), m("height", "Wall height to the eaves", 2.3, 3),
      { ...pick("sides", "Walls to build", [["3", "Front and both sides"], ["2", "Front and one side (built into a corner)"]]), when: [{ key: "type", not: "OPEN" }] },
      { ...pick("clad", "Timber walls clad in", [["TIMBER", "Timber cladding"], ["TILE", "Tile hanging"], ["RENDER", "Render on board"]]), when: [{ key: "type", is: "TIMBER" }] },
      pick("roof", "Roof", [["LEANTO", "Lean-to, tiled / slated"], ["GABLE", "Pitched with a gable front, tiled / slated"], ["HIP", "Hipped, tiled / slated"], ["GRP", "Flat GRP"], ["LEAD", "Flat lead"], ["POLY", "Polycarbonate (glazed porch)"]]),
      { ...pick("covering", "Roof covering", roofCoveringOptions), when: [{ key: "roof", in: ["LEANTO", "GABLE", "HIP"] }] },
      { ...pick("door", "Front door", [["door_composite", "Composite door"], ["door_timber_front", "Hardwood door"], ["door_alu_front", "Aluminium door"], ["NONE", "No door (open)"]]), when: [{ key: "type", not: "OPEN" }] },
      { ...cnt("windows", "Windows", 2, 6), when: [{ key: "type", in: ["BRICK", "TIMBER"] }] },
      { ...pick("floor", "Floor finish", [["TILE", "Porcelain tiles"], ["SCREED", "Screed only"]]), when: [{ key: "type", not: "OPEN" }] },
      yes("light", "Light (inside or over the door)", true), yes("socket", "Double socket", false), yes("remove", "Take down an old porch first", false), cnt("skips", "Skips", 1, 4)],
    build(ctx, v) {
      const S = "Porch", W = n(v, "width"), D = n(v, "depth"), H = n(v, "height") || 2.3, type = s(v, "type"), open = type === "OPEN";
      const sides = open ? 0 : s(v, "sides") === "2" ? 1 : 2, run = qty2(W + sides * D), area = qty2(W * D), parts: string[] = [];
      if (b(v, "remove")) { ctx.labour(S, "demolish_conservatory", area, `old porch ${fmt(area)} m²`); parts.push("take down the old porch"); }
      ctx.labour(S, "bay_set_out", 1, "tie the porch into the house");
      if (open) {
        ctx.material(S, "concrete_c25", 0.3, "2 post pads"); ctx.labour(S, "pad_foundation", 2, "2 post pads");
        ctx.material(S, "oak_post_150", 2, "2 posts"); ctx.material(S, "oak_beam_150x200", qty2(W + 0.3), `${fmt(W)} m front beam`); ctx.labour(S, "porch_post_fit", 2, "2 posts & beam");
        ctx.material(S, "timber_47x150", qty2(D * 2), "wall plate & side beams"); ctx.material(S, "resin_anchors", 2, "wall plate fixings");
        parts.push("an open porch on two oak posts on concrete pads with an oak beam");
      } else {
        const vol = qty2((run + 0.6) * 0.6 * 1);
        ctx.labour(S, "excavate_foundations", vol, `(${fmt(run)} m + corners) × 0.6 × 1 m`); ctx.material(S, "concrete_c25", vol, `${fmt(vol)} m³ trench fill`); ctx.material(S, "concrete_part_load", 1, "small load"); ctx.labour(S, "pour_concrete", vol, `${fmt(vol)} m³`); spoil(ctx, S, vol * 1.3, "foundation dig");
        const sub = qty2(run * 0.75); ctx.material(S, "dense_block", ceil(sub * 2 * 10 * 1.05), `${fmt(sub)} m² × 2 leaves`, "Blocks below ground"); ctx.labour(S, "blockwork", qty2(sub * 2), "below ground"); ctx.material(S, "dpc", qty2(run * 2.2), `${fmt(run)} m × 2`);
        ctx.labour(S, "small_slab", area, `${fmt(area)} m²`); ctx.material(S, "concrete_c25", qty2(area * 0.1), `${fmt(area)} m² × 100 mm`); ctx.material(S, "hardcore_mot", qty2(area * 0.3), `${fmt(area)} m²`); ctx.material(S, "dpm", qty2(area * 1.3), `${fmt(area)} m²`); ctx.material(S, "pir_100", ceil(area / 2.88 * 1.1), `${fmt(area)} m²`);
        const doorW = s(v, "door") === "NONE" ? 0 : 1.0, face = qty2(run * H - doorW * 2.1);
        let brick = 0, frame = 0, glazed = 0;
        if (type === "BRICK") brick = qty2(Math.max(0, face - n(v, "windows") * 1.0));
        if (type === "GLAZED") { brick = qty2((run - doorW) * 0.6); glazed = qty2(Math.max(0, face - brick)); }
        if (type === "TIMBER") { brick = qty2((run - doorW) * 0.45); frame = qty2(Math.max(0, face - brick - n(v, "windows") * 1.0)); }
        if (brick) {
          ctx.material(S, "facing_brick", ceil(brick * 60 * 1.05), `${fmt(brick)} m² × 60 + 5%`); ctx.material(S, "thermal_block", ceil(brick * 10 * 1.05), `${fmt(brick)} m² × 10 + 5%`); ctx.material(S, "wall_ties", ceil(brick * 2.5), `${fmt(brick)} m² × 2.5`); ctx.material(S, "cavity_insulation", ceil(brick), `${fmt(brick)} m²`);
          ctx.material(S, "mortar_cement", ceil(brick * 0.6), `${fmt(brick)} m²`); ctx.material(S, "mortar_sand", qty2(brick * 0.08), `${fmt(brick)} m²`);
          ctx.labour(S, "facing_brickwork", brick, `${fmt(brick)} m² outer leaf`); ctx.labour(S, "blockwork", brick, `${fmt(brick)} m² inner leaf`);
          ctx.material(S, "lintel", qty2((doorW ? 1.3 : 0) + n(v, "windows") * 1.2 * (type === "BRICK" ? 1 : 0)), "over the door & windows");
        }
        if (frame) {
          ctx.labour(S, "timber_frame_wall", frame, `${fmt(frame)} m²`); ctx.material(S, "timber_47x100", qty2(frame * 3.2), `${fmt(frame)} m² × 3.2 m`); ctx.material(S, "osb_12", ceil(frame / 2.88 * 1.1), `${fmt(frame)} m²`); ctx.material(S, "pir_100", ceil(frame / 2.88 * 1.05), `${fmt(frame)} m²`);
          const cl = s(v, "clad");
          if (cl === "TILE") { ctx.material(S, "clad_tile_hanging", ceil(frame * 1.05), `${fmt(frame)} m²`); ctx.labour(S, "tile_hanging", frame, `${fmt(frame)} m²`); }
          else if (cl === "RENDER") { ctx.material(S, "render_carrier", ceil(frame), `${fmt(frame)} m²`); ctx.material(S, "render_krend", ceil(frame), `${fmt(frame)} m²`); ctx.labour(S, "render_apply", frame, `${fmt(frame)} m²`); }
          else { ctx.material(S, "clad_timber", ceil(frame * 1.1), `${fmt(frame)} m²`); ctx.material(S, "clad_battens", ceil(frame), `${fmt(frame)} m²`); ctx.labour(S, "cladding_fit", frame, `${fmt(frame)} m²`); }
        }
        if (glazed) fitWindows(ctx, S, ceil(glazed / 1.44), "window_upvc", "glazed porch frames (≈ 1.2 × 1.2 m each)");
        else fitWindows(ctx, S, n(v, "windows"), "window_upvc", "porch windows");
        if (s(v, "door") !== "NONE") { ctx.material(S, s(v, "door"), 1, "1 door"); ctx.labour(S, "front_door_replace", 1, "porch door"); }
        if (s(v, "floor") === "TILE") { ctx.material(S, "floor_tile", ceil(area * 1.1), `${fmt(area)} m² + 10%`); ctx.material(S, "tile_adhesive", Math.max(1, ceil(area / 4)), `${fmt(area)} m²`); ctx.labour(S, "floor_tiling", area, `${fmt(area)} m²`); }
        if (brick || frame) bondAndSkim(ctx, S, qty2(brick + frame), "inside the porch walls");
        parts.push(`${type === "BRICK" ? "insulated cavity walls in facing brick" : type === "GLAZED" ? "a brick dwarf wall with glazed frames above" : "an insulated timber frame on a brick plinth, clad"} on new trench-fill foundations, with an insulated slab floor${s(v, "floor") === "TILE" ? " finished in porcelain tiles" : ""}`);
      }
      // Roof: tiled ones flashed into the house (soakers for plain tiles and slates up any raking edge), flat ones with a cover flashing.
      const roof = s(v, "roof"), over = qty2((W + 0.3) * (D + 0.3)), pitch = 35 * Math.PI / 180;
      if (roof === "LEANTO" || roof === "GABLE" || roof === "HIP") {
        const pa = qty2(over / Math.cos(pitch));
        ctx.labour(S, "small_roof_frame", pa, `${fmt(pa)} m² porch roof`); ctx.material(S, "timber_47x150", qty2(pa * 2.2), `${fmt(pa)} m² × 2.2 m`, "Porch roof timbers");
        smallPitchedRoof(ctx, S, { area: pa, covering: s(v, "covering"), ridge: roof === "LEANTO" ? 0 : D + 0.3, hips: roof === "HIP" ? qty2(2 * (W / 2) * 1.5) : 0, label: "porch roof" });
        // Lean-to: the top edge meets the wall (plus a raking edge where it's built into a corner). Gable / hip: both slopes run up the wall.
        const raking = roof === "LEANTO" ? (sides === 1 ? qty2((D + 0.3) / Math.cos(pitch)) : 0) : qty2(2 * (roof === "GABLE" ? (W / 2 + 0.15) : (W / 2)) / Math.cos(pitch));
        const ab = roofAbutments(ctx, S, { covering: s(v, "covering"), raking, top: roof === "LEANTO" ? qty2(W + 0.3) : 0, label: "porch roof" });
        if (roof === "GABLE") { ctx.material(S, "dry_ridge", qty2(2 * (W / 2 + 0.15) / Math.cos(pitch)), "front gable verges"); }
        parts.push(`a ${roof === "LEANTO" ? "lean-to" : roof === "GABLE" ? "pitched, gable-fronted" : "hipped"} roof in ${covering(s(v, "covering")).label}${ab ? `, with ${ab}` : ""}${roof === "LEANTO" ? " and a lead cover flashing along the top" : ""}`);
      } else if (roof === "POLY") { ctx.material(S, "polycarb_roof", ceil(over), `${fmt(over)} m²`); ctx.labour(S, "small_roof_frame", over, `${fmt(over)} m² roof frame`); leadwork(ctx, S, { label: "porch roof", cover: qty2(W + 0.3) }); parts.push("a polycarbonate roof with a lead flashing to the wall"); }
      else {
        ctx.labour(S, "small_roof_frame", over, `${fmt(over)} m² insulated deck`);
        if (roof === "LEAD") leadwork(ctx, S, { label: "porch roof", bays: over, cover: qty2(W + 0.3) });
        else { ctx.material(S, "grp_system", qty2(over * 1.2), `${fmt(over)} m² + upstands`); ctx.labour(S, "grp_roof", over, `${fmt(over)} m²`); leadwork(ctx, S, { label: "porch roof", cover: qty2(W + 0.3) }); }
        parts.push(`a flat ${roof === "LEAD" ? "lead" : "GRP"} roof on an insulated deck, flashed into the wall`);
      }
      ctx.material(S, "cavity_tray", qty2(W + 0.3), `${fmt(W)} m + ends`, "Cavity trays where the roof meets the house"); ctx.labour(S, "cavity_tray_fit", qty2(W + 0.3), `${fmt(W)} m`);
      ctx.material(S, "fascia_soffit", qty2(W + 2 * D), "front & sides"); ctx.material(S, "gutter", qty2(W + 0.3), `${fmt(W)} m`); ctx.labour(S, "fascia_gutter", qty2(W + 2 * D), `${fmt(W + 2 * D)} m`);
      if (!open) boardAndSkim(ctx, S, area, "porch ceiling", { fixing: "screw" });
      if (b(v, "light")) { ctx.material(S, "outside_light_fitting", 1, "1 light"); ctx.material(S, "outside_light_point", 1, "1"); ctx.labour(S, "elec_outside", 1, "porch light"); }
      if (b(v, "socket")) { ctx.material(S, "elec_point", 1, "1 socket"); ctx.labour(S, "elec_socket", 1, "porch socket"); }
      if (b(v, "light") || b(v, "socket")) ctx.labour(S, "elec_certificate", 1, "test & certify");
      skipLine(ctx, "Waste", n(v, "skips"));
      ctx.scope(`Porch ${fmt(W)} × ${fmt(D)} m: ${parts.join("; ")}${b(v, "light") ? "; a light" : ""}${b(v, "socket") ? " and a double socket" : ""}; made good to the house.`, S);
      if (area > 3 || H > 3) ctx.warn("Porch: over 3 m² of floor or 3 m high it needs planning permission (and it must be 2 m from a boundary facing a road to be permitted development).");
      ctx.warn("Porch: Building Regulations apply if the front door between house and porch is taken out, or the porch is heated.");
    } },
  // ======== Roof & outside walls
  { id: "ridge_rebed", label: "Re-bed ridge / hip tiles", group: "Roof", keywords: "ridge tiles re bed repoint ridge hip loose ridge dry ridge", outdoor: true,
    description: "Lift and re-bed ridge or hip tiles in mortar, or convert to a dry-fix ridge system.",
    fields: [m("length", "Ridge / hip length", 8, 60), pick("system", "Fix", [["MORTAR", "Re-bed in mortar"], ["DRY", "Dry-fix system"]]), cnt("newTiles", "New ridge tiles", 0, 30)],
    build(ctx, v) { const S = "Roofing", L = qty2(n(v, "length")); if (v.system === "DRY") ctx.material(S, "dry_ridge", L, `${fmt(L)} m`); else mortar(ctx, S, L / 4, `${fmt(L)} m ÷ 4`); const t = n(v, "newTiles"); if (t) ctx.material(S, "ridge_tile", t, `${t}`); ctx.labour(S, "ridge_rebed", L, `${fmt(L)} m`); } },
  { id: "roof_moss", label: "Roof moss clean & treat", group: "Roof", keywords: "moss roof clean biocide treatment", outdoor: true,
    description: "Hand scrape moss, clear gutters, apply biocide.",
    fields: [m2("area", "Roof area", 60, 300)],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.material("Roofing", "biocide", ceil(a / 50), `${fmt(a)} m² ÷ 50`); ctx.labour("Roofing", "roof_moss_clean", a, `${fmt(a)} m²`); } },
  { id: "chimney_stack_remove", label: "Take down a chimney stack", group: "Roof", keywords: "chimney stack remove take down cap roof chimney", outdoor: true,
    description: "Take the stack down below the roof line, cap, felt, batten and tile over. Chimney scaffold.",
    fields: [cnt("count", "Stacks", 1, 3), yes("scaffold", "Chimney scaffold", true)],
    build(ctx, v) { const S = "Roofing", c = n(v, "count"); ctx.labour(S, "chimney_stack_remove", c, `${c}`); ctx.material(S, "tile_concrete", c * 30, `${c} × ≈ 30 tiles`); ctx.material(S, "breather_membrane", c * 3, `${c} × 3 m²`); ctx.material(S, "batten_25x50", c * 12, `${c} × 12 m`); spoil(ctx, "Strip-out", c * 1.5, "stack"); skipLine(ctx, "Waste", c); if (b(v, "scaffold")) ctx.material("Scaffolding", "chimney_scaffold", c, `${c}`); } },
  { id: "tile_hanging", label: "Tile hanging / cladding a wall", group: "Outside walls", keywords: "tile hanging cladding timber cladding composite cladding wall cladding", outdoor: true,
    description: "Tile or slate hanging, or timber / composite cladding on battens and breather membrane.",
    fields: [m2("area", "Wall area", 15), pick("type", "Finish", [["clad_tile_hanging", "Tile hanging"], ["clad_slate", "Slate hanging"], ["clad_timber", "Timber cladding"], ["clad_composite", "Composite cladding"]]), m("windowHeads", "Window head lead (tile hung)", 0, 20)],
    build(ctx, v) { const S = "Cladding & render", a = qty2(n(v, "area")), t = s(v, "type"), hung = t === "clad_tile_hanging" || t === "clad_slate"; ctx.material(S, t, ceil(a * 1.05), `${fmt(a)} m² + 5%`); if (hung) ctx.labour(S, "tile_hanging", a, `${fmt(a)} m²`); else { ctx.material(S, "clad_battens", ceil(a), `${fmt(a)} m²`); ctx.material(S, "breather_membrane", ceil(a * 1.1), `${fmt(a)} m²`); ctx.labour(S, "cladding_fit", a, `${fmt(a)} m²`); } const h = n(v, "windowHeads"); if (h) leadwork(ctx, "Leadwork", { label: "window", heads: qty2(h) }); } },
  { id: "ewi", label: "External wall insulation (EWI)", group: "Outside walls", keywords: "ewi external wall insulation solid wall insulation render insulation", outdoor: true,
    description: "Insulation boards bonded & fixed, base coat & mesh, silicone render, beads, starter track, extended sills and pipes refixed. Scaffold separate.",
    fields: [m2("area", "Wall area", 60, 500), pick("board", "Insulation", [["ewi_eps_90", "EPS 90 mm"], ["ewi_eps_100", "EPS 100 mm"], ["ewi_eps_150", "EPS 150 mm"], ["ewi_mineral_100", "Mineral wool 100 mm"]], "ewi_eps_100"), m("perimeter", "Starter track (base of the walls)", 20), cnt("sills", "Window sills", 6, 40), cnt("services", "Pipes / fittings to refix", 4, 30)],
    build(ctx, v) { const S = "Render & EWI", a = qty2(n(v, "area")); ctx.material(S, s(v, "board"), ceil(a * 1.05), `${fmt(a)} m² + 5%`); for (const k of ["ewi_adhesive", "ewi_fixings", "render_basecoat", "render_mesh", "render_primer", "render_silicone"]) ctx.material(S, k, ceil(a), `${fmt(a)} m²`); ctx.material(S, "ewi_starter_track", ceil(n(v, "perimeter") / 2.5), `${fmt(n(v, "perimeter"))} m ÷ 2.5`); ctx.material(S, "render_bead", ceil(a / 4), "corners & reveals"); const sl = n(v, "sills"); if (sl) { ctx.material(S, "ewi_sill", sl, `${sl}`); ctx.labour(S, "ewi_sill_fit", sl, `${sl}`); } ctx.labour(S, "ewi_boards", a, `${fmt(a)} m²`); ctx.labour(S, "render_thincoat", a, `${fmt(a)} m²`); ctx.labour(S, "render_beads", qty2(a / 2), "beads & track"); ctx.labour(S, "render_mask_protect", a, `${fmt(a)} m²`); const sv = n(v, "services"); if (sv) ctx.labour(S, "ewi_services", sv, `${sv}`); ctx.material(S, "render_sundries", 1, "1"); } },
  { id: "render_repair", label: "Repair & paint render", group: "Outside walls", keywords: "render repair cracks blown render patch masonry paint", outdoor: true,
    description: "Rake out and repair cracks / blown patches, then masonry paint.",
    fields: [m("cracks", "Cracks / patches", 10, 100), m2("paint", "Wall area to paint", 40, 400)],
    build(ctx, v) { const S = "Cladding & render", c = qty2(n(v, "cracks")), p = qty2(n(v, "paint")); if (c) { ctx.material(S, "render_sc_mix", ceil(c * 0.3), `${fmt(c)} m × 0.3 m²`); ctx.labour(S, "render_crack_repair", c, `${fmt(c)} m`); } if (p) { ctx.material(S, "masonry_paint", ceil(p / 30), `${fmt(p)} m² ÷ 30 m² a tin (2 coats)`); ctx.labour(S, "masonry_paint_apply", p, `${fmt(p)} m²`); } } },
  { id: "wall_ties", label: "Replace wall ties", group: "Outside walls", keywords: "wall ties remedial cavity wall tie failure", outdoor: true,
    description: "Isolate old ties and fit new helical remedial ties.",
    fields: [m2("area", "Wall area", 50, 400)],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.material("Masonry", "remedial_wall_tie", ceil(a * 2.5), `${fmt(a)} m² × 2.5 ties`); ctx.labour("Masonry", "wall_tie_replace", a, `${fmt(a)} m²`); } },
  { id: "tanking", label: "Tanking / waterproof a wall (cellar)", group: "Damp & structure", keywords: "tanking basement cellar waterproof membrane cavity drain damp below ground",
    description: "Cementitious tanking slurry and render, or a cavity drain membrane with a sump pump.",
    fields: [m2("area", "Wall area", 20, 300), pick("system", "System", [["SLURRY", "Tanking slurry"], ["MEMBRANE", "Cavity drain membrane"]]), yes("sump", "Sump pump", false), yes("hack", "Hack off old plaster first", true)],
    build(ctx, v) { const S = "Damp & structural", a = qty2(n(v, "area")); if (b(v, "hack")) { ctx.labour("Strip-out", "hack_off_plaster", a, `${fmt(a)} m²`); spoil(ctx, "Strip-out", a * 0.02, "plaster"); } if (v.system === "SLURRY") { ctx.material(S, "tanking_slurry_mat", ceil(a / 5), `${fmt(a)} m² ÷ 5`); ctx.labour(S, "tanking_slurry", a, `${fmt(a)} m²`); } else { ctx.material(S, "cavity_drain_membrane", ceil(a * 1.1), `${fmt(a)} m² + 10%`); ctx.labour(S, "cavity_membrane", a, `${fmt(a)} m²`); boardOnly(ctx, "Plastering", a, "membrane lining"); } if (b(v, "sump")) { ctx.material(S, "sump_pump", 1, "1"); ctx.labour(S, "sump_pump_fit", 1, "1"); } } },
  { id: "underpin", label: "Underpinning", group: "Damp & structure", keywords: "underpin underpinning subsidence foundation", structural: true,
    description: "Traditional mass-concrete underpinning in 1 m bays with dry pack; engineer's design and Building Control.",
    fields: [m("length", "Wall length", 4, 40), m("depth", "Depth below existing", 1, 3)],
    build(ctx, v) { const S = "Groundworks", L = qty2(n(v, "length")), d = n(v, "depth"); ctx.material(S, "concrete_c25", qty2(L * d * 0.6), `${fmt(L)} m × ${fmt(d)} m × 0.6 m`); ctx.material(S, "dry_pack", ceil(L * 2), `${fmt(L)} m × 2 bags`); ctx.labour(S, "underpin", L, `${fmt(L)} m`); spoil(ctx, S, L * d * 0.8, "dig"); skipLine(ctx, "Waste", ceil(L * d * 0.8 / 5)); ctx.material(S, "structural_engineer", 1, "design"); ctx.material(S, "building_control", 1, "1"); } },
  { id: "steel_column", label: "Steel column & pad foundation", group: "Structural", keywords: "steel post column pad foundation support beam shs uc box section cap plate base plate", structural: true,
    description: "Dig and pour a pad, erect a steel column (box section or UC) with a base plate and a cap plate of the size and thickness the engineer specifies, bolted down and fire protected.",
    fields: [cnt("count", "Columns", 1, 6), m("height", "Column height", 2.4, 6),
      pick("section", "Column", [["shs_100x100x5", "SHS 100 × 100 × 5"], ["shs_80x80x5", "SHS 80 × 80 × 5"], ["shs_90x90x5", "SHS 90 × 90 × 5"], ["shs_100x100x6_3", "SHS 100 × 100 × 6.3"], ["shs_120x120x6_3", "SHS 120 × 120 × 6.3"],
        ["shs_150x150x6_3", "SHS 150 × 150 × 6.3"], ["shs_150x150x8", "SHS 150 × 150 × 8"], ["beam_152x152", "UC 152 × 152 × 23"], ["uc_152x152x30", "UC 152 × 152 × 30"], ["beam_203x203", "UC 203 × 203 × 46"]], "shs_100x100x5"),
      pick("baseSize", "Base plate (bottom)", [["150", "150 × 150"], ["200", "200 × 200"], ["250", "250 × 250"], ["300", "300 × 300"], ["NONE", "No base plate"]], "250"),
      pick("baseT", "Base plate thickness", [["8", "8 mm"], ["10", "10 mm"], ["12", "12 mm"], ["15", "15 mm"], ["20", "20 mm"], ["25", "25 mm"]], "15"),
      pick("capSize", "Cap plate (top)", [["150", "150 × 150"], ["200", "200 × 200"], ["250", "250 × 250"], ["300", "300 × 300"], ["NONE", "No cap plate"]], "200"),
      pick("capT", "Cap plate thickness", [["8", "8 mm"], ["10", "10 mm"], ["12", "12 mm"], ["15", "15 mm"], ["20", "20 mm"], ["25", "25 mm"]], "12"),
      yes("pad", "Pad foundation (dig & pour)", true), yes("fire", "Fire protection (boxed in fire board)", true)],
    build(ctx, v) {
      const S = "Structure", c = n(v, "count"), h = n(v, "height");
      if (b(v, "pad")) { ctx.material(S, "concrete_c25", qty2(c * 0.6), `${c} × 0.6 m³ pad`); ctx.labour(S, "pad_foundation", c, `${c}`); }
      ctx.material(S, s(v, "section"), qty2(c * h), `${c} × ${fmt(h)} m`);
      if (v.baseSize !== "NONE") { ctx.material(S, `plate_${s(v, "baseSize")}x${s(v, "baseSize")}x${s(v, "baseT")}`, c, `${c} base plate${c > 1 ? "s" : ""}`); ctx.material(S, "holding_down_bolts", c, `${c} × 4 bolts`); }
      if (v.capSize !== "NONE") ctx.material(S, `plate_${s(v, "capSize")}x${s(v, "capSize")}x${s(v, "capT")}`, c, `${c} cap plate${c > 1 ? "s" : ""}`);
      if (v.baseSize !== "NONE" || v.capSize !== "NONE") ctx.material(S, "column_weld_plates", c, `${c} column${c > 1 ? "s" : ""}`);
      ctx.labour(S, "column_fit", c, `${c}`);
      if (b(v, "fire")) { ctx.material("Making good", "plasterboard_fire", ceil(c * h * 0.5 / SHEET * 2), "2 layers round each column"); ctx.labour("Making good", "steel_fire_protect", qty2(c * h), `${fmt(c * h)} m of column`); }
      ctx.warn("Steel column: section, plates and pad size to the structural engineer's design.");
    } },
  { id: "manhole", label: "Move / rebuild a manhole", group: "Drains", keywords: "manhole inspection chamber drain move rebuild", outdoor: true,
    description: "New inspection chamber, drains reconnected and tested.",
    fields: [cnt("count", "Chambers", 1, 4)],
    build(ctx, v) { const S = "Drainage", c = n(v, "count"); ctx.material(S, "inspection_chamber", c, `${c}`); ctx.material(S, "drain_pipe", c * 3, `${c} × 3 m`); ctx.labour(S, "manhole_move", c, `${c}`); } },
  { id: "soakaway", label: "Soakaway", group: "Drains", keywords: "soakaway crate rainwater drainage flooding garden", outdoor: true,
    description: "Dig and install a crate soakaway with pipe from the downpipe.",
    fields: [cnt("count", "Soakaways", 1, 4), m("pipe", "Pipe run", 5, 30)],
    build(ctx, v) { const S = "Drainage", c = n(v, "count"); ctx.material(S, "soakaway_crate", c * 2, `${c} × 2 crates`); ctx.material(S, "drain_pipe", qty2(n(v, "pipe")), `${fmt(n(v, "pipe"))} m`); ctx.labour(S, "soakaway_build", c, `${c}`); ctx.labour(S, "drainage", qty2(n(v, "pipe")), `${fmt(n(v, "pipe"))} m`); } },
  // ======== Garden & outside
  { id: "driveway", label: "Driveway (block paving, resin, tarmac, gravel)", group: "Garden & outside", keywords: "driveway drive block paving resin bound tarmac gravel parking", outdoor: true,
    description: "Dig out, MOT sub-base, edging and the surface you choose; drainage channel if needed.",
    fields: [m2("area", "Area", 40, 400), pick("surface", "Surface", [["BLOCK", "Block paving"], ["RESIN", "Resin bound"], ["TARMAC", "Tarmac"], ["GRAVEL", "Gravel on grid"]]), m("edging", "Edging / kerbs", 20, 200), m("channel", "Drainage channel", 0, 30), cnt("skips", "Skips / muck-away loads", 2, 20)],
    build(ctx, v) { const G = "Groundworks", S = "Garden", a = qty2(n(v, "area")), sf = s(v, "surface"); ctx.labour(G, "excavate_reduce", a, `${fmt(a)} m² to 200 mm`); ctx.material(G, "hardcore_mot", qty2(a * 0.15 * 2), `${fmt(a)} m² × 150 mm × 2 t/m³`); ctx.material(G, "weed_membrane", ceil(a), `${fmt(a)} m²`); ctx.labour(G, "sub_base_lay", a, `${fmt(a)} m²`);
      if (sf === "BLOCK") { ctx.material(S, "block_paving", ceil(a * 1.05), `${fmt(a)} m² + 5%`); ctx.material(S, "sharp_sand", qty2(a * 0.05 * 1.6), `${fmt(a)} m² × 50 mm`); ctx.material(S, "kiln_sand", ceil(a / 10), `${fmt(a)} m² ÷ 10`); ctx.labour(S, "block_paving_lay", a, `${fmt(a)} m²`); }
      else if (sf === "RESIN") { ctx.material(S, "tarmac", ceil(a), `${fmt(a)} m² base course`); ctx.material(S, "resin_bound", ceil(a), `${fmt(a)} m²`); ctx.labour(S, "tarmac_lay", a, `${fmt(a)} m² base`); ctx.labour(S, "resin_drive", a, `${fmt(a)} m²`); }
      else if (sf === "TARMAC") { ctx.material(S, "tarmac", ceil(a), `${fmt(a)} m²`); ctx.labour(S, "tarmac_lay", a, `${fmt(a)} m²`); }
      else { ctx.material(S, "gravel_grid", ceil(a), `${fmt(a)} m²`); ctx.material(S, "gravel_decorative", ceil(a / 1.5), `${fmt(a)} m² ÷ 1.5 m² a bag`); ctx.labour(S, "gravel_lay", a, `${fmt(a)} m²`); }
      const e = qty2(n(v, "edging")); if (e) { ctx.material(S, "kerb_edging", e, `${fmt(e)} m`); ctx.material(S, "concrete_c25", qty2(e * 0.03), `${fmt(e)} m haunch`); ctx.labour(S, "kerb_lay", e, `${fmt(e)} m`); }
      const ch = qty2(n(v, "channel")); if (ch) { ctx.material(S, "drain_channel", ch, `${fmt(ch)} m`); ctx.labour(S, "drainage_channel", ch, `${fmt(ch)} m`); }
      const k = n(v, "skips"); if (k) ctx.material("Waste", "muck_away", k, `${k} loads`); ctx.material("Plant", "mini_digger", Math.max(1, ceil(a / 40)), `${fmt(a)} m² ÷ 40 m² a day`); } },
  { id: "gravel", label: "Gravel area / path", group: "Garden & outside", keywords: "gravel path chippings membrane garden path", outdoor: true,
    description: "Weed membrane, stabiliser grid and decorative gravel, with edging.",
    fields: [m2("area", "Area", 15, 300), m("edging", "Edging", 10, 100)],
    build(ctx, v) { const S = "Garden", a = qty2(n(v, "area")); ctx.material(S, "weed_membrane", ceil(a), `${fmt(a)} m²`); ctx.material(S, "gravel_grid", ceil(a), `${fmt(a)} m²`); ctx.material(S, "gravel_decorative", ceil(a / 1.5), `${fmt(a)} m² ÷ 1.5`); ctx.labour(S, "gravel_lay", a, `${fmt(a)} m²`); const e = qty2(n(v, "edging")); if (e) { ctx.material(S, "lawn_edging", e, `${fmt(e)} m`); ctx.labour(S, "kerb_lay", e, `${fmt(e)} m`); } } },
  { id: "garden_steps", label: "Garden steps", group: "Garden & outside", keywords: "steps garden steps paving steps levels", outdoor: true,
    description: "Steps built in blocks with slab treads.",
    fields: [cnt("steps", "Steps", 3, 20)],
    build(ctx, v) { const c = n(v, "steps"); ctx.material("Garden", "step_mat", c, `${c}`); mortar(ctx, "Garden", c, `${c}`); ctx.labour("Garden", "garden_steps", c, `${c}`); } },
  { id: "retaining_wall", label: "Retaining wall", group: "Garden & outside", keywords: "retaining wall sleepers block wall level change garden", outdoor: true,
    description: "Sleeper retaining wall up to 600 mm, or block wall up to 900 mm rendered and capped.",
    fields: [m("length", "Length", 6, 60), pick("type", "Wall", [["SLEEPER", "Sleepers up to 600 mm"], ["BLOCK", "Block up to 900 mm"]])],
    build(ctx, v) { const S = "Garden", L = qty2(n(v, "length")); if (v.type === "SLEEPER") { ctx.material(S, "sleepers", qty2(L * 3), `${fmt(L)} m × 3 high`); ctx.material(S, "postcrete", ceil(L / 1.2), "posts"); ctx.labour(S, "retaining_sleeper", L, `${fmt(L)} m`); } else { ctx.material(S, "retaining_block_mat", L, `${fmt(L)} m`); ctx.labour(S, "retaining_block", L, `${fmt(L)} m`); } } },
  { id: "raised_beds", label: "Raised sleeper beds", group: "Garden & outside", keywords: "raised bed sleepers planter vegetable bed", outdoor: true,
    description: "Sleeper raised beds filled with topsoil and compost.",
    fields: [m("length", "Total sleeper run", 8, 60), yes("fill", "Fill with topsoil", true)],
    build(ctx, v) { const S = "Garden", L = qty2(n(v, "length")); ctx.material(S, "sleepers", qty2(L * 2), `${fmt(L)} m × 2 high`); ctx.labour(S, "raised_bed", L, `${fmt(L)} m`); if (b(v, "fill")) { ctx.material(S, "topsoil", ceil(L * 0.12), `${fmt(L)} m × ≈ 0.1 m³`); ctx.material(S, "compost", ceil(L / 2), `${fmt(L)} m ÷ 2`); } } },
  { id: "trees", label: "Trees: fell, prune, plant, stump", group: "Garden & outside", keywords: "tree surgeon fell tree remove tree prune stump grind plant tree", outdoor: true,
    description: "Tree work by the tree: fell small or large, crown reduce, grind stumps, plant new trees.",
    fields: [cnt("small", "Fell small (under 5 m)", 1, 20), cnt("large", "Fell large (over 5 m)", 0, 10), cnt("prune", "Crown reduce / prune", 0, 20), cnt("stumps", "Grind stumps", 0, 20), cnt("plant", "Plant new trees", 0, 20)],
    build(ctx, v) { const S = "Garden"; const k = (f: string, lab: string) => { const c = n(v, f); if (c) ctx.labour(S, lab, c, `${c}`); }; k("small", "tree_fell_small"); k("large", "tree_fell_large"); k("prune", "tree_prune"); k("stumps", "stump_grind"); const p = n(v, "plant"); if (p) { ctx.material(S, "tree_standard", p, `${p}`); ctx.labour(S, "tree_plant", p, `${p}`); } const loads = ceil((n(v, "small") * 0.5 + n(v, "large") * 2 + n(v, "prune") * 0.5)); if (loads) ctx.material("Waste", "green_waste", loads, `${loads} loads`); } },
  { id: "hedge", label: "Plant or trim a hedge", group: "Garden & outside", keywords: "hedge hedging plant trim cut", outdoor: true,
    description: "Plant new hedging (5 a metre) or trim an existing hedge and clear the cuttings.",
    fields: [m("plant", "New hedge", 0, 100), m("trim", "Hedge to trim", 10, 200)],
    build(ctx, v) { const S = "Garden", p = qty2(n(v, "plant")), t = qty2(n(v, "trim")); if (p) { ctx.material(S, "hedge_plants", p, `${fmt(p)} m`); ctx.material(S, "compost", ceil(p / 3), `${fmt(p)} m ÷ 3`); ctx.labour(S, "hedge_plant", p, `${fmt(p)} m`); } if (t) ctx.labour(S, "hedge_trim", t, `${fmt(t)} m`); } },
  { id: "garden_gate", label: "Garden gate", group: "Garden & outside", keywords: "gate garden gate side gate posts", outdoor: true,
    description: "Hang a garden gate on new posts with ironmongery.",
    fields: [cnt("count", "Gates", 1, 5)],
    build(ctx, v) { const c = n(v, "count"); ctx.material("Garden", "garden_gate", c, `${c}`); ctx.material("Garden", "postcrete", c * 4, `${c} × 4`); ctx.labour("Garden", "gate_fit", c, `${c}`); } },
  { id: "pergola", label: "Pergola", group: "Garden & outside", keywords: "pergola garden structure timber", outdoor: true,
    description: "Timber pergola on posts set in concrete.",
    fields: [cnt("count", "Pergolas", 1, 3)],
    build(ctx, v) { const c = n(v, "count"); ctx.material("Garden", "pergola_kit", c, `${c}`); ctx.material("Garden", "postcrete", c * 6, `${c} × 6`); ctx.labour("Garden", "pergola_build", c, `${c}`); } },
  { id: "shed", label: "Shed / summerhouse with base", group: "Garden & outside", keywords: "shed summerhouse base garden building concrete base", outdoor: true,
    description: "Concrete base, then the client's shed or summerhouse assembled.",
    fields: [m2("base", "Base area", 6, 40), yes("assemble", "Assemble the client's shed", true)],
    build(ctx, v) { const S = "Garden", a = qty2(n(v, "base")); ctx.material(S, "concrete_c25", qty2(a * 0.1), `${fmt(a)} m² × 100 mm`); ctx.material(S, "hardcore_mot", qty2(a * 0.1 * 2), `${fmt(a)} m² × 100 mm`); ctx.material(S, "dpm", ceil(a), `${fmt(a)} m²`); ctx.labour(S, "shed_base", a, `${fmt(a)} m²`); if (b(v, "assemble")) ctx.labour(S, "shed_install", 1, "1"); } },
  { id: "garden_lights", label: "Garden lighting", group: "Garden & outside", keywords: "garden lights outdoor lighting spike lights wall lights", outdoor: true,
    description: "Outdoor light points with fittings, armoured cable in a trench where needed.",
    fields: [cnt("lights", "Lights", 4, 30), m("trench", "Armoured cable trench", 10, 80)],
    build(ctx, v) { const S = "Electrics", l = n(v, "lights"), t = qty2(n(v, "trench")); ctx.material(S, "garden_light", l, `${l}`); ctx.labour(S, "elec_outside", l, `${l}`); if (t) { ctx.material(S, "swa_cable", t, `${fmt(t)} m`); ctx.material(S, "duct_sleeve", t, `${fmt(t)} m`); ctx.labour("Groundworks", "swa_trench", t, `${fmt(t)} m`); } ctx.labour(S, "elec_certificate", 1, "certificate"); } },
  { id: "irrigation", label: "Irrigation", group: "Garden & outside", keywords: "irrigation watering drip line timer garden", outdoor: true,
    description: "Drip-line irrigation zones on a timer.",
    fields: [cnt("zones", "Zones", 2, 10)],
    build(ctx, v) { const z = n(v, "zones"); ctx.material("Garden", "irrigation_kit", z, `${z}`); ctx.labour("Garden", "irrigation_zone", z, `${z}`); } },
  { id: "outdoor_kitchen", label: "Outdoor kitchen / BBQ area", group: "Garden & outside", keywords: "outdoor kitchen bbq barbecue pizza oven garden kitchen", outdoor: true,
    description: "Masonry outdoor kitchen with worktop – appliances by the client.",
    fields: [cnt("count", "Outdoor kitchens", 1, 2)],
    build(ctx, v) { const c = n(v, "count"); ctx.material("Garden", "outdoor_kitchen_mat", c, `${c}`); ctx.labour("Garden", "outdoor_kitchen", c, `${c}`); } },
  { id: "lawn_care", label: "Lawn renovation", group: "Garden & outside", keywords: "lawn care scarify aerate top dress feed grass", outdoor: true,
    description: "Scarify, aerate, top-dress and feed the lawn.",
    fields: [m2("area", "Lawn area", 50, 1000)],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.material("Garden", "topsoil", ceil(a / 40), `${fmt(a)} m² ÷ 40`); ctx.labour("Garden", "lawn_care", a, `${fmt(a)} m²`); } },
  { id: "exterior_clean", label: "Exterior cleaning", group: "Garden & outside", keywords: "window cleaning soft wash render clean upvc clean fascia clean", outdoor: true,
    description: "Windows, soft-wash render / brick, uPVC fascias & soffits.",
    fields: [cnt("windows", "Windows", 10, 60), m2("softwash", "Soft-wash walls", 0, 400), m("upvc", "Fascias / soffits", 0, 100)],
    build(ctx, v) { const S = "Exterior cleaning", w = n(v, "windows"), sw = qty2(n(v, "softwash")), u = qty2(n(v, "upvc")); if (w) ctx.labour(S, "window_clean", w, `${w}`); if (sw) { ctx.material(S, "biocide", ceil(sw / 50), `${fmt(sw)} m² ÷ 50`); ctx.labour(S, "softwash", sw, `${fmt(sw)} m²`); } if (u) ctx.labour(S, "upvc_clean", u, `${fmt(u)} m`); } },
  // ======== Fees, surveys & hire
  { id: "fees", label: "Fees: engineer, Building Control, party wall, surveys", group: "Fees & surveys", keywords: "structural engineer building control party wall surveyor asbestos survey damp survey fees calculations planning",
    description: "Professional fees on their own: structural engineer, Building Control, party wall, asbestos or damp survey, planning / lawful development.",
    fields: [yes("engineer", "Structural engineer", true), yes("bc", "Building Control", true), cnt("partyWall", "Party wall – neighbours", 0, 4), yes("asbestos", "Asbestos survey", false), yes("damp", "Damp survey", false), pick("planning", "Planning", [["NONE", "None"], ["ldc_fee", "Lawful development certificate"], ["planning_fee", "Householder planning"], ["prior_approval_fee", "Prior approval"]], "NONE")],
    build(ctx, v) { const S = "Fees & surveys"; if (b(v, "engineer")) ctx.material(S, "structural_engineer", 1, "1"); if (b(v, "bc")) ctx.material(S, "building_control", 1, "1"); const p = n(v, "partyWall"); if (p) ctx.material(S, "party_wall", p, `${p}`); if (b(v, "asbestos")) ctx.material(S, "asbestos_survey", 1, "1"); if (b(v, "damp")) ctx.material(S, "damp_survey", 1, "1"); if (v.planning !== "NONE") ctx.material(S, s(v, "planning"), 1, "1"); } },
  { id: "plant_hire", label: "Plant & equipment hire", group: "Waste & site", keywords: "hire props acrow mini digger access platform cherry picker plant hire",
    description: "Acrow props, mini digger, access platform – by the week or day.",
    fields: [cnt("propsWeeks", "Props (set) – weeks", 1, 20), cnt("diggerDays", "Mini digger – days", 0, 30), cnt("platformDays", "Access platform – days", 0, 30)],
    build(ctx, v) { const S = "Plant", p = n(v, "propsWeeks"), d = n(v, "diggerDays"), a = n(v, "platformDays"); if (p) ctx.material(S, "props_hire", p, `${p} weeks`); if (d) ctx.material(S, "mini_digger", d, `${d} days`); if (a) ctx.material(S, "access_platform", a, `${a} days`); } },
  // ======== Added Dec 2026: single jobs people ask for on their own
  { id: "window_opening_new", label: "Form a new window opening (structural only)", group: "Structural", keywords: "new window opening cut window hole outside wall lintel structural only form opening", dusty: true, structural: true,
    description: "Cut a new window opening in an outside wall: props, cut out, lintel, cavity closers and DPC, made good inside and out. The window itself is a separate job (or tick it here).",
    fields: [cnt("count", "Openings", 1, 10), m("width", "Opening width", 1.2, 4), pick("wall", "Wall", [["CAVITY", "Cavity wall (lintel L1/S)"], ["SOLID", "Solid 9\" wall (2 lintels)"]]),
      pick("window", "Window in it", [["NONE", "No window – opening only"], ...windowOptions], "NONE"), yes("board", "Window board", true), cnt("skips", "Skips", 0, 5)],
    build(ctx, v) {
      const c = n(v, "count"), W = n(v, "width"), S = "Structural", lin = qty2(c * (W + 0.3)), label = `${c} × ${fmt(W)} m opening${c > 1 ? "s" : ""}`;
      if (v.wall === "SOLID") ctx.material(S, "lintel_solid_l9", ceil(c * 2), `${c} × 2 (inner & outer)`); else ctx.material(S, "lintel", lin, `${c} × (${fmt(W)} m + 2 × 150 mm bearings)`);
      ctx.material(S, "cavity_closer", ceil(c * (W + 2.4) / 2.44 * 2.44), `${c} × (width + 2 sides) round the opening`);
      ctx.material(S, "dpc_hyload", Math.max(1, ceil(c / 4)), `${c} openings`);
      ctx.material(S, "props_hire", 1, "1 week");
      ctx.material("Making good", "bonding_plaster", c * 2, `${c} × 2 bags`); ctx.material("Making good", "multifinish", c, `${c} bag${c > 1 ? "s" : ""}`);
      ctx.labour(S, "window_opening_form", c, label);
      spoil(ctx, S, c * W * 1.2 * 0.3, "masonry");
      if (s(v, "window") !== "NONE") { ctx.material("Windows & outside doors", s(v, "window"), c, `${c}`); ctx.material("Windows & outside doors", "window_fixings_kit", c, `${c}`); ctx.labour("Windows & outside doors", "window_fit", c, `${c}`); }
      if (b(v, "board")) { ctx.material("Windows & outside doors", "window_board", c, `${c}`); ctx.labour("Windows & outside doors", "window_board_fit", c, `${c}`); }
      skipLine(ctx, "Waste", n(v, "skips"));
      ctx.warn(`${label}: check with Building Control (and the engineer if it is wider than 1.2 m or near a corner) before cutting.`);
    } },
  { id: "window_to_door", label: "Turn a window into a door opening", group: "Structural", keywords: "window to door drop sill lower window opening back door french doors patio opening structural", dusty: true, structural: true,
    description: "Cut the wall out below an existing window down to floor level for a door – closers, threshold and making good. Door is a separate job or picked here.",
    fields: [cnt("count", "Openings", 1, 5), yes("widen", "Widen the opening too (new lintel)", false), m("widenBy", "Widen by", 0.6, 3), pick("door", "Door in it", [["NONE", "No door – opening only"], ["patio_door_upvc", "uPVC French / patio doors"], ["door_composite", "Composite back door"]], "NONE")],
    build(ctx, v) {
      const c = n(v, "count"), S = "Structural";
      ctx.labour(S, "window_to_door", c, `${c} opening${c > 1 ? "s" : ""}`); ctx.material(S, "cavity_closer", ceil(c * 2.2), `${c} × 2 sides`); ctx.material(S, "dpc_hyload", 1, "threshold DPC");
      ctx.material("Making good", "bonding_plaster", c * 2, `${c} × 2 bags`); ctx.material("Making good", "multifinish", c, `${c}`);
      if (b(v, "widen")) { const w = n(v, "widenBy"); ctx.labour(S, "opening_widen", qty2(c * w), `${c} × ${fmt(w)} m wider`); ctx.material(S, "lintel", qty2(c * 2.2), `${c} × new lintel`); ctx.material(S, "props_hire", 1, "1 week"); }
      spoil(ctx, S, c * 0.4, "masonry");
      if (s(v, "door") !== "NONE") { ctx.material("Windows & outside doors", s(v, "door"), c, `${c}`); ctx.material("Windows & outside doors", "window_fixings_kit", c, `${c}`); ctx.labour("Windows & outside doors", s(v, "door") === "door_composite" ? "front_door_replace" : "patio_door_replace", c, `${c}`); }
      ctx.warn("Window to door: Building Control notice needed; check the drop does not cut a DPC or a drain run.");
    } },
  { id: "opening_widen", label: "Widen an existing doorway or opening", group: "Structural", keywords: "widen doorway enlarge opening wider door opening new lintel steel structural", dusty: true, structural: true,
    description: "Make an existing doorway or opening wider: props, cut back, new lintel or steel, making good.",
    fields: [m("by", "Widen by", 0.6, 4), m("newSpan", "New total width", 1.5, 6), pick("support", "Support", [["LINTEL", "Concrete / steel lintel"], ["STEEL", "Steel beam on padstones"]])],
    build(ctx, v) {
      const by = n(v, "by"), span = n(v, "newSpan"), S = "Structural";
      ctx.labour(S, "opening_widen", qty2(by), `${fmt(by)} m wider`);
      if (v.support === "STEEL") { ctx.material(S, "beam_152x89", qty2(span + 0.3), `${fmt(span)} m + bearings`); ctx.material(S, "padstone", 2, "2 ends"); ctx.material(S, "dry_pack", 2, "2 ends"); ctx.material(S, "beam_transport", 1, "delivery"); }
      else ctx.material(S, "lintel", qty2(span + 0.3), `${fmt(span)} m + bearings`);
      ctx.material(S, "props_hire", 1, "1 week"); ctx.material("Making good", "bonding_plaster", 2, "both sides"); ctx.material("Making good", "multifinish", 1, "1 bag");
      spoil(ctx, S, by * 2.1 * 0.23, "masonry");
      if (v.support === "STEEL") ctx.warn("Widened opening on a steel: engineer's calcs and Building Control needed.");
    } },
  { id: "roof_refelt", label: "Re-felt & re-batten (re-use the same tiles)", group: "Roof", keywords: "refelt re-felt rebatten re-batten new felt membrane battens reuse tiles same tiles relay roof leak", outdoor: true,
    description: "Strip the tiles or slates carefully and stack them, new breathable membrane and treated battens, then re-lay the same tiles with replacements for breakages. Ridge re-bedded or dry-fixed.",
    fields: [m2("area", "Roof area", 40), pick("type", "Covering", [["CONCRETE", "Concrete interlocking tiles"], ["SLATE", "Natural slate"], ["PLAIN", "Clay plain tiles"]]), m("ridge", "Ridge / hip length", 6, 50),
      pick("ridgeFix", "Ridge", [["dry", "Dry ridge system"], ["bed", "Re-bed in mortar"]]), yes("eaves", "Eaves protector trays", true), m("eavesLen", "Eaves length", 8, 60), pick("replace", "Replacement tiles", [["5", "5% (normal)"], ["10", "10% (old / brittle)"], ["15", "15% (slates, poor)"]]), yes("scaffold", "Scaffold (by area)", true), cnt("skips", "Skips", 1, 5)],
    build(ctx, v) {
      const a = qty2(n(v, "area")), t = s(v, "type"), S = "Roof tiling", pct = Number(v.replace) || 5;
      const [key, per, gauge] = t === "SLATE" ? ["slate_natural", 20, 5] : t === "PLAIN" ? ["tile_clay_plain", 60, 10] : ["tile_concrete", 10, 3.2];
      ctx.labour("Roof strip-out", "roof_strip_reuse", a, `${fmt(a)} m² stripped & stacked`);
      ctx.material(S, "breather_membrane", ceil(a * 1.15), `${fmt(a)} m² + laps`);
      ctx.material(S, "batten_25x50", ceil(a * gauge), `${fmt(a)} m² × ${gauge} m a m²`);
      ctx.material(S, "slate_nails", ceil(a), `${fmt(a)} m²`);
      ctx.material(S, key, ceil(a * per * pct / 100), `${fmt(a)} m² × ${per} a m² × ${pct}% replacements`);
      ctx.labour(S, "roof_relay_reuse", a, `${fmt(a)} m² re-laid`);
      const r = n(v, "ridge"); if (r) { if (v.ridgeFix === "dry") { ctx.material(S, "dry_ridge", qty2(r), `${fmt(r)} m`); } else { ctx.material(S, "mortar_cement", Math.max(1, ceil(r / 4)), `${fmt(r)} m`); } ctx.labour(S, "ridge_rebed", qty2(r), `${fmt(r)} m`); }
      if (b(v, "eaves")) { const e = n(v, "eavesLen"); ctx.material(S, "eaves_protector", ceil(e / 1.5), `${fmt(e)} m ÷ 1.5 m`); }
      if (b(v, "scaffold")) ctx.material("Scaffolding", "scaffold_area", ceil(a * 0.8), `≈ ${fmt(a)} m² × 0.8 elevation`);
      skipLine(ctx, "Waste", n(v, "skips"));
    } },
  { id: "dry_verge", label: "Fit dry verge (replace mortar verge)", group: "Roof", keywords: "dry verge gable verge mortar verge falling out", outdoor: true,
    description: "Take off the old mortar verge and fit a dry verge system.",
    fields: [m("length", "Verge length", 8, 60)],
    build(ctx, v) { const L = qty2(n(v, "length")), S = "Roof tiling"; ctx.material(S, "dry_ridge", L, `${fmt(L)} m`); ctx.labour(S, "dry_verge_fit", L, `${fmt(L)} m`); } },
  { id: "eaves_repair", label: "Repair rotten eaves felt", group: "Roof", keywords: "eaves felt rotten felt gutter leak eaves protector", outdoor: true,
    description: "Lift the bottom courses, fit eaves protector trays and a felt strip, re-lay.",
    fields: [m("length", "Eaves length", 8, 60)],
    build(ctx, v) { const L = qty2(n(v, "length")), S = "Roof tiling"; ctx.material(S, "eaves_protector", ceil(L / 1.5), `${fmt(L)} m ÷ 1.5 m`); ctx.material(S, "breather_membrane", ceil(L * 0.6), `${fmt(L)} m × 0.6 m strip`); ctx.labour(S, "eaves_repair", L, `${fmt(L)} m`); } },
  { id: "flat_roof_repair", label: "Patch repair a flat roof", group: "Roof", keywords: "flat roof leak patch repair felt blister garage roof", outdoor: true,
    description: "Cut out the failed area, prime and torch-on a patch.",
    fields: [cnt("count", "Patches", 1, 10)],
    build(ctx, v) { const c = n(v, "count"), S = "Flat roof covering"; ctx.material(S, "bitumen_primer_1l", c, `${c}`); ctx.material(S, "torch_capsheet", Math.max(1, ceil(c / 4)), `${c} patches`); ctx.labour(S, "flat_roof_patch", c, `${c}`); } },
  { id: "chimney_cap", label: "Cap or cowl a chimney", group: "Roof", keywords: "chimney cap cowl pot bird guard rain cap disused chimney", outdoor: true,
    description: "Cap or cowl chimney pots (vented), from roof access.",
    fields: [cnt("count", "Pots", 1, 8), yes("access", "Chimney scaffold", true)],
    build(ctx, v) { const c = n(v, "count"); ctx.labour("Roof tiling", "chimney_cap_fit", c, `${c}`); ctx.material("Roof tiling", "vent_tile", c, `${c} vented caps`); if (b(v, "access")) ctx.material("Scaffolding", "chimney_scaffold", 1, "roof access"); } },
  { id: "radiator_hang", label: "Hang radiators only (client supplies)", group: "Plumbing & heating", keywords: "hang radiator fit radiator client supplied customer supplied radiator only swap like for like",
    description: "Fit radiators the client supplies onto the existing pipework: brackets, valves (ours or theirs), connect, fill, bleed and balance.",
    fields: [cnt("count", "Radiators", 1, 20), yes("valves", "We supply the valves", true), yes("trv", "Thermostatic valves (TRV)", true), yes("adjust", "Pipe tails need adjusting", false)],
    build(ctx, v) {
      const c = n(v, "count"), S = "Radiators";
      if (b(v, "valves")) ctx.material(S, b(v, "trv") ? "trv_valve" : "rad_valves", c, `${c}`);
      if (b(v, "adjust")) { ctx.material(S, "pipe_cu_15", c * 2, `${c} × 2 m`); ctx.material(S, "elbow90_15_cu", c * 4, `${c} × 4`); }
      ctx.material(S, "inhibitor", 1, "top up");
      ctx.labour(S, "radiator_hang", c, `${c} radiator${c > 1 ? "s" : ""} (supplied by the client)`);
    } },
  { id: "trv_fit", label: "Fit thermostatic radiator valves (TRVs)", group: "Plumbing & heating", keywords: "trv thermostatic radiator valve valves swap",
    description: "Drain down, swap valves for TRVs, refill with inhibitor.",
    fields: [cnt("count", "Radiators", 4, 30)],
    build(ctx, v) { const c = n(v, "count"), S = "Radiators"; ctx.material(S, "trv_valve", c, `${c}`); ctx.material(S, "inhibitor", 1, "refill"); ctx.labour(S, "trv_fit", c, `${c}`); } },
  { id: "magnetic_filter", label: "Fit a magnetic system filter", group: "Plumbing & heating", keywords: "magnetic filter magnaclean boiler filter sludge",
    description: "Magnetic filter on the boiler return with inhibitor.",
    fields: [],
    build(ctx) { ctx.material("Plumbing & heating second fix", "magnetic_filter", 1, "1"); ctx.material("Plumbing & heating second fix", "inhibitor", 1, "1"); ctx.labour("Plumbing & heating second fix", "magnetic_filter_fit", 1, "1"); } },
  { id: "tap_replace", label: "Replace taps", group: "Plumbing & heating", keywords: "tap taps mixer basin tap kitchen tap bath tap dripping",
    description: "Replace basin, bath or kitchen taps with new connectors.",
    fields: [cnt("count", "Taps / mixers", 1, 10), pick("type", "Tap", [["basin_mixer", "Basin mixer"], ["kitchen_mixer", "Kitchen mixer"], ["bath_shower_mixer", "Bath / shower mixer"], ["CLIENT", "Client supplies"]])],
    build(ctx, v) { const c = n(v, "count"), S = "Sanitaryware"; if (v.type !== "CLIENT") ctx.material(S, s(v, "type"), c, `${c}`); ctx.material(S, "flexi_connector", c * 2, `${c} × 2`); ctx.labour(S, "tap_replace", c, `${c}`); } },
  { id: "wc_repair", label: "Repair a toilet (flush / fill valve)", group: "Plumbing & heating", keywords: "toilet repair running toilet flush not working fill valve syphon cistern",
    description: "Replace flush or fill valve, washer or seat.",
    fields: [cnt("count", "Toilets", 1, 5), yes("seat", "New seat", false)],
    build(ctx, v) { const c = n(v, "count"), S = "Sanitaryware"; ctx.material(S, "plumbing_sundries", c, `${c}`); if (b(v, "seat")) ctx.material(S, "toilet_seat", c, `${c}`); ctx.labour(S, "wc_repair", c, `${c}`); } },
  { id: "leak_repair", label: "Find & fix a leak (call-out)", group: "Plumbing & heating", keywords: "leak leaking pipe drip call out emergency plumber burst",
    description: "Call-out, first hour and small parts. Extra time on a day rate.",
    fields: [cnt("count", "Call-outs", 1, 5)],
    build(ctx, v) { const c = n(v, "count"); ctx.material("Plumbing & heating second fix", "plumbing_sundries", c, `${c}`); ctx.labour("Plumbing & heating second fix", "leak_repair", c, `${c}`); } },
  { id: "elec_wall_lights", label: "Wall lights only", group: "Electrics", keywords: "wall light wall lights sconce lighting point",
    description: "New wall light points: chase, cable, box, connect; fittings ours or the client's.",
    fields: [cnt("count", "Wall lights", 2, 30), yes("fittingsByClient", "Client supplies the fittings", true)],
    build(ctx, v) { electricsItems(ctx, "Electrical first fix", { wallLights: n(v, "count") }, { label: "wall lights", fittingsByClient: b(v, "fittingsByClient") }); const c = n(v, "count"); ctx.labour("Making good", "make_good_chases", c, `${c} points`); ctx.material("Making good", "bonding_plaster", 1, "1 bag"); } },
  { id: "elec_downlights", label: "Downlights / spotlights only", group: "Electrics", keywords: "downlights spotlights spots led recessed ceiling lights",
    description: "Cut out, wire and fit recessed downlights.",
    fields: [cnt("count", "Downlights", 6, 60), yes("fittingsByClient", "Client supplies the fittings", false)],
    build(ctx, v) { electricsItems(ctx, "Electrical first fix", { downlights: n(v, "count") }, { label: "downlights", fittingsByClient: b(v, "fittingsByClient") }); } },
  { id: "elec_outside_lights", label: "Outside lights & sockets", group: "Electrics", keywords: "outside light outdoor socket external light security light pir garden socket",
    description: "Outside lights and weatherproof sockets.",
    fields: [cnt("lights", "Outside lights", 2, 20), cnt("sockets", "Outdoor sockets", 1, 10), yes("fittingsByClient", "Client supplies the light fittings", false)],
    build(ctx, v) { electricsItems(ctx, "Electrical first fix", { outside: n(v, "lights"), outdoorSockets: n(v, "sockets") }, { label: "outside", fittingsByClient: b(v, "fittingsByClient") }); } },
  { id: "elec_cooker_circuit", label: "Cooker / hob circuit", group: "Electrics", keywords: "cooker circuit hob induction oven 45a switch",
    description: "New cooker circuit with 45 A switch.",
    fields: [cnt("count", "Circuits", 1, 3)],
    build(ctx, v) { const c = n(v, "count"), S = "Electrical first fix"; ctx.material(S, "cable_6", c * 15, `${c} × 15 m`); ctx.material(S, "cooker_switch", c, `${c}`); ctx.material(S, "rcbo", c, `${c}`); ctx.labour(S, "elec_cooker", c, `${c}`); } },
  { id: "elec_shower_circuit", label: "Electric shower circuit", group: "Electrics", keywords: "electric shower circuit 10mm pull cord switch",
    description: "10 mm circuit, RCBO and 45 A pull switch for an electric shower.",
    fields: [m("run", "Cable run", 15, 40)],
    build(ctx, v) { const S = "Electrical first fix", r = n(v, "run"); ctx.material(S, "cable_10", qty2(r), `${fmt(r)} m`); ctx.material(S, "rcbo", 1, "1"); ctx.labour(S, "elec_shower_circuit", 1, "1"); } },
  { id: "door_hang_only", label: "Hang doors only (no frame / lining)", group: "Carpentry & joinery", keywords: "hang door door change swap door only no frame lining existing frame replace internal door",
    description: "Hang new door leaves in the existing frames: trim, hinges, latch and handle. Doors ours or the client's.",
    fields: [cnt("count", "Doors", 1, 30), pick("door", "Door", [["CLIENT", "Client supplies"], ...doorOptions], "door_moulded_4p"), yes("ironmongery", "New hinges, latch & handle", true)],
    build(ctx, v) { const c = n(v, "count"), S = "Doors & carpentry"; if (v.door !== "CLIENT") ctx.material(S, s(v, "door"), c, `${c}`); if (b(v, "ironmongery")) { ctx.material(S, "hinges_pair", c, `${c}`); ctx.material(S, "handle_set", c, `${c}`); } ctx.labour(S, "door_hang_only", c, `${c} door${c > 1 ? "s" : ""}`); } },
  { id: "ironmongery", label: "Change door handles & locks", group: "Carpentry & joinery", keywords: "door handles locks latch ironmongery hinges change handles",
    description: "Change handles, latches or locks on existing doors.",
    fields: [cnt("count", "Doors", 6, 40), pick("handle", "Handles", [["handle_set", "Standard"], ["handle_satin", "Satin chrome"], ["handle_black", "Matt black"], ["handle_brass", "Brass"], ["CLIENT", "Client supplies"]])],
    build(ctx, v) { const c = n(v, "count"), S = "Doors & carpentry"; if (v.handle !== "CLIENT") ctx.material(S, s(v, "handle"), c, `${c}`); ctx.material(S, "tubular_latch", c, `${c}`); ctx.labour(S, "ironmongery_fit", c, `${c}`); } },
  { id: "spindles", label: "Replace stair spindles & handrail", group: "Carpentry & joinery", keywords: "stair spindles balustrade banister handrail newel staircase",
    description: "New spindles, handrail and baserail on an existing staircase.",
    fields: [cnt("flights", "Flights", 1, 4), cnt("spindles", "Spindles a flight", 14, 40), cnt("newels", "New newel posts", 0, 6)],
    build(ctx, v) { const f = n(v, "flights"), sp = f * n(v, "spindles"), nw = n(v, "newels"), S = "Doors & carpentry"; ctx.material(S, "stair_spindle", sp, `${f} × ${n(v, "spindles")}`); ctx.material(S, "stair_baserail", f, `${f}`); ctx.material(S, "balustrade_kit", f, `${f} handrail kits`); if (nw) ctx.material(S, "newel_post", nw, `${nw}`); ctx.labour(S, "spindles_replace", f, `${f} flight${f > 1 ? "s" : ""}`); } },
  { id: "hallway_paint", label: "Paint a hallway, stairs & landing", group: "Decorating", keywords: "hallway hall stairs landing stairwell paint decorate hall stairs and landing",
    description: "Hall, stairs and landing: walls, ceilings, stair spindles & strings, doors and skirting, with stairwell access (stair platform) included.",
    fields: [pick("size", "Size", [["SMALL", "Small terrace / flat (2 floors)"], ["MEDIUM", "Semi / 3-bed (2 floors)"], ["LARGE", "Large / 3 floors"]], "MEDIUM"), cnt("doors", "Doors (both sides + frame)", 6, 20),
      yes("stairs", "Paint the staircase (spindles, strings, handrail)", true), pick("system", "Wall paint", paintSystemOptions, "DURABLE"), pick("prep", "Prep", [["STANDARD", "Normal"], ["HEAVY", "Heavy (lots of filling)"]]), yes("radiator", "Radiator off & on", true)],
    build(ctx, v) {
      const sz = s(v, "size"), [walls, ceilings, skirt, flights] = sz === "SMALL" ? [45, 10, 18, 1] : sz === "LARGE" ? [110, 24, 40, 2] : [70, 15, 26, 1];
      paint(ctx, "Decoration", { label: "hall, stairs & landing", walls, ceilings, skirting: skirt, doors: n(v, "doors"), stairs: b(v, "stairs") ? flights : 0, radiators: b(v, "radiator") ? 1 : 0, system: s(v, "system"), prep: s(v, "prep") as "STANDARD", rooms: 2 });
      ctx.labour("Decoration", "stairwell_access", 1, "stair platform / staging");
      if (b(v, "radiator")) ctx.labour("Decoration", "radiator_off_on", 1, "hall radiator");
    } },
  { id: "exterior_wood_paint", label: "Paint outside woodwork (windows, doors, fascias)", group: "Decorating", keywords: "exterior paint outside windows front door fascia barge board timber woodwork gloss",
    description: "Prep, prime bare timber and two coats to outside windows, doors and fascia boards.",
    fields: [cnt("items", "Windows / doors", 6, 40), m("fascia", "Fascia / bargeboard", 0, 80)],
    build(ctx, v) { const c = n(v, "items"), f = qty2(n(v, "fascia")), S = "Decoration"; ctx.material(S, "wood_premium_25l", Math.max(1, ceil((c * 1.5 + f * 0.25) * 2 / 12 / 2.5)), `${c} × 1.5 m² + ${fmt(f)} m × 0.25 m, 2 coats`); ctx.material(S, "knotting_primer", Math.max(1, ceil(c / 6)), "bare spots"); ctx.material(S, "filler_caulk", 1, "1"); ctx.labour(S, "paint_exterior_wood", c + ceil(f / 4), `${c} items + ${fmt(f)} m fascia ÷ 4 m`); } },
  { id: "artex_skim", label: "Skim over artex ceilings", group: "Plastering", keywords: "artex textured ceiling skim over cover artex",
    description: "Seal and skim over artex (tested for asbestos first).",
    fields: [m2("area", "Area", 12, 300)],
    build(ctx, v) { const a = qty2(n(v, "area")), S = "Plastering"; ctx.material(S, "pva_bond", Math.max(1, ceil(a / 40)), `${fmt(a)} m²`); ctx.material(S, "multifinish", ceil(a / 8), `${fmt(a)} m² ÷ 8 m² a bag`); ctx.labour(S, "artex_skim", a, `${fmt(a)} m²`); ctx.warn("Artex: test for asbestos before sanding or scraping."); } },
  { id: "regrout", label: "Re-grout tiles", group: "Tiling", keywords: "regrout re-grout grout mouldy grout tiles refresh",
    description: "Rake out and re-grout wall or floor tiles.",
    fields: [m2("area", "Area", 6, 100)],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.material("Tiling", "grout", ceil(a / 4), `${fmt(a)} m² ÷ 4 m² a bag`); ctx.labour("Tiling", "regrout", a, `${fmt(a)} m²`); } },
  { id: "carpet_fit", label: "Fit carpet", group: "Floors", keywords: "carpet fit carpet stairs bedroom underlay gripper",
    description: "Carpet and underlay supplied and fitted with gripper and threshold strips.",
    fields: [m2("area", "Area", 14, 300), yes("clientCarpet", "Client supplies the carpet", false), cnt("thresholds", "Door thresholds", 1, 20)],
    build(ctx, v) { const a = qty2(n(v, "area")), S = "Flooring", th = n(v, "thresholds"); if (!b(v, "clientCarpet")) ctx.material(S, "floor_carpet_budget", ceil(a * 1.1), `${fmt(a)} m² + 10%`); else ctx.labour(S, "carpet_fit", a, `${fmt(a)} m²`); if (th) ctx.material(S, "threshold_strip", th, `${th}`); } },
  { id: "floor_level", label: "Level a floor (latex)", group: "Floors", keywords: "level floor latex self levelling uneven floor screed thin",
    description: "Prime and latex-level an uneven floor ready for the finish.",
    fields: [m2("area", "Area", 12, 300)],
    build(ctx, v) { const a = qty2(n(v, "area")); ctx.material("Flooring", "latex_leveller", ceil(a / 5), `${fmt(a)} m² ÷ 5 m² a bag at 3 mm`); ctx.labour("Flooring", "floor_level", a, `${fmt(a)} m²`); } },
  { id: "worktop_replace", label: "Replace kitchen worktops only", group: "Kitchens & bathrooms", keywords: "worktop replace new worktop kitchen top laminate oak quartz",
    description: "Take off the old tops, fit new ones with joints, sink and hob cut-outs.",
    fields: [m("length", "Worktop", 4, 20), pick("top", "Worktop", [["worktop_laminate", "Laminate"], ["worktop_wood", "Solid wood"], ["worktop_compact", "Compact laminate"], ["worktop_quartz", "Quartz (templated by supplier)"]])],
    build(ctx, v) { const L = qty2(n(v, "length")), S = "Kitchen fit-out"; ctx.material(S, s(v, "top"), L, `${fmt(L)} m`); ctx.material(S, "worktop_joint_kit", 1, "1"); if (v.top !== "worktop_quartz") ctx.labour(S, "worktop_fit", L, `${fmt(L)} m`); } },
  { id: "kitchen_doors", label: "Replace kitchen doors & drawer fronts", group: "Kitchens & bathrooms", keywords: "kitchen doors fronts makeover replace doors cabinet doors",
    description: "New doors and drawer fronts on existing carcasses (doors usually client supplied).",
    fields: [cnt("count", "Doors & fronts", 15, 80), yes("handles", "New handles", true)],
    build(ctx, v) { const c = n(v, "count"), S = "Kitchen fit-out"; if (b(v, "handles")) ctx.material(S, "cabinet_handle", c, `${c}`); ctx.labour(S, "kitchen_door_swap", c, `${c}`); } },
  { id: "appliance_fit", label: "Fit kitchen appliances", group: "Kitchens & bathrooms", keywords: "appliance fit oven hob dishwasher washing machine fridge integrated",
    description: "Fit and connect appliances (client supplied).",
    fields: [cnt("count", "Appliances", 2, 10)],
    build(ctx, v) { const c = n(v, "count"); ctx.labour("Kitchen fit-out", "appliance_fit", c, `${c}`); } },
];

// ---------------------------------------------------------------- Trade categories
/** The categories the library is shown in, in this order. Each job sits under the trade that does it. */
export const JOB_CATEGORIES = [
  "Structural", "Walls & partitions", "Roof", "Windows & outside doors", "Carpentry & joinery", "Plastering & ceilings",
  "Insulation & loft", "Floors", "Tiling", "Kitchens & bathrooms", "Plumbing & heating", "Electrics", "Energy & renewables",
  "Decorating", "Outside walls & render", "Damp & waterproofing", "Fireplaces & chimneys", "Groundworks & drains",
  "Garden & landscaping", "Strip-out & waste", "Site, hire & labour", "Fees & surveys",
] as const;
const GROUP_CATEGORY: Record<string, string> = {
  "Ceilings & loft": "Insulation & loft", "Damp & structure": "Structural", "Doors & windows": "Carpentry & joinery", Drains: "Groundworks & drains",
  "Garden & outside": "Garden & landscaping", Insulation: "Insulation & loft", "Kitchens & bathrooms": "Kitchens & bathrooms", Bathrooms: "Kitchens & bathrooms",
  Leadwork: "Roof", "Outside walls": "Outside walls & render", Plastering: "Plastering & ceilings", "Strip-out": "Strip-out & waste", "Waste & site": "Site, hire & labour",
};
const JOB_CATEGORY: Record<string, string> = {
  structural_opening: "Structural", lintel_opening: "Structural", doorway_new: "Structural", doorway_block: "Structural", window_block: "Structural", lintel: "Structural", crack_stitch: "Structural",
  wall_ties: "Structural", joist_repair: "Structural", chimney_breast: "Structural",
  tanking: "Damp & waterproofing", damp_dpc: "Damp & waterproofing", air_brick: "Damp & waterproofing",
  ceiling_replace: "Plastering & ceilings", ceiling_overboard: "Plastering & ceilings", coving: "Plastering & ceilings",
  window_replace: "Windows & outside doors", front_door: "Windows & outside doors", patio_door: "Windows & outside doors", bifold: "Windows & outside doors", door_canopy: "Windows & outside doors", bay_window: "Windows & outside doors", porch: "Windows & outside doors", bay_lintel_replace: "Structural",
  roof_window: "Roof", gutter_clean: "Roof",
  drain_run: "Groundworks & drains", concrete_break: "Groundworks & drains", soakaway: "Groundworks & drains", manhole: "Groundworks & drains",
  silicone: "Kitchens & bathrooms", sanitary: "Kitchens & bathrooms", kitchen_plumbing: "Kitchens & bathrooms",
  ufh_electric: "Electrics", ev_charger: "Electrics", acoustic_wall: "Walls & partitions",
  skip: "Strip-out & waste", rubbish_removal: "Strip-out & waste", asbestos_small: "Strip-out & waste",
};
for (const j of J) j.group = JOB_CATEGORY[j.id] ?? GROUP_CATEGORY[j.group] ?? j.group;

/** The library, by id. Jobs are added here; ids are stored on quotes, so never rename one. */
export const SMALL_JOBS: SmallJob[] = J;
export const smallJobById = new Map(J.map(j => [j.id, j]));
export const SMALL_JOB_GROUPS: string[] = [...new Set(J.map(j => j.group))].sort((a, z) => {
  const ia = (JOB_CATEGORIES as readonly string[]).indexOf(a), iz = (JOB_CATEGORIES as readonly string[]).indexOf(z);
  return (ia < 0 ? 99 : ia) - (iz < 0 ? 99 : iz) || a.localeCompare(z);
});

/** Search the library: every word must appear in the title, group, description or keywords (word starts, any order). */
export function searchJobs(q: string, limit = 30): SmallJob[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return J.slice(0, limit);
  const scored = J.map(j => {
    const hay = `${j.label} ${j.group} ${j.keywords} ${j.description}`.toLowerCase();
    const title = j.label.toLowerCase();
    let score = 0;
    for (const w of words) {
      const stem = w.length > 4 ? w.replace(/(ing|es|s)$/, "") : w;
      if (!hay.includes(stem)) return { j, score: -1 };
      score += title.includes(stem) ? 3 : j.keywords.includes(stem) ? 2 : 1;
    }
    return { j, score };
  }).filter(x => x.score > 0).sort((a, b2) => b2.score - a.score);
  return scored.slice(0, limit).map(x => x.j);
}

/** Stage prefix of each small job on a quote (its own name, numbered when the same job is used twice in one place). */
export function smallJobPrefixes(jobs: { id: string; job: string; area?: string; title?: string }[]): Map<string, string> {
  const out = new Map<string, string>(), seen = new Map<string, number>();
  for (const sj of jobs) {
    const def = smallJobById.get(sj.job); if (!def) continue;
    const base = (sj.title?.trim() || def.label).replace(/ · /g, " – ");
    const k = `${sj.area || "Small works"}::${base}`, nth = (seen.get(k) ?? 0) + 1; seen.set(k, nth);
    out.set(sj.id, nth > 1 ? `${base} (${nth})` : base);
  }
  return out;
}

/** Validated values for a job (unknown keys dropped, numbers clamped). */
export const smallJobValues = (job: SmallJob, raw: unknown) => readValues(job, raw);
export type { Trade };
