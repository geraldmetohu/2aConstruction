import type { Ctx } from "../engine";
import type { Values, WorkPackage } from "../package";
import type { RoomInput } from "../schema";
import { roomValues } from "./rooms";
import { newConsumerUnit } from "./common";

/**
 * Site set-up, plant, professional fees, health & safety and handover for ONE project of the quote (each project
 * carries its own: a loft and a chimney removal on the same quote each have their site preparation and snagging).
 * Things done once for the whole house (fuse board & certificate, water main, party wall, a fixed number of skips,
 * scaffold asked for by hand) go in the first project only (`first`).
 */
export function buildPrelims(ctx: Ctx, workDays: number, active: { pkg: WorkPackage; values: Values }[], rooms: RoomInput[] = [], elec = { any: false, sockets: 0, cookers: 0 }, plan?: { planDays: number; daysPerWeek: number }, first = true) {
  const pr = ctx.input.prelims;
  const has = (id: string) => active.find(a => a.pkg.id === id);
  const loft = has("loft"), ext = has("extension"), anyRoof = has("roofing");
  // A single-storey roof (side extension, garage) brings its own low scaffold – it does not put the whole house in scaffold.
  const roof = anyRoof && anyRoof.values.where !== "SINGLE" ? anyRoof : undefined;
  const demo = has("demolition");
  const demoStructural = !!demo && (Number(demo.values.loadBearing) > 0 || Number(demo.values.chimneyBreasts) > 0);
  const basement = has("basement"), internal = has("internal");
  // A new staircase is controlled work (Part K); alarms, fire doors and non-structural doorways are not on their own.
  const internalBC = !!internal && (internal.values.stairs === "REPLACE" || internal.values.stairs === "REPLACE_WINDER");
  const structural = !!loft || !!(ext && ext.values.knockThrough === true) || demoStructural || !!basement;
  const roofOpen = (loft && loft.values.demolition === true) || (anyRoof && anyRoof.values.strip === true);
  // Weeks on site: the whole programme (work + extra time at the end) on a 5 or 6 day week.
  const weeks = Math.max(1, Math.ceil((plan?.planDays ?? workDays) / (plan?.daysPerWeek ?? 5)));
  // Each kind of site cost is its own process of the project: scaffolding, welfare & protection, fees, waste, handover.
  const S = "Welfare & protection", SC = "Scaffolding", F = "Fees & approvals", W = "Waste", SN = "Snagging & handover";
  // Outside-only jobs (garden, cleaning, render) need no internal protection, dust control or builders' clean.
  const outdoorOnly = !rooms.length && active.length > 0 && active.every(a => a.pkg.id === "garden" || a.pkg.id === "cleaning" || a.pkg.id === "external" || a.pkg.id === "outbuilding" || (a.pkg.id === "demolition" && !Number(a.values.kitchens) && !Number(a.values.bathrooms) && !Number(a.values.partitions) && !Number(a.values.loadBearing) && !Number(a.values.chimneyBreasts) && !Number(a.values.strip)));
  // Installer-type jobs (boiler, solar, windows, alarms) clean as they go – no builders' clean.
  const light = (a: { pkg: WorkPackage; values: Values }) => ["heating", "aircon", "joinery", "energy", "windows"].includes(a.pkg.id) || (a.pkg.id === "internal" && !Number(a.values.partitions) && !Number(a.values.doorways) && !String(a.values.stairs).startsWith("REPLACE"));
  const serviceOnly = !rooms.length && active.length > 0 && active.every(light);
  const cleaningOnly = !rooms.length && active.length > 0 && active.every(a => a.pkg.id === "cleaning");

  if (pr.siteProtection && !outdoorOnly) ctx.material(S, "site_protection", 1, "Fixed allowance");
  const wantScaffold = (pr.scaffoldMode === "YES" && first) || (pr.scaffoldMode === "AUTO" && pr.scaffold && active.some(a => a.pkg.needsScaffold?.(a.values)));
  if (wantScaffold) {
    const p = ctx.input.property;
    const walls = has("external");
    // Elevations: chosen, else from the projects (roof / walls = front & rear, loft & extension = rear).
    const auto: string[] = roof || (walls && walls.values.storeys !== "ONE") ? ["FRONT", "REAR"] : ["REAR"];
    if ((roof || walls) && p.houseType === "DETACHED") auto.push("LEFT", "RIGHT");
    else if ((roof || walls) && p.houseType === "SEMI_OR_END") auto.push("LEFT");
    // Loft: a hip-to-gable needs the side (gable) elevation; re-tiling the front slope needs the front.
    const addShell = (e: string, front = false) => { if (!auto.includes(e)) { if (front) auto.unshift(e); else auto.push(e); } };
    if (loft && loft.values.loftType === "HIP_TO_GABLE") { addShell("LEFT"); if (Number(loft.values.gables) > 1) addShell("RIGHT"); }
    if (loft && loft.values.frontRetile === true) addShell("FRONT", true);
    const elevations = pr.scaffoldElevations.length ? pr.scaffoldElevations : auto;
    // Height to the working platform above the eaves: 2.7 m a storey + 1 m for the top lift.
    const height = Math.max(1, p.storeys) * 2.7 + 1;
    const run = (e: string) => (e === "LEFT" || e === "RIGHT" ? p.length : p.width) + 1.2; // + returns at the ends
    const area = Math.ceil(elevations.reduce((s, e) => s + run(e) * height, 0));
    const scaffWeeks = pr.scaffoldWeeks || Math.max(2, Math.ceil(weeks * (loft ? 0.8 : 0.6)) + 1);
    // Hire: the first 3 months (13 weeks) are free, then a flat weekly charge for the scaffold.
    const FREE_WEEKS = 13, extraWeeks = Math.max(0, scaffWeeks - FREE_WEEKS);
    const names = elevations.map(e => e.toLowerCase()).join(", ");
    ctx.material(SC, "scaffold_area", area, `${names}: ${elevations.map(e => `${(run(e)).toFixed(1)} m`).join(" + ")} × ${height.toFixed(1)} m high (${p.storeys} storeys + top lift) = ${area} m², first 3 months hire included`);
    if (extraWeeks > 0) ctx.material(SC, "scaffold_area_hire", extraWeeks, `${scaffWeeks} weeks on site − 13 free weeks = ${extraWeeks} extra week${extraWeeks > 1 ? "s" : ""}`);
    if (pr.chimneyScaffold || (demo && Number(demo.values.stacks) > 0) || (roof && Number(roof.values.chimneyRemove) > 0) || (loft && Number(loft.values.chimneyStacks) > 0)) ctx.material(SC, "chimney_scaffold", 1, "Chimney scaffold / roof access");
    ctx.scope(`Erect, maintain and dismantle scaffolding to the ${names} elevation${elevations.length > 1 ? "s" : ""} (${area} m², ${scaffWeeks} weeks) for the duration of the ${roof || loft ? "roof" : "external"} works, with handrails, toe boards and a debris chute where needed.`, SC);
  }
  // Rooms that make waste: strip out, kitchen/bathroom refits, new ceilings. Roughly one skip per two such rooms.
  const wasteRooms = rooms.filter(r => { const v = roomValues(r); return v.strip !== "NONE" || v.kitchenRefit === true || v.bathroomRefit === true || v.ceiling === "REPLACE"; }).length;
  const roomSkips = Math.ceil(wasteRooms / 2);
  const parts = [...active.filter(a => a.pkg.skips).map(a => `${a.pkg.short} ${a.pkg.skips!(a.values)}`), ...(roomSkips ? [`${wasteRooms} rooms with waste ÷ 2 = ${roomSkips}`] : [])];
  const skips = pr.autoSkips ? active.reduce((s, a) => s + (a.pkg.skips?.(a.values) ?? 0), 0) + roomSkips : first ? pr.skips : 0;
  if (skips > 0) {
    ctx.material(W, "skip_8yd", skips, pr.autoSkips ? parts.join(" + ") : `${skips} skips`);
    ctx.scope(`Remove all construction waste from site (${skips} skip${skips > 1 ? "s" : ""} allowed${ext ? " plus grab lorries for spoil" : ""}).`, W);
  }
  if (pr.welfare && !cleaningOnly) ctx.material(S, "welfare", weeks, `${weeks} weeks`);
  if (pr.structuralEngineer && structural) ctx.material(F, "structural_engineer", 1, "Calculations and drawings");
  if (pr.buildingControl && (loft || ext || demoStructural || has("conversion") || !!basement || internalBC || (has("outbuilding") && has("outbuilding")!.values.habitable === true))) { ctx.material(F, "building_control", 1, "Provisional sum"); ctx.assume("Building control fee is a provisional sum and will be adjusted to the actual invoice."); }
  if (first && pr.partyWallNeighbours > 0) ctx.material(F, "party_wall", pr.partyWallNeighbours, `${pr.partyWallNeighbours} neighbour${pr.partyWallNeighbours > 1 ? "s" : ""}`);
  if (pr.finalClean && !outdoorOnly && !serviceOnly) ctx.material(SN, "final_clean", 1, "On completion");

  // Electrics for the whole job: one board (optional) and one certificate, never per room.
  const E = "Fuse board & electrical testing";
  const board = first ? newConsumerUnit(ctx.input) : null;
  if (board) {
    const rcbos = 6 + Math.ceil(elec.sockets / 12) + elec.cookers;
    ctx.material(E, "consumer_unit", 1, "1 board");
    ctx.material(E, "rcbo", rcbos, `6 base circuits (lights × 2, sockets × 2, smoke alarms, immersion/boiler) + ⌈${elec.sockets} sockets ÷ 12⌉ + ${elec.cookers} cooker`);
    ctx.material(E, "main_bonding", 1, "gas & water bonding");
    ctx.labour(E, "consumer_unit_fit", 1, "1 board");
    ctx.scope(`Install a new 18th edition consumer unit (fuse board) with ${rcbos} RCBOs, spare ways for future circuits and main earth bonding; test and certify.`, E);
  }
  // Water services
  const Wt = "Water services";
  if (first && pr.waterMainRun > 0) {
    ctx.material(Wt, "mdpe_25", Math.ceil(pr.waterMainRun * 1.1), `${pr.waterMainRun} m + 10%`);
    ctx.material(Wt, "duct_sleeve", Math.ceil(pr.waterMainRun), `${pr.waterMainRun} m`);
    ctx.material(Wt, "mdpe_fitting", 3, "boundary joint, entry adaptor, spare");
    ctx.material(Wt, "stopcock_22", 1, "new internal stopcock");
    ctx.material(Wt, "drain_cock", 1, "above stopcock");
    ctx.labour(Wt, "water_main", pr.waterMainRun, `${pr.waterMainRun} m`);
    ctx.scope(`Lay a new ${pr.waterMainRun} m 25 mm MDPE water main in ducting from the boundary with a new internal stopcock and drain-off.`, Wt);
  }
  if (first && pr.moveStopcock && !pr.waterMainRun) { ctx.material(Wt, "stopcock_15", 1, "1 stopcock"); ctx.material(Wt, "drain_cock", 1, "1"); ctx.labour(Wt, "stopcock_move", 1, "move / renew stopcock"); }
  if (first && pr.outsideTaps) { ctx.material(Wt, "outside_tap_kit", pr.outsideTaps, `${pr.outsideTaps} taps`); ctx.labour(Wt, "outside_tap_fit", pr.outsideTaps, `${pr.outsideTaps} taps`); ctx.scope(`Fit ${pr.outsideTaps} outside tap${pr.outsideTaps > 1 ? "s" : ""} with double check valve.`, Wt); }

  if (first && pr.electricalCertificate && (elec.any || board)) {
    ctx.labour(E, "elec_certificate", 1, "One test & certificate for all electrical work (Part P / EIC)");
    ctx.scope("Test, inspect and certify all electrical work (Part P notification / Electrical Installation Certificate).", E);
  }

  if (pr.healthSafety) {
    const H = "Health & safety";
    ctx.material(H, "ppe_first_aid", 1, "Fixed allowance");
    ctx.material(H, "fire_safety", 1, "Fixed allowance");
    if (roofOpen) {
      ctx.material("Temporary roof cover", "edge_protection", 1, "While roof is open");
      ctx.material("Temporary roof cover", "temp_weatherproofing", 1, "Temporary roof sheeting");
    }
    if (ext) ctx.material(H, "excavation_safety", 1, "Excavations open");
    // Inside work in a lived-in home: dust screens, extraction and a daily clean (rooms, or a chimney / wall taken out).
    const insideDemo = !!demo && (Number(demo.values.chimneyBreasts) > 0 || Number(demo.values.loadBearing) > 0 || Number(demo.values.partitions) > 0 || Number(demo.values.kitchens) > 0 || Number(demo.values.bathrooms) > 0);
    if ((rooms.length || insideDemo) && ctx.input.property.occupancy === "OCCUPIED") ctx.material(H, "dust_control", 1, "Occupied home: dust screens, extraction, daily clean");
    ctx.scope("Health & safety site set-up: PPE, first aid and fire safety on site for the whole job. All the health & safety documents (risk assessments, method statements, CDM 2015 construction phase plan, site zone plan) and the contract, guarantee and handover documents are included at no charge.", H);
  }

  // Snagging & handover: we walk round with the client, make one list, put it all right; then the job is finished.
  if (!outdoorOnly && !serviceOnly && !cleaningOnly && !ctx.input.trades.length) {
    ctx.labour(SN, "snagging", 1, "one walk-round with you, one list, every item put right");
    ctx.scope("Snagging: when the work is finished we walk round with you and make one snagging list; once every item on it is put right, the job is complete and handed over with its certificates.", SN);
  }
}
