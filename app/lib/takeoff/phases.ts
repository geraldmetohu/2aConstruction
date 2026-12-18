// Project → phase → process. Every priced line belongs to a project (its area), a phase of that project
// (site preparation, strip-out, structure, roof & weatherproofing, first fix, plastering, staircase, second fix,
// decorating, snagging) and a process inside the phase (beam preparation, flat roof structure, electrical first fix…).
// The modules price their work in steps ("stages"); this file places each line in its phase and process, by the step
// it was priced in and by what it is, so a step that holds several processes (the loft's "Insulation & first fix")
// is set out process by process. The stage itself is kept unchanged (line ids, programme and job tracking use it).

import type { TakeoffLine, WorkPhase } from "./types";

type Place = { phase: WorkPhase; process?: string };

/** Each pricing step's phase (and its process name when it differs from the step's name). */
const STAGES: Record<string, Place> = {
  // Site preparation
  "Preliminaries": { phase: "SITE_PREP", process: "Site set-up" },
  "Health & safety": { phase: "SITE_PREP" },
  "Before we start": { phase: "SITE_PREP", process: "Before we start" },
  "Survey": { phase: "SITE_PREP" },
  "Fees": { phase: "SITE_PREP", process: "Fees & approvals" },
  "Roof scaffold": { phase: "SITE_PREP", process: "Scaffolding" },
  "Scaffolding": { phase: "SITE_PREP" },
  "Welfare & protection": { phase: "SITE_PREP" },
  "Fees & approvals": { phase: "SITE_PREP" },
  "Running the job": { phase: "SITE_PREP" },
  // Strip-out & demolition
  "Demolition": { phase: "STRIP_OUT", process: "Strip-out & demolition" },
  "Strip-out": { phase: "STRIP_OUT" },
  "Roof strip-out": { phase: "STRIP_OUT", process: "Roof strip-out" },
  "Chimneys": { phase: "STRIP_OUT", process: "Chimney removal" },
  "Asbestos": { phase: "STRIP_OUT", process: "Asbestos removal" },
  "Clearance": { phase: "STRIP_OUT", process: "Site clearance" },
  "Joinery strip-out": { phase: "STRIP_OUT" },
  "Outside demolition": { phase: "STRIP_OUT" },
  "Waste": { phase: "STRIP_OUT", process: "Skips & waste removal" },
  "Temporary roof cover": { phase: "STRIP_OUT" },
  "Preparation": { phase: "STRIP_OUT", process: "Preparation" },
  "Structural": { phase: "STRIP_OUT", process: "Strip-out & demolition" },
  // Groundworks & foundations
  "Excavation": { phase: "GROUNDWORKS" },
  "Foundations": { phase: "GROUNDWORKS" },
  "Floor slab": { phase: "GROUNDWORKS" },
  "Drainage": { phase: "GROUNDWORKS" },
  "Groundworks": { phase: "GROUNDWORKS" },
  "Strip out & groundworks": { phase: "GROUNDWORKS", process: "Strip-out & groundworks" },
  "Floor": { phase: "GROUNDWORKS", process: "Floor" },
  // Structure
  "Beam preparation": { phase: "STRUCTURE" },
  "Steel beams": { phase: "STRUCTURE" },
  "Floor preparation": { phase: "STRUCTURE", process: "Floor structure" },
  "Roof structure": { phase: "STRUCTURE", process: "Pitched roof structure" },
  "Extra structure": { phase: "STRUCTURE", process: "Extra structure (trimmers & flitch beams)" },
  "Trussed roof": { phase: "STRUCTURE", process: "Trussed roof (props, extra steel, trusses cut out)" },
  "Structural opening": { phase: "STRUCTURE" },
  "Structural repairs": { phase: "STRUCTURE" },
  "Structure": { phase: "STRUCTURE" },
  "Masonry & structure": { phase: "STRUCTURE" },
  "Walls": { phase: "STRUCTURE" },
  "First floor": { phase: "STRUCTURE" },
  "Openings": { phase: "STRUCTURE" },
  "Timber": { phase: "STRUCTURE", process: "Timber repairs" },
  "Roof": { phase: "STRUCTURE", process: "Roof structure" },
  "Waterproofing": { phase: "STRUCTURE" },
  "Damp proofing": { phase: "STRUCTURE" },
  // Roof & weatherproofing
  "Flat roof covering": { phase: "WEATHERPROOF" },
  "Front roof re-tiling": { phase: "WEATHERPROOF" },
  "Roof alterations": { phase: "WEATHERPROOF" },
  "Re-roof": { phase: "WEATHERPROOF" },
  "Cladding": { phase: "WEATHERPROOF" },
  "Render": { phase: "WEATHERPROOF" },
  "Finish": { phase: "WEATHERPROOF", process: "Render finish" },
  "Dormer & windows": { phase: "WEATHERPROOF", process: "Dormer cladding" },
  "Porch & canopy": { phase: "WEATHERPROOF" },
  // First fix
  "First fix": { phase: "FIRST_FIX" },
  "Insulation & first fix": { phase: "FIRST_FIX", process: "First fix" },
  "Insulation": { phase: "FIRST_FIX" },
  "Windows": { phase: "FIRST_FIX" },
  "Windows & doors": { phase: "FIRST_FIX", process: "Windows & outside doors" },
  "Roof windows": { phase: "FIRST_FIX" },
  "First floor ceilings": { phase: "FIRST_FIX", process: "Making good below" },
  "Layout": { phase: "FIRST_FIX", process: "Partitions & doorways" },
  "Plumbing & heating": { phase: "FIRST_FIX" },
  "Radiators & pipework": { phase: "FIRST_FIX" },
  "Boiler": { phase: "FIRST_FIX" },
  "Heat pump": { phase: "FIRST_FIX" },
  "Solar PV": { phase: "FIRST_FIX" },
  "Air conditioning": { phase: "FIRST_FIX" },
  "Water services": { phase: "FIRST_FIX" },
  "Carpentry & joinery": { phase: "FIRST_FIX" },
  "En-suite first fix": { phase: "FIRST_FIX" },
  "Bathroom first fix": { phase: "FIRST_FIX" },
  // Plastering
  "Plastering": { phase: "PLASTERING" },
  // Staircase
  "Staircase": { phase: "STAIRS" },
  // Second fix
  "Second fix": { phase: "SECOND_FIX" },
  "Doors": { phase: "SECOND_FIX" },
  "Kitchen fit-out": { phase: "SECOND_FIX" },
  "Flooring": { phase: "SECOND_FIX" },
  "Fitted joinery": { phase: "SECOND_FIX" },
  "Joinery finishing": { phase: "SECOND_FIX" },
  "Tiling": { phase: "SECOND_FIX" },
  "En-suite tiling": { phase: "SECOND_FIX" },
  "En-suite second fix": { phase: "SECOND_FIX" },
  "Bathroom tiling": { phase: "SECOND_FIX" },
  "Bathroom second fix": { phase: "SECOND_FIX" },
  "Controls": { phase: "SECOND_FIX" },
  "Battery": { phase: "SECOND_FIX" },
  "EV charging": { phase: "SECOND_FIX" },
  "Fire safety": { phase: "SECOND_FIX" },
  "Fuse board & electrical testing": { phase: "SECOND_FIX" },
  // Painting & decorating
  "Decoration": { phase: "DECORATION", process: "Painting & decorating" },
  "En-suite decoration": { phase: "DECORATION" },
  "Bathroom decoration": { phase: "DECORATION" },
  // Outside works
  "Hard landscaping": { phase: "EXTERNAL" },
  "Soft landscaping": { phase: "EXTERNAL" },
  "Decking": { phase: "EXTERNAL" },
  "Structures": { phase: "EXTERNAL", process: "Garden structures" },
  "Levels & structures": { phase: "EXTERNAL" },
  "Garden extras": { phase: "EXTERNAL" },
  "Lighting & water": { phase: "EXTERNAL" },
  "Maintenance": { phase: "EXTERNAL" },
  "Cleaning": { phase: "EXTERNAL" },
  // Snagging & handover
  "Snagging & handover": { phase: "SNAGGING" },
};

