import type { Ctx } from "../engine";
import { bool, num, str, type Field, type Values, type WorkPackage } from "../package";
import { beamSizes, partitionSizes, timberSizes, type BeamSize, type PartitionSize, type TimberSize } from "../ratebook";
import { houseTypeLabels, houseWord } from "../types";
import { brickOptions } from "./extension-options";
import { claddingOptions, cladNewWall, newRenderOptions, renderNewWall } from "./external";
import { fmt, qty2 } from "../util";
import type { ElecSpec } from "./common";
import { buildBathroom } from "./bathroom";
import { chimneySupport, chimneySupportFields, chimneySupportOptions, covering, roofCoveringOptions } from "./structure";
import { bearingFields, bearings, boardAndSkim, leadwork, elecSummary, electricsItems, fasciaSoffit, fitWindows, makeGood, flooring, flooringOptions, newDoors, paint, paintSystemOptions, radiators, rainwater, rooflineFields, skirting, studWall } from "./common";

/** Geometry shared by the formulas (exported for tests and the UI). */
export function loftGeometry(width: number, length: number, loftHeight: number) {
  const floorJoists = Math.ceil(width * 4 - 1e-9) + 3;                    // 4 per metre of width + 3
  const rafterLength = loftHeight / Math.sin(Math.PI / 4);                // height / sin 45°
  const frontProjection = Math.sqrt(rafterLength ** 2 - loftHeight ** 2); // plan depth of the front slope
  const flatRoofLength = length - frontProjection;                        // remaining depth = flat roof joist length
  return { floorJoists, rafterLength, frontProjection, flatRoofLength, floorArea: width * length, flatRoofArea: Math.max(0, flatRoofLength) * width };
}

const roofDays = { TERRACED: 3, SEMI_OR_END: 4, DETACHED: 5 } as const;
export const loftTypeOptions: [string, string][] = [
  ["REAR_DORMER", "Rear dormer"], ["L_SHAPE", "L-shape dormer (main roof + outrigger)"], ["HIP_TO_GABLE", "Hip to gable + rear dormer"],
  ["MANSARD", "Rear mansard"], ["VELUX", "Roof-light conversion (roof kept, Velux windows)"],
];
const WINDOW_KEYS: Record<string, string> = { UPVC: "window_upvc", ALU: "window_alu", TIMBER: "window_timber", TIMBER_SASH: "window_timber_sash" };
const JULIET_DOORS: Record<string, string> = { UPVC: "french_upvc", ALU: "french_alu", TIMBER: "french_timber", TIMBER_SASH: "french_timber" };
const FINISH_KEYS: Record<string, string> = { FIBREGLASS: "grp_system", EPDM: "epdm_system", FELT: "felt_system" };
const FINISH_WORDS: Record<string, string> = { FIBREGLASS: "GRP fibreglass", EPDM: "EPDM rubber", FELT: "torch-on felt" };
const WINDOW_WORDS: Record<string, string> = { UPVC: "uPVC", ALU: "aluminium", TIMBER: "timber casement", TIMBER_SASH: "timber sash" };
const timberOptions = Object.entries(timberSizes).map(([k, t]) => [k, t.label] as [string, string]);
const beamOptions = Object.entries(beamSizes).map(([k, b]) => [k, b.label] as [string, string]);
const MAX_BEAMS = 8;
/** One size + length pair per beam (length 0 = house width + 20 cm). */
function beamFields(): Field[] {
  const out: Field[] = [];
  for (let i = 1; i <= MAX_BEAMS; i++) {
    const when = [{ key: "beams", is: true }, { key: "beamCount", gt: i - 1 }];
    out.push({ key: `beam${i}Size`, label: `Beam ${i} size`, type: "select", default: i === 1 ? "203x203" : "203x133", options: beamOptions, group: "Steel beams", when });
    out.push({ key: `beam${i}Length`, label: `Beam ${i} length (0 = width + 20 cm)`, type: "number", unit: "m", default: 0, min: 0, max: 15, group: "Steel beams", when });
    out.push(...bearingFields(`beam${i}`, `Beam ${i}`, "Steel beams", when));
  }
  return out;
}

