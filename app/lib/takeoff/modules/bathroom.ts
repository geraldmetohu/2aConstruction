import type { Ctx } from "../engine";
import { fmt, qty2 } from "../util";
import { plumbFixtures, type FixtureType, type PipeSystem } from "./plumbing";
import { boardAndSkim, bondAndSkim, electricUfh, flooring, makeGood, paint, skim, stripOut, tiles } from "./common";

export interface BathroomSpec {
  length: number; width: number; height: number;
  layout: "BATH" | "BATH_SHOWER" | "SHOWER" | "WALK_IN";
  grade: "STANDARD" | "MID" | "PREMIUM";
  wallTiling: "FULL" | "HALF" | "WET_ZONES";
  floorTiling: boolean; ufh: boolean; towelRail: boolean; extractor: boolean;
  downlights: number; strip: boolean; ceiling: boolean; decorate: boolean;
  /** The bathroom door is new (e.g. a loft en-suite): full paint system instead of a repaint. */
  newDoor?: boolean;
  /** The door is not painted (the loft's doors are hung with the second fix and never painted by us). */
  noDoorPaint?: boolean;
  wallTileSize?: string; floorTileSize?: string;
  /** Distance to the nearest hot & cold supply, and to the soil stack (m). */
  supplyRun?: number; wasteRun?: number; pipe?: PipeSystem;
}

const layoutLabels: Record<BathroomSpec["layout"], string> = { BATH: "bath", BATH_SHOWER: "bath with shower over", SHOWER: "shower enclosure", WALK_IN: "walk-in shower" };

/**
 * Bathroom formulas.
 *   floor A = L × W, perimeter P = 2(L + W), walls = P × H − door 1.6 m²
 *   tiled walls: full = walls; half = P × 1.2 − 0.96; wet zones = shower 2 × 1.0 × 2.1, bath (1.7 + 0.7) × 0.6 (× 2.0 high with shower over), basin 0.36
 *   tiles +10%, adhesive 1 bag / 4 m² wall, 1 bag / 3 m² floor, grout 1 bag / 5 m², backer board & tanking to the wet zone
 */