/** Steps priced as one whole (a fitted bathroom, a kitchen, a staircase, a heating or garden job): never split up. */
const WHOLE = /^(En-suite|Bathroom) |^(Kitchen fit-out|Staircase|Boiler|Heat pump|Solar PV|Battery|EV charging|Controls|Radiators & pipework|Air conditioning|Windows|Doors|Hard landscaping|Soft landscaping|Decking|Structures|Levels & structures|Garden extras|Lighting & water|Maintenance|Cleaning|Clearance|Fitted joinery|Joinery finishing|Joinery strip-out|Asbestos|Survey|Fees|Before we start|Front roof re-tiling|Flat roof covering)$/;

const any = (re: RegExp, l: TakeoffLine) => re.test(l.rateKey);
const desc = (re: RegExp, l: TakeoffLine) => re.test(l.description);

// What a line is, by its rate key.
const SKIPS = /^(skip_|muck_away|rubble_sacks|skip_permit|labour:(rubbish_removal|load_spoil|muck_away))/;
const STRIP = /^labour:(strip_|demolition|remove_|chimney_breast_remove|chimney_stack_remove|break_out|floor_lift|knock_down|take_down)/;
const ROOF_TILES = /^(tile_concrete|tile_clay_plain|tile_clay_pantile|tile_concrete_plain|slate_natural|slate_fibre_cement|ridge_tile|dry_ridge|dry_valley|vent_tile|tile_ventilator|eaves_ventilator|hip_iron|labour:(roof_tiling|reroof|re_roof|retile|roof_cut_retile))/;
const TILE_HANGING = /^(clad_tile_hanging|plain_tile|labour:tile_hanging)/;
const MEMBRANE = /^(breather_membrane|batten_25x50)/;
const FLAT_COVER = /^(felt_system|grp_system|epdm_system|torch_underlay|torch_capsheet|bitumen_primer|felt_drip_trim|grp_|roof_trims|labour:(flat_roof_covering|felt_roof|grp_roof|epdm_roof))/;
const LEAD = /^(lead_|labour:lead)/;
const ROOFLINE = /^(fascia|soffit|gutter|downpipe|rainwater|pipe_clip$|offset_bend|pipe_socket|pipe_shoe|over_fascia_vent|eaves_protector|polytop_pins|labour:(fascia|soffit|gutter|downpipe|roofline|rainwater))/;
const CLADDING = /^(clad_(slate|render|timber|composite|battens)|render_|krend_|hardie_backer|monocouche|shiplap|labour:(render|cladding|clad_))/;
const WINDOWS = /^(window_(upvc|alu|timber|sash)|roof_window|velux|juliet_balcony|bifold|sliding_alu|french_(upvc|alu|timber)|patio_door|door_(composite|timber_front|alu_front)|rooflight|roof_lantern|lantern_|window_fixings|labour:(window_fit|juliet_door_fit|roof_window_fit|roof_window_trim|bifold|door_ext|front_door))/;
const INSULATION = /^(pir_|acoustic_wool|mineral_wool|rockwool|knauf_|loft_wool|loft_insulation|multifoil|floor_insulation|edge_insulation|vcl|foil_tape|expanding_foam|insulation_fixings|cavity_insulation|labour:insulation)/;
const FIRE_STOP = /^(fire_foam|intumescent|fire_stop|soil_fire_collar|labour:fire_stop)/;
const BOARD = /^(plasterboard|drywall_screws|dab_adhesive|jointing_tape|pir_plasterboard|fire_board|labour:(plasterboard|board_|dot_|dry_lin))/;
const PLASTER = /^(multifinish|bonding_plaster|hardwall|easifill|joint_filler|angle_bead|stop_bead|scrim_beads|pva_bond|grit_primer|plastering_sand|renovating_plaster|labour:(skim|plaster$|plastering|make_good|bonding|render_internal))/;
const STUDS = /^(cls_|partition_materials|acoustic_materials|labour:(stud_wall|partition))/;
const DOOR_FRAME = /^(door_lining|labour:door_lining)/;
const DOORS = /^(door_|fire_door|hinges|handle_|skirting|architrave|window_board|gripfill|door_closer|door_stop|door_fixings|intumescent_strip|tubular_latch|fire_sashlock|ironmongery|labour:(door_|skirting|architrave|window_board|hang_door|fire_door))/;
const FLOORING = /^(floor_(laminate|engineered|lvt|carpet|tile|vinyl|solid|bamboo)|underlay|threshold_strip|floor_beading|latex_|labour:(laminate|carpet|lvt|vinyl|flooring|floor_lay|floor_tiling|engineered))/;
const PAINT = /^(paint_|mist_coat|wood_(trade|premium|undercoat)|emulsion|stain_block|filler_caulk|masking|decor_sundries|knotting_primer|door_paint|labour:(paint|decor|mist))/;
const WALL_TILES = /^(wall_tile|tile_(ceramic|porcelain|metro|mosaic|stone|spacers|levelling|primer|trim|zellige|woodlook|terrazzo)|tile_adhesive|grout|tile_backer|tanking_kit|labour:(wall_tiling|tiling))/;
const STEEL = /^(beam_|bearing_plate|padstone|dry_pack|steel_|props_hire|temp_works|resin_stud|chemical_anchor|chimney_plate|flitch|intumescent$|labour:(beam_|needle))/;