export const loftPackage: WorkPackage = {
  id: "loft", label: "Loft conversion", short: "Loft", usesProperty: true,
  description: "Loft conversion – rear dormer, L-shape, hip to gable, mansard or roof-light conversion: structure to the company rules, then cladding, windows, stairs, fire safety, insulation, plastering, services, en-suite and decoration.",
  fields: [
    { key: "loftType", label: "Type of loft conversion", type: "select", default: "REAR_DORMER", public: true, group: "Type", options: loftTypeOptions },
    { key: "outriggerWidth", label: "Outrigger dormer width", type: "number", unit: "m", default: 2.5, min: 1.5, max: 6, public: true, group: "Type", when: [{ key: "loftType", is: "L_SHAPE" }] },
    { key: "outriggerLength", label: "Outrigger dormer length", type: "number", unit: "m", default: 3.5, min: 1.5, max: 10, public: true, group: "Type", when: [{ key: "loftType", is: "L_SHAPE" }] },
    { key: "outriggerWindows", label: "Outrigger dormer windows", type: "int", default: 1, min: 0, max: 4, group: "Type", when: [{ key: "loftType", is: "L_SHAPE" }] },
    { key: "gables", label: "Hips to convert to gables", type: "int", default: 1, min: 1, max: 2, public: true, group: "Type", when: [{ key: "loftType", is: "HIP_TO_GABLE" }], hint: "Semi-detached 1, detached 2" },
    { key: "gableFinish", label: "Gable wall finish", type: "select", default: "BRICK", group: "Type", options: [["BRICK", "Facing brick + block"], ["RENDER", "Block, rendered"], ["TIMBER_RENDER", "Timber frame, rendered (K-Rend on render board)"], ["TIMBER_TILE", "Timber frame, tile hung (tiles to match)"]], when: [{ key: "loftType", is: "HIP_TO_GABLE" }] },
    { key: "partyWallRaise", label: "Raise party walls (parapets)", type: "boolean", default: true, group: "Type", when: [{ key: "loftType", is: "MANSARD" }] },
    { key: "parapetHeight", label: "Party wall raise height", type: "number", unit: "m", default: 0.6, min: 0.2, max: 2, group: "Type", when: [{ key: "loftType", is: "MANSARD" }, { key: "partyWallRaise", is: true }] },
    { key: "rearRoofWindows", label: "Rear roof windows (Velux)", type: "int", default: 2, min: 0, max: 10, public: true, group: "Type", when: [{ key: "loftType", is: "VELUX" }] },
    { key: "conservationArea", label: "House is in a conservation area", type: "boolean", default: false, public: true, group: "Type",
      hint: "A dormer is then not permitted development: planning permission is needed, and the council usually wants tile or slate hung cheeks, timber windows and conservation rooflights" },
    { key: "conservationRooflights", label: "Conservation rooflights (flush, centre bar) on the front slope", type: "boolean", default: true, group: "Type", when: [{ key: "conservationArea", is: true }] },
    { key: "roofConstruction", label: "Existing roof construction", type: "select", default: "CUT", public: true, group: "Type",
      options: [["CUT", "Traditional cut roof (rafters, purlins, ridge board)"], ["TRUSSED", "Trussed roof (factory trusses, usually 1960s onwards)"]],
      hint: "Trussed: every truss is propped and braced, then cut out in sequence once the new steels, floor and rafters carry the roof" },
    { key: "trussCentres", label: "Truss centres", type: "number", unit: "m", default: 0.6, min: 0.3, max: 1.2, group: "Type", when: [{ key: "roofConstruction", is: "TRUSSED" }] },
    { key: "trussSteels", label: "Extra steels for the trussed roof (ridge / purlin)", type: "int", default: 1, min: 0, max: 4, group: "Type", when: [{ key: "roofConstruction", is: "TRUSSED" }],
      hint: "On top of the steel beams below – usually a steel to carry the front slope once the trusses go. Set from the engineer's drawing" },
    { key: "trussSteelSize", label: "Size of those steels", type: "select", default: "203x133", options: beamOptions, group: "Type", when: [{ key: "roofConstruction", is: "TRUSSED" }, { key: "trussSteels", gt: 0 }] },

    { key: "lowerCeiling", label: "Lower first floor ceilings (loft floor hung lower for head height)", type: "boolean", default: false, public: true, group: "First floor ceilings" },
    { key: "lowerBy", label: "Lowered by about", type: "int", unit: "mm", default: 150, min: 50, max: 600, group: "First floor ceilings", when: [{ key: "lowerCeiling", is: true }] },
    { key: "doorHeads", label: "Door heads / architraves to adjust", type: "int", default: 0, min: 0, max: 12, group: "First floor ceilings", when: [{ key: "lowerCeiling", is: true }] },

    { key: "loftHeight", label: "Loft height", type: "number", unit: "m", default: 2.4, min: 1.8, max: 3.5, group: "Structure" },
    { key: "dormerSetIn", label: "Dormer set in from each side wall", type: "number", unit: "m", default: 0, min: 0, max: 1.5, public: true, group: "Structure", when: [{ key: "loftType", in: ["REAR_DORMER", "L_SHAPE", "HIP_TO_GABLE"] }],
      hint: "Often 0.3–0.5 m in conservation areas: the dormer is narrower than the house, both cheeks are clad with soakers, and the roof either side stays (made good)" },
    { key: "loftWidth", label: "Loft / dormer width (0 = house width)", type: "number", unit: "m", default: 0, min: 0, max: 20, group: "Structure", hint: "Narrower where the hips are kept" },
    { key: "loftLength", label: "Loft floor depth (0 = house depth)", type: "number", unit: "m", default: 0, min: 0, max: 30, group: "Structure", hint: "Front to back of the usable loft floor" },
    { key: "demolition", label: "Demolition of pitched roof", type: "boolean", default: true, group: "Structure", when: [{ key: "loftType", not: "VELUX" }] },
    { key: "pricing", label: "How to price the work", type: "select", default: "PARTS", group: "Type",
      hint: "By parts: every stage is measured (roof taken off, beam ends, joists, m² of roof structure…) and each part has its own price and time",
      options: [["PARTS", "By parts – each part priced and added up"], ["COMPANY", "Company job prices (strip-out by house type, beams, floor, roof days)"]] },
    { key: "stripLoftClear", label: "Clear the loft & make the water tank safe", type: "boolean", default: true, group: "Roof strip-out", when: [{ key: "loftType", not: "VELUX" }, { key: "demolition", is: true }, { key: "pricing", is: "PARTS" }] },
    { key: "stripProtect", label: "Protect rooms below & debris route", type: "boolean", default: true, group: "Roof strip-out", when: [{ key: "loftType", not: "VELUX" }, { key: "demolition", is: true }, { key: "pricing", is: "PARTS" }] },
    { key: "stripWeathering", label: "Temporary weathering while the roof is open", type: "boolean", default: true, group: "Roof strip-out", when: [{ key: "loftType", not: "VELUX" }, { key: "demolition", is: true }, { key: "pricing", is: "PARTS" }] },
    { key: "beams", label: "Steel beams", type: "boolean", default: true, group: "Structure" },
    { key: "beamCount", label: "Number of beams", type: "int", default: 3, min: 0, max: 8, group: "Structure", when: [{ key: "beams", is: true }] },
    ...beamFields(),
    { key: "beamDeliveries", label: "Beam deliveries to site", type: "int", default: 1, min: 1, max: 10, group: "Steel beams", when: [{ key: "beams", is: true }] },
    { key: "beamPosts", label: "Posts under beams (150 × 100 C16)", type: "int", default: 0, min: 0, max: 12, group: "Steel beams", hint: "e.g. a steel ridge beam carried on timber posts", when: [{ key: "beams", is: true }] },
    // Extra structure and roof work that comes from the engineer's and architect's drawings.
    { key: "trimmers", label: "Doubled timber trimmers (2 no. 47 × 170)", type: "int", default: 0, min: 0, max: 20, group: "Extra structure", hint: "T1, T2… on the engineer's floor plan" },
    { key: "trimmerLength", label: "Average trimmer length", type: "number", unit: "m", default: 2.6, min: 0.5, max: 6, group: "Extra structure", when: [{ key: "trimmers", gt: 0 }] },
    { key: "flitchBeams", label: "…of which flitch beams (steel plate bolted between)", type: "int", default: 0, min: 0, max: 10, group: "Extra structure", when: [{ key: "trimmers", gt: 0 }] },
    { key: "crownRoof", label: "Rear roof turned into a flat crown roof", type: "number", unit: "m²", default: 0, min: 0, max: 60, group: "Roof alterations", hint: "e.g. the rear projection's hipped roof" },
    { key: "roofCovering", label: "Existing roof covering", type: "select", default: "CONCRETE", options: roofCoveringOptions, group: "Roof alterations", hint: "New and matching tiles are priced in this; plain tiles and slates also get lead soakers where the roof meets the dormer" },
    { key: "frontRetile", label: "Strip & re-tile the front slope and hips", type: "boolean", default: false, public: true, group: "Roof alterations", when: [{ key: "loftType", not: "VELUX" }] },
    { key: "retileNewTiles", label: "…new tiles needed", type: "int", unit: "%", default: 30, min: 0, max: 100, group: "Roof alterations", when: [{ key: "frontRetile", is: true }], hint: "100% = the whole slope re-tiled with all new tiles (none re-used)" },
    { key: "cutRetile", label: "Existing roof cut back, adjusted & re-tiled", type: "number", unit: "m²", default: 0, min: 0, max: 80, group: "Roof alterations" },
    { key: "leadValleys", label: "Code 5 lead valleys & flashings", type: "number", unit: "m", default: 0, min: 0, max: 60, group: "Roof alterations" },
    { key: "supalux", label: "Fire board to dormer cheek within 1 m of boundary (Supalux)", type: "number", unit: "m²", default: 0, min: 0, max: 40, group: "Roof alterations" },
    { key: "chimneyBreasts", label: "Chimney breasts to remove in the loft", type: "int", default: 0, min: 0, max: 6, public: true, group: "Chimneys" },
    { key: "breastSupport", label: "What holds up the chimney above", type: "select", default: "NONE", group: "Chimneys", when: [{ key: "chimneyBreasts", gt: 0 }], options: [
      ["NONE", "Nothing – whole breast and stack removed"], ...chimneySupportOptions.filter(([k]) => k !== "NONE" && k !== "LOFT_STEEL")] },
    { key: "breastSteelLength", label: "Steel length under each chimney", type: "number", unit: "m", default: 1.6, min: 0.8, max: 6, group: "Chimneys", hint: "From the engineer's drawing", when: [{ key: "chimneyBreasts", gt: 0 }, { key: "breastSupport", in: ["STEEL", "STEEL_COLUMN", "STEEL_TWO_COLUMNS", "STEEL_PIERS", "TWO_STEELS"] }] },
    ...chimneySupportFields("breast", "breastSupport", "Chimneys", [{ key: "chimneyBreasts", gt: 0 }]).filter(f => f.key !== "breastFloor" && f.key !== "breastLoftSpan" && f.key !== "breastFloors"),
    { key: "chimneyStacks", label: "Chimney stacks to take down", type: "int", default: 0, min: 0, max: 4, group: "Chimneys", hint: "Below the roof line, capped and tiled over" },
    { key: "floor", label: "Floor joists & boarding", type: "boolean", default: true, group: "Structure" },
    { key: "joistSize", label: "Floor joists", type: "select", default: "47x175", options: timberOptions, group: "Structure", when: [{ key: "floor", is: true }] },
    { key: "boarding", label: "Boarding", type: "select", default: "FLOORBOARD", options: [["FLOORBOARD", "Flooring board 1.2 × 0.6"], ["PLYWOOD", "Plywood 2.4 × 1.2"]], group: "Structure", when: [{ key: "floor", is: true }] },
    { key: "roofStructure", label: "Roof structure (front roof, flat roof, partitions)", type: "boolean", default: true, group: "Structure", when: [{ key: "loftType", not: "VELUX" }] },
    { key: "rafterSize", label: "Front roof rafters", type: "select", default: "47x150", options: timberOptions, group: "Structure", when: [{ key: "loftType", not: "VELUX" }, { key: "roofStructure", is: true }] },
    { key: "flatJoistSize", label: "Flat roof joists", type: "select", default: "47x175", options: timberOptions, group: "Structure", when: [{ key: "loftType", not: "VELUX" }, { key: "roofStructure", is: true }] },
    { key: "roofFinish", label: "Flat roof finish", type: "select", default: "FIBREGLASS", options: [["FIBREGLASS", "GRP fibreglass"], ["EPDM", "EPDM rubber"], ["FELT", "Torch-on felt"]], public: true, group: "Structure", when: [{ key: "loftType", not: "VELUX" }, { key: "roofStructure", is: true }] },
    { key: "sidePartitionSize", label: "Side partitions ×2", type: "select", default: "6x2", options: Object.keys(partitionSizes).map(k => [k, k] as [string, string]), group: "Structure", when: [{ key: "loftType", not: "VELUX" }, { key: "roofStructure", is: true }] },
    { key: "backPartitionSize", label: "Back partition", type: "select", default: "6x2", options: Object.keys(partitionSizes).map(k => [k, k] as [string, string]), group: "Structure", when: [{ key: "loftType", not: "VELUX" }, { key: "roofStructure", is: true }] },
    { key: "studCentres", label: "Stud centres", type: "number", unit: "m", default: 0.4, min: 0.3, max: 0.6, group: "Structure", when: [{ key: "loftType", not: "VELUX" }, { key: "roofStructure", is: true }] },

    { key: "frontWindows", label: "Front roof windows (Velux)", type: "int", default: 2, min: 0, max: 10, public: true, group: "Dormer & windows" },
    { key: "roofWindowSize", label: "Roof window size", type: "select", default: "MK08", group: "Dormer & windows", options: [["MK08", "MK08 – 78 × 140"], ["PK08", "PK08 – 94 × 140"]] },
    { key: "largeRoofWindows", label: "…of which large UK08 (134 × 140)", type: "int", default: 0, min: 0, max: 10, group: "Dormer & windows" },
    { key: "flatWindows", label: "Flat roof windows", type: "int", default: 0, min: 0, max: 10, public: true, group: "Dormer & windows", when: [{ key: "loftType", not: "VELUX" }] },
    { key: "rearWindows", label: "Dormer windows", type: "int", default: 2, min: 0, max: 6, public: true, group: "Dormer & windows", when: [{ key: "loftType", not: "VELUX" }] },
    { key: "windowType", label: "Dormer window type", type: "select", default: "UPVC", options: [["UPVC", "uPVC"], ["ALU", "Aluminium"], ["TIMBER", "Timber casement (heritage)"], ["TIMBER_SASH", "Timber sash"]], group: "Dormer & windows", when: [{ key: "loftType", not: "VELUX" }] },
    { key: "juliet", label: "Juliet balcony (French doors + glass balustrade)", type: "boolean", default: false, public: true, group: "Dormer & windows", when: [{ key: "loftType", not: "VELUX" }] },
    { key: "julietWidth", label: "Juliet door width", type: "number", unit: "m", default: 1.5, min: 0.9, max: 2.4, group: "Dormer & windows", when: [{ key: "loftType", not: "VELUX" }, { key: "juliet", is: true }],
      hint: "The French doors behind the balustrade – same material as the dormer windows" },
    { key: "cladding", label: "Dormer cladding", type: "select", default: "TILE", public: true, clientChoice: true, options: claddingOptions, group: "Dormer & windows", when: [{ key: "loftType", not: "VELUX" }] },
    { key: "renderSystem", label: "Render", type: "select", default: "SILICONE", options: newRenderOptions, clientChoice: true, group: "Dormer & windows", when: [{ any: [{ key: "cladding", is: "RENDER" }, { key: "gableFinish", is: "RENDER" }] }] },
    { key: "dormerBrick", label: "Brick", type: "select", default: "facing_brick", clientChoice: true, options: brickOptions, group: "Dormer & windows", when: [{ any: [{ key: "cladding", is: "BRICK" }, { key: "gableFinish", is: "BRICK" }] }] },
    { key: "fascia", label: "Fascia, soffit & guttering", type: "boolean", default: true, group: "Dormer & windows", when: [{ key: "loftType", not: "VELUX" }] },
    ...rooflineFields("Roofline (dormer)", { fascia: "200", soffit: "150", downpipes: 1, height: 3 }).map(f => ({ ...f, when: [{ key: "loftType", not: "VELUX" }, { key: "fascia", is: true }] })),

    { key: "fitOut", label: "Full fit-out (stairs, insulation, plastering, services, decoration)", type: "boolean", default: true, public: true, group: "Fit-out" },
    { key: "fitOutBy", label: "How to price the fit-out", type: "select", default: "WHOLE", group: "Fit-out", when: [{ key: "fitOut", is: true }],
      hint: "Room by room: add each loft room (bedroom, bathroom, office…) and choose its works like any room",
      options: [["WHOLE", "Whole loft – by number of bedrooms"], ["ROOMS", "Room by room – I'll add each loft room"]] },
    { key: "bedrooms", label: "Bedrooms in the loft", type: "int", default: 1, min: 1, max: 3, public: true, group: "Fit-out", when: [{ key: "fitOut", is: true }, { key: "fitOutBy", is: "WHOLE" }] },
    { key: "staircase", label: "New staircase", type: "boolean", default: true, group: "Stairs & access", when: [{ key: "fitOut", is: true }] },
    { key: "stairType", label: "Staircase", type: "select", default: "STANDARD", clientChoice: true, group: "Stairs & access", when: [{ key: "fitOut", is: true }, { key: "staircase", is: true }],
      options: [["STANDARD", "Straight / winder staircase with balustrade"], ["SPACE_SAVER", "Space-saver (alternating tread) – where Building Control allows"]] },
    { key: "hatch", label: "Loft hatch with folding ladder instead", type: "boolean", default: false, group: "Stairs & access", hint: "Storage only – a habitable loft room needs a fixed staircase", when: [{ key: "fitOut", is: true }, { key: "staircase", is: false }] },
    { key: "consumerUnit", label: "New consumer unit (fuse board)", type: "boolean", default: false, group: "Fit-out", hint: "A standard 16-way RCBO board, priced once for the whole job. For another size, RCDs, AFDDs, extra boards or moving it, add the “Consumer unit” job instead", when: [{ key: "fitOut", is: true }] },
    { key: "ensuite", label: "En-suite shower room", type: "boolean", default: true, public: true, group: "Fit-out", when: [{ key: "fitOut", is: true }, { key: "fitOutBy", is: "WHOLE" }] },
    { key: "ensuiteGrade", label: "En-suite grade", type: "select", default: "MID", clientChoice: true, options: [["STANDARD", "Standard"], ["MID", "Mid range"], ["PREMIUM", "Premium"]], group: "Fit-out", when: [{ key: "fitOut", is: true }, { key: "fitOutBy", is: "WHOLE" }, { key: "ensuite", is: true }] },
    { key: "doorsAuto", label: "Doors: one for each loft room and bathroom", type: "boolean", default: true, group: "Fit-out", hint: "e.g. 2 bedrooms + an en-suite = 3 doors (fire doors onto the stairs). Untick to set the number yourself", when: [{ key: "fitOut", is: true }] },
    { key: "fireDoors", label: "FD30 fire doors (protected stair)", type: "int", default: 3, min: 0, max: 10, group: "Fit-out", when: [{ key: "fitOut", is: true }, { key: "doorsAuto", is: false }] },
    { key: "doorSupply", label: "Who supplies the doors", type: "select", default: "CLIENT", group: "Fit-out", hint: "We always hang the doors and fit the linings, architraves and skirting; this is only who buys the door leaves", when: [{ key: "fitOut", is: true }],
      options: [["CLIENT", "You supply the doors – we hang them"], ["US", "We supply and hang the doors"]] },
    { key: "skirtingStyle", label: "Skirting & architrave profile", type: "select", default: "TORUS", clientChoice: true, public: true, group: "Fit-out", hint: "The three standard profiles cost the same; anything else is a variation", when: [{ key: "fitOut", is: true }],
      options: [["PINE_OG", "Pine OG"], ["TORUS", "Torus"], ["OVOLO", "Ovolo"]] },
    { key: "smokeAlarms", label: "Mains interlinked smoke / heat alarms", type: "int", default: 3, min: 0, max: 10, group: "Fit-out", when: [{ key: "fitOut", is: true }] },
    { key: "kitchenOpen", label: "Kitchen opens onto the hall / stairs (no door between)", type: "boolean", default: false, group: "Fit-out", hint: "A new storey then needs a heat alarm in the kitchen and a fire-separated escape route (door, partition or sprinkler)", when: [{ key: "fitOut", is: true }] },
    { key: "internalWalls", label: "Internal stud walls (landing / en-suite)", type: "number", unit: "m", default: 5, min: 0, max: 30, group: "Fit-out", when: [{ key: "fitOut", is: true }] },
    { key: "radiators", label: "Radiators", type: "int", default: 2, min: 0, max: 8, group: "Fit-out", when: [{ key: "fitOut", is: true }, { key: "fitOutBy", is: "WHOLE" }] },
    { key: "extraSockets", label: "Extra double sockets (on top of 4 per bedroom)", type: "int", default: 0, min: 0, max: 30, group: "Fit-out", when: [{ key: "fitOut", is: true }, { key: "fitOutBy", is: "WHOLE" }] },
    { key: "electricSpec", label: "Electrics", type: "select", default: "STANDARD", group: "Fit-out", when: [{ key: "fitOut", is: true }, { key: "fitOutBy", is: "WHOLE" }],
      options: [["STANDARD", "Standard – 4 sockets per bedroom, TV & data points, shaver socket"], ["BASIC", "Basic – lights, switches, 3 sockets per bedroom, fan (no TV / data / shaver)"]] },
    { key: "loftSpotlights", label: "Spotlights per bedroom", type: "int", default: 6, min: 0, max: 20, group: "Fit-out", when: [{ key: "fitOut", is: true }, { key: "fitOutBy", is: "WHOLE" }] },
    { key: "flooring", label: "Flooring", type: "select", default: "CARPET", options: flooringOptions, public: true, clientChoice: true, group: "Fit-out", when: [{ key: "fitOut", is: true }, { key: "fitOutBy", is: "WHOLE" }] },
    { key: "decorate", label: "Decorate", type: "boolean", default: true, group: "Fit-out", when: [{ key: "fitOut", is: true }, { key: "fitOutBy", is: "WHOLE" }] },
    { key: "paintSystem", label: "Paint type", type: "select", default: "STANDARD", options: paintSystemOptions, clientChoice: true, group: "Fit-out", when: [{ key: "fitOut", is: true }, { key: "fitOutBy", is: "WHOLE" }, { key: "decorate", is: true }] },
  ],
  needsScaffold: () => true,
  skips: v => (bool(v, "demolition") && str(v, "loftType") !== "VELUX" ? 4 : 2) + (bool(v, "lowerCeiling") ? 1 : 0) + (str(v, "loftType") === "L_SHAPE" ? 1 : 0),
  build: buildLoft,
};

