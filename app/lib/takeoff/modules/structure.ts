// Shared structural and roofing pieces: roof coverings (and which need lead soakers), steel columns on pad
// foundations, brick piers, and every way of holding up a chimney when its breast comes out.
import type { Ctx } from "../engine";
import type { Field } from "../package";
import { beamForSpan, beamSizes } from "../ratebook";
import { fmt, qty2 } from "../util";
import { bearings, boardAndSkim, leadwork } from "./common";

const SHEET = 2.88;
const ceil = (x: number) => Math.ceil(x - 1e-9);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

// ---------------------------------------------------------------- Roof coverings
/** Pitched roof coverings. `soakers`: double-lap coverings (plain tiles, slates) need a lead soaker under every course
 *  where the roof meets a wall up the slope; single-lap interlocking tiles and pantiles take a step / cover flashing
 *  dressed over the tile instead. */
export const ROOF_COVERINGS = {
  CONCRETE: { tile: "tile_concrete", perM2: 10, battenM: 3, task: "roof_tiling_concrete", label: "concrete interlocking tiles", soakers: false },
  CONCRETE_PLAIN: { tile: "tile_concrete_plain", perM2: 60, battenM: 10, task: "roof_tiling_concrete_plain", label: "concrete plain tiles", soakers: true },
  SLATE: { tile: "slate_natural", perM2: 20, battenM: 5, task: "roof_tiling_slate", label: "natural slate", soakers: true },
  FIBRE_SLATE: { tile: "slate_fibre_cement", perM2: 13, battenM: 4, task: "roof_tiling_fibre_slate", label: "fibre cement (artificial) slate", soakers: true },
  CLAY: { tile: "tile_clay_plain", perM2: 60, battenM: 10, task: "roof_tiling_clay", label: "clay plain tiles", soakers: true },
  PANTILE: { tile: "tile_clay_pantile", perM2: 16, battenM: 3, task: "roof_tiling_pantile", label: "clay pantiles", soakers: false },
} as const;
export type RoofCovering = keyof typeof ROOF_COVERINGS;
export const roofCoveringOptions: [string, string][] = [
  ["CONCRETE", "Concrete interlocking tiles"], ["CONCRETE_PLAIN", "Concrete plain tiles"], ["SLATE", "Natural slate"],
  ["FIBRE_SLATE", "Fibre cement (artificial) slate"], ["CLAY", "Clay plain tiles"], ["PANTILE", "Clay pantiles"],
];
export const covering = (k: string) => ROOF_COVERINGS[(k in ROOF_COVERINGS ? k : "CONCRETE") as RoofCovering];

/** A small pitched roof (bay, porch, canopy, extension infill): membrane, battens, the covering, ridge / hip tiles. */
export function smallPitchedRoof(ctx: Ctx, S: string, o: { area: number; covering: string; ridge?: number; hips?: number; label: string }) {
  const c = covering(o.covering), a = qty2(o.area);
  if (a <= 0) return c;
  ctx.material(S, "breather_membrane", ceil(a * 1.1), `${fmt(a)} m² + 10%`, `Breathable membrane – ${o.label}`);
  ctx.material(S, "batten_25x50", ceil(a * c.battenM), `${fmt(a)} m² × ${c.battenM} m/m²`, `Roof battens – ${o.label}`);
  ctx.material(S, c.tile, ceil(a * c.perM2 * 1.1), `${fmt(a)} m² × ${c.perM2}/m² + 10% cuts on a small roof`, `${ctx.rates.materials[c.tile].name} – ${o.label}`);
  if (c.tile !== "tile_concrete" && c.tile !== "tile_clay_pantile") ctx.material(S, "slate_nails", ceil(a), `${fmt(a)} m²`);
  const rl = qty2((o.ridge ?? 0) + (o.hips ?? 0));
  if (rl > 0) ctx.material(S, "ridge_tile", ceil(rl / 0.45), `${fmt(rl)} m ridge${o.hips ? " & hips" : ""} ÷ 0.45 m`);
  ctx.labour(S, c.task, a, `${o.label} ${fmt(a)} m²`);
  return c;
}

