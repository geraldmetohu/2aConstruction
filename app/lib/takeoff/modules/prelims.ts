import type { Ctx } from "../engine";
import type { Values, WorkPackage } from "../package";
import type { RoomInput } from "../schema";
import { bathRemovesNothing, changesRoom, roomValues } from "./rooms";
import { kitchenRemovesNothing } from "./kitchen";
import { newConsumerUnit } from "./common";

const fmt1 = (n: number) => String(Math.round(n * 10) / 10);
/** Central London congestion charge zone, by postcode district (SE1, N1 and E1 are only partly inside – check the address). */
export function inCongestionZone(postcode: string) {
  const out = postcode.trim().toUpperCase().split(/\s+/)[0] ?? "";
  return /^(EC[1-4][A-Z]?|WC[12][A-Z]?|W1[A-Z]?|SW1[A-Z]|SE1)$/.test(out);
}

/**
 * Site set-up, plant, professional fees, health & safety and handover for ONE project of the quote (each project
 * carries its own: a loft and a chimney removal on the same quote each have their site preparation and snagging).
 * Things done once for the whole house (fuse board & certificate, water main, party wall, a fixed number of skips,
 * scaffold asked for by hand) go in the first project only (`first`).
 */
/** Site costs paid once per house in one calculation (engineer, Building Control), shared between its projects. */
const ONCE = new WeakMap<object, Set<string>>();