export function buildLoft(ctx: Ctx, v: Values) {
  const p = ctx.input.property;
  // The loft can be smaller than the house (e.g. a dormer between kept hips): its own size wins when given.
  const W = num(v, "loftWidth") || p.width, L = num(v, "loftLength") || p.length, H = num(v, "loftHeight");
  const g = loftGeometry(W, L, H);
  // Dormer set in from the side walls: a narrower dormer (flat roof, back wall, apron), both cheeks exposed, and a strip of
  // the existing roof kept either side (made good, insulated and boarded inside as a slope). 0 = wall to wall, as before.
  const setIn = ["REAR_DORMER", "L_SHAPE", "HIP_TO_GABLE"].includes(str(v, "loftType")) ? Math.min(num(v, "dormerSetIn"), Math.max(0, (W - 1) / 2)) : 0;
  const DW = qty2(W - 2 * setIn), sideStrip = qty2(2 * setIn * Math.max(0, g.flatRoofLength) / Math.sin(Math.PI / 4));
  if (setIn > 0) g.flatRoofArea = Math.max(0, g.flatRoofLength) * DW;
  const parts = str(v, "pricing") !== "COMPANY";
  const house = houseWord(p);
  const type = str(v, "loftType");
  const velux = type === "VELUX", lshape = type === "L_SHAPE", h2g = type === "HIP_TO_GABLE", mansard = type === "MANSARD";
  const oW = lshape ? num(v, "outriggerWidth") : 0, oL = lshape ? num(v, "outriggerLength") : 0, oWin = lshape ? num(v, "outriggerWindows") : 0;
  const oA = qty2(oW * oL);
  const frontWindows = num(v, "frontWindows"), flatWindows = velux ? 0 : num(v, "flatWindows"), rearWindows = velux ? 0 : num(v, "rearWindows");
  const rearRoofWindows = velux ? num(v, "rearRoofWindows") : 0;
  const typeLabel = loftTypeOptions.find(([k]) => k === type)?.[1] ?? "Rear dormer";
  ctx.assume(`Loft type: ${typeLabel.toLowerCase()}.`);
  if (h2g && p.houseType === "TERRACED") ctx.warn("Hip to gable is chosen but the house is terraced (no hip). Check the loft type.");

  // 1. Demolition of the existing pitched roof (a roof-light conversion keeps the roof)
  if (!velux && bool(v, "demolition")) {
    if (!parts) {
      ctx.labour("Demolition", `demolition_${p.houseType}`, 1, `${houseTypeLabels[p.houseType]} house`);
      ctx.scope(`Strip out and demolish the existing pitched rear roof structure (${house} property), removing all debris from site.`);
    } else stripRoofByParts(ctx, v, { W, L, H, hips: h2g ? num(v, "gables") : 0, house });
  }
  if (lshape) {
    if (parts && bool(v, "demolition")) {
      const oSlope = qty2(oA * 1.15);
      ctx.labour("Roof strip-out", "strip_roof_cover", oSlope, `outrigger roof ${fmt(oW)} × ${fmt(oL)} m × 1.15 for the slope`);
      ctx.labour("Roof strip-out", "strip_roof_structure", oSlope, `outrigger roof ${fmt(oSlope)} m²`);
      ctx.labour("Roof strip-out", "strip_eaves", qty2(2 * oL), `outrigger eaves 2 × ${fmt(oL)} m`);
    } else ctx.labour("Demolition", "demolition_outrigger", 1, `outrigger roof ${fmt(oW)} × ${fmt(oL)} m`);
    ctx.scope(`Strip out the outrigger (rear addition) roof, ${fmt(oW)} × ${fmt(oL)} m, for the L-shape dormer.`);
  }
  if (velux) ctx.scope("Keep the existing roof covering and structure; open up the roof space for habitable use with new roof windows.");
  if (str(v, "roofConstruction") === "TRUSSED") trussedRoof(ctx, v, W);
  if (bool(v, "conservationArea")) conservationArea(ctx, v, { velux, roofWindows: velux ? frontWindows + rearRoofWindows : frontWindows });

  // 2–3. Steel beams
  const beamCount = bool(v, "beams") ? Math.min(MAX_BEAMS, num(v, "beamCount")) : 0;
  const beamList = Array.from({ length: beamCount }, (_, i) => {
    const size = beamSizes[str(v, `beam${i + 1}Size`) as BeamSize] ?? beamSizes["203x133"];
    const given = num(v, `beam${i + 1}Length`);
    return { n: i + 1, size, length: given > 0 ? given : W + 0.2, auto: !(given > 0) };
  });
  const beams = beamList.length;
  const beamMetres = qty2(beamList.reduce((s, b) => s + b.length, 0));
  const posts = beams > 0 ? num(v, "beamPosts") : 0;
  if (posts) {
    ctx.material("Steel beams", "timber_post_150x100", posts, `${posts} posts`);
    ctx.material("Steel beams", "padstone", posts, `${posts} posts × 1 padstone`);
    ctx.labour("Steel beams", "beam_post_fit", posts, `${posts} posts`);
    ctx.scope(`Fit ${posts} 150 × 100 C16 timber post${posts > 1 ? "s" : ""} on padstones to carry the beams, to the engineer's design.`, "Steel beams");
  }
  const cb = num(v, "chimneyBreasts"), stacks = num(v, "chimneyStacks");
  if (cb || stacks) {
    const S = "Chimneys", sup = str(v, "breastSupport"), p: string[] = [];
    if (cb) {
      ctx.labour(S, "chimney_breast_remove", cb, `${cb} breast${cb > 1 ? "s" : ""} in the loft`);
      // The stack above sits on the support the engineer chose: steel on padstones (203 × 133 unless the calcs say
      // otherwise), gallows brackets, a steel on a column or brick piers where a wall can't take it, or two steels.
      const how = sup === "NONE" ? "" : chimneySupport(ctx, S, { count: cb, method: sup, length: num(v, "breastSteelLength") || 1.6, size: sup === "STEEL" ? "203x133" : undefined, floor: "LOFT",
        length2: num(v, "breastLength2"), column: str(v, "breastColumn"), storeyH: num(v, "breastStoreyH") || 2.4 });
      p.push(`remove ${cb} chimney breast${cb > 1 ? "s" : ""} in the loft${how ? ` with ${how}` : " (whole breast and stack)"}`);
      ctx.assume("Chimney breast removal needs Building Control approval and, on a shared breast, a party wall notice; any neighbour's flue must stay working.");
    }
    if (stacks) { ctx.labour(S, "chimney_stack_remove", stacks, `${stacks} stack${stacks > 1 ? "s" : ""}`); ctx.material(S, "batten_25x50", stacks * 6, "patch battens"); p.push(`take down ${stacks} chimney stack${stacks > 1 ? "s" : ""} below the roof line, cap and tile over`); }
    ctx.scope(`Chimneys: ${p.join("; ")}; make good walls, floor and roof.`, S);
  }
  extraStructure(ctx, v);
  roofAlterations(ctx, v, bool(v, "frontRetile") && !velux);
  if (bool(v, "frontRetile") && !velux) frontRetile(ctx, v, { W, L, frontSlope: g.rafterLength, h2g, extended: h2g && bool(v, "roofStructure") ? num(v, "gables") : 0, hips: h2g ? Math.max(0, (ctx.input.property.houseType === "DETACHED" ? 2 : 1) - num(v, "gables")) : 0, parts });
  if (beams > 0) {
    const S1 = "Beam preparation";
    const bearingText = bearings(ctx, S1, beamList.flatMap(b => [str(v, `beam${b.n}EndA`), str(v, `beam${b.n}EndB`)]), `${beams} beam${beams > 1 ? "s" : ""}`);
    ctx.material(S1, "cement_bag", beams, `${beams} beams × 1 bag`);
    ctx.material(S1, "sand_bag", beams * 2, `${beams} beams × 2 bags`);
    const ends = beamList.flatMap(b => [str(v, `beam${b.n}EndA`), str(v, `beam${b.n}EndB`)]);
    const wallEnds = ends.filter(e => e !== "STEEL" && e !== "COLUMN").length;
    if (parts) {
      if (wallEnds) ctx.labour(S1, "beam_pocket", wallEnds, `${wallEnds} beam end${wallEnds > 1 ? "s" : ""} into masonry (of ${ends.length})`);
      if (wallEnds) ctx.labour(S1, "beam_bearing_set", wallEnds, `${wallEnds} padstone / plate bearing${wallEnds > 1 ? "s" : ""} bedded level`);
      ctx.labour(S1, "beam_propping", beams, `${beams} beam${beams > 1 ? "s" : ""}: props / needles while the bearings go in`);
    }
    else if (beams <= 3) ctx.labour(S1, "beam_prep_small", 1, `${beams} beam${beams > 1 ? "s" : ""} (1–3 beams: 1 day, 2 people)`);
    else if (beams <= 5) ctx.labour(S1, "beam_prep_large", 1, `${beams} beams (4–5 beams: 2 days, 2 people)`);
    else {
      const blocks = Math.ceil(beams / 5);
      ctx.labour(S1, "beam_prep_large", blocks, `${beams} beams → ${blocks} × (4–5 beam allowance)`);
      ctx.assume(`More than five beams: beam preparation allowed as ${blocks} × the 4–5 beam rate. Confirm on survey.`);
    }
    const S2 = "Steel beams";
    for (const b of beamList)
      ctx.material(S2, b.size.key, qty2(b.length), b.auto ? `house width ${fmt(W)} m + 0.20 m = ${fmt(b.length)} m` : `${fmt(b.length)} m as specified`, `${ctx.rates.materials[b.size.key]?.name ?? b.size.label} – beam ${b.n}`);
    ctx.material(S2, "beam_transport", beams, `${beams} beams × £100`);
    const deliveries = Math.max(1, num(v, "beamDeliveries"));
    ctx.material(S2, "beam_site_entry", deliveries, `${deliveries} deliver${deliveries > 1 ? "ies" : "y"} into site`);
    // Steel fixings: cut to length, holes drilled by the stockist, bolts and cleats, packers, anchors, primer touch-up.
    const steelEnds = ends.filter(e => e === "STEEL").length, plateEnds = ends.filter(e => e === "PLATE" || e === "PADSTONE_PLATE").length;
    const plateBolts = bool(v, "floor") ? beamList.reduce((s, b) => s + Math.ceil(b.length / 0.6 - 1e-9), 0) : 0;
    const holes = plateBolts + steelEnds * 4;
    ctx.material(S2, "steel_cut", beams, `${beams} beam${beams > 1 ? "s" : ""} cut to length`);
    if (holes) ctx.material(S2, "steel_hole", holes, `${plateBolts} holes for the timber plate bolts${steelEnds ? ` + ${steelEnds} steel-to-steel joint${steelEnds > 1 ? "s" : ""} × 4 holes` : ""}`);
    // Steel-to-steel joints (cleat, M16 bolts and the bolting labour) are priced with the bearings in beam preparation.
    if (plateEnds) {
      ctx.material(S2, "resin_stud_m12", Math.ceil(plateEnds * 2 / 5), `${plateEnds} bearing plate${plateEnds > 1 ? "s" : ""} × 2 studs ÷ 5 per pack`);
      ctx.material(S2, "chemical_anchor_300", Math.ceil(plateEnds / 6), `1 cartridge per 6 plates`);
    }
    ctx.material(S2, "steel_packers", Math.ceil(beams / 5), `1 box per 5 beams`);
    ctx.material(S2, "steel_primer", 1, "touch up cut ends & drilled holes");
    if (parts) {
      const heavy = beamList.filter(b => /203x203|254|heavy|152x152h|152x152x44|203x203h/.test(b.size.key)).length;
      ctx.labour(S2, "beam_lift", beams, `${beams} beam${beams > 1 ? "s" : ""} lifted up the scaffold and into the loft`);
      if (heavy) ctx.labour(S2, "beam_lift_heavy", heavy, `${heavy} heavy section${heavy > 1 ? "s" : ""} (over ~40 kg/m): extra hands / lifting gear`);
      ctx.labour(S2, "beam_fix", beams, `${beams} beam${beams > 1 ? "s" : ""} positioned, levelled, packed & fixed`);
    } else {
      const installs = Math.ceil(beams / 5);
      ctx.labour(S2, "beam_install", installs, installs > 1 ? `${beams} beams → ${installs} installation days` : "1 day, 3 people");
    }
    ctx.scope(`Supply and install ${beams} steel beam${beams > 1 ? "s" : ""} (${beamList.map(b => `${b.size.label} × ${fmt(b.length)} m`).join(", ")}) on ${bearingText}, to the structural engineer's design.`);
  }

  // 4. Floor: joists + boarding
  if (bool(v, "floor")) {
    const S = "Floor preparation";
    const t = timberSizes[str(v, "joistSize") as TimberSize];
    const joistMetres = g.floorJoists * L;
    ctx.material(S, t.key, qty2(joistMetres), `(⌈${fmt(W)} m × 4⌉ + 3) = ${g.floorJoists} joists × ${fmt(L)} m length = ${fmt(joistMetres)} m`, `Floor joists – ${t.label}`);
    const hangers = g.floorJoists * 2;
    ctx.material(S, "joist_hanger", hangers, `${g.floorJoists} joists × 2`);
    ctx.material(S, "hanger_nails", Math.ceil(hangers * 10 / 250), `${hangers} hangers × 10 nails ÷ 250 per pack`);
    ctx.material(S, "timber_screws", Math.ceil(g.floorJoists / 10), `1 box per 10 joists`);
    ctx.material(S, "restraint_strap", 2 * Math.ceil(L / 2), `2 walls × ⌈${fmt(L)} m ÷ 2 m centres⌉`);
    const strutRows = Math.max(1, Math.ceil(L / 2.5) - 1);
    ctx.material(S, "strutting", qty2(strutRows * W), `${strutRows} row${strutRows > 1 ? "s" : ""} × ${fmt(W)} m width`);
    if (beams > 0) {
      const bolts = beamList.reduce((s, b) => s + Math.ceil(b.length / 0.6 - 1e-9), 0);
      ctx.material(S, "beam_bolts", bolts, `Σ ⌈beam length ÷ 0.6 m⌉ = ${bolts} bolts to fix timber plates`);
    }
    if (parts) {
      ctx.labour(S, "joist_fit", g.floorJoists, `${g.floorJoists} joists cut, hung & fixed (${fmt(L)} m span)`);
      if (beams > 0) ctx.labour(S, "joist_plate_fix", beamMetres, `timber plates bolted to ${fmt(beamMetres)} m of steel`);
      ctx.labour(S, "strutting_fit", qty2(strutRows * W), `${strutRows} row${strutRows > 1 ? "s" : ""} × ${fmt(W)} m`);
      ctx.labour(S, "restraint_fit", 2 * Math.ceil(L / 2), `straps at 2 m centres, 2 walls`);
      ctx.labour(S, "floor_level_check", qty2(g.floorArea), `${fmt(g.floorArea)} m² floor levelled, packed & checked`);
    } else ctx.labour(S, "floor_joists", 1, "4 days, 3 people");
    if (oA > 0) {
      const oj = Math.ceil(oW * 4 - 1e-9) + 3;
      ctx.material(S, t.key, qty2(oj * oL), `outrigger: (⌈${fmt(oW)} m × 4⌉ + 3) = ${oj} joists × ${fmt(oL)} m`, `Floor joists over outrigger – ${t.label}`);
      ctx.material(S, "joist_hanger", oj * 2, `${oj} joists × 2`, "Joist hangers – outrigger floor");
      ctx.labour(S, "floor_joists_new", oA, `outrigger floor ${fmt(oA)} m²`);
    }

    const plywood = str(v, "boarding") === "PLYWOOD";
    const sheetArea = plywood ? 2.4 * 1.2 : 1.2 * 0.6;
    const boardArea = qty2(g.floorArea + oA);
    const sheets = Math.ceil(boardArea / sheetArea - 1e-9) + 2;
    ctx.material(S, plywood ? "plywood_18" : "floorboard_18", sheets,
      `⌈(${fmt(W)} × ${fmt(L)}${oA ? ` + outrigger ${fmt(oA)}` : ""} = ${fmt(boardArea)} m²) ÷ ${fmt(sheetArea)} m² per sheet⌉ + 2 spare = ${sheets} sheets`);
    ctx.material(S, "flooring_screws", Math.ceil(sheets * (plywood ? 30 : 12) / 200), `${sheets} sheets × ${plywood ? 30 : 12} screws ÷ 200`);
    ctx.material(S, "flooring_adhesive", Math.ceil(sheets / (plywood ? 4 : 10)), `1 tube per ${plywood ? 4 : 10} sheets`);
    if (parts) ctx.labour(S, "floor_board_fit", boardArea, `${fmt(boardArea)} m² glued & screwed`);
    else ctx.labour(S, "floor_boarding", 1, "800 per 2 people");
    ctx.scope(`Install new loft floor: ${g.floorJoists} no. ${t.label} joists in hangers with strutting and restraint straps, boarded with 18 mm ${plywood ? "plywood" : "T&G flooring boards"} (${fmt(g.floorArea)} m²).`);
  }

  // 5. Roof structure: front roof, flat roof, partitions
  const hasFlat = g.flatRoofLength > 0.3;
  if (!velux && bool(v, "roofStructure")) {
    const S = "Roof structure";
    if (parts) {
      const front = qty2(W * g.rafterLength), flat = hasFlat ? qty2(g.flatRoofArea) : 0;
      const walls = qty2((hasFlat ? 2 * Math.max(0, g.flatRoofLength) * H : 0) + DW * H);
      ctx.labour(S, "rafter_frame", front, `front slope ${fmt(W)} × ${fmt(g.rafterLength)} m`);
      if (flat) ctx.labour(S, "flat_roof_frame", flat, `flat roof ${fmt(DW)} × ${fmt(g.flatRoofLength)} m: joists, firrings & deck`);
      ctx.labour(S, "dormer_wall_frame", walls, `${hasFlat ? `2 cheeks × ${fmt(g.flatRoofLength)} × ${fmt(H)} + ` : ""}back wall ${fmt(DW)} × ${fmt(H)} m`);
    } else {
      const days = roofDays[p.houseType];
      ctx.labour(S, "roof_structure_day", days, `${houseTypeLabels[p.houseType]}: ${days} days, 3 people (includes side and back partitions)`);
    }

    const rafters = g.floorJoists + frontWindows;
    const rt = timberSizes[str(v, "rafterSize") as TimberSize];
    ctx.material(S, rt.key, qty2(rafters * g.rafterLength),
      `(${g.floorJoists} floor joists + ${frontWindows} windows) = ${rafters} rafters × (${fmt(H)} m ÷ sin 45° = ${fmt(g.rafterLength)} m)`, `Front roof rafters – ${rt.label}`);
    ctx.material(S, "framing_anchor", rafters * 2, `${rafters} rafters × 2`);

    let addCovering = () => {};
    if (!hasFlat) {
      ctx.warn(`House length ${fmt(L)} m is too short for a flat roof behind a ${fmt(g.frontProjection)} m front slope. Check dimensions.`);
    } else {
      const flatJoists = g.floorJoists + 3 + flatWindows;
      const ft = timberSizes[str(v, "flatJoistSize") as TimberSize];
      const lenText = `(${fmt(L)} m − √(${fmt(g.rafterLength)}² − ${fmt(H)}²) = ${fmt(g.flatRoofLength)} m)`;
      ctx.material(S, ft.key, qty2(flatJoists * g.flatRoofLength),
        `(${g.floorJoists} floor joists + 3 + ${flatWindows} flat windows) = ${flatJoists} joists × ${lenText}`, `Flat roof joists – ${ft.label}`);
      ctx.material(S, "firring", qty2(flatJoists * g.flatRoofLength), `${flatJoists} firrings × ${fmt(g.flatRoofLength)} m`);
      ctx.material(S, "joist_hanger", flatJoists * 2, `${flatJoists} flat roof joists × 2`, "Joist hangers – flat roof");
      ctx.material(S, "nails_box", Math.ceil((rafters + flatJoists) / 15), `1 box per 15 rafters / joists`);
      const sheets = Math.ceil(g.flatRoofArea / 2.8 - 1e-9);
      const sheetText = `⌈(${fmt(g.flatRoofLength)} m × ${fmt(DW)} m = ${fmt(g.flatRoofArea)} m²) ÷ 2.8⌉ = ${sheets}`;
      ctx.material(S, "osb_12", sheets, sheetText);
      ctx.material(S, "pir_150", sheets, sheetText);
      ctx.material(S, "osb_18", sheets, sheetText);
      ctx.material(S, "vcl", Math.ceil(g.flatRoofArea), `${fmt(g.flatRoofArea)} m² roof area`);
      ctx.material(S, "foil_tape", Math.ceil(g.flatRoofArea / 10), `1 roll per 10 m²`);
      const finish = str(v, "roofFinish");
      addCovering = () => {
        const S2 = "Flat roof covering";
        const coverArea = Math.ceil(g.flatRoofArea * 1.1);
        ctx.material(S2, FINISH_KEYS[finish] ?? "grp_system", coverArea, `${fmt(g.flatRoofArea)} m² + 10% laps and upstands`);
        ctx.material(S2, "roof_trims", qty2(DW + 2 * g.flatRoofLength), `${fmt(DW)} m + 2 × ${fmt(g.flatRoofLength)} m edges`);
        ctx.labour(S2, "flat_roof_covering", coverArea, `${coverArea} m²`);
        ctx.scope(`Lay the ${FINISH_WORDS[finish] ?? "GRP fibreglass"} flat roof covering with edge trims and drip details, dressed into the abutments (${fmt(g.flatRoofArea)} m²).`, S2);
      };
      ctx.scope(`Construct new flat roof: ${flatJoists} no. ${ft.label} joists with firrings, 12 mm OSB, 150 mm PIR insulation and 18 mm OSB deck (${fmt(g.flatRoofArea)} m²).`, S);
    }
    ctx.scope(`Re-form front roof slope: ${rafters} no. ${rt.label} rafters at 45°${frontWindows ? `, trimmed for ${frontWindows} roof window${frontWindows > 1 ? "s" : ""}` : ""}.`, S);

    const c = num(v, "studCentres");
    const sideLen = Math.max(0, g.flatRoofLength);
    const sideSize = str(v, "sidePartitionSize") as PartitionSize, backSize = str(v, "backPartitionSize") as PartitionSize;
    if (sideLen > 0) {
      const sideStuds = Math.ceil(sideLen / c - 1e-9) + 1;
      const st = timberSizes[partitionSizes[sideSize]];
      ctx.material(S, st.key, qty2(2 * (sideStuds * H + 3 * sideLen)), `2 sides × (${sideStuds} studs × ${fmt(H)} m + 3 × ${fmt(sideLen)} m plates/noggins)`, `Side partitions ×2 – ${sideSize}`);
    }
    const backStuds = Math.ceil(W / c - 1e-9) + 1;
    const bt = timberSizes[partitionSizes[backSize]];
    ctx.material(S, bt.key, qty2(backStuds * H + 3 * W), `${backStuds} studs × ${fmt(H)} m + 3 × ${fmt(W)} m plates/noggins`, `Back partition – ${backSize}`);
    addCovering();

    // L-shape: flat roof and walls over the outrigger
    if (oA > 0) {
      const ft = timberSizes[str(v, "flatJoistSize") as TimberSize];
      const oj = Math.ceil(oW / 0.4 - 1e-9) + 1;
      if (parts) {
        ctx.labour(S, "flat_roof_frame", oA, `outrigger flat roof ${fmt(oW)} × ${fmt(oL)} m`);
        ctx.labour(S, "dormer_wall_frame", qty2((2 * oL + oW) * H), `outrigger walls (2 × ${fmt(oL)} + ${fmt(oW)}) × ${fmt(H)} m`);
      } else ctx.labour(S, "roof_structure_day", 2, "outrigger dormer: 2 extra days, 3 people");
      ctx.material(S, ft.key, qty2(oj * (oL + 0.2)), `${oj} joists (⌈${fmt(oW)} ÷ 0.4⌉ + 1) × (${fmt(oL)} + 0.2) m`, `Outrigger flat roof joists – ${ft.label}`);
      ctx.material(S, "firring", qty2(oj * (oL + 0.2)), `${oj} firrings`, "Firrings – outrigger roof");
      const os = Math.ceil(oA / 2.8 - 1e-9);
      for (const k of ["osb_12", "pir_150", "osb_18"]) ctx.material(S, k, os, `⌈outrigger ${fmt(oA)} m² ÷ 2.8⌉ = ${os}`);
      const oStuds = Math.ceil(oL / c - 1e-9) + 1, wStuds = Math.ceil(oW / c - 1e-9) + 1;
      const st = timberSizes[partitionSizes[sideSize]];
      ctx.material(S, st.key, qty2(2 * (oStuds * H + 3 * oL) + wStuds * H + 3 * oW), `outrigger walls: 2 × (${oStuds} studs × ${fmt(H)} + 3 × ${fmt(oL)}) + ${wStuds} studs × ${fmt(H)} + 3 × ${fmt(oW)}`, `Outrigger dormer walls – ${sideSize}`);
      const S2 = "Flat roof covering";
      const area = Math.ceil(oA * 1.1);
      ctx.material(S2, FINISH_KEYS[str(v, "roofFinish")] ?? "grp_system", area, `outrigger ${fmt(oA)} m² + 10%`);
      ctx.material(S2, "roof_trims", qty2(oW + 2 * oL), "outrigger edges");
      ctx.labour(S2, "flat_roof_covering", area, `outrigger ${area} m²`);
      ctx.scope(`Build the outrigger dormer (${fmt(oW)} × ${fmt(oL)} m): floor, framed walls and insulated flat roof, joined to the main dormer in an L-shape.`);
    }

    // Mansard: 72° rear slope instead of a vertical dormer face, party walls raised
    if (mansard) {
      const slopeArea = qty2(W * H / Math.sin(72 * Math.PI / 180));
      ctx.labour(S, "mansard_frame", slopeArea, `rear slope ${fmt(W)} × ${fmt(H)} ÷ sin 72° = ${fmt(slopeArea)} m²`);
      ctx.material(S, "timber_47x150", qty2((Math.ceil(W / 0.4) + 1) * (H / Math.sin(72 * Math.PI / 180))), `${Math.ceil(W / 0.4) + 1} mansard rafters`, "Mansard rafters – C24 47 × 150");
      if (bool(v, "partyWallRaise")) {
        const raise = qty2(2 * Math.max(0, g.flatRoofLength) * num(v, "parapetHeight"));
        ctx.material(S, "dense_block", Math.ceil(raise * 10 * 1.05), `2 party walls × ${fmt(g.flatRoofLength)} m × ${fmt(num(v, "parapetHeight"))} m = ${fmt(raise)} m² × 10 + 5%`, "Blocks – party wall raise");
        ctx.material(S, "mortar_cement", Math.ceil(raise * 0.12), `${fmt(raise)} m²`);
        ctx.labour(S, "party_wall_raise", raise, `${fmt(raise)} m²`);
      }
      if (parts) ctx.labour(S, "mansard_slope_frame", qty2(W * H / Math.sin(72 * Math.PI / 180)), `72° rear slope ${fmt(W)} × ${fmt(H / Math.sin(72 * Math.PI / 180))} m`);
      else ctx.labour(S, "roof_structure_day", 2, "mansard: 2 extra days, 3 people");
      ctx.scope(`Rear mansard: 72° rear slope framed and clad${bool(v, "partyWallRaise") ? ", party walls raised" : ""}, flat roof over.`);
    }

    // Hip to gable: remove each hip, build a gable wall and extend the ridge and roof slopes
    if (h2g) {
      const n = num(v, "gables");
      const gable = qty2(L * H / 2);
      const finish = str(v, "gableFinish"), brick = finish === "BRICK", tileHung = finish === "TIMBER_TILE", timberGable = finish === "TIMBER_RENDER" || tileHung;
      const total = qty2(n * gable);
      // Priced by parts, the hip comes off in the roof strip-out, so here only the gable framing and ridge remain.
      const hipInStrip = bool(v, "demolition") && parts;
      ctx.labour(S, hipInStrip ? "gable_frame" : "hip_to_gable", n, `${n} gable${n > 1 ? "s" : ""}`);
      if (timberGable) {
        ctx.material(S, "timber_gable_kit", total, `${n} × (${fmt(L)} × ${fmt(H)} ÷ 2 = ${fmt(gable)} m²)`);
        ctx.labour(S, "timber_gable_build", total, `${fmt(total)} m² timber gable`);
        if (tileHung) {
          ctx.material(S, "clad_tile_hanging", total, `${fmt(total)} m² gable`, "Tile hanging to the gable – tiles to match, battens, membrane");
          ctx.material(S, "slate_nails", total, `${fmt(total)} m² gable`, "Tile nails – tile-hung gable");
          leadwork(ctx, S, { label: "tile-hung gable verges", cover: qty2(n * 2 * g.rafterLength) });
          ctx.labour(S, "tile_hanging", total, `${fmt(total)} m² tile-hung gable`);
        } else { ctx.material(S, "render_krend", total, `${fmt(total)} m²`); ctx.labour(S, "render_apply", total, `${fmt(total)} m²`); }
        ctx.material(S, "restraint_strap", Math.ceil(n * L / 1.2) + 2, `straps @ 1.2 m along ${n} gable${n > 1 ? "s" : ""}`);
      }
      if (timberGable) { /* timber frame above */ }
      else if (brick) { ctx.material(S, str(v, "dormerBrick") || "facing_brick", Math.ceil(total * 60 * 1.05), `${n} × (${fmt(L)} × ${fmt(H)} ÷ 2 = ${fmt(gable)} m²) × 60 + 5%`, "Facing bricks – gable (to match)"); ctx.labour(S, "facing_brickwork", total, "gable outer leaf"); }
      else { ctx.material(S, "dense_block", Math.ceil(total * 10 * 1.05), `${fmt(total)} m² × 10 + 5%`, "Blocks – gable outer leaf"); ctx.labour(S, "blockwork", total, "gable outer leaf"); renderNewWall(ctx, S, total, str(v, "renderSystem"), "gable"); }
      if (!timberGable) {
        ctx.material(S, "thermal_block", Math.ceil(total * 10 * 1.05), `${fmt(total)} m² × 10 + 5%`, "Thermal blocks – gable inner leaf");
        ctx.labour(S, "blockwork", total, "gable inner leaf");
        ctx.material(S, "wall_ties", Math.ceil(total * 2.5), `${fmt(total)} m² × 2.5`);
        ctx.material(S, "mortar_cement", Math.ceil(total * 0.04 * 12), `${fmt(total)} m² cavity wall`);
        ctx.material(S, "mortar_sand", Math.ceil(total * 0.04 * 1.6 * 10) / 10, `${fmt(total)} m² cavity wall`);
      }
      const newRafters = n * 2 * Math.ceil((L / 2) / 0.4);
      ctx.material(S, rt.key, qty2(newRafters * g.rafterLength), `${n} × 2 slopes × ⌈${fmt(L / 2)} m ÷ 0.4⌉ = ${newRafters} rafters × ${fmt(g.rafterLength)} m`, `Rafters – extended slopes`);
      ctx.material(S, "timber_47x225", qty2(n * L / 2), `ridge extension ${n} × ${fmt(L / 2)} m`, "Ridge board extension");
      const infill = qty2(n * (L / 2) * g.rafterLength);
      ctx.material(S, "breather_membrane", Math.ceil(infill * 1.1), `extended slopes ${fmt(infill)} m² + 10%`);
      ctx.material(S, "batten_25x50", Math.ceil(infill * covering(str(v, "roofCovering")).battenM), `${fmt(infill)} m² × ${covering(str(v, "roofCovering")).battenM} m/m²`);
      const cv = covering(str(v, "roofCovering"));
      ctx.material(S, cv.tile, Math.ceil(infill * cv.perM2 * 1.05), `${fmt(infill)} m² × ${cv.perM2} + 5% (match existing)`, "Roof tiles – extended slopes");
      ctx.material(S, "ridge_tile", Math.ceil(n * (L / 2) / 0.45), `${fmt(n * L / 2)} m ridge`);
      ctx.material(S, "dry_ridge", qty2(n * 2 * g.rafterLength), `${n} gable × 2 verges`, "Dry verge – gable");
      ctx.labour(S, cv.task, infill, `extended slopes ${fmt(infill)} m²`);
      ctx.scope(`Hip to gable: remove ${n} hip${n > 1 ? "s" : ""}, build ${n} ${timberGable ? "timber-framed, insulated" : "cavity"} gable wall${n > 1 ? "s" : ""} (${fmt(total)} m², ${brick ? "facing brick" : tileHung ? "tile hung to match" : "rendered"}), extend the ridge and re-tile the new slopes (${fmt(infill)} m²).`);
    }
    ctx.assume(`Partitions framed with studs at ${Math.round(c * 1000)} mm centres, top and bottom plates and one noggin row. ${parts ? "Dormer walls are priced per m² of framing." : "Partition labour is included in the roof structure days."}`);
    ctx.scope(`Frame dormer side walls (×2, ${sideSize}) and back wall (${backSize}) ready for windows, insulation and boarding.`, "Roof structure");
  }

  // 6. Roof-light conversion: windows in both slopes, no dormer
  if (velux) {
    const S = "Roof windows";
    const all = frontWindows + rearRoofWindows;
    if (all) {
      const rt = timberSizes[str(v, "rafterSize") as TimberSize] ?? timberSizes["47x150"];
      roofWindows(ctx, S, v, all, `${frontWindows} front + ${rearRoofWindows} rear roof windows`);
      ctx.material(S, rt.key, qty2(all * 2 * 2.4), `${all} windows × 2 trimmers × 2.4 m`, `Trimmers for roof windows – ${rt.label}`);
      ctx.labour(S, "roof_window_trim", all, `${all} windows`);
      ctx.labour(S, "roof_window_fit", all, `${all} roof windows`);
      ctx.scope(`Trim the rafters and fit ${all} roof window${all > 1 ? "s" : ""} with flashing kits (${frontWindows} front, ${rearRoofWindows} rear).`);
    }
  }

  // 6. Dormer envelope: windows, cladding, rainwater goods
  if (!velux) {
    const S = "Dormer & windows";
    if (frontWindows + flatWindows > 0) {
      roofWindows(ctx, S, v, frontWindows + flatWindows, `${frontWindows} front + ${flatWindows} flat roof windows`);
      ctx.labour(S, "roof_window_fit", frontWindows + flatWindows, `${frontWindows + flatWindows} roof windows`);
    }
    const wt = str(v, "windowType"), windowKey = WINDOW_KEYS[wt] ?? "window_upvc";
    fitWindows(ctx, S, rearWindows + oWin, windowKey, `dormer windows${oWin ? ` (incl. ${oWin} outrigger)` : ""}`);
    if (bool(v, "juliet")) {
      // The French doors and the glass balustrade in front of them, fitted together.
      const jw = qty2(num(v, "julietWidth") || 1.5), dk = JULIET_DOORS[wt] ?? "french_upvc";
      ctx.material(S, dk, jw, `${fmt(jw)} m wide`, `${ctx.rates.materials[dk]?.name ?? "French doors"} – Juliet doors`);
      ctx.material(S, "juliet_balcony", 1, "1 balcony");
      ctx.labour(S, "juliet_door_fit", 1, `French doors ${fmt(jw)} m + Juliet balustrade`);
    }
    // Cheeks on a party wall are masonry; only exposed cheeks are clad.
    const exposedCheeks = setIn > 0 ? 2 : p.houseType === "TERRACED" ? 0 : p.houseType === "SEMI_OR_END" ? 1 : 2;
    const rearFace = mansard ? W * H / Math.sin(72 * Math.PI / 180) : DW * H;
    const outrigger = oA > 0 ? Math.max(0, (oL + oW) * H - oWin * 1.44) : 0;
    const clad = qty2(Math.max(0, rearFace - rearWindows * 1.44 - (bool(v, "juliet") ? qty2((num(v, "julietWidth") || 1.5) * 2.1) : 0)) + exposedCheeks * Math.max(0, g.flatRoofLength) * H + outrigger);
    const cladding = str(v, "cladding");
    let cladText = "";
    if (clad > 0) cladText = cladNewWall(ctx, S, clad, cladding, "dormer", { renderSystem: str(v, "renderSystem"), brick: str(v, "dormerBrick"),
      formula: `rear face ${fmt(mansard ? W : DW)} × ${fmt(H)}${mansard ? " ÷ sin 72°" : ""} − windows${oA ? ` + outrigger (${fmt(oL)} + ${fmt(oW)}) × ${fmt(H)}` : ""}${exposedCheeks ? ` + ${exposedCheeks} exposed cheek${exposedCheeks > 1 ? "s" : ""} × ${fmt(g.flatRoofLength)} × ${fmt(H)}` : ""} = ${fmt(clad)} m²` });
    if (bool(v, "fascia")) {
      fasciaSoffit(ctx, S, { length: qty2(W + oW + oL), fascia: str(v, "fasciaWidth"), soffit: str(v, "soffitWidth"), colour: str(v, "rooflineColour"), corners: 2, label: "dormer" });
      rainwater(ctx, S, { length: qty2(W + oW + oL), downpipes: num(v, "downpipes"), height: num(v, "downpipeHeight"), angles90: num(v, "angles90"), angles135: num(v, "angles135"),
        stopEnds: num(v, "stopEnds"), profile: str(v, "gutterProfile"), pipe: str(v, "pipe") as "ROUND" | "SQUARE", label: "dormer" });
    }
    // Leadwork round the dormer (always, whatever the fascia): where the main roof meets the dormer roof (apron across
    // the width), the side abutments along each cheek (cover flashings), and – in a tile / slate hung face – a head
    // flashing over and an apron under every dormer window.
    const hung = cladding === "TILE" || cladding === "SLATE", dormerWindows = rearWindows + oWin;
    // Plain tiles and slates: where an exposed cheek runs down the main roof it needs soakers under every course and a
    // stepped flashing (√(depth² + height²) a cheek); interlocking tiles keep the cover flashing.
    const soak = covering(str(v, "roofCovering")).soakers ? exposedCheeks : 0, cheekRun = qty2(Math.sqrt(Math.max(0, g.flatRoofLength) ** 2 + H ** 2));
    leadwork(ctx, S, { label: "dormer", apron: qty2(DW), cover: qty2((2 - soak) * Math.max(0, g.flatRoofLength)) });
    if (soak) leadwork(ctx, S, { label: "dormer cheeks", steps: qty2(soak * cheekRun), soakers: true });
    if (hung && dormerWindows) leadwork(ctx, S, { label: "dormer windows", heads: qty2(dormerWindows * 1.4), apron: qty2(dormerWindows * 1.4) });
    if (setIn > 0 && sideStrip > 0) {
      // The roof kept either side of a set-in dormer: cut back to the new cheeks, re-battened and re-laid to the soakers.
      const cv = covering(str(v, "roofCovering"));
      ctx.labour(S, "roof_cut_retile", sideStrip, `2 strips × ${fmt(setIn)} m × ${fmt(Math.max(0, g.flatRoofLength))} m along the slope ÷ sin 45° = ${fmt(sideStrip)} m²`);
      ctx.material(S, cv.tile, Math.ceil(sideStrip * cv.perM2 * 0.3), `${fmt(sideStrip)} m² × ${cv.perM2} × 30% new`, "Replacement tiles / slates beside the dormer (rest re-used)");
      ctx.material(S, "batten_25x50", qty2(sideStrip * cv.battenM), `${fmt(sideStrip)} m² × ${cv.battenM} m`);
      ctx.material(S, "breather_membrane", qty2(sideStrip * 1.1), `${fmt(sideStrip)} m² + 10%`);
      ctx.scope(`The dormer is set in ${fmt(setIn)} m from each side wall: the existing roof either side is kept, cut back to the new cheeks and re-laid (${fmt(sideStrip)} m²), re-using sound ${cv.tile.includes("slate") ? "slates" : "tiles"}.`, S);
    }
    ctx.scope(`Leadwork round the dormer in Code 4 lead, dressed and clipped: an apron where the main roof meets the dormer (${fmt(DW)} m) and ${soak ? `soakers under every course with stepped flashings down ${soak === 1 ? "the exposed cheek" : "both cheeks"} (${fmt(soak * cheekRun)} m)${soak < 2 ? ` and a cover flashing along the other cheek (${fmt(Math.max(0, g.flatRoofLength))} m)` : ""}` : `cover flashings along the dormer cheeks (${fmt(2 * Math.max(0, g.flatRoofLength))} m)`}${hung && dormerWindows ? `, with a lead head flashing and apron over and under each of the ${dormerWindows} dormer window${dormerWindows === 1 ? "" : "s"} in the tile-hung face` : ""}.`, S);
    ctx.scope(windowsScope(ctx, frontWindows + flatWindows, rearWindows, windowKey, WINDOW_WORDS[wt] ?? "uPVC", bool(v, "juliet"), num(v, "julietWidth") || 1.5, JULIET_DOORS[wt] ?? "french_upvc"), S);
    ctx.scope(`Clad the dormer in ${cladText || "hanging tiles"}${bool(v, "fascia") ? "; new fascia, soffit and guttering" : ""}.`, S);
  }

  ctx.assume(`Loft geometry: width ${fmt(W)} m (party wall to party wall), length ${fmt(L)} m (front to back), loft height ${fmt(H)} m, front slope at 45°.`);
  ctx.assume("Beam sizes and positions to be confirmed by the structural engineer's calculations.");
  if (bool(v, "lowerCeiling")) lowerFirstFloorCeilings(ctx, v, W, L);
  if (!bool(v, "fitOut")) { ctx.assume("Loft priced as shell only: no stairs, insulation to walls/slope, plastering, services or decoration."); return; }

  // 7. Fit-out
  const bedrooms = num(v, "bedrooms");
  const flatLen = Math.max(0, g.flatRoofLength);
  const slope = qty2((velux ? 2 * W * g.rafterLength : W * g.rafterLength) + sideStrip);
  const dormerWalls = qty2(velux ? 2 * W * 1.0 : (2 * flatLen + DW) * H + (oA > 0 ? (2 * oL + oW) * H : 0));
  const partyWalls = qty2(velux ? 2 * (L * H / 2) : 2 * (flatLen * H + 0.5 * g.frontProjection * H));
  const ceiling = qty2(velux ? W * Math.max(0, L - 2 * g.frontProjection) : g.flatRoofArea + oA);
  const floorTotal = qty2(g.floorArea + oA);
  const openings = (rearWindows + oWin) * 1.44 + (frontWindows + flatWindows + rearRoofWindows) * 1.1;
  if (velux) ctx.assume("Roof-light conversion: knee walls 1.0 m high, flat ceiling at collar level; head height must be at least 2.2 m over the stair and most of the floor.");

  const byRooms = str(v, "fitOutBy") === "ROOMS";
  const loftRooms = ctx.input.rooms.filter(r => r.floor === "LOFT");
  if (byRooms && !loftRooms.length) ctx.warn("Loft fit-out is room by room but no loft rooms are added yet – add them in Rooms (floor: Loft).");
  if (!bool(v, "staircase") && bool(v, "hatch")) {
    ctx.material("Staircase", "loft_ladder", 1, "1 hatch & ladder");
    ctx.labour("Staircase", "loft_hatch_fit", 1, "1 hatch");
    ctx.scope("Form a loft hatch opening with trimmers and fit an insulated hatch with folding ladder.");
    ctx.assume("A loft ladder is only suitable for storage; habitable loft rooms need a fixed staircase under the Building Regulations.");
  }
  if (bool(v, "staircase")) {
    const S = "Staircase";
    const saver = str(v, "stairType") === "SPACE_SAVER";
    ctx.material(S, saver ? "staircase_spacesaver" : "staircase", 1, saver ? "1 space-saver staircase" : "1 staircase incl. balustrade");
    if (saver) ctx.assume("A space-saver staircase is only allowed where there is no room for a normal stair and serves one habitable room plus a bathroom.");
    const trim = timberSizes[str(v, "joistSize") as TimberSize] ?? timberSizes["47x175"];
    ctx.material(S, trim.key, 10, "stairwell trimmers 4 × 2.5 m", `Stairwell trimmers – ${trim.label}`);
    ctx.labour(S, "staircase_fit", 1, "1 staircase");
    ctx.scope("Form stairwell opening with trimmers and install new staircase with balustrade from the first floor landing.");
  }

  const S1 = "Insulation & first fix";
  const slopeText = (velux ? `2 slopes × ${fmt(W)} × ${fmt(g.rafterLength)}` : `front slope ${fmt(W)} × ${fmt(g.rafterLength)}`) + (sideStrip ? ` + roof kept beside the dormer ${fmt(sideStrip)} m²` : "");
  ctx.material(S1, "pir_100", Math.ceil(slope / 2.88 - 1e-9), `${slopeText} = ${fmt(slope)} m² ÷ 2.88`, `PIR 100 mm between rafters – ${velux ? "both slopes" : "front slope"}`);
  ctx.material(S1, "pir_50", Math.ceil(slope / 2.88 - 1e-9), `${fmt(slope)} m² ÷ 2.88`, `PIR 50 mm under rafters – ${velux ? "both slopes" : "front slope"}`);
  ctx.material(S1, "pir_100", Math.ceil(dormerWalls / 2.88 - 1e-9), `${velux ? "knee walls" : "dormer walls"} ${fmt(dormerWalls)} m² ÷ 2.88`, `PIR 100 mm – ${velux ? "knee walls" : "dormer walls"}`);
  ctx.material(S1, "acoustic_wool", Math.ceil(floorTotal), `floor ${fmt(floorTotal)} m²`, "Acoustic mineral wool between floor joists");
  // Insulation sundries: taped joints, foam to gaps, long fixings for the under-rafter board, VCL behind the board.
  const insulated = qty2(slope + dormerWalls);
  ctx.material(S1, "vcl", Math.ceil(insulated * 1.1), `slope & walls ${fmt(insulated)} m² + 10%`);
  ctx.material(S1, "foil_tape", Math.ceil(insulated / 20), `${fmt(insulated)} m² ÷ 20 m² a roll`);
  ctx.material(S1, "expanding_foam", Math.ceil(insulated / 15), `${fmt(insulated)} m² ÷ 15 m² a can`);
  ctx.material(S1, "insulation_fixings", Math.ceil(insulated / 25), `${fmt(insulated)} m² ÷ 25 m² a box`);
  ctx.material(S1, "fire_foam", 2, "fire-stop gaps at the party wall & stair");
  ctx.material(S1, "intumescent_sealant", 2, "service penetrations");
  ctx.labour(S1, "fire_stopping", 4, "cables & pipes through fire-rated floor & walls");
  ctx.labour(S1, "insulation_fit", slope + dormerWalls + floorTotal, `slope ${fmt(slope)} + walls ${fmt(dormerWalls)} + floor ${fmt(floorTotal)} m²`);
  const partitionFaces = studWall(ctx, S1, num(v, "internalWalls"), H, "landing / en-suite walls");

  const spots = byRooms ? 0 : num(v, "loftSpotlights");
  const basic = str(v, "electricSpec") === "BASIC", ens = bool(v, "ensuite");
  const elec: ElecSpec = basic ? {
    downlights: bedrooms * spots + 2 + (ens ? 2 : 0), switches: bedrooms + 1 + (ens ? 1 : 0), sockets: bedrooms * 3 + num(v, "extraSockets"),
    data: 0, tv: 0, fanIsolators: ens ? 1 : 0, shaver: 0, spurs: 0,
  } : {
    downlights: bedrooms * spots + 3 + (bool(v, "ensuite") ? 3 : 0),
    switches: bedrooms + 2 + (bool(v, "ensuite") ? 1 : 0),
    sockets: bedrooms * 4 + 1 + num(v, "extraSockets"),
    data: bedrooms, tv: bedrooms,
    fanIsolators: bool(v, "ensuite") ? 1 : 0, shaver: bool(v, "ensuite") ? 1 : 0, spurs: bool(v, "ensuite") ? 1 : 0,
  };
  // Room by room: each loft room carries its own electrics; the landing is priced here.
  const landing: ElecSpec = { downlights: 3, switches: 2, sockets: 1 };
  if (byRooms) electricsItems(ctx, S1, landing, { label: "loft landing" });
  else electricsItems(ctx, S1, elec, { label: `loft – ${bedrooms} bedroom${bedrooms > 1 ? "s" : ""}, landing${bool(v, "ensuite") ? ", en-suite" : ""}` });
  const alarms = num(v, "smokeAlarms");
  if (alarms) { ctx.material(S1, "smoke_alarm", alarms, `${alarms} alarms`); ctx.labour(S1, "smoke_alarms_fit", 1, "Interlinked on all floors"); }
  // Approved Document B: a new storey needs a protected escape route down to the front door.
  if (bool(v, "kitchenOpen")) {
    ctx.material(S1, "heat_alarm", 1, "kitchen open to the hall: heat alarm interlinked with the smoke alarms");
    ctx.warn("The kitchen opens onto the hall: a loft conversion needs the escape route separated (a fire door or partition to the kitchen, or a sprinkler / fire engineered solution agreed with Building Control) – price it as an extra.");
  }
  if (bool(v, "fitOut") && loftDoors(v, str(v, "fitOutBy") === "ROOMS", ctx.input.rooms.filter(r => r.floor === "LOFT")).fireDoors === 0) ctx.warn("No fire doors: a new storey needs a protected stair – the doors to the rooms off the stairs on every floor should be fire doors (FD20 / FD30) or upgraded.");
  ctx.labour(S1, "heating_extend", 1, "Extend heating to loft");
  if (!byRooms) radiators(ctx, S1, num(v, "radiators"));
  if (beams > 0) ctx.material(S1, "intumescent", beamMetres, `${beams} beams, ${fmt(beamMetres)} m total`, "Fire protection to steel beams");

  const S2 = "Plastering";
  boardAndSkim(ctx, S2, ceiling + slope, "ceiling & slope", { board: "standard" });
  boardAndSkim(ctx, S2, Math.max(0, dormerWalls - openings) + partitionFaces, "dormer & stud walls");
  boardAndSkim(ctx, S2, partyWalls, "party walls", { fixing: "dab" });
  const allWindows = rearWindows + oWin + frontWindows + flatWindows + rearRoofWindows;
  ctx.material(S2, "angle_bead", Math.ceil((allWindows * 4.8 + 4 * H + 2 * W) / 3), `${allWindows} window reveals × 4.8 m + corners & stairwell ÷ 3 m`);
  ctx.material(S2, "stop_bead", Math.ceil(2 * L / 3), `party-wall / board junctions 2 × ${fmt(L)} m ÷ 3 m`);
  ctx.material(S2, "pva_bond", 1, "seal & bond");
  ctx.assume("Loft walls lined with 12.5 mm plasterboard and skimmed; party walls dot & dab. Fire-rated board where Building Control requires it.");

  if (!byRooms && bool(v, "ensuite")) {
    buildBathroom(ctx, s => `En-suite ${s.toLowerCase()}`, {
      length: 2.0, width: 1.6, height: Math.min(H, 2.3), layout: "SHOWER", supplyRun: 6, wasteRun: 3, grade: str(v, "ensuiteGrade") as "STANDARD" | "MID" | "PREMIUM",
      wallTiling: "FULL", floorTiling: true, ufh: false, towelRail: true, extractor: true, downlights: 2, strip: false, ceiling: false, decorate: true, newDoor: false, noDoorPaint: true,
    }, "En-suite");
    ctx.material("En-suite first fix", "soil_110", 2, "2 × 3 m branch to the stack", "110 mm soil pipe – en-suite branch");
    ctx.material("En-suite first fix", "soil_coupler", 2, "boss & coupler");
    ctx.labour("En-suite first fix", "soil_stack_extend", 1, "connect en-suite to the soil stack");
  }

  const S3 = "Second fix";
  const doorsByClient = str(v, "doorSupply") !== "US";
  const { fireDoors, bathDoors } = loftDoors(v, byRooms, loftRooms);
  const profile = ({ PINE_OG: "Pine OG", TORUS: "Torus", OVOLO: "Ovolo" } as Record<string, string>)[str(v, "skirtingStyle")] ?? "Torus";
  // Doors are never painted by us (they come finished, or decoration is by others).
  newDoors(ctx, S3, fireDoors, "door_fire", { label: "protected stair", doorByClient: doorsByClient });
  newDoors(ctx, S3, bathDoors, "door_standard", { label: "bathroom", doorByClient: doorsByClient });
  ctx.assume(`Skirting and architraves: your choice of Pine OG, Torus or Ovolo profile (${profile} shown) at no extra cost; any other profile or material is a variation.`);
  if (fireDoors + bathDoors > 0 && doorsByClient) ctx.assume("The doors are supplied by you (fire doors where they open onto the stairs); we fit the linings, hang the doors with closers where needed and fit the architraves.");
  const allDoors = fireDoors + bathDoors;
  const doorWords = allDoors > 0 ? `hang the ${allDoors === 1 ? "door" : `${allDoors} doors`}${fireDoors > 0 ? ` (fire doors with closers onto the stairs${bathDoors > 0 ? `, a standard door to the ${bathDoors === 1 ? "bathroom" : "bathrooms"}` : ""})` : ""}${doorsByClient ? ", supplied by you," : ""} with new linings and ${profile} architraves` : "";
  const floorArea = qty2(floorTotal * (velux ? 0.7 : 0.85) - (bool(v, "ensuite") ? 3.2 : 0));
  if (byRooms) {
    // The loft shell is boarded and skimmed here; each loft room adds its own flooring, skirting, electrics, heating and decoration.
    ctx.scope(`Loft shell: the new staircase, insulation, plasterboard and plaster${fireDoors > 0 ? `, fire doors onto the stairs${doorsByClient ? " (supplied by you, hung by us)" : ""}` : ""}, linked smoke alarms and the heating extended; ${loftRooms.length ? `the fit-out of ${loftRooms.map(r => r.name).join(", ")} is set out room by room` : "the loft rooms are fitted out room by room"}.`);
    return;
  }
  skirting(ctx, S3, 2 * (W + L));
  flooring(ctx, S3, floorArea, str(v, "flooring"), { perimeter: 2 * (W + L), doors: bedrooms + (bool(v, "ensuite") ? 1 : 0) });
  if (bool(v, "decorate")) {
    const walls = Math.max(0, dormerWalls - openings) + partyWalls + partitionFaces;
    paint(ctx, "Decoration", { label: "loft", ceilings: ceiling + slope, walls, newPlaster: ceiling + slope + walls, skirting: 2 * (W + L),
      windows: rearWindows + oWin + frontWindows + flatWindows + rearRoofWindows, radiators: num(v, "radiators"), system: str(v, "paintSystem"), newWood: true });
  }

  ctx.scope("Insulate the roof slopes and dormer walls with rigid insulation boards to today's Building Regulations, and the floor with sound-deadening wool, all taped and sealed, with fire stopping around pipes and cables.", S1);
  const sup = quoteSupply(ctx), secondFix = sup.process("Electrical second fix");
  const elecShown: ElecSpec = { ...elec, data: sup.ex("data_point") ? 0 : elec.data, tv: sup.ex("tv_point") ? 0 : elec.tv };
  const elecHow = secondFix === "OUT" ? "wired in ready for the second fix (fitting the sockets, switches and lights is not in this price)"
    : secondFix === "LABOUR_ONLY" ? "wired in, then fitted and tested – you supply the sockets, switches and light fittings and we fit them" : "wired in, then fitted and tested, with standard white sockets and switches";
  ctx.scope(`Electrics for ${bedrooms === 1 ? "the bedroom" : `the ${bedrooms} bedrooms`} and landing – ${elecSummary(elecShown)} – ${elecHow}; ${alarms} mains smoke / heat alarm${alarms === 1 ? "" : "s"} linked together; the heating extended with ${num(v, "radiators") === 1 ? "a new radiator" : `${num(v, "radiators")} new radiators`}.`, S1);
  ctx.scope("Line the ceilings, sloping ceilings, dormer and new walls with plasterboard and give them a smooth plaster finish; the party walls are boarded and plastered too, ready for decorating.", S2);
  const floorFinish = str(v, "flooring") === "NONE" ? "" : ` and lay the ${flooringOptions.find(([k]) => k === str(v, "flooring"))?.[1].toLowerCase() ?? "flooring"}`;
  ctx.scope(`${doorWords ? `${doorWords[0].toUpperCase()}${doorWords.slice(1)}; fit` : "Fit"} ${profile} skirting boards${floorFinish}.`, S3);
  if (bool(v, "decorate")) ctx.scope("Mist coat and two coats to new plaster; prepare, prime and paint all new woodwork, windows and radiators.", "Decoration");
}

