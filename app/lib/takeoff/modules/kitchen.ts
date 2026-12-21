import type { Ctx } from "../engine";
import { fmt, qty2 } from "../util";
import { plumbFixtures, type PipeSystem } from "./plumbing";
import { electricsItems, flooring, flooringOptions, gradeOptions, paint, skim, stripOut, tiles } from "./common";
import type { Cond, Field } from "../package";

export interface KitchenSpec {
  length: number; width: number; height: number;
  baseRun: number; wallRun: number; tallUnits: number; island: number; // island length, 0 = none
  grade: string; worktop: string; appliances: number; splashback: boolean;
  points: number; flooring: string; strip: boolean; decorate: boolean;
  splashbackTile?: string;
  washingMachine?: boolean; dishwasher?: boolean; hood?: boolean; supplyRun?: number; wasteRun?: number; pipe?: PipeSystem;
  /** US = we supply & fit; WE_FIT = client supplies the kitchen, we fit it; CLIENT = the client's kitchen company supplies & fits (we do first fix & making good). */
  fitBy?: "US" | "WE_FIT" | "CLIENT";
  /** New cooker / hob circuit (10 mm² cable, 45 A switch). */
  hob?: boolean;
  /** Extractor: wall (short duct straight out) or ceiling (duct run through the ceiling void). */
  hoodType?: "WALL" | "CEILING";
  /** Move the boiler: metres of pipe & flue run (up to 3 m is the standard price). */
  boilerMove?: boolean; boilerRun?: number;
  /** Extra kitchen sockets and appliance spurs. */
  sockets?: number; spurs?: number;
  /** FULL = services + units; INSTALL = units & worktops onto the existing services; READY = services & making good only, ready for the fitter. */
  scope?: KitchenScope;
}

export type KitchenScope = "FULL" | "INSTALL" | "READY";
export const kitchenScopeOptions: [KitchenScope, string][] = [
  ["FULL", "Full kitchen – plumbing, electrics, units, worktops, tiling"],
  ["INSTALL", "Install only – units & worktops onto the existing plumbing & electrics"],
  ["READY", "Make ready only – strip, plumbing, electrics, plaster, ready for the fitter"],
];

export const fitByOptions: [string, string][] = [["US", "We supply & fit the kitchen"], ["WE_FIT", "Client supplies, we fit it"], ["CLIENT", "Client's kitchen company supplies & fits"]];

/** Kitchen questions for a project (extension, loft…). Keys start with "k" so they don't clash with the project's own fields. */
export function kitchenFields(group: string, when: Cond[] = []): Field[] {
  const on: Cond[] = [...when, { key: "kitchen", is: true }];
  const w = (extra: Cond[] = []) => [...on, ...extra];
  return [
    { key: "kitchen", label: "Kitchen in this project", type: "boolean", default: false, public: true, group, when },
    { key: "kFitBy", label: "Who fits the kitchen", type: "select", default: "WE_FIT", options: fitByOptions, group, when: w() },
    { key: "kBaseRun", label: "Base units run", type: "number", unit: "m", default: 4.2, min: 0.6, max: 20, public: true, group, when: w() },
    { key: "kWallRun", label: "Wall units run", type: "number", unit: "m", default: 3, min: 0, max: 15, group, when: w() },
    { key: "kTall", label: "Tall units", type: "int", default: 1, min: 0, max: 6, group, when: w() },
    { key: "kIsland", label: "Island length (0 = none)", type: "number", unit: "m", default: 0, min: 0, max: 5, public: true, group, when: w() },
    { key: "kGrade", label: "Unit grade", type: "select", default: "MID", options: gradeOptions, clientChoice: true, group, when: w([{ key: "kFitBy", is: "US" }]) },
    { key: "kWorktop", label: "Worktop", type: "select", default: "LAMINATE", clientChoice: true, options: [["LAMINATE", "Laminate"], ["WOOD", "Solid wood"], ["QUARTZ", "Quartz"]], group, when: w([{ key: "kFitBy", is: "US" }]) },
    { key: "kAppliances", label: "Appliances to install", type: "int", default: 4, min: 0, max: 10, group, when: w([{ key: "kFitBy", not: "CLIENT" }]) },
    { key: "kHob", label: "New hob / cooker circuit (10 mm² cable, 45 A switch)", type: "boolean", default: true, group, when: w() },
    { key: "kSockets", label: "Kitchen double sockets", type: "int", default: 6, min: 0, max: 20, group, when: w() },
    { key: "kSpurs", label: "Appliance fused spurs (fridge, dishwasher, washer, hood…)", type: "int", default: 4, min: 0, max: 12, group, when: w() },
    { key: "kHood", label: "Cooker hood ducted outside", type: "boolean", default: true, group, when: w() },
    { key: "kHoodType", label: "Extract route", type: "select", default: "WALL", group, options: [["WALL", "Through the wall (core drill)"], ["CEILING", "Through the ceiling void to outside"]], when: w([{ key: "kHood", is: true }]) },
    { key: "kSinkRun", label: "Sink to nearest supply / drain", type: "number", unit: "m", default: 3, min: 0.5, max: 25, group, when: w() },
    { key: "kBoilerMove", label: "Move the boiler", type: "boolean", default: false, group, when: w() },
    { key: "kBoilerRun", label: "Boiler pipe & flue run", type: "number", unit: "m", default: 3, min: 0.5, max: 25, group, hint: "Up to 3 m is the standard price; each metre after costs extra", when: w([{ key: "kBoilerMove", is: true }]) },
  ];
}

