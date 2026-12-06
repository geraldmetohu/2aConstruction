/**
 * Where each material's price comes from:
 * - PRODUCT: a merchant product page, read live (Supplier prices). Some are a representative product turned into our
 *   unit by a formula – see FORMULA_LINKS in the rate book (e.g. a suite priced from a complete bathroom package).
 * - KIT: bought as the real products it is made of (MATERIAL_KITS), so it is live as long as those parts are linked.
 * - QUOTE: made to measure, fitted by a specialist, fabricated, hired or a provisional allowance – no shop sells it
 *   online, so it keeps your own price (check it when you get a quote; a client's choice goes in as a variation).
 */
import { MATERIAL_KITS } from "./ratebook";

export const QUOTE_KEYS = new Set<string>([
  "flitch_plate", "bearing_plate", "steel_cut", "steel_hole", "steel_cleat", "joinery_fronts", "sliding_door_panel", "sliding_track", "juliet_balcony", "floor_carpet", "foiled_upcharge", "worktop_quartz", "floor_carpet_budget", "floor_carpet_premium", "floor_carpet_wool", "worktop_granite", "worktop_sintered", "outbuilding_kit_mat", "beam_block", "screed_liquid", "resin_floor", "hedge_plants", "tree_standard", "water_feature_kit", "outdoor_kitchen_mat", "garden_room_mat", "ewi_sill", "turf_roll", "artificial_turf_30", "artificial_turf_40", "resin_bound", "tarmac", "plants_allowance", "irrigation_kit", "sump_pump", "lightwell_kit", "porch_kit", "door_canopy", "fire_panel", "bearing_plate_250x100x15", "bearing_plate_300x100x20", "bearing_plate_350x100x20", "chimney_plate_10", "sander_hire",
]);

export type PriceSource = "PRODUCT" | "KIT" | "QUOTE";
export const priceSourceOf = (key: string): PriceSource => MATERIAL_KITS[key] ? "KIT" : QUOTE_KEYS.has(key) ? "QUOTE" : "PRODUCT";
export const priceSourceLabels: Record<PriceSource, string> = { PRODUCT: "Merchant product", KIT: "Built from parts", QUOTE: "Quote / your price" };