/** Where a line goes: its phase and its process. `stage` is the step name without the project ("Roof structure"). */
export function placeLine(l: TakeoffLine): Place & { process: string } {
  const full = l.stage, stage = full.includes(" · ") ? full.slice(full.indexOf(" · ") + 3) : full;
  const base = STAGES[stage] ?? guess(stage);
  const own = { phase: base.phase, process: base.process ?? stage };
  if (stage.startsWith("Extra · ") || full.startsWith("Extra · ")) return own;

  // Site set-up: scaffold, welfare & protection, fees, skips (strip-out), final clean (handover).
  if (any(/^final_clean/, l)) return { phase: "SNAGGING", process: "Final clean" };
  if (stage === "Temporary roof cover") return { phase: "STRIP_OUT", process: "Temporary roof cover" };
  if (["Preliminaries", "Health & safety", "Scaffolding", "Welfare & protection", "Fees & approvals"].includes(stage)) {
    if (any(/^(scaffold|chimney_scaffold|access_platform)/, l)) return { phase: "SITE_PREP", process: "Scaffolding" };
    if (any(SKIPS, l)) return { phase: "STRIP_OUT", process: "Skips & waste removal" };
    if (any(/^(temp_weatherproofing|edge_protection)/, l)) return { phase: "STRIP_OUT", process: "Temporary roof cover" };
    if (any(/^(structural_engineer|building_control|party_wall|demolition_notice|asbestos_survey|bat_survey|ldc_fee|planning_fee|prior_approval_fee)/, l)) return { phase: "SITE_PREP", process: "Fees & approvals" };
    if (any(/^final_clean/, l)) return { phase: "SNAGGING", process: "Final clean" };
    if (any(/^(welfare|site_protection|dust_control|dust_screen|hoarding|floor_protection|dust_sheets)/, l)) return { phase: "SITE_PREP", process: "Welfare & protection" };
    return { phase: "SITE_PREP", process: "Health & safety" };
  }
  if (WHOLE.test(stage)) return own;

  // Skips and waste, wherever they are priced.
  if (any(SKIPS, l)) return { phase: "STRIP_OUT", process: "Skips & waste removal" };

  // Chimney removal / knock-throughs (demolition): take the breast out, then the steel and its temporary works.
  if (stage === "Structural" || stage === "Chimneys") {
    if (any(/^labour:chimney/, l) || any(/gallows/, l)) return { phase: "STRIP_OUT", process: stage === "Chimneys" ? "Chimney removal" : "Chimney breast removal" };
    if (any(STEEL, l)) return { phase: "STRUCTURE", process: "Steel beam & temporary works" };
    if (any(BOARD, l)) return { phase: "FIRST_FIX", process: "Making good" };
    if (any(PLASTER, l)) return { phase: "PLASTERING", process: "Plastering" };
    if (any(PAINT, l)) return { phase: "DECORATION", process: "Painting & decorating" };
    if (any(STRIP, l)) return { phase: "STRIP_OUT", process: "Strip-out & demolition" };
    return { phase: "STRUCTURE", process: "Steel beam & temporary works" };
  }
  if (any(STRIP, l)) return { phase: "STRIP_OUT", process: stage === "Roof strip-out" ? "Roof strip-out" : "Strip-out & demolition" };

  // Floor: the joists are structure, the boards are first fix.
  if (stage === "Floor preparation") {
    if (any(/^(floorboard_|plywood_|chipboard_|flooring_screws|flooring_adhesive|labour:(floor_board|floor_boarding))/, l)) return { phase: "FIRST_FIX", process: "Floor boarding" };
    return own;
  }

  // The roof: covering, tile hanging, leadwork, fascias & gutters, windows, cladding.
  if (any(TILE_HANGING, l) || (stage === "Roof structure" && any(/^slate_nails/, l))) return { phase: "WEATHERPROOF", process: "Tile hanging" };
  if (any(FLAT_COVER, l)) return { phase: "WEATHERPROOF", process: "Flat roof covering" };
  if (any(LEAD, l)) return { phase: "WEATHERPROOF", process: stage === "Front roof re-tiling" ? stage : "Leadwork" };
  if (any(ROOFLINE, l)) return { phase: "WEATHERPROOF", process: "Fascias, gutters & downpipes" };
  if (any(WINDOWS, l)) return { phase: "FIRST_FIX", process: stage === "Roof windows" ? "Roof windows" : "Windows & outside doors" };
  if (stage === "Dormer & windows") return { phase: "WEATHERPROOF", process: "Dormer cladding" };
  if (any(CLADDING, l)) return { phase: "WEATHERPROOF", process: "Cladding & render" };
  if (any(ROOF_TILES, l) || (any(MEMBRANE, l) && /roof|slope|Re-roof|alterations/i.test(stage))) return { phase: "WEATHERPROOF", process: stage === "Re-roof" || stage === "Roof alterations" ? stage : "Roof tiling" };

  // Loft roof structure: pitched roof & gable, flat roof, side & back partitions.
  if (stage === "Roof structure") {
    if (desc(/partition|dormer walls/i, l) || any(/^labour:dormer_wall_frame/, l)) return { phase: "STRUCTURE", process: "Side & back partitions" };
    if (desc(/flat roof|outrigger flat/i, l) || any(/^(firring|osb_|pir_150|vcl|foil_tape|nails_box|labour:flat_roof_frame)/, l)) return { phase: "STRUCTURE", process: "Flat roof structure" };
    if (any(/^(party_wall_raise|labour:party_wall_raise)|dense_block/, l) && desc(/party wall/i, l)) return { phase: "STRUCTURE", process: "Party wall raise" };
    if (desc(/gable/i, l) || any(/gable|labour:(hip_to_gable|blockwork|facing_brickwork)|thermal_block|wall_ties|mortar_|restraint_strap|render_krend/, l)) return { phase: "STRUCTURE", process: "Gable wall" };
    return { phase: "STRUCTURE", process: "Pitched roof structure" };
  }

  // Inside: insulation, fire stopping, partitions, door framing, plasterboard, plastering, services, doors, floors, paint.
  const inside = ["FIRST_FIX", "SECOND_FIX", "PLASTERING", "DECORATION"].includes(base.phase) || stage === "Layout" || stage === "Carpentry & joinery";
  if (!inside) return own;
  if (any(PAINT, l)) return { phase: "DECORATION", process: "Painting & decorating" };
  if (any(INSULATION, l)) return { phase: "FIRST_FIX", process: "Insulation" };
  if (any(FIRE_STOP, l)) return { phase: "FIRST_FIX", process: "Fire stopping & protection" };
  if (any(BOARD, l)) return { phase: "FIRST_FIX", process: "Plasterboard" };
  if (any(PLASTER, l)) return { phase: "PLASTERING", process: "Plastering" };
  if (any(STUDS, l) || desc(/stud wall|partition/i, l)) return { phase: "FIRST_FIX", process: "Partitions" };
  if (any(DOOR_FRAME, l)) return { phase: "FIRST_FIX", process: "Door framing" };
  if (any(WALL_TILES, l)) return { phase: "SECOND_FIX", process: "Tiling" };
  if (any(FLOORING, l)) return { phase: "SECOND_FIX", process: "Flooring" };
  if (any(DOORS, l)) return { phase: "SECOND_FIX", process: "Doors & carpentry" };
  const second = base.phase === "SECOND_FIX";
  if (l.trade === "ELECTRICIAN") return { phase: second ? "SECOND_FIX" : "FIRST_FIX", process: second ? "Electrical second fix" : "Electrical first fix" };
  if (l.trade === "PLUMBER") return { phase: second ? "SECOND_FIX" : "FIRST_FIX", process: second ? "Plumbing & heating second fix" : "Plumbing & heating first fix" };
  if (l.trade === "CARPENTER" || l.trade === "KITCHEN_FITTER") return { phase: base.phase, process: second ? "Doors & carpentry" : "Carpentry first fix" };
  return own;
}