/**
 * Roof strip-out by parts. The roof that comes off is measured from the house: the rear slope (loft width × the slope
 * from ridge to rear eaves, existing pitch taken from the loft height over half the depth) and, for a hip to gable,
 * each hip end (a triangle on the side wall, plus its two hip lines). Each part has its own price and time.
 */
export function stripRoofByParts(ctx: Ctx, v: Values, o: { W: number; L: number; H: number; hips: number; house: string }) {
  const S = "Roof strip-out";
  const run = o.L / 2, slant = Math.sqrt(run ** 2 + o.H ** 2);
  const rear = qty2(o.W * slant), hipArea = qty2(o.hips * o.L * slant / 2), area = qty2(rear + hipArea);
  const hipLine = Math.sqrt(run ** 2 + run ** 2 + o.H ** 2);
  const areaText = `rear slope ${fmt(o.W)} × ${fmt(slant)} m = ${fmt(rear)} m²${o.hips ? ` + ${o.hips} hip end${o.hips > 1 ? "s" : ""} × (${fmt(o.L)} × ${fmt(slant)} ÷ 2) = ${fmt(hipArea)} m²` : ""}`;
  if (bool(v, "stripLoftClear")) ctx.labour(S, "strip_loft_clear", 1, "insulation, stored items, cables, water tank");
  if (bool(v, "stripProtect")) ctx.labour(S, "strip_protect", 1, "rooms below & debris route");
  ctx.labour(S, "strip_roof_cover", area, areaText);
  ctx.labour(S, "strip_roof_structure", area, `${fmt(area)} m² of roof structure`);
  if (o.hips) ctx.labour(S, "strip_hip_end", o.hips, `${o.hips} hip end${o.hips > 1 ? "s" : ""} (2 hip lines of ${fmt(hipLine)} m each)`);
  if (bool(v, "stripWeathering")) ctx.labour(S, "strip_temp_weathering", area, `${fmt(area)} m² open at a time, re-dressed daily`);
  const eaves = qty2(o.W + o.hips * o.L);
  ctx.labour(S, "strip_eaves", eaves, `rear eaves ${fmt(o.W)} m${o.hips ? ` + hip-end eaves ${o.hips} × ${fmt(o.L)} m` : ""}`);
  ctx.scope(`Strip out the existing roof in stages: ${bool(v, "stripLoftClear") ? "clear the loft and make the water tank safe, " : ""}${bool(v, "stripProtect") ? "protect the rooms below, " : ""}strip the tiles, battens and felt and cut out the roof structure (${fmt(area)} m²${o.hips ? `, including ${o.hips} hip end${o.hips > 1 ? "s" : ""}` : ""}), take off the fascia and gutter, and keep the roof weathered while it is open. All debris to the skip (${o.house} property).`, S);
}