export function buildPrelims(ctx: Ctx, workDays: number, active: { pkg: WorkPackage; values: Values }[], rooms: RoomInput[] = [], elec: { any: boolean; sockets: number; cookers: number; certified?: boolean } = { any: false, sockets: 0, cookers: 0 }, plan?: { planDays: number; daysPerWeek: number }, first = true,
  /** Small works from the job library: what they are like (dusty inside work, outside only, structural) and how many. */
  small?: { dusty: boolean; outdoor: boolean; structural: boolean; count: number },
  /** Rooms or library jobs done alongside a bigger project (loft, extension…): that project's site set-up – supervision,
   *  welfare, van, plant, protection, dust control, PPE, fire safety, final clean and snagging – already covers them. */
  alongside = false) {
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
  const structuralPkg = !!loft || !!(ext && ext.values.knockThrough === true) || demoStructural || !!basement;
  // A structural small job (an opening, a chimney breast) needs the engineer, but is sized by its days, not as a project.
  const roomSteel = rooms.some(r => ["STEEL", "LINTEL"].includes(String(roomValues(r).openUp)));
  const structural = structuralPkg || !!small?.structural || roomSteel;
  const roofOpen = (loft && loft.values.demolition === true) || (anyRoof && anyRoof.values.strip === true);
  // Weeks on site: the whole programme (work + extra time at the end) on a 5 or 6 day week.
  const weeks = Math.max(1, Math.ceil((plan?.planDays ?? workDays) / (plan?.daysPerWeek ?? 5)));
  // Each kind of site cost is its own process of the project: scaffolding, welfare & protection, fees, waste, handover.
  const S = "Welfare & protection", SC = "Scaffolding", F = "Fees & approvals", W = "Waste", SN = "Snagging & handover";
  // Outside-only jobs (garden, cleaning, render) need no internal protection, dust control or builders' clean.
  const outdoorOnly = (!!small && small.outdoor && !active.length && !rooms.length) || !rooms.length && active.length > 0 && active.every(a => a.pkg.id === "garden" || a.pkg.id === "cleaning" || a.pkg.id === "external" || a.pkg.id === "outbuilding" || (a.pkg.id === "demolition" && !Number(a.values.kitchens) && !Number(a.values.bathrooms) && !Number(a.values.partitions) && !Number(a.values.loadBearing) && !Number(a.values.chimneyBreasts) && !Number(a.values.strip)));
  // Installer-type jobs (boiler, solar, windows, alarms) clean as they go – no builders' clean.
  const light = (a: { pkg: WorkPackage; values: Values }) => ["heating", "aircon", "joinery", "energy", "windows"].includes(a.pkg.id) || (a.pkg.id === "internal" && !Number(a.values.partitions) && !Number(a.values.doorways) && !String(a.values.stairs).startsWith("REPLACE"));
  const serviceOnly = !rooms.length && active.length > 0 && active.every(light);
  const cleaningOnly = !rooms.length && active.length > 0 && active.every(a => a.pkg.id === "cleaning");

  const p0 = ctx.input.property;
  // How big the job is decides what site set-up it needs: a small job is not a project.
  //   PROJECT – structural / roof / building-control work or over 10 days on site; MEDIUM – 3 to 10 days; SMALL – up to 3 days.
  const insideDemo0 = !!demo && (Number(demo.values.chimneyBreasts) > 0 || Number(demo.values.loadBearing) > 0 || Number(demo.values.partitions) > 0 || Number(demo.values.kitchens) > 0 || Number(demo.values.bathrooms) > 0);
  const bigProject = structuralPkg || !!anyRoof || !!has("conversion") || !!has("outbuilding") || !!has("extension") || insideDemo0;
  const size: "SMALL" | "MEDIUM" | "PROJECT" = bigProject || workDays > 10 ? "PROJECT" : workDays > 3 ? "MEDIUM" : "SMALL";
  // Dusty work: strip-out, plastering, ceilings, tiles off, chasing for cables, refits, anything structural.
  const dustyRoom = (r: RoomInput) => { const v = roomValues(r); return v.strip !== "NONE" || (v.walls ?? "NONE") !== "NONE" || (v.ceiling ?? "NONE") !== "NONE" || (v.kitchenRefit === true && !kitchenRemovesNothing(v)) || (v.bathroomRefit === true && !bathRemovesNothing(v)) || (v.electrics ?? "NONE") !== "NONE" || Number(v.oldTiles) > 0 || changesRoom(v); };
  const dustyRooms = rooms.filter(dustyRoom).length;
  const dusty = dustyRooms > 0 || insideDemo0 || structural || !!internal || !!has("conversion") || !!has("damp") || !!small?.dusty;
  const roomCount = Math.max(1, rooms.length || (internal ? 2 : small ? Math.min(small.count, 4) : 1));
  const siteDays = Math.max(1, Math.ceil(workDays));

  if (pr.siteProtection && !outdoorOnly && !alongside) {
    if (size === "PROJECT" && !alongside) ctx.material(S, "site_protection", 1, "Project: floors, stairs, doors and furniture protected, dust screens");
    else ctx.material(S, "site_protection_room", Math.min(roomCount, 8), `${Math.min(roomCount, 8)} room${roomCount > 1 ? "s" : ""} worked in (small job: dust sheets and floor covering per room)`);
  }
  const wantScaffold = (pr.scaffoldMode === "YES" && first) || (pr.scaffoldMode === "AUTO" && pr.scaffold && active.some(a => a.pkg.needsScaffold?.(a.values)));
  if (wantScaffold) {
    const p = ctx.input.property;
    const walls = has("external");
    // Elevations: chosen, else from the projects (roof / walls = front & rear, loft & extension = rear).
    // One slope of a gable / hipped roof only (and no wall work): just that elevation.
    const oneSlope = roof && !walls && ["GABLE", "HIP"].includes(String(roof.values.shape)) && ["FRONT", "REAR"].includes(String(roof.values.slopes)) ? String(roof.values.slopes) : "";
    const auto: string[] = oneSlope ? [oneSlope] : roof || (walls && walls.values.storeys !== "ONE") ? ["FRONT", "REAR"] : ["REAR"];
    if (!oneSlope && (roof || walls) && p.houseType === "DETACHED") auto.push("LEFT", "RIGHT");
    else if (!oneSlope && (roof || walls) && p.houseType === "SEMI_OR_END") auto.push("LEFT");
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
    ctx.scope(`Erect, maintain and dismantle scaffolding to the ${names} elevation${elevations.length > 1 ? "s" : ""} (${area} m², ${scaffWeeks} weeks) for the duration of the ${roof || loft ? "roof" : "external"} works, with handrails, toe boards and a debris chute where needed.${roofOpen && pr.tempRoof === "SCAFFOLD_SHEETS" ? " The scaffold has cover sheets over the top, so the house is kept dry while the roof is open – no separate temporary roof cover is needed." : ""}`, SC);
    // A scaffold on the pavement needs a council licence (per 4 weeks); front scaffolds stand on the pavement unless there is a driveway / front garden.
    const onPavement = pr.scaffoldOnPavement === "YES" || (pr.scaffoldOnPavement === "AUTO" && elevations.includes("FRONT") && p.houseType === "TERRACED" && p.parking !== "DRIVEWAY");
    if (pr.permits && onPavement) {
      const periods = Math.max(1, Math.ceil(scaffWeeks / 4));
      ctx.material(SC, "scaffold_licence", periods, `${scaffWeeks} weeks ÷ 4 = ${periods} licence period${periods > 1 ? "s" : ""} (front scaffold on the pavement)`);
      ctx.assume("Scaffold licence: applied for at least 2 weeks before the scaffold goes up; the fee is the council's and may differ slightly.");
    }
  }
  // Rooms that make waste: strip out, kitchen/bathroom refits, new ceilings. Roughly one skip per two such rooms.
  const wasteRooms = rooms.filter(r => { const v = roomValues(r); return v.strip !== "NONE" || (v.kitchenRefit === true && !kitchenRemovesNothing(v)) || (v.bathroomRefit === true && !bathRemovesNothing(v)) || v.ceiling === "REPLACE" || changesRoom(v); }).length;
  const roomSkips = Math.ceil(wasteRooms / 2);
  const parts = [...active.filter(a => a.pkg.skips).map(a => `${a.pkg.short} ${a.pkg.skips!(a.values)}`), ...(roomSkips ? [`${wasteRooms} rooms with waste ÷ 2 = ${roomSkips}`] : [])];
  const skips = pr.autoSkips ? active.reduce((s, a) => s + (a.pkg.skips?.(a.values) ?? 0), 0) + roomSkips : first ? pr.skips : 0;
  if (skips > 0) {
    ctx.material(W, "skip_8yd", skips, pr.autoSkips ? parts.join(" + ") : `${skips} skips`);
    // A skip on the road needs a council licence; in a permit / pay & display bay the bay is suspended too (≈ 5 days a skip).
    if (pr.permits && p0.parking !== "DRIVEWAY") {
      ctx.material(W, "skip_permit", skips, `${skips} skip licence${skips > 1 ? "s" : ""} (skip on the road)`);
      if (p0.parking === "PERMIT") {
        ctx.material(W, "bay_suspension", skips * 5, `${skips} skip${skips > 1 ? "s" : ""} × 5 days in a suspended bay`);
        ctx.material(W, "suspension_admin", skips, `${skips} application${skips > 1 ? "s" : ""}`);
      }
    }
    ctx.scope(`Remove all construction waste from site (${skips} skip${skips > 1 ? "s" : ""} allowed${ext ? " plus grab lorries for spoil" : ""}).`, W);
  }
  // Welfare: a site toilet for projects (and for longer jobs in an empty house); a small job in a lived-in home uses the house's WC by agreement.
  if (pr.welfare && !cleaningOnly && !alongside && (size === "PROJECT" || (size === "MEDIUM" && p0.occupancy === "EMPTY"))) ctx.material(S, "welfare", weeks, `${weeks} weeks`);
  else if (pr.welfare && !cleaningOnly && !outdoorOnly) ctx.assume("Welfare: our team use a WC in the house by agreement (no site toilet on a job of this size).");
  // One engineer and one Building Control application cover the whole house: a project or room done alongside
  // another does not pay them twice.
  const once = ONCE.get(ctx.input) ?? ONCE.set(ctx.input, new Set()).get(ctx.input)!;
  const again = (k: string) => alongside && once.has(k);
  if (pr.structuralEngineer && structural && !again("engineer")) { ctx.material(F, "structural_engineer", 1, "Calculations and drawings"); once.add("engineer"); }
  if (pr.buildingControl && !again("bc") && (loft || ext || demoStructural || has("conversion") || !!basement || internalBC || (has("outbuilding") && has("outbuilding")!.values.habitable === true))) { ctx.material(F, "building_control", 1, "Provisional sum"); once.add("bc"); ctx.assume("Building control fee is a provisional sum and will be adjusted to the actual invoice."); }
  if (first && pr.partyWallNeighbours > 0) {
    ctx.material(F, "party_wall", pr.partyWallNeighbours, `${pr.partyWallNeighbours} neighbour${pr.partyWallNeighbours > 1 ? "s" : ""}`);
    if (pr.partyWallSurveyors === "OWN") ctx.material(F, "party_wall_neighbour", pr.partyWallNeighbours, `${pr.partyWallNeighbours} neighbour${pr.partyWallNeighbours > 1 ? "s" : ""} appointing their own surveyor`);
  }
  // Planning: the council fee (drawings by the architect are not included).
  if (first && pr.planning === "GRANTED") ctx.assume("Planning: planning permission has already been granted; we build to the approved drawings and conditions. No planning fee is included.");
  else if (first && pr.planning !== "NONE") {
    const fee = pr.planning === "LDC" ? "ldc_fee" : pr.planning === "HOUSEHOLDER" ? "planning_fee" : "prior_approval_fee";
    ctx.material(F, fee, 1, "Council fee");
    ctx.assume(`Planning: ${pr.planning === "HOUSEHOLDER" ? "the work needs a householder planning application" : pr.planning === "LDC" ? "a lawful development certificate is applied for" : "prior approval from the council is needed"}, made by you as the owner (with your architect or designer); it must be granted before we start. The council's fee is included as a provisional sum; drawings and the decision period (about 8 weeks) come before the start.`);
  } else if (first && loft) ctx.assume("Planning: the loft is taken to be permitted development. A lawful development certificate (council fee £274) is recommended before you sell – not included.");
  // Asbestos: a refurbishment survey before work that disturbs the fabric of a house built before 2000 (Control of Asbestos Regulations 2012).
  const oldHouse = p0.age !== "POST_2000";
  // The demolition project's own survey (wherever it is in the quote) covers the house.
  const demoPkg = ctx.input.packages.demolition;
  const demoSurvey = (!!demo && demo.values.asbestosSurvey === true) || (!!demoPkg?.enabled && demoPkg.values?.asbestosSurvey !== false && ctx.input.prelims.shareSiteSetup);
  const disturbs = dusty || roofOpen || !!ext;
  if (first && oldHouse && disturbs && !demoSurvey) {
    if (pr.asbestosSurvey === "YES" || (pr.asbestosSurvey === "AUTO" && size !== "SMALL")) {
      ctx.material(F, "asbestos_survey", 1, "Refurbishment survey of the areas we work in, before any strip-out");
      ctx.scope("Asbestos refurbishment survey of the areas we work in before anything is stripped out; if asbestos is found, it is removed safely before work starts (priced separately).", F);
    } else if (pr.asbestosSurvey === "NO") ctx.warn("No asbestos survey: the house was built before 2000 and the work disturbs walls, ceilings or floors – a refurbishment survey is required before that work.");
    else ctx.assume("Asbestos: a small job in a house built before 2000 – we check the work areas before we start; anything suspect is sampled and tested first (if asbestos is found, removal is extra).");
  }
  // Bats: roofs of older houses can have roosts; opening the roof without a survey risks an offence.
  if (roofOpen && ["PRE_1919", "1919_1945", "1945_1980"].includes(p0.age)) {
    if (pr.batSurvey) { ctx.material(F, "bat_survey", 1, "Preliminary roost assessment before the roof is opened"); ctx.scope("Bat survey (preliminary roost assessment) by an ecologist before the roof is opened.", F); }
    else ctx.assume("Bats: no bat survey is included. If bats or signs of a roost are found when the roof is opened, work on the roof stops until an ecologist's survey and any licence are in place (extra cost and time).");
  }
  // Builders' clean: a project gets a full clean; smaller dusty jobs a clean of the rooms worked in; tidy jobs clean as they go.
  if (pr.finalClean && !outdoorOnly && !serviceOnly) {
    if (size === "PROJECT" && !alongside) ctx.material(SN, "final_clean", 1, "On completion");
    else if (!alongside && (dustyRooms || insideDemo0 || (!rooms.length && dusty))) { const nR = Math.max(1, dustyRooms || roomCount); ctx.material(SN, "final_clean_room", nR, `${nR} dusty room${nR > 1 ? "s" : ""} cleaned on completion`); }
  }

  // Running the job: supervision, the company van, small plant and deliveries – sized from the job.
  const O = "Running the job";
  if (pr.overheads && !cleaningOnly) {
    if (alongside) {
      // Only its own deliveries: the project's site management, van and plant cover the rest.
      const del = size === "PROJECT" ? Math.ceil(weeks / 2) + 1 : size === "MEDIUM" ? 1 : 0;
      if (del && !ctx.input.labourOnly) ctx.material(O, "delivery_charge", del, `deliveries for this part of the work: ${del}`);
    }
    else if (size === "PROJECT") {
      const sup = Math.max(1, Math.round((plan?.planDays ?? workDays) / (plan?.daysPerWeek ?? 5) * 2) / 2);
      ctx.material(O, "site_supervision", sup, `1 day a week of site management: ${weeks} week${weeks > 1 ? "s" : ""} on site`);
      ctx.material(O, "van_travel", siteDays, `${siteDays} days on site`);
      ctx.material(O, "small_plant", weeks, `${weeks} week${weeks > 1 ? "s" : ""}`);
      if (!ctx.input.labourOnly) { const del = Math.ceil(weeks / 2) + 1; ctx.material(O, "delivery_charge", del, `first delivery + one every 2 weeks: ${del}`); }
    } else if (size === "MEDIUM") {
      ctx.material(O, "site_supervision", 0.5, "Setting out, ordering and a check visit");
      ctx.material(O, "van_travel", siteDays, `${siteDays} days on site`);
      if (!ctx.input.labourOnly) ctx.material(O, "delivery_charge", 1, "1 delivery");
    }
    // Restricted access: everything carried through the house – an extra labourer for part of the time.
    if (p0.access === "RESTRICTED" && size !== "SMALL") { const d = Math.max(0.5, Math.round(workDays * 0.08 * 2) / 2); ctx.material(O, "access_handling", d, `restricted access: ${fmt1(workDays)} days × 8% = ${d} labourer day${d > 1 ? "s" : ""} carrying materials & waste`); }
  }
  // Parking and the congestion charge: per day on site.
  if (pr.permits && workDays > 0) {
    const red = p0.access === "RED_ROUTE";
    if (p0.parking === "PERMIT" || p0.parking === "NONE" || red) ctx.material(O, "parking_daily", siteDays, `${siteDays} days on site (${red ? "red route – car park nearby" : p0.parking === "PERMIT" ? "visitor permit / pay & display" : "no parking nearby – car park"})`);
    if (inCongestionZone(p0.postcode)) ctx.material(O, "congestion_charge", siteDays, `${siteDays} days in the congestion charge zone (${p0.postcode.toUpperCase()})`);
    if (red) ctx.assume("Red route: deliveries are booked in the permitted loading times and waste is taken away by wait-and-load or grab bags.");
  }

  // Electrics for the whole job: one board (optional) and one certificate, never per room.
  const E = "Fuse board & electrical testing";
  // A detailed "Consumer unit" job on the quote replaces this standard board (never two boards for one tick).
  const board = first && !ctx.input.smallJobs.some(j => j.job === "consumer_unit") ? newConsumerUnit(ctx.input) : null;
  if (board) {
    // A 16-way board with an RCBO on every circuit: at least 12 RCBOs, more for a larger job.
    const rcbos = Math.max(12, 6 + Math.ceil(elec.sockets / 12) + elec.cookers);
    ctx.material(E, "consumer_unit", 1, "1 board");
    ctx.material(E, "cu_main_switch", 1, "1 main switch");
    ctx.material(E, "cu_spd", 1, "1 surge protection device");
    ctx.material(E, "rcbo", rcbos, `at least 12; 6 base circuits (lights × 2, sockets × 2, smoke alarms, immersion/boiler) + ⌈${elec.sockets} sockets ÷ 12⌉ + ${elec.cookers} cooker`);
    ctx.material(E, "main_bonding", 1, "gas & water bonding");
    ctx.labour(E, "consumer_unit_fit", 1, "1 board");
    ctx.scope(`Fit a new 16-way fuse board (consumer unit) to the latest wiring regulations, with its own safety trip switch (RCBO) on every circuit so a fault only switches off that circuit, room for future circuits and main earth bonding; then test the whole installation and give you the electrical certificate.`, E);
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

  if (first && pr.electricalCertificate && (elec.any || board) && !elec.certified) {
    ctx.labour(E, "elec_certificate", 1, "One test & certificate for all electrical work (Part P / EIC)");
    ctx.scope("Test, inspect and certify all electrical work (Part P notification / Electrical Installation Certificate).", E);
  }

  if (pr.healthSafety) {
    const H = "Health & safety";
    // A small job's trades carry their own PPE and first aid kit; projects get a site provision and fire safety.
    if (size !== "SMALL" && !alongside) ctx.material(H, "ppe_first_aid", 1, "Fixed allowance");
    if (size === "PROJECT" && !alongside) ctx.material(H, "fire_safety", 1, "Fixed allowance");
    if (roofOpen && (pr.tempRoof !== "SCAFFOLD_SHEETS" || !pr.scaffold)) {
      ctx.material("Temporary roof cover", "edge_protection", 1, "While roof is open");
      ctx.material("Temporary roof cover", "temp_weatherproofing", 1, "Temporary roof sheeting");
    }
    if (ext) ctx.material(H, "excavation_safety", 1, "Excavations open");
    // Inside work in a lived-in home: dust screens, extraction and a daily clean (rooms, or a chimney / wall taken out).
    if (dusty && size !== "SMALL" && !alongside && ctx.input.property.occupancy === "OCCUPIED") ctx.material(H, "dust_control", 1, "Occupied home: dust screens, extraction, daily clean");
    if (!alongside) ctx.scope("Health & safety site set-up: PPE, first aid and fire safety on site for the whole job. All the health & safety documents (risk assessments, method statements, CDM 2015 construction phase plan, site zone plan) and the contract, guarantee and handover documents are included at no charge.", H);
  }

  // Snagging & handover: we walk round with the client, make one list, put it all right; then the job is finished.
  if (size === "PROJECT" && !alongside && !outdoorOnly && !serviceOnly && !cleaningOnly && !ctx.input.trades.length) {
    ctx.labour(SN, "snagging", 1, "one walk-round with you, one list, every item put right");
    ctx.scope("Snagging: when the work is finished we walk round with you and make one snagging list; once every item on it is put right, the job is complete and handed over with its certificates.", SN);
  }
}