/** Where a pitched roof meets a wall. Up the slope: step flashing, with soakers under every course when the covering
 *  needs them. Along the top: a cover flashing. */
export function roofAbutments(ctx: Ctx, S: string, o: { covering: string; raking?: number; top?: number; label: string }) {
  const c = covering(o.covering), r = qty2(o.raking ?? 0), t = qty2(o.top ?? 0);
  if (r > 0) leadwork(ctx, S, { label: o.label, steps: r, soakers: c.soakers });
  if (t > 0) leadwork(ctx, S, { label: o.label, cover: t });
  return r > 0 ? `${c.soakers ? "code 4 lead soakers under every course with " : ""}stepped code 4 cover flashings where the roof runs up the wall (${fmt(r)} m)` : "";
}

// ---------------------------------------------------------------- Columns & piers
export const columnOptions: [string, string][] = [["shs_100x100x5", "SHS 100 × 100 × 5"], ["shs_90x90x5", "SHS 90 × 90 × 5"], ["shs_100x100x6_3", "SHS 100 × 100 × 6.3"], ["shs_120x120x6_3", "SHS 120 × 120 × 6.3"], ["shs_150x150x6_3", "SHS 150 × 150 × 6.3"], ["beam_152x152", "UC 152 × 152 × 23"], ["uc_152x152x30", "UC 152 × 152 × 30"]];
/** Steel columns: pad foundation dug and poured, column with welded base and cap plates, holding-down bolts, fire
 *  boarded. Sized by the engineer; a 100 SHS on a 600 mm pad is the usual domestic allowance. */
export function steelColumns(ctx: Ctx, S: string, o: { count: number; height: number; section?: string; label: string; pad?: boolean }) {
  const c = o.count, h = qty2(o.height);
  if (c <= 0) return "";
  if (o.pad !== false) { ctx.material(S, "concrete_c25", qty2(c * 0.25), `${plural(c, "pad")} 0.6 × 0.6 × 0.7 m ≈ 0.25 m³`, `Concrete – pad foundations (${o.label})`); ctx.labour(S, "pad_foundation", c, `${o.label}: ${plural(c, "pad")}`); }
  ctx.material(S, o.section ?? "shs_100x100x5", qty2(c * h), `${c} × ${fmt(h)} m`, `Steel column – ${o.label}`);
  ctx.material(S, "plate_250x250x15", c, `${plural(c, "base plate")}`);
  ctx.material(S, "plate_200x200x12", c, `${plural(c, "cap plate")}`);
  ctx.material(S, "holding_down_bolts", c, `${c} × 4 bolts`);
  ctx.material(S, "column_weld_plates", c, `${plural(c, "column")}`);
  ctx.labour(S, "column_fit", c, `${o.label}: ${plural(c, "column")}`);
  ctx.material(S, "plasterboard_fire", ceil(c * h * 0.5 / SHEET * 2), "2 layers of fire board round each column", `Fire board – ${o.label} columns`);
  ctx.labour(S, "steel_fire_protect", qty2(c * h), `${fmt(c * h)} m of column boxed in`);
  return `${plural(c, "steel column")} on new pad foundations, fire protected`;
}
/** Brick piers (1½ brick, 215 × 328) built off a new concrete footing, with a DPC, to carry a beam. */
export function brickPiers(ctx: Ctx, S: string, o: { count: number; height: number; label: string }) {
  const c = o.count, h = qty2(o.height);
  if (c <= 0) return "";
  ctx.material(S, "concrete_c25", qty2(c * 0.35), `${plural(c, "footing")} 0.7 × 0.7 × 0.7 m ≈ 0.35 m³`, `Concrete – pier footings (${o.label})`);
  ctx.labour(S, "pad_foundation", c, `${o.label}: ${plural(c, "pier footing")}`);
  const bricks = ceil(c * h * 40 * 1.05);
  ctx.material(S, "facing_brick", bricks, `${c} × ${fmt(h)} m × 40 bricks/m (3 a course) + 5%`, `Bricks – ${o.label} piers`);
  ctx.material(S, "mortar_cement", Math.max(1, ceil(c * h * 0.5)), `${fmt(c * h)} m of pier × ½ bag`);
  ctx.material(S, "mortar_sand", qty2(Math.max(0.1, c * h * 0.06)), `${fmt(c * h)} m of pier`);
  ctx.material(S, "dpc", qty2(c * 0.4), `${c} × 0.4 m`);
  ctx.labour(S, "brick_pier", qty2(c * h), `${o.label}: ${c} × ${fmt(h)} m`);
  return `${plural(c, "brick pier")} on new footings`;
}