/** Roof windows: the large UK08s first, the rest in the chosen size. */
function roofWindows(ctx: Ctx, S: string, v: Values, count: number, formula: string) {
  if (count <= 0) return;
  const large = Math.min(num(v, "largeRoofWindows"), count), rest = count - large;
  if (large) ctx.material(S, "roof_window_uk08", large, `${large} of ${formula}`);
  if (rest) ctx.material(S, str(v, "roofWindowSize") === "PK08" ? "roof_window_pk08" : "roof_window", rest, large ? `${rest} of ${formula}` : formula);
}

/** Doubled trimmers and flitch beams from the engineer's floor plan (T1, T2…). */
function extraStructure(ctx: Ctx, v: Values) {
  const n = num(v, "trimmers");
  if (!n) return;
  const S = "Extra structure", len = num(v, "trimmerLength") || 2.6, flitch = Math.min(num(v, "flitchBeams"), n);
  ctx.material(S, "timber_trimmer_2x47x170", qty2(n * len), `${n} × ${fmt(len)} m`);
  if (flitch) ctx.material(S, "flitch_plate", qty2(flitch * len), `${flitch} × ${fmt(len)} m`);
  ctx.material(S, "joist_hanger", n * 4, `${n} trimmers × 4 hangers`);
  ctx.labour(S, "trimmer_fit", n, `${n} trimmer${n > 1 ? "s" : ""}`);
  ctx.scope(`Form ${n} doubled 47 × 170 C24 trimmer${n > 1 ? "s" : ""}${flitch ? `, ${flitch} of them flitch beams with a bolted 8 mm steel plate` : ""}, on hangers, to the engineer's design.`, S);
}