export function buildBathroom(ctx: Ctx, S: (s: string) => string, b: BathroomSpec, label: string) {
  const A = qty2(b.length * b.width), P = 2 * (b.length + b.width);
  const walls = qty2(P * b.height - 1.6);
  const hasShower = b.layout !== "BATH", hasBath = b.layout === "BATH" || b.layout === "BATH_SHOWER";
  const wet = qty2((b.layout === "SHOWER" || b.layout === "WALK_IN" ? 2 * 1.0 * 2.1 : 0) + (hasBath ? (1.7 + 0.7) * (b.layout === "BATH_SHOWER" ? 2.0 : 0.6) : 0) + 0.36);
  const tiled = Math.min(walls, b.wallTiling === "FULL" ? walls : b.wallTiling === "HALF" ? qty2(P * 1.2 - 0.96) : wet);
  const g = b.grade.toLowerCase();

  if (b.strip) stripOut(ctx, S("Strip out"), A * 3, `${label}: remove suite, tiles and boards (${fmt(A)} m² room × 3)`);

  // First fix
  // By parts: hot & cold supplies and a waste run to each fitting, then the system is tested.
  const fittings = 2 + (hasBath ? 1 : 0) + (hasShower ? 1 : 0) + (b.towelRail ? 1 : 0);
  ctx.labour(S("First fix"), "plumb_first_fix_point", fittings, `${label}: basin, WC${hasBath ? ", bath" : ""}${hasShower ? ", shower valve" : ""}${b.towelRail ? ", towel rail" : ""} = ${fittings} fittings`);
  ctx.labour(S("First fix"), "plumb_test", 1, `${label}: drain down, pressure test & refill`);
  plumbFixtures(ctx, S("First fix"), [["BASIN", 1], ["WC", 1], ["BATH", hasBath ? 1 : 0], ["SHOWER", hasShower ? 1 : 0], ["TOWEL_RAIL", b.towelRail ? 1 : 0]],
    { pipe: b.pipe, supplyRun: b.supplyRun ?? 4, wasteRun: b.wasteRun ?? 2, label });
  if (b.extractor) { ctx.material(S("First fix"), "extractor_fan", 1, "1 fan"); ctx.material(S("First fix"), "extract_duct_kit", 1, "1 fan"); ctx.labour(S("First fix"), "duct_fit", 1, "extract duct to outside"); }
  ctx.material(S("First fix"), "tile_backer_board", Math.ceil(wet / 0.72 - 1e-9), `wet zone ${fmt(wet)} m² ÷ 0.72 m² per board`);
  ctx.material(S("First fix"), "tanking_kit", Math.ceil(wet / 6 - 1e-9), `${fmt(wet)} m² ÷ 6 m² per kit`);
  ctx.labour(S("First fix"), "tile_backer", wet, `wet zone ${fmt(wet)} m²`, "Shower and bath walls (wet zone): tile backer board and waterproof tanking before tiling");

  // Plastering
  if (b.ceiling) boardAndSkim(ctx, S("Plastering"), A, `${label} ceiling`, { board: "moisture" });
  if (walls - tiled > 0.5) skim(ctx, S("Plastering"), walls - tiled, `${label} untiled walls`);

  // Tiling
  const T = S("Tiling");
  tiles(ctx, T, { area: tiled, size: b.wallTileSize ?? "PORCELAIN_300x600", surface: "wall", label, trims: Math.ceil((P + 4) / 2.5) });
  if (b.ufh) electricUfh(ctx, T, A, 0.7, label);
  if (b.floorTiling) {
    ctx.material(T, "tile_backer_board", Math.ceil(A * 1.05 / 0.72 - 1e-9), `floor ${fmt(A)} m² + 5% ÷ 0.72 m² (rigid base over timber floor)`, "Tile backer board – floor");
    ctx.material(T, "board_screws", 1, "1 box of backer board screws & washers");
    ctx.labour(T, "tile_backer", A, `floor ${fmt(A)} m²`, "Floor: tile backer board and waterproof tanking under the floor tiles");
  }
  if (b.floorTiling) tiles(ctx, T, { area: A, size: b.floorTileSize ?? "PORCELAIN_600x600", surface: "floor", label }); else flooring(ctx, T, A, "LVT");

  // Second fix
  const F = S("Second fix");
  ctx.material(F, `suite_${g}`, 1, `${b.grade.toLowerCase()} suite`);
  if (hasShower) ctx.material(F, `shower_${g}`, 1, layoutLabels[b.layout]);
  if (b.towelRail) ctx.material(F, "towel_rail", 1, "1 towel rail");
  const items = 3 + (hasShower && hasBath ? 1 : 0) + (b.towelRail ? 1 : 0);
  ctx.material(F, "silicone", 2 + (hasBath ? 1 : 0), "bath / tray, basin, WC & tile edges");
  ctx.labour(F, "sanitary_fit", items, `${items} items: WC, basin, ${layoutLabels[b.layout]}${b.towelRail ? ", towel rail" : ""}`);

  if (b.decorate) paint(ctx, S("Decoration"), { label, ceilings: b.ceiling ? A : 0, walls: Math.max(0, walls - tiled), newPlaster: (b.ceiling ? A : 0) + Math.max(0, walls - tiled), system: "KITCHEN_BATH",
    // A new door is never painted by us; an existing door is repainted with the room.
    doorParts: b.noDoorPaint || b.newDoor ? undefined : { leavesNew: 0, leavesOld: 1, framesNew: 0, framesOld: 1, architravesNew: 0, architravesOld: 1 } });

  ctx.scope(`${label}: ${b.strip ? "strip out existing, " : ""}first fix plumbing (supplies to ${b.supplyRun ?? 4} m, wastes to ${b.wasteRun ?? 2} m), tank wet zones, ${b.wallTiling === "FULL" ? "full height" : b.wallTiling === "HALF" ? "half height" : "wet zone"} wall tiling (${fmt(tiled)} m²), ${b.floorTiling ? "tiled" : "LVT"} floor (${fmt(A)} m²), install ${b.grade.toLowerCase()} suite with ${layoutLabels[b.layout]}${b.towelRail ? ", heated towel rail" : ""}${b.extractor ? ", extractor fan" : ""}${b.downlights ? `, ${b.downlights} downlights` : ""}${b.ufh ? ", underfloor heating" : ""}.`, S("First fix"));
}