// ---------------------------------------------------------------- Chimney breast supports
export const chimneySupportOptions: [string, string][] = [
  ["STEEL", "Steel beam across, both ends on padstones in the walls"],
  ["GALLOWS", "Gallows brackets (the steel “triangles”) bolted to the side wall – where Building Control accepts"],
  ["STEEL_COLUMN", "Steel beam: one end on a padstone, the other on a steel column and pad (a partition on that side)"],
  ["STEEL_TWO_COLUMNS", "Steel beam on two steel columns and pads (no wall can take it)"],
  ["STEEL_PIERS", "Steel beam on padstones on new brick piers (built off new footings)"],
  ["TWO_STEELS", "Two steels bolted together (front beam + a beam back to the wall) on padstones"],
  ["LOFT_STEEL", "Steels in the loft carry the stack (breast removed on every floor below)"],
  ["NONE", "Nothing – whole breast and stack removed"],
];
export const CHIMNEY_NEW_SUPPORTS = new Set(["STEEL_COLUMN", "STEEL_TWO_COLUMNS", "STEEL_PIERS", "TWO_STEELS", "LOFT_STEEL"]);
export const chimneyFloorOptions: [string, string][] = [["GROUND", "Ground floor"], ["FIRST", "First floor"], ["SECOND", "Second floor"], ["LOFT", "In the loft"]];

/** Fields for the extra chimney supports, shown only when one of them is picked. `p` is the field-key prefix. */
export function chimneySupportFields(p: string, supportKey: string, group: string, gate: Field["when"] = []): Field[] {
  const w = (ins: string[]): Field["when"] => [...(gate ?? []), { key: supportKey, in: ins }];
  return [
    { key: `${p}Floor`, label: "Which floor is the breast on", type: "select", default: "GROUND", options: chimneyFloorOptions, group, when: w([...CHIMNEY_NEW_SUPPORTS, "GALLOWS", "STEEL", "NONE"]), hint: "Columns and piers run down to a foundation" },
    { key: `${p}Length2`, label: "Second steel length", type: "number", unit: "m", default: 1.2, min: 0.5, max: 5, group, when: w(["TWO_STEELS"]) },
    { key: `${p}Column`, label: "Column section", type: "select", default: "shs_100x100x5", options: columnOptions, group, when: w(["STEEL_COLUMN", "STEEL_TWO_COLUMNS"]), hint: "As the engineer's calculations say" },
    { key: `${p}StoreyH`, label: "Floor-to-ceiling height", type: "number", unit: "m", default: 2.4, min: 2, max: 4, group, when: w(["STEEL_COLUMN", "STEEL_TWO_COLUMNS", "STEEL_PIERS"]) },
    { key: `${p}LoftSpan`, label: "Loft steels span (wall to wall)", type: "number", unit: "m", default: 3.5, min: 1, max: 8, group, when: w(["LOFT_STEEL"]) },
    { key: `${p}Floors`, label: "Floors the breast comes out of", type: "int", default: 2, min: 1, max: 4, group, when: w(["LOFT_STEEL"]) },
  ];
}