/** Loft doors: by default one for each loft room (fire doors onto the stairs) and one for each bathroom / en-suite. */
function loftDoors(v: Values, byRooms: boolean, loftRooms: { type: string }[]) {
  if (!bool(v, "doorsAuto")) return { fireDoors: num(v, "fireDoors"), bathDoors: 0 };
  const bath = (t: string) => t === "BATHROOM" || t === "ENSUITE" || t === "WC";
  if (byRooms) return { fireDoors: loftRooms.filter(r => !bath(r.type) && r.type !== "LANDING" && r.type !== "STAIRS" && r.type !== "HALL").length, bathDoors: loftRooms.filter(r => bath(r.type)).length };
  return { fireDoors: num(v, "bedrooms"), bathDoors: bool(v, "ensuite") ? 1 : 0 };
}

/** Strip and re-tile the front slope (and any hips kept) where needed, re-using sound tiles – a watertight roof to match. */
function frontRetile(ctx: Ctx, v: Values, o: { W: number; L: number; frontSlope: number; h2g: boolean; extended: number; hips: number; parts: boolean }) {
  const S = "Front roof re-tiling";
  // Hip to gable: the new front slope where the hip was (and its ridge) is already built and tiled with new tiles in
  // the roof structure, so only the existing part of the front slope is stripped and re-tiled here (not priced twice).
  const newFront = qty2(o.extended * (o.L / 2) * o.frontSlope / 2), newRidge = o.extended * o.L / 2;
  const area = qty2(Math.max(0, o.W * o.frontSlope - newFront)), ridge = qty2(Math.max(0, o.W - newRidge)), pct = Math.min(100, Math.max(0, num(v, "retileNewTiles"))) / 100;
  ctx.labour(S, "strip_roof_cover", area, `front slope ${fmt(o.W)} × ${fmt(o.frontSlope)} m${newFront ? ` − new slope at the gable ${fmt(newFront)} m² (priced with the roof structure)` : ""} – tiles set aside for re-use`);
  ctx.material(S, "breather_membrane", Math.ceil(area * 1.1), `${fmt(area)} m² + 10%`);
  const cv = covering(str(v, "roofCovering")), battenM = cv.soakers ? cv.battenM : 3.3;
  ctx.material(S, "batten_25x50", Math.ceil(area * battenM), `${fmt(area)} m² × ${battenM} m`);
  const allNew = pct >= 1;
  ctx.material(S, cv.tile, Math.ceil(area * cv.perM2 * Math.max(0.05, pct) * 1.05), `${fmt(area)} m² × ${cv.perM2} × ${Math.round(pct * 100)}% new + 5%`, allNew ? "New roof tiles – the whole slope" : "Roof tiles to match (sound tiles re-used)");
  ctx.material(S, "slate_nails", area, `${fmt(area)} m² – nails & tile clips`);
  if (ridge > 0) ctx.material(S, "ridge_tile", Math.ceil(ridge / 0.45), `${fmt(ridge)} m existing ridge re-bedded / renewed${newRidge ? ` (ridge tiles for the ${fmt(newRidge)} m extension are with the roof structure)` : ""}`);
  ctx.material(S, "dry_ridge", qty2(o.W), `${fmt(o.W)} m dry ridge – the whole ridge`);
  if (o.hips) { ctx.material(S, "ridge_tile", Math.ceil(o.hips * 2 * o.frontSlope * 1.2 / 0.45), `${o.hips} hip${o.hips > 1 ? "s" : ""} × 2 hip lines re-bedded`, "Hip tiles"); ctx.material(S, "hip_iron", o.hips * 2, `${o.hips * 2} hip lines`); }
  ctx.material(S, "over_fascia_vent", qty2(o.W), `${fmt(o.W)} m eaves`);
  ctx.material(S, "eaves_protector", Math.ceil(o.W / 1.5), `${fmt(o.W)} m ÷ 1.5 m trays`);
  ctx.material(S, "fascia_soffit", qty2(o.W), `${fmt(o.W)} m front fascia & soffit`);
  ctx.material(S, "gutter_halfround", Math.ceil(o.W / 4), `${fmt(o.W)} m ÷ 4 m lengths`);
  ctx.material(S, "gutter_bracket", Math.ceil(o.W / 0.9) + 1, `${fmt(o.W)} m at 0.9 m centres`);
  ctx.material(S, "gutter_stop_end", 1, "end of the run"); ctx.material(S, "gutter_outlet", 1, "outlet to the downpipe");
  ctx.labour(S, "fascia_gutter", qty2(o.W), `${fmt(o.W)} m front fascia, soffit & gutter`);
  ctx.labour(S, "roof_tiling_concrete", area, `${fmt(area)} m² front slope re-tiled`);
  ctx.labour(S, "strip_eaves", qty2(o.W), `front eaves ${fmt(o.W)} m`);
  if (bool(v, "stripWeathering")) ctx.labour(S, "strip_temp_weathering", area, `${fmt(area)} m² open at a time`);
  ctx.scope(allNew
    ? `Front roof: strip the whole front slope${o.hips ? " and hips" : ""} back to the rafters and re-tile it all with new tiles – none of the old tiles are re-used – on a new breathable membrane and new battens; new ridge${o.hips ? " and hips" : ""} with a dry fix system, new front fascia, eaves ventilation and gutter. ${o.h2g ? "Tied in with the new gable so the whole roof is watertight and matches." : ""} Where the slope is over the new rooms it is insulated with rigid insulation boards to today's Building Regulations, so the warmth stays in.`.replace(/\s+/g, " ").trim()
    : `Front roof: strip the front slope${o.hips ? " and hips" : ""}, set aside the sound tiles, lay a new breathable membrane and battens and re-tile to match, with about ${Math.round(pct * 100)}% new tiles; re-bed or renew the ridge${o.hips ? " and hips" : ""} with a dry fix system, new front fascia, eaves ventilation and gutter. ${o.h2g ? "Tied in with the new gable so the whole roof is watertight." : ""} Where the slope is over the new rooms it is insulated with rigid insulation boards to today's Building Regulations, so the warmth stays in.`.replace(/\s+/g, " ").trim(), S);
}