/**
 * Kitchen formulas: base units = ⌈run ÷ 0.6⌉ + island + tall × 2; wall units = ⌈run ÷ 0.6⌉;
 * worktop = (run + island) × 1.05; splashback = wall run × 0.6 m; floor outside the units.
 */
export function buildKitchen(ctx: Ctx, S: (s: string) => string, k: KitchenSpec, label: string) {
  const A = qty2(k.length * k.width);
  const g = k.grade.toLowerCase();
  const baseUnits = Math.ceil(k.baseRun / 0.6 - 1e-9) + Math.ceil(k.island / 0.6 - 1e-9);
  const wallUnits = Math.ceil(k.wallRun / 0.6 - 1e-9);

  if (k.strip) stripOut(ctx, S("Strip out"), A * 2, `${label}: remove old kitchen (${fmt(A)} m² × 2)`);
  const scope = k.scope ?? "FULL";
  const fit = scope === "READY" ? "CLIENT" : k.fitBy ?? "US";
  if (scope === "INSTALL") return installOnly(ctx, S, k, label, A, baseUnits, wallUnits);
  // Electrics for the kitchen: hob circuit, sockets and appliance spurs.
  electricsItems(ctx, S("First fix"), { cooker: k.hob ? 1 : 0, sockets: k.sockets ?? 0, spurs: k.spurs ?? 0 }, { label: `${label} kitchen` });
  if (k.boilerMove) {
    const run = k.boilerRun ?? 3;
    ctx.labour(S("First fix"), "boiler_move", 1, `${label}: move boiler (first 3 m)`);
    if (run > 3) ctx.labour(S("First fix"), "boiler_move_extra", qty2(run - 3), `${fmt(run)} m run − 3 m included = ${fmt(run - 3)} m`);
  }

  ctx.labour(S("First fix"), "kitchen_plumbing", 1, `sink${k.dishwasher !== false ? ", dishwasher" : ""}${k.washingMachine !== false ? ", washing machine" : ""}`);
  plumbFixtures(ctx, S("First fix"), [["KITCHEN_SINK", 1], ["DISHWASHER", k.dishwasher !== false ? 1 : 0], ["WASHING_MACHINE", k.washingMachine !== false ? 1 : 0]],
    { pipe: k.pipe, supplyRun: k.supplyRun ?? 3, wasteRun: k.wasteRun ?? 2, label });
  if (k.hood !== false) {
    const ceiling = k.hoodType === "CEILING";
    ctx.material(S("First fix"), "hood_duct_kit", ceiling ? 2 : 1, ceiling ? "cooker hood – duct through the ceiling void" : "cooker hood");
    ctx.labour(S("First fix"), "duct_fit", ceiling ? 2 : 1, ceiling ? "duct run through the ceiling void to outside" : "core drill & duct to outside");
  }

  const U = S("Kitchen fit-out");
  if (fit === "CLIENT") {
    ctx.scope(scope === "READY" ? `${label}: make the kitchen ready for fitting – ${k.strip ? "strip out the old kitchen, " : ""}first fix plumbing, ${k.hob ? "hob circuit, " : ""}${k.sockets ? `${k.sockets} sockets, ` : ""}${k.spurs ? `${k.spurs} appliance spurs, ` : ""}${k.hood !== false ? "extract duct, " : ""}${k.boilerMove ? "boiler move, " : ""}making good${k.decorate ? ", plastering and decoration" : ""}. Units, worktops and appliances are fitted by others.` : `${label}: kitchen supplied and fitted by your kitchen company. We do the first fix plumbing, ${k.hob ? "hob circuit, " : ""}${k.sockets ? `${k.sockets} sockets, ` : ""}${k.spurs ? `${k.spurs} appliance spurs, ` : ""}${k.hood !== false ? "extract duct, " : ""}${k.boilerMove ? "boiler move, " : ""}making good${k.decorate ? " and decoration" : ""}.`);
    ctx.assume(scope === "READY" ? "We make the kitchen ready for fitting: services are first fixed to the kitchen company's drawings; units, worktops, sink, appliances and their final connections are by others." : "Kitchen units, worktops, sink and appliances are supplied and fitted by the client's kitchen company; we coordinate the first fix positions with their drawings.");
    flooring(ctx, S("Second fix"), qty2(Math.max(A * 0.5, A - (k.baseRun + k.island) * 0.6)), k.flooring);
    if (k.decorate) { const walls = qty2(2 * (k.length + k.width) * k.height * 0.5); skim(ctx, S("Plastering"), walls + A, `${label} exposed walls & ceiling`); paint(ctx, S("Decoration"), { label, ceilings: A, walls, newPlaster: walls + A, system: "KITCHEN_BATH" }); }
    return;
  }
  const supply = fit === "US";
  if (!supply) ctx.assume("Kitchen units, worktops, sink and tap are supplied by the client, delivered before the fit date; we fit them.");
  if (supply) ctx.material(U, `base_unit_${g}`, baseUnits + k.tallUnits * 2, `⌈${fmt(k.baseRun)} m ÷ 0.6⌉${k.island ? ` + ⌈${fmt(k.island)} m island ÷ 0.6⌉` : ""} + ${k.tallUnits} tall × 2 = ${baseUnits + k.tallUnits * 2}`);
  if (supply && wallUnits) ctx.material(U, `wall_unit_${g}`, wallUnits, `⌈${fmt(k.wallRun)} m ÷ 0.6⌉`);
  ctx.material(U, "kitchen_sundries", baseUnits + wallUnits + k.tallUnits, `${baseUnits + wallUnits + k.tallUnits} units`);
  const top = Math.ceil((k.baseRun + k.island) * 1.05 * 10) / 10;
  const wt = k.worktop;
  if (supply) ctx.material(U, wt === "QUARTZ" ? "worktop_quartz" : wt === "WOOD" ? "worktop_wood" : "worktop_laminate", top, `(${fmt(k.baseRun)} + ${fmt(k.island)} m) + 5%`);
  if (supply) ctx.material(U, "sink_tap", 1, "1 sink & tap");
  const joints = (k.baseRun > 3 ? 1 : 0) + (k.baseRun > 6 ? 1 : 0) + (k.island ? 1 : 0) + 1;
  ctx.material(U, "worktop_joint_kit", joints, `${joints} joints / end caps`);
  ctx.material(U, "silicone", 2, "worktop & upstand edges");
  ctx.labour(U, "kitchen_units", baseUnits + wallUnits + k.tallUnits * 2 + k.appliances * 0.5, `${baseUnits} base + ${wallUnits} wall + ${k.tallUnits} tall (×2) + ${k.appliances} appliances (×0.5)`);
  if (wt !== "QUARTZ") ctx.labour(U, "worktop_fit", top);
  else ctx.assume("Quartz worktops are templated and fitted by the supplier after units are installed (adds about a week).");
  if (k.splashback) {
    const sb = qty2((k.wallRun || k.baseRun) * 0.6);
    tiles(ctx, U, { area: sb, size: k.splashbackTile ?? "METRO_75x150", surface: "wall", label: `${label} splashback`, trims: Math.ceil((k.wallRun || k.baseRun) / 2.5) });
  }
  const floorArea = qty2(Math.max(A * 0.5, A - (k.baseRun + k.island) * 0.6));
  flooring(ctx, S("Second fix"), floorArea, k.flooring);
  if (k.decorate) {
    const walls = qty2(2 * (k.length + k.width) * k.height * 0.5);
    skim(ctx, S("Plastering"), walls + A, `${label} exposed walls & ceiling`);
    paint(ctx, S("Decoration"), { label, ceilings: A, walls, newPlaster: walls + A, system: "KITCHEN_BATH" });
  }
  ctx.scope(`${label}: ${k.strip ? "strip out existing, " : ""}plumbing, ${baseUnits + k.tallUnits * 2} base and ${wallUnits} wall ${g} units${k.island ? ` with ${fmt(k.island)} m island` : ""}, ${fmt(top)} m ${wt === "QUARTZ" ? "quartz" : wt === "WOOD" ? "solid wood" : "laminate"} worktop, sink, ${k.appliances} appliances installed${k.splashback ? ", tiled splashback" : ""}, ${flooringOptions.find(([x]) => x === k.flooring)?.[1].toLowerCase()} floor (${fmt(floorArea)} m²).`);
  ctx.assume("Kitchen appliances supplied by the client unless listed; gas work by a Gas Safe engineer priced separately.");
}