// ---------------------------------------------------------------- Bathroom by parts
/** How much wall: none, the wet zones, half height, full height, or a measured area. */
export type TileExtent = "NONE" | "WET_ZONES" | "HALF" | "FULL" | "AREA";
/** A fitting: not touched, new (we supply), supplied by the client (we fit), or the existing one taken off and refitted. */
export type FitChoice = "NONE" | "NEW" | "CLIENT" | "REFIT";

export interface BathroomParts {
  length: number; width: number; height: number;
  // Strip out – each part on its own
  removeBath: boolean; removeShower: boolean; removeBasin: boolean; removeWc: boolean; removeTowelRail: boolean;
  removeWallTiles: TileExtent; removeWallTilesArea?: number;
  removeFloor: "NONE" | "TILES" | "SHEET" | "BOARDS";
  removeCeiling: boolean;
  /** The walls where tiles came off: left for new tiles, made good, re-plastered or boarded. */
  wallsAfter: "NONE" | "MAKE_GOOD" | "REPLASTER" | "BOARD";
  // Make good / new – each part on its own
  bath: FitChoice; bathType: "ACRYLIC" | "STEEL";
  shower: "NONE" | "TRAY" | "QUADRANT" | "WALK_IN" | "OVER_BATH"; showerBy: "NEW" | "CLIENT";
  basin: "NONE" | "PEDESTAL" | "VANITY" | "CLIENT" | "REFIT";
  wc: FitChoice; towelRail: FitChoice;
  /** Fittings back where the old ones were (short reconnections) or in new places (new supplies & wastes). */
  positions: "SAME" | "MOVED";
  wallTiling: TileExtent; wallTilingArea?: number;
  floor: "NONE" | "TILES" | "LVT" | "VINYL";
  ceiling: "NONE" | "SKIM" | "REPLACE";
  extractor: boolean; ufh: boolean;
  /** Paint nothing, the ceiling, or the ceiling and walls (walls: the area given, or every wall without new tiles). */
  decorate: "NONE" | "CEILING" | "CEILING_WALLS"; paintWalls?: number;
  wallTileSize?: string; floorTileSize?: string;
  supplyRun?: number; wasteRun?: number; pipe?: PipeSystem;
}

/** Wall areas for a bathroom. Wet zones follow the fittings being kept or fitted. */
export function bathroomAreas(L: number, W: number, H: number, wet: number) {
  const A = qty2(L * W), P = 2 * (L + W), walls = qty2(P * H - 1.6), half = qty2(Math.min(walls, P * 1.2 - 0.96));
  const extent = (e: TileExtent, area = 0) => qty2(Math.min(walls, e === "FULL" ? walls : e === "HALF" ? half : e === "WET_ZONES" ? wet : e === "AREA" ? area : 0));
  return { A, P, walls, half, extent };
}

const showerWet: Record<BathroomParts["shower"], number> = { NONE: 0, TRAY: 1.96 * 2.1, QUADRANT: 1.6 * 2.1, WALK_IN: 2 * 1.0 * 2.1, OVER_BATH: (1.7 + 0.7) * 2.0 };
const showerWords: Record<BathroomParts["shower"], string> = { NONE: "", TRAY: "shower tray (1200 × 760) with sliding door", QUADRANT: "quadrant shower enclosure with 800 tray", WALK_IN: "walk-in shower", OVER_BATH: "shower over the bath with a bath screen" };

/** Anything coming out of the room (used for the skip and the dust protection). */
export const bathroomPartsWaste = (b: Pick<BathroomParts, "removeBath" | "removeShower" | "removeBasin" | "removeWc" | "removeTowelRail" | "removeWallTiles" | "removeFloor" | "removeCeiling">) =>
  b.removeBath || b.removeShower || b.removeBasin || b.removeWc || b.removeTowelRail || b.removeWallTiles !== "NONE" || b.removeFloor !== "NONE" || b.removeCeiling;

/**
 * A bathroom priced part by part: only what is ticked is priced. Take out just the floor, or just the wall tiles, or one fitting;
 * then put back whatever the client wants – a new shower, new tiles, a new basin, or their own fittings fitted by us.
 *   removed fittings: disconnect, cap off & remove each; tiles off by the m²; floor tiles / sheet / boards by the floor area
 *   fittings back in the same places: short reconnections (0.5 m); moved: first fix to each with supply & waste runs
 *   tanking & backer board only behind a new shower / shower over bath where the walls are tiled
 */