/** What this quote leaves out or to the client (its overrides), so the scope says only what is really priced. */
function quoteSupply(ctx: Ctx, area = "Loft conversion") {
  const ex = (key: string) => Object.entries(ctx.input.excluded ?? {}).some(([id, on]) => on && id.startsWith(`${area}::`) && id.split("::")[2] === key);
  return { ex, client: (key: string) => ctx.input.clientSupply?.[`${area}::${key}`] === true, process: (name: string) => ctx.input.processes?.[`${area}::${name}`] };
}

/** The windows sentence: who supplies and who fits the roof windows and the dormer windows. */
function windowsScope(ctx: Ctx, roof: number, dormer: number, windowKey: string, type: string, juliet: boolean, julietWidth = 1.5, julietKey = "french_upvc") {
  const sup = quoteSupply(ctx), parts: string[] = [], s = (n: number) => (n === 1 ? "" : "s");
  if (roof > 0) {
    const theirs = ["roof_window_uk08", "roof_window_pk08", "roof_window"].some(k => sup.client(k) || sup.ex(k)), fit = !sup.ex("labour:roof_window_fit");
    parts.push(!fit ? `The ${roof} roof window${s(roof)} ${roof === 1 ? "is" : "are"} not in this price.` : theirs ? `Fit ${roof} roof window${s(roof)} supplied by you, with the window makers' own fitting kits.` : `Supply and fit ${roof} roof window${s(roof)} with the window makers' own fitting kits.`);
  }
  if (dormer > 0) {
    const ours = !sup.ex(windowKey) && !sup.client(windowKey), fit = !sup.ex("labour:window_fit");
    parts.push(ours && fit ? `Supply and fit ${dormer} ${type} dormer window${s(dormer)}${juliet ? ` and ${type} French doors (about ${fmt(julietWidth)} m) with a glass Juliet balustrade` : ""}.`
      : fit ? `Fit ${dormer} dormer window${s(dormer)} supplied by you${juliet ? ", and French doors with a Juliet balustrade" : ""}.`
      : ours ? `Supply ${dormer} ${type} dormer window${s(dormer)} (fitting not in this price).`
      : `The ${dormer} dormer window${s(dormer)} ${dormer === 1 ? "is" : "are"} not in this price – you choose the type (for example aluminium or timber) and we price ${dormer === 1 ? "it" : "them"} once chosen.`);
  }
  if (juliet && dormer === 0) {
    const ours = !sup.ex(julietKey) && !sup.client(julietKey), fit = !sup.ex("labour:juliet_door_fit");
    parts.push(ours && fit ? `Supply and fit ${type} French doors (about ${fmt(julietWidth)} m wide) with a glass Juliet balustrade.`
      : fit ? `Fit French doors supplied by you (about ${fmt(julietWidth)} m wide) with a glass Juliet balustrade.`
      : `The Juliet doors and balustrade are not in this price.`);
  }
  return parts.join(" ");
}