function guess(stage: string): Place {
  if (/strip|demoli|clear/i.test(stage)) return { phase: "STRIP_OUT" };
  if (/excavat|found|drain|ground|slab/i.test(stage)) return { phase: "GROUNDWORKS" };
  if (/struct|beam|steel|wall|frame|joist/i.test(stage)) return { phase: "STRUCTURE" };
  if (/roof|tile|render|clad|gutter|fascia/i.test(stage)) return { phase: "WEATHERPROOF" };
  if (/plaster/i.test(stage)) return { phase: "PLASTERING" };
  if (/stair/i.test(stage)) return { phase: "STAIRS" };
  if (/second fix|floor|door|kitchen|joinery|tiling/i.test(stage)) return { phase: "SECOND_FIX" };
  if (/decor|paint/i.test(stage)) return { phase: "DECORATION" };
  if (/garden|landscap|outside|external/i.test(stage)) return { phase: "EXTERNAL" };
  if (/snag|handover|clean/i.test(stage)) return { phase: "SNAGGING" };
  return { phase: "FIRST_FIX" };
}

/** The three-part split (site / first fix / second fix) the payments and summaries use, from a line's phase. */
export function phaseFromWork(l: TakeoffLine): TakeoffLine["phase"] {
  if (l.kind === "PRELIM" || l.kind === "HEALTH_SAFETY") return "SITE";
  switch (l.workPhase) {
    case "SITE_PREP": return "SITE";
    case "SECOND_FIX": case "DECORATION": case "EXTERNAL": case "SNAGGING": return "SECOND_FIX";
    default: return "FIRST_FIX";
  }
}