/** Install only: units, worktops, sink and appliances fitted and connected to the services already in place. */
function installOnly(ctx: Ctx, S: (s: string) => string, k: KitchenSpec, label: string, A: number, baseUnits: number, wallUnits: number) {
  const U = S("Kitchen fit-out"), g = k.grade.toLowerCase(), supply = (k.fitBy ?? "US") === "US";
  if (!supply) ctx.assume("Kitchen units, worktops, sink and tap are supplied by the client, delivered before the fit date; we fit them.");
  if (supply) ctx.material(U, `base_unit_${g}`, baseUnits + k.tallUnits * 2, `⌈${fmt(k.baseRun)} m ÷ 0.6⌉${k.island ? ` + island` : ""} + ${k.tallUnits} tall × 2`);
  if (supply && wallUnits) ctx.material(U, `wall_unit_${g}`, wallUnits, `⌈${fmt(k.wallRun)} m ÷ 0.6⌉`);
  ctx.material(U, "kitchen_sundries", baseUnits + wallUnits + k.tallUnits, `${baseUnits + wallUnits + k.tallUnits} units`);
  const top = Math.ceil((k.baseRun + k.island) * 1.05 * 10) / 10, wt = k.worktop;
  if (supply) { ctx.material(U, wt === "QUARTZ" ? "worktop_quartz" : wt === "WOOD" ? "worktop_wood" : "worktop_laminate", top, `(${fmt(k.baseRun)} + ${fmt(k.island)} m) + 5%`); ctx.material(U, "sink_tap", 1, "1 sink & tap"); }
  ctx.material(U, "worktop_joint_kit", (k.baseRun > 3 ? 1 : 0) + (k.island ? 1 : 0) + 1, "joints / end caps");
  ctx.material(U, "silicone", 2, "worktop & upstand edges");
  ctx.labour(U, "kitchen_units", baseUnits + wallUnits + k.tallUnits * 2 + k.appliances * 0.5, `${baseUnits} base + ${wallUnits} wall + ${k.tallUnits} tall (×2) + ${k.appliances} appliances (×0.5)`);
  if (wt !== "QUARTZ") ctx.labour(U, "worktop_fit", top); else ctx.assume("Quartz worktops are templated and fitted by the supplier after the units are installed.");
  ctx.labour(U, "kitchen_plumbing", 1, "connect sink, tap and appliances to the existing supply & waste points");
  if (k.splashback) tiles(ctx, U, { area: qty2((k.wallRun || k.baseRun) * 0.6), size: k.splashbackTile ?? "METRO_75x150", surface: "wall", label: `${label} splashback`, trims: Math.ceil((k.wallRun || k.baseRun) / 2.5) });
  flooring(ctx, S("Second fix"), qty2(Math.max(A * 0.5, A - (k.baseRun + k.island) * 0.6)), k.flooring);
  if (k.decorate) { const walls = qty2(2 * (k.length + k.width) * k.height * 0.5); paint(ctx, S("Decoration"), { label, ceilings: A, walls, newPlaster: 0, system: "KITCHEN_BATH" }); }
  ctx.scope(`${label}: install the kitchen onto the existing plumbing and electrics – ${baseUnits + k.tallUnits * 2} base and ${wallUnits} wall units${k.island ? ` with ${fmt(k.island)} m island` : ""}, ${fmt(top)} m worktop, sink and ${k.appliances} appliances connected${k.splashback ? ", tiled splashback" : ""}.`);
  ctx.assume("Install only: water, waste, sockets, spurs and the cooker circuit are already in the right positions and in good order; any changes to them are priced extra.");
}