/** Changes to the existing roof: crown roof, cut back and re-tile, lead work, fire board near the boundary. */
function roofAlterations(ctx: Ctx, v: Values, frontRetiled = false) {
  // The front slope re-tiling already strips and re-tiles where the new work meets the existing roof: not priced twice.
  if (frontRetiled && num(v, "cutRetile") > 0) ctx.assume("Cutting back and re-tiling the existing roof where it meets the new work is included in the front slope re-tiling (not priced twice).");
  const crown = num(v, "crownRoof"), retile = frontRetiled ? 0 : num(v, "cutRetile"), lead = num(v, "leadValleys"), fire = num(v, "supalux");
  if (!crown && !retile && !lead && !fire) return;
  const S = "Roof alterations", p: string[] = [];
  if (crown) {
    ctx.labour(S, "crown_roof_build", crown, `${fmt(crown)} m²`);
    ctx.material(S, "timber_47x150", qty2(Math.ceil(Math.sqrt(crown) / 0.4) * Math.sqrt(crown) * 1.1), `joists at 400 c/c over ${fmt(crown)} m² + 10%`, "New flat roof joists – C24 47 × 150");
    ctx.material(S, "firring", qty2(Math.ceil(Math.sqrt(crown) / 0.4) * Math.sqrt(crown)), `${fmt(crown)} m²`);
    ctx.material(S, "osb_18", Math.ceil(crown / 2.88 * 1.1), `${fmt(crown)} m² ÷ 2.88 + 10%`);
    ctx.material(S, "pir_150", Math.ceil(crown / 2.88 * 1.05), `${fmt(crown)} m² ÷ 2.88 + 5%`);
    ctx.material(S, "felt_system", qty2(crown * 1.15), `${fmt(crown)} m² + 15% upstands`);
    p.push(`take the top off the existing hipped roof and form a ${fmt(crown)} m² insulated flat crown roof (150 mm PIR, torch-on felt)`);
  }
  if (retile) {
    ctx.labour(S, "roof_cut_retile", retile, `${fmt(retile)} m²`);
    const cv = covering(str(v, "roofCovering"));
    ctx.material(S, cv.tile, Math.ceil(retile * cv.perM2 * 0.3), `${fmt(retile)} m² × ${cv.perM2} × 30% new`, "Replacement tiles (rest re-used)");
    ctx.material(S, "batten_25x50", qty2(retile * 3.3), `${fmt(retile)} m² × 3.3 m`);
    ctx.material(S, "breather_membrane", qty2(retile * 1.1), `${fmt(retile)} m² + 10%`);
    p.push(`cut back, adjust and re-tile ${fmt(retile)} m² of the existing roof where it meets the new work, re-using sound tiles`);
  }
  if (lead) {
    ctx.material(S, "lead_valley", lead, `${fmt(lead)} m`);
    ctx.labour(S, "lead_valley", lead, `${fmt(lead)} m`);
    p.push(`form ${fmt(lead)} m of Code 5 lead valleys, flashings and soakers`);
  }
  if (fire) {
    ctx.material(S, "supalux_9", qty2(fire * 1.1), `${fmt(fire)} m² + 10%`);
    ctx.labour(S, "insulation_fit", fire, `${fmt(fire)} m² fire board`);
    p.push(`line ${fmt(fire)} m² of the dormer cheek within 1 m of the boundary with 9 mm Supalux fire board`);
  }
  ctx.scope(`Roof alterations: ${p.join("; ")}.`, S);
}

/**
 * Lowered first floor ceilings: the new loft floor is hung lower, so the first floor ceilings come down and are renewed.
 * Rooms listed on the first floor renew their own ceiling (once); this prices the rest of the floor.
 */
function lowerFirstFloorCeilings(ctx: Ctx, v: Values, W: number, L: number) {
  const S = "First floor ceilings";
  const total = qty2(W * L * 0.85);
  const listed = ctx.input.rooms.filter(r => r.floor === "FIRST");
  const listedArea = qty2(listed.reduce((s, r) => s + r.length * r.width, 0));
  const rest = qty2(Math.max(0, total - listedArea));
  const by = num(v, "lowerBy");
  if (rest >= 1) {
    const label = listed.length ? `first floor not listed as rooms: ${fmt(total)} − ${fmt(listedArea)} m²` : `first floor ${fmt(W)} × ${fmt(L)} × 85% internal`;
    ctx.labour(S, "ceiling_pull_down", rest, label);
    boardAndSkim(ctx, S, rest, "lowered first floor ceilings");
    makeGood(ctx, S, qty2(rest * 0.3), "wall tops where ceilings were lowered");
    const lights = Math.max(1, Math.ceil(rest / 10));
    ctx.labour(S, "elec_reposition", lights, `${lights} light points (≈1 per 10 m²)`);
    paint(ctx, "Decoration", { label: "lowered first floor ceilings", ceilings: rest, newPlaster: rest });
  }
  const doors = num(v, "doorHeads");
  if (doors) { ctx.labour(S, "door_head_adjust", doors, `${doors} door${doors > 1 ? "s" : ""}`); ctx.material(S, "architrave_set", doors * 2, `${doors} doors × 2 sides`, "Architrave – adjusted door heads"); }
  ctx.scope(`Lower the first floor ceilings by about ${by} mm for loft head height: take down, new plasterboard and skim, make good wall tops, re-position light points${doors ? `, adjust ${doors} door head${doors > 1 ? "s" : ""}` : ""} and decorate${listed.length ? ` (${listed.map(r => r.name).join(", ")} priced in their room)` : ""}.`);
  ctx.assume("Lowered ceilings: first floor rooms listed on the quote have their new ceiling priced in the room, so no area is priced twice.");
}

/**
 * A trussed roof: the trusses carry the roof and the ceiling below, so each one is propped and braced, the new steels,
 * floor and rafters go in, then the trusses are cut out in sequence – plus any extra steel the engineer shows.
 */
export function trussedRoof(ctx: Ctx, v: Values, W: number) {
  const S = "Trussed roof";
  const centres = num(v, "trussCentres") || 0.6, trusses = Math.ceil(W / centres - 1e-9) + 1, props = Math.ceil(trusses / 2) + 2;
  ctx.labour(S, "truss_prop", trusses, `${fmt(W)} m ÷ ${fmt(centres)} m centres + 1 = ${trusses} trusses`);
  ctx.material(S, "site_prop_hire", props, `1 prop per 2 trusses + 2 = ${props} props`);
  ctx.material(S, "timber_47x100", qty2(2 * W + trusses), `2 temporary binders × ${fmt(W)} m + 1 m of bracing per truss`, "Temporary binders & bracing – 47 × 100");
  ctx.labour(S, "truss_cut_out", trusses, `${trusses} trusses cut out in sequence`);
  const n = num(v, "trussSteels");
  let steel = "";
  if (n > 0) {
    const size = beamSizes[str(v, "trussSteelSize") as BeamSize] ?? beamSizes["203x133"], len = qty2(W + 0.2);
    ctx.material(S, size.key, qty2(n * len), `${n} × (house width ${fmt(W)} m + 0.20 m)`, `${ctx.rates.materials[size.key]?.name ?? size.label} – trussed roof steel${n > 1 ? "s" : ""}`);
    ctx.material(S, "beam_transport", n, `${n} steel${n > 1 ? "s" : ""}`);
    ctx.material(S, "padstone", n * 2, `${n} steel${n > 1 ? "s" : ""} × 2 ends`);
    ctx.labour(S, "beam_pocket", n * 2, `${n * 2} ends into the party / gable walls`);
    ctx.labour(S, "beam_bearing_set", n * 2, `${n * 2} padstones`);
    ctx.labour(S, "beam_lift", n, `${n} steel${n > 1 ? "s" : ""}`);
    ctx.labour(S, "beam_fix", n, `${n} steel${n > 1 ? "s" : ""}`);
    steel = `, with ${n} extra ${size.label} steel${n > 1 ? "s" : ""} to carry the front slope`;
  }
  ctx.scope(`Trussed roof: prop and brace all ${trusses} trusses, put in the new structure${steel}, then cut the trusses out in sequence to the structural engineer's temporary works design.`, S);
  ctx.assume("The roof is trussed: the structural engineer designs the new structure and the order the trusses come out (temporary works). Trusses can't be cut without that design.");
}

/** Conservation area: planning permission, and the finishes the council usually asks for. */
export function conservationArea(ctx: Ctx, v: Values, o: { velux: boolean; roofWindows: number }) {
  if (!o.velux) ctx.assume("Conservation area: a dormer is not permitted development here, so planning permission is needed before we start (usually about 8 weeks). The application, drawings and council fee are not in this price.");
  else ctx.assume("Conservation area: roof windows on a slope facing the road may need planning permission. The application and council fee are not in this price.");
  ctx.assume("Priced to the sizes entered. The council may ask for the dormer to be set back from the eaves and below the ridge, and for materials to match the house; any change to the approved design is priced then.");
  if (bool(v, "conservationRooflights") && o.roofWindows > 0) {
    ctx.material("Dormer & windows", "rooflight_conservation_extra", o.roofWindows, `${o.roofWindows} roof window${o.roofWindows > 1 ? "s" : ""} upgraded to conservation style`);
    ctx.scope(`Conservation-style roof windows (flush fit with a centre glazing bar) on the roof slope (${o.roofWindows}).`, "Dormer & windows");
  }
  if (!o.velux) {
    const cl = str(v, "cladding"), wt = str(v, "windowType");
    if (cl !== "TILE" && cl !== "SLATE") ctx.warn("Conservation area: councils usually want tile or slate hung dormer cheeks and face (or lead). Check the cladding with the drawings.");
    if (wt === "UPVC" || wt === "ALU") ctx.warn("Conservation area: councils often refuse uPVC or aluminium windows. Check the drawings – timber may be needed.");
  }
}