/** One way of holding up what stays above a removed chimney breast, for `count` breasts. Prices the steel, bearings,
 *  columns / piers / brackets, propping, fire protection and making good of the steel, and returns the scope words.
 *  (The demolition package keeps its own long-standing STEEL pricing; everything else comes through here.) */
export function chimneySupport(ctx: Ctx, S: string, o: { count: number; method: string; length: number; size?: string; bearing?: string; floor?: string; length2?: number;
  column?: string; storeyH?: number; loftSpan?: number; floors?: number }): string {
  const c = o.count, L = o.length || 1.6;
  if (c <= 0) return "";
  const levelsDown = o.floor === "SECOND" ? 3 : o.floor === "FIRST" ? 2 : o.floor === "LOFT" ? 3 : 1;
  const runDown = qty2((o.storeyH || 2.4) * levelsDown + 0.3 * (levelsDown - 1));
  const beam = (span: number, label: string, n = c) => {
    const bm = beamSizes[(o.size && o.size in beamSizes ? o.size : beamForSpan(span)) as keyof typeof beamSizes];
    ctx.material(S, bm.key, qty2(n * span), `${n} × ${fmt(span)} m`, `Steel – ${label} (${bm.label})`);
    ctx.labour(S, "beam_fix", n, `${plural(n, "steel")} ${bm.label}, ${fmt(span)} m – ${label}`);
    ctx.material(S, "plasterboard_fire", ceil(n * span * 0.55 / SHEET * 2), "2 layers of fire board round the steel", `Fire board – ${label}`);
    ctx.labour(S, "steel_fire_protect", qty2(n * span), `${fmt(n * span)} m of steel boxed in`);
    return bm.label;
  };
  const prop = (n = c) => { ctx.material(S, "props_hire", n, plural(n, "week")); ctx.labour(S, "beam_propping", n, `${plural(n, "chimney")} needled & propped while the breast comes out`); };
  const pockets = (ends: number, kind = o.bearing || "PADSTONE") => {
    if (ends <= 0) return;
    bearings(ctx, S, Array.from({ length: ends }, () => kind), "chimney steels");
    ctx.labour(S, "beam_pocket", ends, `${ends} steel end${ends > 1 ? "s" : ""} into masonry`);
    ctx.labour(S, "beam_bearing_set", ends, `${ends} bearing${ends > 1 ? "s" : ""} bedded level`);
  };
  switch (o.method) {
    case "STEEL": {
      ctx.material(S, "beam_transport", 1, "1 delivery");
      prop(); const b = beam(L, "under the chimney"); pockets(c * 2);
      return `a ${b} steel under the chimney, built into the walls on ${(o.bearing ?? "PADSTONE") === "PADSTONE" ? "padstones" : "bearings"} at both ends, fire protected`;
    }
    case "GALLOWS": {
      ctx.material(S, "gallows_brackets", c, `${plural(c, "pair")}`);
      ctx.material(S, "resin_stud_m12", c * 2, `${c} pair${c > 1 ? "s" : ""} × 2 packs of studs`);
      ctx.material(S, "chemical_anchor_300", c, `${c} × 1 tube`);
      ctx.material(S, "lintel", qty2(c * 1.2), `${c} × 1.2 m steel lintel across the brackets`, "Steel lintel / plate on the brackets");
      ctx.labour(S, "gallows_fit", c, plural(c, "pair of brackets"));
      prop();
      return `gallows brackets resin-anchored into the side wall with a steel lintel across, carrying the chimney above`;
    }
    case "STEEL_COLUMN": {
      ctx.material(S, "beam_transport", 1, "1 delivery"); prop(); const b = beam(L, "under the chimney"); pockets(c);
      const col = steelColumns(ctx, S, { count: c, height: runDown, section: o.column, label: "chimney steel" });
      ctx.material(S, "steel_cleat", c, `${c} beam-to-column connection${c > 1 ? "s" : ""}`);
      return `a ${b} steel under the chimney, one end on a padstone in the wall and the other on ${col.replace(/^1 /, "a ")} (the wall on that side is a partition)`;
    }
    case "STEEL_TWO_COLUMNS": {
      ctx.material(S, "beam_transport", 1, "1 delivery"); prop(); const b = beam(L, "under the chimney");
      const col = steelColumns(ctx, S, { count: c * 2, height: runDown, section: o.column, label: "chimney steel" });
      ctx.material(S, "steel_cleat", c * 2, `${c * 2} beam-to-column connections`);
      return `a ${b} steel under the chimney on ${col} at both ends`;
    }
    case "STEEL_PIERS": {
      ctx.material(S, "beam_transport", 1, "1 delivery"); prop(); const b = beam(L, "under the chimney"); bearings(ctx, S, Array.from({ length: c * 2 }, () => "PADSTONE"), "chimney steels on piers");
      ctx.labour(S, "beam_bearing_set", c * 2, `${c * 2} padstones on the piers`);
      const piers = brickPiers(ctx, S, { count: c * 2, height: runDown, label: "chimney steel" });
      return `a ${b} steel under the chimney on padstones on ${piers}`;
    }
    case "TWO_STEELS": {
      ctx.material(S, "beam_transport", 1, "1 delivery"); prop(); const b = beam(L, "front of the chimney"); beam(o.length2 || 1.2, "back to the wall");
      pockets(c * 3);
      ctx.material(S, "steel_cleat", c, `${c} steel-to-steel connection${c > 1 ? "s" : ""}`);
      ctx.labour(S, "steel_connection", c, `${c} steel-to-steel connection${c > 1 ? "s" : ""}`);
      return `two steels under the chimney – a ${b} across the front and a second steel back into the wall, bolted together – on padstones`;
    }
    case "LOFT_STEEL": {
      const span = o.loftSpan || 3.5, f = Math.max(1, o.floors || 2);
      ctx.material(S, "beam_transport", 1, "1 delivery");
      ctx.labour(S, "beam_lift", c * 2, `${c * 2} steels up into the loft`);
      const b = beam(span, "loft, carrying the stack", c * 2); pockets(c * 4);
      prop();
      if (f > 1) ctx.labour(S, "chimney_breast_remove", c * (f - 1), `${c} × ${f - 1} more floor${f > 2 ? "s" : ""} of breast below`);
      return `two ${b} steels in the loft, wall to wall on padstones, carrying the stack, so the breast can come out on ${f} floor${f > 1 ? "s" : ""} below`;
    }
    default: return "";
  }
}

/** Making good where a breast came out: the hearth broken out and the floor filled in to match, the wall and ceiling
 *  patched (labour is in the breast removal). */
export function chimneyFloorMakeGood(ctx: Ctx, S: string, count: number, floor: string) {
  if (count <= 0) return "";
  if (floor === "GROUND") {
    ctx.material(S, "concrete_c25", qty2(count * 0.15), `${count} × 1.2 × 0.5 × 0.25 m hearth infill`, "Concrete – hearth infill");
    ctx.material(S, "dpm", qty2(count * 1.5), `${count} × 1.5 m²`);
    return "hearth broken out and the floor filled in to match";
  }
  if (floor === "LOFT") return "";
  ctx.material(S, "timber_47x200", qty2(count * 3 * 1.3), `${count} × 3 trimmed joists × 1.3 m`, "Joists – infill where the hearth was");
  ctx.material(S, "joist_hanger", count * 6, `${count} × 6`);
  ctx.material(S, "floorboard_18", count * 2, `${count} × 2 boards`);
  boardAndSkim(ctx, S, qty2(count * 0.8), "ceiling below the old hearth", { fixing: "screw" });
  return "hearth taken out, joists trimmed in and the floor boarded to match";
}