/** The usual order of processes inside a phase (others follow in the order they were priced). */
const PROCESS_ORDER = [
  // Site preparation
  "Health & safety", "Scaffolding", "Welfare & protection", "Site set-up", "Fees & approvals", "Running the job", "Before we start", "Survey",
  // Strip-out & demolition
  "Roof strip-out", "Strip-out & demolition", "Strip-out", "Chimney removal", "Chimney breast removal", "Asbestos removal", "Temporary roof cover", "Skips & waste removal",
  // Structure
  "Beam preparation", "Steel beams", "Steel beam & temporary works", "Extra structure (trimmers & flitch beams)", "Floor structure", "Pitched roof structure", "Gable wall", "Flat roof structure", "Side & back partitions", "Party wall raise",
  // Roof & weatherproofing
  "Roof tiling", "Front roof re-tiling", "Roof alterations", "Tile hanging", "Dormer cladding", "Cladding & render", "Flat roof covering", "Leadwork", "Fascias, gutters & downpipes",
  // First fix
  "Floor boarding", "Windows & outside doors", "Roof windows", "Plumbing & heating first fix", "Electrical first fix", "Partitions", "Insulation", "Fire stopping & protection", "Plasterboard", "Making good", "Making good below", "Door framing", "Carpentry first fix",
  // Plastering
  "Plastering",
  // Second fix
  "Electrical second fix", "Plumbing & heating second fix", "Radiators", "Tiling", "Doors & carpentry", "Flooring",
  // Painting & decorating, snagging
  "Painting & decorating", "Final clean", "Snagging & handover",
];
const processRank = new Map(PROCESS_ORDER.map((p, i) => [p, i]));
/** Rank of a process inside its phase: the usual order, then bathrooms etc. after the standard ones of their phase. */
export const processOrder = (process?: string) => (process ? processRank.get(process) ?? 500 : 999);
