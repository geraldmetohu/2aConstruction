// Materials sorted by what they are – timber, steel & metal, roofing, electrical, plumbing, walls… – for the
// Rates and Supplier prices pages. Worked out from the material's key (and name), so new materials fall into place.

export const MATERIAL_CATEGORIES = [
  "Timber", "Steel & metalwork", "Fixings & ironmongery", "Masonry & concrete", "Groundworks & drainage", "Roofing", "Lead & flashings", "Rainwater & roofline",
  "Insulation", "Walls, plasterboard & plaster", "Windows & doors", "Joinery & staircases", "Floors", "Tiling", "Kitchens", "Bathrooms & sanitaryware",
  "Plumbing", "Heating & energy", "Electrical", "Decorating", "Outside & garden", "Site, plant & waste", "Fees & surveys", "Other",
] as const;
export type MaterialCategory = (typeof MATERIAL_CATEGORIES)[number];

const RULES: [RegExp, MaterialCategory][] = [
  [/^(supalux|fire_smoke_strip|fire_stop|fire_foam|expanding_foam|pu_adhesive)/, "Walls, plasterboard & plaster"],
  [/^(pile_rig|build_over|basement|sump_pump)/, "Groundworks & drainage"],
  [/^(dry_valley)/, "Roofing"],
  [/^(gallows)/, "Steel & metalwork"],
  [/^(bay_lintel)/, "Steel & metalwork"], [/^(cu_|meter_|mf_junction|earth_rod|swa_gland)/, "Electrical"], [/^(flue_|plume_|condensate_|frost_stat)/, "Heating & energy"], [/^(oak_post|oak_beam)/, "Timber"], [/^(polycarb)/, "Roofing"],
  [/^(fire_extinguisher)/, "Site, plant & waste"],
  [/^(shiplap|retaining_block|step_mat)/, "Outside & garden"],
  [/^(structural_engineer|building_control|party_wall|asbestos_survey|bat_survey|damp_survey|ldc_fee|planning_fee|prior_approval_fee|demolition_notice|temp_works_design|design_plan|party_wall_)/, "Fees & surveys"],
  [/^(skip|muck_away|scaffold|chimney_scaffold|props_hire|mini_digger|access_platform|welfare|site_|hoarding|dust_|small_plant|delivery_charge|access_handling|parking|congestion|bay_suspension|suspension_admin|rams_|ppe_|fire_safety|edge_protection|temp_weatherproofing|excavation_safety|final_clean|van_travel|beam_transport|beam_site_entry|sander_hire|rubble_sacks|floor_protection|correx|spoil_conveyor|green_waste|utility_disconnect|asbestos_)/, "Site, plant & waste"],
  [/^(timber|cls_|glulam|lvl_|i_joist|batten|firring|wall_plate|joist_timber|strutting|osb|ply|plywood|chipboard|hardboard|mdf|floorboard|roof_timber|timber_gable)/, "Timber"],
  [/^(beam_|ub_|uc_|pfc_|shs_|angle_|flat_bar|plate_|steel_|bearing_plate|padstone|flitch|column_weld|holding_down|chimney_plate|lintel|catnic|helical|remedial_wall_tie|rebar|mesh_)/, "Steel & metalwork"],
  [/^(joist_hanger|hanger_nails|timber_screws|restraint_strap|framing_anchor|nails|resin_|chemical_anchor|threaded_rod|coach_screws|frame_fix|wall_plugs|frame_cramp|galv_strapping|bolt_|beam_bolts|drywall_screws|board_screws|insulation_fixings|window_fixings|door_fixings|skirting_fixings|hinges|handle|tubular_latch|fire_sashlock|door_closer|door_stop|ironmongery|cabinet_handle|lid_stay|drawer_runner|pullout|hinge_)/, "Fixings & ironmongery"],
  [/^(lead|velux_flashing)/, "Lead & flashings"],
  [/^(tile_concrete|tile_clay|tile_plain|plain_tile|slate|ridge|dry_ridge|dry_verge|vent_tile|tile_ventilator|breather_membrane|felt|grp|epdm|torch|bitumen|roof_trims|roof_window|rooflight|lantern|roof_lantern|upstand|valley|hip_iron|eaves|clad_|tile_hanging|felt_drip|grp_)/, "Roofing"],
  [/^(fascia|soffit|gutter|downpipe|pipe_clip$|offset_bend|pipe_socket|pipe_shoe|over_fascia|polytop|foiled)/, "Rainwater & roofline"],
  [/^(pir|kingspan|celotex|acoustic_wool|rockwool|knauf|loft_|cavity_insulation|cavity_beads|insulation|multifoil|floor_insulation|edge_insulation|ewi_|vcl|foil_tape)/, "Insulation"],
  [/^(plasterboard|dab_|multifinish|bonding|hardwall|easifill|joint|angle_bead|stop_bead|scrim|pva|grit_primer|plastering|renovating_plaster|render|krend|monocouche|coving|partition_|acoustic_materials|fire_board|hardie|tanking|cavity_drain|dpc_cream)/, "Walls, plasterboard & plaster"],
  [/^(window|door_|fire_door|patio_door|bifold|sliding|french|juliet|porch|garage_window|triple_glazing|sealed_unit|intumescent|door_casing|door_lining)/, "Windows & doors"],
  [/^(skirting|architrave|staircase|stair_|newel|balustrade|winder|joinery|loft_ladder|window_board|sliding_door|sliding_track|hanging_rail|floating_shelf|oak_shelf|mfc|oak_mdf|edging|led_strip_kit|hardwax|gripfill)/, "Joinery & staircases"],
  [/^(floor_|underlay|threshold|latex|screed|resin_floor|flooring_|sub_board)/, "Floors"],
  [/^(tile_|wall_tile|splashback|grout|tile_adhesive)/, "Tiling"],
  [/^(base_unit|wall_unit|worktop|sink|kitchen|cooker_hood|hood_duct)/, "Kitchens"],
  [/^(suite_|shower|bath|basin|vanity|wc_|toilet|concealed_cistern|macerator|electric_shower|towel_rail|silicone)/, "Bathrooms & sanitaryware"],
  [/^(radiator|rad_|boiler|cylinder|heat_pump|heating|inhibitor|magnetic_filter|smart_thermostat|trv|ufh|solar|inverter|battery|ev_|ac_|aircon|panel_heater|filling_loop|gas_pipe|bird_mesh)/, "Heating & energy"],
  [/^(pipe_|elbow|tee_|compression|isolating_valve|flexi|tap_|waste_|bend|trap|bath_waste|basin_waste|shower_waste|sink_waste|washer_valve|standpipe|soil|pan_connector|solvent|solder|ptfe|stopcock|drain_cock|mdpe|duct_sleeve|outside_tap|plumbing|kitchen_mixer|basin_mixer|bath_shower_mixer|pipe_lagging|pipe_insert)/, "Plumbing"],
  [/^(elec|cable|consumer_unit|cu_|rcbo|mcb|socket|switch|light_switch|downlight|pendant|ceiling_rose|fused_spur|fan_isolator|data_point|tv_point|cooker_switch|shaver|outside_light|outdoor_socket|back_box|main_bonding|smoke|heat_alarm|co_alarm|fire_panel|fire_device|emergency_light|led_|wall_light|dimmer|junction_box|conduit|extractor|extract_duct|swa_|garden_light|ufh_thermostat)/, "Electrical"],
  [/^(paint|emulsion|mist_coat|wood_|stain_block|filler|masking|decor|knotting|masonry_paint|door_paint|dust_sheets|sanding|fence_stain|deck_oil)/, "Decorating"],
  [/^(drain|ug_|chamber|inspection_chamber|gully|bottle_gully|aco_|soakaway|hardcore|sand_blinding|dpm|ballast|excavat|kerb|sub_base|trench)/, "Groundworks & drainage"],
  [/^(concrete|cement|sand|mortar|ready_mortar|block|dense_block|thermal_block|beam_block|facing_brick|engineering_brick|brick|wall_ties|wall_starter|weep_vent|cavity_closer|cavity_tray|dpc|air_brick|hydrated_lime|sbr|dry_pack|repointing|coping|plastering_sand|sharp_sand|kiln_sand)/, "Masonry & concrete"],
  [/^(fence|gate|garden|turf|artificial_turf|topsoil|weed|paving|patio|gravel|block_paving|resin_bound|tarmac|deck|sleepers|postcrete|trellis|hedge|tree|compost|bark|planting|plants_|lawn|irrigation|pergola|shed|outbuilding|store_kit|rubber_mulch|water_feature|outdoor_kitchen|garden_room|concrete_post|gravel_board|arris|featheredge|biocide|graffiti|patio_sealer)/, "Outside & garden"],
  // The wider catalogue (catalogue.ts): one family per prefix.
  [/^(skirt_|arch_|mould_|door_lining_set)/, "Joinery & staircases"], [/^(screw_|fixing_|nail_|strap_|connector_|bolt_m|threaded_rod|hanger_|iron_)/, "Fixings & ironmongery"],
  [/^(adh_|pb_|mf_|bead_|plaster_)/, "Walls, plasterboard & plaster"], [/^(cavity_|vent_|agg_|brick_|block_|concrete_|mesh_a|rebar_|lintel_)/, "Masonry & concrete"],
  [/^(eps70_|xps_|wool_roll|acoustic_slab|rockwool_slab|cavity_batt|pir_board|pir_laminate|ins_)/, "Insulation"], [/^(rf_|flat_|rooftile_|roofwin_|rooflight_|lantern_)/, "Roofing"], [/^lead_code/, "Lead & flashings"],
  [/^(rw_|dp_|fascia_|soffit_|roofline_)/, "Rainwater & roofline"], [/^(fit_|valve_|trap_|waste_|soil_110|ug_|mdpe_)/, "Plumbing"], [/^(radval_|rad_k|towelrail_|designer_rad|heat_|energy_)/, "Heating & energy"],
  [/^(sanit_)/, "Bathrooms & sanitaryware"], [/^(acc_|elmisc_|te_|te3c_|dist_|light_|contain_|swa_|mcb_|rcbo_|cable_)/, "Electrical"], [/^(idoor_|firedoor_|win_|extdoor_|exdoor_)/, "Windows & doors"],
  [/^(tile_|tiling_|trim_)/, "Tiling"], [/^floor_/, "Floors"], [/^(paint_|deco_)/, "Decorating"], [/^(land_|fencepanel_|fence_)/, "Outside & garden"], [/^drainage_/, "Groundworks & drainage"],
  [/^(kit_|kitpart_)/, "Kitchens"], [/^(timber_|batten_graded|ply_|osb3|chipboard_p5|mdf|hardboard|cement_board|plywood_|clad_)/, "Timber"], [/^(ub_|uc_|pfc_|angle_|flatbar_|rhs_)/, "Steel & metalwork"], [/^site_/, "Site, plant & waste"],
];

/** Category of a material, by its key (falls back to words in its name). */
export function materialCategory(key: string, name = ""): MaterialCategory {
  const k = key.replace(/^.*::/, "").toLowerCase();
  for (const [re, c] of RULES) if (re.test(k)) return c;
  const n = name.toLowerCase();
  if (/timber|joist|batten|plywood|osb/.test(n)) return "Timber";
  if (/steel|beam|column/.test(n)) return "Steel & metalwork";
  if (/pipe|valve|tap|waste/.test(n)) return "Plumbing";
  if (/cable|socket|switch|light/.test(n)) return "Electrical";
  if (/tile|slate|roof/.test(n)) return "Roofing";
  return "Other";
}
export const categoryOrder = (c: string) => { const i = (MATERIAL_CATEGORIES as readonly string[]).indexOf(c); return i < 0 ? 99 : i; };