export function buildBathroomParts(ctx: Ctx, S: (s: string) => string, b: BathroomParts, label: string) {
  const hasBath = b.bath !== "NONE", shower = b.shower === "OVER_BATH" && !hasBath ? "NONE" : b.shower, hasShower = shower !== "NONE";
  const wet = qty2((hasShower ? showerWet[shower] : 0) + (hasBath && shower !== "OVER_BATH" ? (1.7 + 0.7) * 0.6 : 0) + (b.basin !== "NONE" ? 0.36 : 0));
  const { A, P, walls, extent } = bathroomAreas(b.length, b.width, b.height, wet);
  const done: string[] = [];

  // ---- Strip out
  const X = S("Strip out");
  const out: string[] = [b.removeBath && "bath", b.removeShower && "shower / enclosure", b.removeBasin && "basin", b.removeWc && "WC", b.removeTowelRail && "towel rail / radiator"].filter(Boolean) as string[];
  if (out.length) { ctx.labour(X, "sanitary_remove", out.length, `${label}: ${out.join(", ")}`); done.push(`disconnect, cap off and remove the ${out.join(", ")}`); }
  const tilesOff = extent(b.removeWallTiles, b.removeWallTilesArea);
  if (tilesOff > 0) { ctx.labour(X, "tile_remove", tilesOff, `${label} walls ${fmt(tilesOff)} m²`, "Remove old wall tiles"); done.push(`remove the wall tiles (${fmt(tilesOff)} m²)`); }
  if (b.removeFloor === "TILES") { ctx.labour(X, "tile_remove", A, `${label} floor ${fmt(A)} m²`, "Remove old floor tiles"); done.push(`remove the floor tiles (${fmt(A)} m²)`); }
  if (b.removeFloor === "SHEET") { ctx.labour(X, "floor_lift", A, `${label} floor ${fmt(A)} m²`, "Lift old vinyl / lino / carpet"); done.push(`lift the old floor covering (${fmt(A)} m²)`); }
  if (b.removeFloor === "BOARDS") {
    ctx.material(X, "floorboard_18", Math.ceil(A * 1.1 / 0.72 - 1e-9), `${fmt(A)} m² × 1.1 ÷ 0.72 m²`); ctx.material(X, "flooring_screws", 1, "1 box");
    ctx.labour(X, "floor_relay", A, `${label} ${fmt(A)} m²`); done.push(`lift the old floorboards and lay new 18 mm boards (${fmt(A)} m²)`);
  }
  const newCeiling = b.removeCeiling || b.ceiling === "REPLACE";
  if (newCeiling) ctx.labour(X, "ceiling_pull_down", A, `${label} ceiling ${fmt(A)} m²`);

  // Walls where the tiles came off and are not tiled again
  const P2 = S("Plastering");
  const retiled = extent(b.wallTiling, b.wallTilingArea);
  const bare = qty2(Math.max(0, tilesOff - retiled));
  if (tilesOff > 0 && b.wallsAfter !== "NONE") {
    const where = b.wallsAfter === "BOARD" ? tilesOff : bare;
    if (where > 0) {
      if (b.wallsAfter === "MAKE_GOOD") { makeGoodWalls(ctx, P2, where, label); done.push(`make good the walls where the tiles came off (${fmt(where)} m²)`); }
      if (b.wallsAfter === "REPLASTER") { ctx.labour(X, "hack_off_plaster", where, `${label} ${fmt(where)} m²`); bondAndSkim(ctx, P2, where, `${label} walls (tiles off)`); done.push(`hack off and re-plaster the walls where the tiles came off (${fmt(where)} m²)`); }
      if (b.wallsAfter === "BOARD") { boardAndSkim(ctx, P2, where, `${label} walls (tiles off)`, { board: "moisture", fixing: "dab" }); done.push(`moisture-resistant boards on the walls where the tiles came off (${fmt(where)} m²)`); }
    }
  }
  if (b.ceiling === "SKIM") { skim(ctx, P2, A, `${label} ceiling`); done.push("skim the ceiling"); }
  if (newCeiling) { boardAndSkim(ctx, P2, A, `${label} ceiling`, { board: "moisture" }); done.push("new moisture-resistant ceiling"); }

  // ---- Plumbing: only for what is fitted
  const F1 = S("First fix"), F2 = S("Second fix");
  const fitted: [FixtureType, number, string][] = [
    ["BATH", hasBath ? 1 : 0, "bath"], ["SHOWER", hasShower ? 1 : 0, shower === "OVER_BATH" ? "shower over bath" : "shower"],
    ["BASIN", b.basin !== "NONE" ? 1 : 0, "basin"], ["WC", b.wc !== "NONE" ? 1 : 0, "WC"], ["TOWEL_RAIL", b.towelRail !== "NONE" ? 1 : 0, "towel rail"],
  ];
  const fixtures = fitted.filter(([, n]) => n > 0);
  if (fixtures.length || out.length) ctx.labour(F1, "plumb_test", 1, `${label}: drain down, test & refill`);
  if (fixtures.length) {
    const moved = b.positions === "MOVED";
    if (moved) ctx.labour(F1, "plumb_first_fix_point", fixtures.length, `${label}: ${fixtures.map(f => f[2]).join(", ")} in new positions = ${fixtures.length}`);
    plumbFixtures(ctx, F1, fixtures.map(([t, n]) => [t, n]), moved ? { pipe: b.pipe, supplyRun: b.supplyRun ?? 4, wasteRun: b.wasteRun ?? 2, label }
      : { pipe: b.pipe, supplyRun: 0.5, wasteRun: 0.5, label: `${label} (same positions – short reconnections)` });
    done.push(moved ? `new supplies and wastes to the ${fixtures.map(f => f[2]).join(", ")} in their new positions` : `reconnect the ${fixtures.map(f => f[2]).join(", ")} in the same positions`);
  }
  if (b.extractor) { ctx.material(F1, "extractor_fan", 1, "1 fan"); ctx.material(F1, "extract_duct_kit", 1, "1 fan"); ctx.labour(F1, "duct_fit", 1, "extract duct to outside"); done.push("extractor fan ducted outside"); }

  // ---- Tiling: backer board & tanking only behind a shower that is being tiled around
  const T = S("Tiling");
  const tank = hasShower && retiled > 0 ? qty2(Math.min(retiled, showerWet[shower])) : 0;
  if (tank > 0) {
    ctx.material(F1, "tile_backer_board", Math.ceil(tank / 0.72 - 1e-9), `shower walls ${fmt(tank)} m² ÷ 0.72 m² per board`);
    ctx.material(F1, "tanking_kit", Math.ceil(tank / 6 - 1e-9), `${fmt(tank)} m² ÷ 6 m² per kit`);
    ctx.labour(F1, "tile_backer", tank, `shower walls ${fmt(tank)} m²`, "Shower walls: tile backer board and waterproof tanking before tiling");
  }
  if (retiled > 0) { tiles(ctx, T, { area: retiled, size: b.wallTileSize ?? "PORCELAIN_300x600", surface: "wall", label, trims: Math.ceil((b.wallTiling === "FULL" ? P + 4 : P / 2 + 2) / 2.5) }); done.push(`wall tiles (${fmt(retiled)} m²)`); }
  if (b.ufh && b.floor !== "NONE") electricUfh(ctx, T, A, 0.7, label);
  if (b.floor === "TILES") {
    ctx.material(T, "tile_backer_board", Math.ceil(A * 1.05 / 0.72 - 1e-9), `floor ${fmt(A)} m² + 5% ÷ 0.72 m² (rigid base over timber floor)`, "Tile backer board – floor");
    ctx.material(T, "board_screws", 1, "1 box of backer board screws & washers");
    ctx.labour(T, "tile_backer", A, `floor ${fmt(A)} m²`, "Floor: tile backer board and waterproof tanking under the floor tiles");
    tiles(ctx, T, { area: A, size: b.floorTileSize ?? "PORCELAIN_600x600", surface: "floor", label });
    done.push(`tiled floor (${fmt(A)} m²)`);
  } else if (b.floor === "LVT" || b.floor === "VINYL") { flooring(ctx, T, A, b.floor); done.push(`${b.floor === "LVT" ? "LVT" : "sheet vinyl"} floor (${fmt(A)} m²)`); }
  if (b.ufh && b.floor !== "NONE") done.push("electric underfloor heating");

  // ---- Second fix: each fitting on its own
  let items = 0; const put: string[] = [];
  const fit = (what: string, by: "NEW" | "CLIENT" | "REFIT", mats: [string, string][]) => {
    if (by === "NEW") for (const [k, why] of mats) ctx.material(F2, k, 1, why);
    items++; put.push(by === "NEW" ? `new ${what}` : by === "CLIENT" ? `${what} (supplied by the client, fitted by us)` : `${what} (existing, refitted)`);
  };
  if (hasBath) fit(b.bathType === "STEEL" ? "steel bath" : "acrylic bath", b.bath as "NEW", [[b.bathType === "STEEL" ? "bath_steel_1700" : "bath_acrylic_1700", "1 bath"], ["bath_shower_mixer", "bath mixer"]]);
  if (b.basin !== "NONE") fit(b.basin === "VANITY" ? "vanity unit & basin" : b.basin === "PEDESTAL" ? "basin & pedestal" : "basin", b.basin === "CLIENT" ? "CLIENT" : b.basin === "REFIT" ? "REFIT" : "NEW",
    [[b.basin === "VANITY" ? "vanity_550" : "basin_pedestal", "1 basin"], ["basin_mixer", "basin mixer"]]);
  if (b.wc !== "NONE") fit("WC", b.wc as "NEW", [["wc_pack_cc", "1 WC"], ["toilet_seat", "1 seat"]]);
  if (b.towelRail !== "NONE") fit("heated towel rail", b.towelRail as "NEW", [["towel_rail", "1 towel rail"]]);
  if (items) ctx.labour(F2, "sanitary_fit", items, `${label}: ${items} item${items > 1 ? "s" : ""}`);
  if (hasShower) {
    const mats: [string, string][] = shower === "TRAY" ? [["shower_tray_1200", "1 tray"], ["shower_door_1200", "1 door"], ["shower_bar_mixer", "1 mixer"]]
      : shower === "QUADRANT" ? [["shower_tray_800", "1 tray"], ["shower_enclosure_quadrant", "1 enclosure"], ["shower_bar_mixer", "1 mixer"]]
      : shower === "WALK_IN" ? [["shower_premium", "valve, tray & walk-in screen"]] : [["shower_bar_mixer", "1 mixer"], ["bath_screen", "1 screen"]];
    if (b.showerBy === "NEW") for (const [k, why] of mats) ctx.material(F2, k, 1, why);
    ctx.labour(F2, "shower_fit", 1, `${label}: ${showerWords[shower]}`);
    put.push(b.showerBy === "NEW" ? `new ${showerWords[shower]}` : `${showerWords[shower]} (supplied by the client, fitted by us)`);
  }
  if (items || hasShower) ctx.material(F2, "silicone", 1 + (hasBath ? 1 : 0) + (hasShower ? 1 : 0), "bath / tray, basin, WC & tile edges");

  if (b.decorate !== "NONE") {
    const pw = b.decorate === "CEILING_WALLS" ? qty2(Math.min(walls, b.paintWalls && b.paintWalls > 0 ? b.paintWalls : Math.max(0, walls - retiled))) : 0;
    const fresh = (b.ceiling !== "NONE" || newCeiling ? A : 0) + (pw > 0 && (b.wallsAfter === "REPLASTER" || b.wallsAfter === "BOARD") ? Math.min(pw, bare) : 0);
    paint(ctx, S("Decoration"), { label, ceilings: A, walls: pw, newPlaster: qty2(fresh), system: "KITCHEN_BATH",
      doorParts: pw > 0 ? { leavesNew: 0, leavesOld: 1, framesNew: 0, framesOld: 1, architravesNew: 0, architravesOld: 1 } : undefined });
    done.push(pw > 0 ? `paint the ceiling and ${fmt(pw)} m² of walls${b.paintWalls ? "" : " (every wall without new tiles)"}` : "paint the ceiling");
  }

  ctx.scope(`${label}: ${[...new Set([...done, ...put])].join("; ") || "no work selected"}.`, S("First fix"));
  if (b.positions === "SAME" && fixtures.length) ctx.assume(`${label}: fittings go back in the same places as the old ones, on the existing supplies and wastes; moving any of them is an extra.`);
  if (b.removeWallTiles !== "NONE" && b.wallsAfter === "NONE" && bare > 0) ctx.assume(`${label}: walls left as found where tiles come off and are not re-tiled – making good is not included.`);
}

function makeGoodWalls(ctx: Ctx, S: string, area: number, label: string) { makeGood(ctx, S, area, `${label} walls (tiles off)`); }