// ---------------------------------------------------------------- Kitchen by parts
export interface KitchenParts {
  length: number; width: number; height: number;
  baseRun: number; wallRun: number; tallUnits: number; island: number; grade: string; worktop: string;
  strip: "NONE" | "WORKTOPS" | "WALL_UNITS" | "ALL"; stripTiles: boolean; stripFloor: "NONE" | "TILES" | "SHEET";
  units: "NONE" | "NEW" | "CLIENT";
  doors: "NONE" | "NEW" | "CLIENT"; doorCount: number; handles: boolean;
  worktops: "NONE" | "NEW" | "CLIENT";
  sink: "NONE" | "NEW" | "CLIENT" | "REFIT" | "TAP";
  splashback: "NONE" | "RUN" | "AREA"; splashArea?: number; splashbackTile?: string;
  appliances: number;
  plumbing: "NONE" | "SAME" | "MOVED"; dishwasher: boolean; washingMachine: boolean; supplyRun?: number; wasteRun?: number; pipe?: PipeSystem;
  hood: boolean; hoodType?: "WALL" | "CEILING";
  floor: string; decorate: "NONE" | "CEILING" | "CEILING_WALLS";
}

/** A kitchen part by part: only what is chosen is priced – worktops only, new doors on the old units, a new sink, a splashback… */
export function buildKitchenParts(ctx: Ctx, S: (s: string) => string, k: KitchenParts, label: string) {
  const A = qty2(k.length * k.width), done: string[] = [];
  const X = S("Strip out"), F1 = S("First fix"), U = S("Kitchen fit-out");
  const baseUnits = Math.ceil(k.baseRun / 0.6 - 1e-9) + Math.ceil(k.island / 0.6 - 1e-9), wallUnits = Math.ceil(k.wallRun / 0.6 - 1e-9);
  const top = Math.ceil((k.baseRun + k.island) * 1.05 * 10) / 10, splash = qty2(k.splashback === "AREA" ? k.splashArea ?? 0 : (k.wallRun || k.baseRun) * 0.6);

  // ---- Take out
  if (k.strip === "ALL") { ctx.labour(X, "strip_kitchen", 1, `${label}: units, worktops & appliances out, services capped`); done.push("strip out the old kitchen and cap the services"); }
  if (k.strip === "WORKTOPS") { stripOut(ctx, X, qty2(top * 0.6), `${label}: old worktops (${fmt(top)} m × 0.6 m)`); done.push("take off the old worktops"); }
  if (k.strip === "WALL_UNITS") { stripOut(ctx, X, qty2(k.wallRun * 0.7), `${label}: wall units (${fmt(k.wallRun)} m × 0.7 m)`); done.push("take down the wall units"); }
  if (k.stripTiles && splash > 0) { ctx.labour(X, "tile_remove", splash, `${label} splashback ${fmt(splash)} m²`, "Remove old splashback tiles"); done.push(`remove the splashback tiles (${fmt(splash)} m²)`); }
  const freeFloor = qty2(Math.max(A * 0.5, A - (k.baseRun + k.island) * 0.6));
  if (k.stripFloor === "TILES") { ctx.labour(X, "tile_remove", freeFloor, `${label} floor ${fmt(freeFloor)} m²`, "Remove old floor tiles"); done.push(`take up the floor tiles (${fmt(freeFloor)} m²)`); }
  if (k.stripFloor === "SHEET") { ctx.labour(X, "floor_lift", freeFloor, `${label} floor ${fmt(freeFloor)} m²`, "Lift old vinyl / lino"); done.push(`lift the old floor covering (${fmt(freeFloor)} m²)`); }

  // ---- Services
  if (k.plumbing === "MOVED") {
    ctx.labour(F1, "kitchen_plumbing", 1, `${label}: sink${k.dishwasher ? ", dishwasher" : ""}${k.washingMachine ? ", washing machine" : ""} in new positions`);
    plumbFixtures(ctx, F1, [["KITCHEN_SINK", 1], ["DISHWASHER", k.dishwasher ? 1 : 0], ["WASHING_MACHINE", k.washingMachine ? 1 : 0]], { pipe: k.pipe, supplyRun: k.supplyRun ?? 3, wasteRun: k.wasteRun ?? 2, label });
    done.push("new supplies and wastes to the sink and appliances in their new positions");
  }
  if (k.plumbing === "SAME") {
    plumbFixtures(ctx, F1, [["KITCHEN_SINK", 1], ["DISHWASHER", k.dishwasher ? 1 : 0], ["WASHING_MACHINE", k.washingMachine ? 1 : 0]], { pipe: k.pipe, supplyRun: 0.5, wasteRun: 0.5, label: `${label} (same positions – short reconnections)` });
    done.push("reconnect the sink and appliances in the same positions");
  }
  if (k.hood) {
    const ceiling = k.hoodType === "CEILING";
    ctx.material(F1, "hood_duct_kit", ceiling ? 2 : 1, ceiling ? "cooker hood – duct through the ceiling void" : "cooker hood");
    ctx.labour(F1, "duct_fit", ceiling ? 2 : 1, ceiling ? "duct run through the ceiling void to outside" : "core drill & duct to outside");
    done.push("cooker hood ducted outside");
  }

  // ---- Put in
  const g = (k.grade || "MID").toLowerCase();
  if (k.units !== "NONE") {
    if (k.units === "NEW") { ctx.material(U, `base_unit_${g}`, baseUnits + k.tallUnits * 2, `⌈${fmt(k.baseRun)} m ÷ 0.6⌉${k.island ? " + island" : ""} + ${k.tallUnits} tall × 2`); if (wallUnits) ctx.material(U, `wall_unit_${g}`, wallUnits, `⌈${fmt(k.wallRun)} m ÷ 0.6⌉`); }
    ctx.material(U, "kitchen_sundries", baseUnits + wallUnits + k.tallUnits, `${baseUnits + wallUnits + k.tallUnits} units`);
    ctx.labour(U, "kitchen_units", baseUnits + wallUnits + k.tallUnits * 2, `${baseUnits} base + ${wallUnits} wall + ${k.tallUnits} tall (×2)`);
    done.push(`${k.units === "NEW" ? "new" : "the client's"} units: ${baseUnits + k.tallUnits * 2} base and ${wallUnits} wall${k.units === "CLIENT" ? " (supplied by the client, fitted by us)" : ` (${g})`}`);
  }
  if (k.doors !== "NONE" && k.doorCount > 0) {
    if (k.doors === "NEW") ctx.material(U, "kitchen_front", k.doorCount, `${k.doorCount} doors & drawer fronts`);
    if (k.handles) ctx.material(U, "cabinet_handle", k.doorCount, `${k.doorCount} handles`);
    ctx.labour(U, "kitchen_door_swap", k.doorCount, `${k.doorCount} doors & fronts`);
    done.push(`${k.doors === "NEW" ? "new" : "the client's"} doors & drawer fronts on the existing units (${k.doorCount})${k.handles ? " with new handles" : ""}`);
  }
  if (k.worktops !== "NONE") {
    const wt = k.worktop;
    if (k.worktops === "NEW") ctx.material(U, wt === "QUARTZ" ? "worktop_quartz" : wt === "WOOD" ? "worktop_wood" : "worktop_laminate", top, `(${fmt(k.baseRun)} + ${fmt(k.island)} m) + 5%`);
    ctx.material(U, "worktop_joint_kit", (k.baseRun > 3 ? 1 : 0) + (k.island ? 1 : 0) + 1, "joints / end caps");
    ctx.material(U, "silicone", 1, "worktop & upstand edges");
    if (wt !== "QUARTZ" || k.worktops === "CLIENT") ctx.labour(U, "worktop_fit", top, `${fmt(top)} m`); else ctx.assume("Quartz worktops are templated and fitted by the supplier after the units are in.");
    done.push(`${k.worktops === "NEW" ? `new ${wt === "QUARTZ" ? "quartz" : wt === "WOOD" ? "solid wood" : "laminate"}` : "the client's"} worktops (${fmt(top)} m)`);
  }
  if (k.sink === "TAP") { ctx.material(U, "kitchen_mixer", 1, "1 tap"); ctx.material(U, "flexi_connector", 2, "2"); ctx.labour(U, "tap_replace", 1, "1 tap"); done.push("new kitchen tap"); }
  else if (k.sink !== "NONE") {
    if (k.sink === "NEW") ctx.material(U, "sink_tap", 1, "1 sink & tap");
    ctx.material(U, "sink_waste_kit", 1, "1 waste kit");
    ctx.labour(U, "sanitary_fit", 1, `${label}: sink & tap`, "Fit & connect the kitchen sink & tap");
    done.push(k.sink === "NEW" ? "new sink & tap" : k.sink === "CLIENT" ? "the client's sink & tap fitted" : "the existing sink refitted");
  }
  if (k.splashback !== "NONE" && splash > 0) { tiles(ctx, U, { area: splash, size: k.splashbackTile ?? "METRO_75x150", surface: "wall", label: `${label} splashback`, trims: Math.ceil((k.wallRun || k.baseRun) / 2.5) }); done.push(`tiled splashback (${fmt(splash)} m²)`); }
  if (k.appliances > 0) { ctx.labour(U, "appliance_fit", k.appliances, `${k.appliances} appliance${k.appliances > 1 ? "s" : ""}`); done.push(`fit ${k.appliances} appliance${k.appliances > 1 ? "s" : ""}`); }
  if (k.floor && k.floor !== "NONE") { flooring(ctx, S("Second fix"), freeFloor, k.floor); done.push(`new ${flooringOptions.find(([x]) => x === k.floor)?.[1].toLowerCase() ?? "floor"} (${fmt(freeFloor)} m²)`); }
  if (k.decorate !== "NONE") {
    const walls = k.decorate === "CEILING_WALLS" ? qty2(2 * (k.length + k.width) * k.height * 0.5) : 0;
    paint(ctx, S("Decoration"), { label, ceilings: A, walls, newPlaster: 0, system: "KITCHEN_BATH" });
    done.push(walls ? "paint the ceiling and the walls not covered by units" : "paint the ceiling");
  }
  ctx.scope(`${label}: ${done.join("; ") || "no work selected"}.`, U);
  if (k.plumbing !== "MOVED" && (k.units !== "NONE" || k.sink !== "NONE")) ctx.assume(`${label}: the sink and appliances go back on the existing supplies, wastes and sockets; moving them is an extra.`);
  if (k.doors !== "NONE") ctx.assume("New doors and fronts are made to the sizes of the existing units; hinges are re-used where they fit.");
}

/** A kitchen priced part by part that takes nothing out (e.g. doors only). */
export const kitchenRemovesNothing = (v: Record<string, unknown>) => v.kitchenRefit === true && v.kitchenScope === "PARTS" && v.kpStrip === "NONE" && v.kpStripTiles !== true && v.kpStripFloor === "NONE";
