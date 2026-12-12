import { bool, num, str, type WorkPackage } from "../package";
import { fmt } from "../util";

const r2 = (x: number) => Math.round(x * 100) / 100;
const STOREY = 2.7; // m of wall per floor

/**
 * Exterior painting – labour only (the client buys the paint and materials). Walls by elevation from the house size or
 * measured, then windows, doors, seals, fascias, gutters, balconies, decorative details and iron gates & railings.
 * Every quantity carries a difficulty factor: height (floors), access and the condition of the old paint.
 */
export const exteriorPaintingPackage: WorkPackage = {
  id: "exteriorPainting", label: "Exterior painting (labour only)", short: "Exterior painting", usesProperty: true,
  description: "Paint the outside of a house or building – labour only: walls by elevation (front, sides, back), windows, doors and window seals, fascias, gutters, balconies, decorative details (soldier courses, quoins, cornices) and iron gates and railings, priced by difficulty.",
  fields: [
    { key: "floors", label: "Floors (storeys) to paint", type: "int", default: 2, min: 1, max: 8, public: true, group: "The building", hint: "3 floors and up adds a height factor" },
    { key: "surface", label: "Wall surface", type: "select", default: "SMOOTH", group: "The building",
      options: [["SMOOTH", "Smooth render / painted masonry"], ["BRICK", "Brick"], ["ROUGH", "Pebbledash / roughcast / textured"], ["CLADDING", "Timber cladding / weatherboard"]] },
    { key: "condition", label: "Condition of the old paint", type: "select", default: "FAIR", group: "The building",
      options: [["GOOD", "Good – wash down and paint"], ["FAIR", "Fair – wash, scrape and fill in places"], ["POOR", "Poor – flaking, cracks, heavy preparation"]] },
    { key: "access", label: "Access", type: "select", default: "LADDER", group: "The building",
      options: [["LADDER", "Ladders"], ["TOWER", "Mobile towers"], ["SCAFFOLD", "Scaffold (priced on Site & scaffold)"], ["MEWP", "Cherry picker (hire by others)"]] },

    { key: "front", label: "Front", type: "boolean", default: true, public: true, group: "Walls to paint" },
    { key: "side1", label: "Side 1", type: "boolean", default: false, public: true, group: "Walls to paint" },
    { key: "side2", label: "Side 2", type: "boolean", default: false, public: true, group: "Walls to paint" },
    { key: "back", label: "Back (full)", type: "boolean", default: true, public: true, group: "Walls to paint" },
    { key: "wallArea", label: "Or measured wall area", type: "number", unit: "m²", default: 0, min: 0, max: 5000, group: "Walls to paint", hint: "0 = worked out from the house size, floors and the walls ticked" },

    { key: "windows", label: "Windows (outside)", type: "int", default: 0, min: 0, max: 200, public: true, group: "Windows & doors" },
    { key: "windowType", label: "Window type", type: "select", default: "CASEMENT", group: "Windows & doors", when: [{ key: "windows", gt: 0 }],
      options: [["CASEMENT", "Timber casement"], ["SASH", "Timber sash"], ["METAL", "Metal"]] },
    { key: "windowSeals", label: "Windows to re-seal (mastic)", type: "int", default: 0, min: 0, max: 200, group: "Windows & doors" },
    { key: "sills", label: "Sills, heads & lintels", type: "int", default: 0, min: 0, max: 200, group: "Windows & doors" },
    { key: "doors", label: "External doors", type: "int", default: 0, min: 0, max: 30, public: true, group: "Windows & doors" },
    { key: "garageDoors", label: "Garage doors", type: "int", default: 0, min: 0, max: 10, group: "Windows & doors" },

    { key: "fascia", label: "Fascias, soffits & bargeboards", type: "number", unit: "m", default: 0, min: 0, max: 1000, group: "Roofline & details" },
    { key: "gutters", label: "Gutters & downpipes (metal)", type: "number", unit: "m", default: 0, min: 0, max: 1000, group: "Roofline & details" },
    { key: "details", label: "Decorative details – soldier courses, bands, quoins, cornices", type: "number", unit: "m", default: 0, min: 0, max: 1000, group: "Roofline & details" },
    { key: "balconies", label: "Balconies", type: "int", default: 0, min: 0, max: 50, group: "Roofline & details" },

    { key: "railings", label: "Iron railings / balustrades", type: "number", unit: "m", default: 0, min: 0, max: 1000, group: "Ironwork" },
    { key: "gates", label: "Iron gates", type: "int", default: 0, min: 0, max: 20, group: "Ironwork" },
  ],
  needsScaffold: v => str(v, "access") === "SCAFFOLD",
  build(ctx, v) {
    const S = "Exterior painting", did: string[] = [];
    const floors = num(v, "floors"), surface = str(v, "surface"), condition = str(v, "condition"), access = str(v, "access");
    // Difficulty: height, access and condition – one factor on every quantity, shown in the working.
    const height = floors >= 5 ? 1.45 : floors === 4 ? 1.3 : floors === 3 ? 1.15 : 1;
    const reach = access === "LADDER" ? (floors >= 3 ? 1.2 : 1.1) : access === "TOWER" ? 1.05 : 1;
    const cond = condition === "POOR" ? 1.35 : condition === "FAIR" ? 1.15 : 1;
    const f = r2(height * reach * cond);
    const fx = `× ${f} difficulty (${floors} floor${floors > 1 ? "s" : ""} ${height}, ${access.toLowerCase()} ${reach}, ${condition.toLowerCase()} paint ${cond})`;
    const job = (key: string, q: number, what: string) => { if (q > 0) ctx.labour(S, key, r2(q * f), `${what} ${fx}`); };

    // Walls: the elevations ticked, from the house size (frontage × height; sides by depth), less windows and doors.
    const p = ctx.input.property;
    const H = floors * STOREY, W = Number(p.width) || 6, D = Number(p.length) || 9;
    const elev: [string, boolean, number][] = [["front", bool(v, "front"), W * H], ["side 1", bool(v, "side1"), D * H], ["side 2", bool(v, "side2"), D * H], ["back", bool(v, "back"), W * H]];
    const chosen = elev.filter(e => e[1]);
    const openings = num(v, "windows") * 1.4 + (num(v, "doors") + num(v, "garageDoors") * 3) * 1.9;
    const measured = num(v, "wallArea");
    const wall = measured > 0 ? measured : Math.max(0, r2(chosen.reduce((s, e) => s + e[2], 0) - openings * (chosen.length ? Math.min(1, chosen.length / 2) : 0)));
    if (wall > 0) {
      const how = measured > 0 ? `${fmt(measured)} m² measured` : `${chosen.map(e => `${e[0]} ${fmt(r2(e[2]))} m²`).join(" + ")} (${floors} × ${STOREY} m high) less openings`;
      job("ext_prep_wash", wall, `${fmt(wall)} m² walls: ${how}`);
      if (condition !== "GOOD") job("ext_prep_heavy", condition === "POOR" ? wall : wall * 0.3, condition === "POOR" ? `${fmt(wall)} m²` : `${fmt(wall)} m² × 30% in places`);
      job(surface === "BRICK" ? "ext_paint_brick" : surface === "ROUGH" ? "ext_paint_rough" : surface === "CLADDING" ? "ext_paint_cladding" : "ext_paint_smooth", wall, `${fmt(wall)} m²`);
      did.push(`${measured > 0 ? `${fmt(measured)} m² of outside walls` : `the ${chosen.map(e => e[0]).join(", ").replace(/, ([^,]*)$/, " and $1")} walls`} (${floors} floor${floors > 1 ? "s" : ""}) washed down, prepared and given two coats`);
    } else if (chosen.length === 0 && measured === 0) ctx.warn("Exterior painting: no walls are ticked – tick the elevations to paint or give a measured area.");

    const win = num(v, "windows"), wt = str(v, "windowType");
    job(wt === "SASH" ? "ext_window_sash" : wt === "METAL" ? "ext_window_metal" : "ext_window_timber", win, `${win} windows`);
    if (win) did.push(`${win} window${win > 1 ? "s" : ""} painted outside (frames and sills)`);
    const seals = num(v, "windowSeals"); job("ext_window_seal", seals, `${seals} windows`); if (seals) did.push(`${seals} window${seals > 1 ? "s" : ""} re-sealed`);
    const sills = num(v, "sills"); job("ext_sill", sills, `${sills} sills / heads`); if (sills) did.push(`${sills} sills, heads and lintels`);
    const doors = num(v, "doors"); job("ext_door", doors, `${doors} doors`); if (doors) did.push(`${doors} external door${doors > 1 ? "s" : ""}`);
    const gd = num(v, "garageDoors"); job("ext_garage_door", gd, `${gd} garage doors`); if (gd) did.push(`${gd} garage door${gd > 1 ? "s" : ""}`);
    const fas = num(v, "fascia"); job("ext_fascia", fas, `${fmt(fas)} m`); if (fas) did.push("fascias, soffits and bargeboards");
    const gut = num(v, "gutters"); job("ext_gutter", gut, `${fmt(gut)} m`); if (gut) did.push("gutters and downpipes");
    const det = num(v, "details"); job("ext_detail", det, `${fmt(det)} m`); if (det) did.push("the decorative details (soldier courses, bands, quoins and cornices) picked out");
    const bal = num(v, "balconies"); job("ext_balcony", bal, `${bal} balconies`); if (bal) did.push(`${bal} balcon${bal > 1 ? "ies" : "y"}`);
    const rail = num(v, "railings"); job("ext_railing", rail, `${fmt(rail)} m`); if (rail) did.push("iron railings and balustrades (rust treated)");
    const gates = num(v, "gates"); job("ext_gate", gates, `${gates} gates`); if (gates) did.push(`${gates} iron gate${gates > 1 ? "s" : ""} (rust treated, both faces)`);

    if (!did.length) { ctx.warn("Exterior painting is switched on but nothing is measured yet."); return; }
    ctx.scope(`Exterior painting (labour only): ${did.join("; ")}. Surfaces are washed down and prepared${condition === "POOR" ? " – flaking paint scraped back, cracks filled and stabilised –" : ""} before painting; windows, doors and plants are protected and the area is left clean.`, S);
    ctx.assume("Exterior painting is labour only: the paint, primers, fillers, sealants and any access equipment other than ladders are supplied by you (we can advise on quantities and products). Colours and products to be confirmed before we start.");
    ctx.assume("Exterior painting needs dry weather above about 5 °C; rain days move the programme. Repairs to render, brick, timber or metal beyond normal preparation are priced separately if found.");
    if (access === "MEWP") ctx.assume("A cherry picker is needed for the upper floors; its hire is not included.");
  },
};
