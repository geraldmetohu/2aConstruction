import type { Ctx } from "../engine";
import { bool, num, readValues, str, type Field, type Values } from "../package";
import type { RoomInput } from "../schema";
import { fmt, qty2 } from "../util";
import { buildBathroom, buildBathroomParts, type FitChoice, type TileExtent } from "./bathroom";
import { buildKitchen, buildKitchenParts, fitByOptions, kitchenScopeOptions, type KitchenScope } from "./kitchen";
import { pipeOptions, plumbFixtures, type PipeSystem } from "./plumbing";
import type { ElecSpec } from "./common";
import {
  boardAndSkim, bondAndSkim, coatOptions, doorConditionOptions, doorPartsFor, electricUfh, elecItems, elecSummary, electricsItems, flooring, flooringOptions, gradeOptions, makeGood, newDoors, paint, paintSystemOptions,
  fitWindows, radiators, skim, skirting, stripOut, tileOptions,
} from "./common";

const WET = ["BATHROOM", "ENSUITE", "WC"];
const notRefit = [{ key: "bathroomRefit", is: false }, { key: "kitchenRefit", is: false }];
const yesNo = (key: string, label: string, def: boolean, group: string, extra: Partial<Field> = {}): Field => ({ key, label, type: "boolean", default: def, group, ...extra });

/** Typical electrical items per room type (used as the starting values; every count is editable). */
export const roomElectrics: Record<RoomInput["type"], ElecSpec> = {
  BEDROOM: { pendants: 1, switches: 1, sockets: 4, data: 1, tv: 1 },
  LIVING: { pendants: 1, downlights: 4, switches: 2, sockets: 6, data: 1, tv: 1 },
  DINING: { pendants: 1, switches: 1, sockets: 4 },
  KITCHEN: { downlights: 6, pendants: 0, switches: 2, sockets: 6, spurs: 4, cooker: 1 },
  BATHROOM: { downlights: 4, switches: 1, fanIsolators: 1, shaver: 1, spurs: 1 },
  ENSUITE: { downlights: 3, switches: 1, fanIsolators: 1, shaver: 1 },
  WC: { downlights: 1, switches: 1, fanIsolators: 1 },
  HALL: { pendants: 2, switches: 3, sockets: 1 },
  LANDING: { pendants: 1, switches: 2, sockets: 1 },
  STAIRS: { pendants: 1, switches: 2 },
  OFFICE: { downlights: 4, switches: 1, sockets: 6, data: 2 },
  UTILITY: { downlights: 2, switches: 1, sockets: 3, spurs: 2 },
  OTHER: { pendants: 1, switches: 1, sockets: 2 },
};
/** Starting values for a room type: its electrical items (only keys the user has not set are filled). */
export const roomTypeDefaults = (type: RoomInput["type"]): Values =>
  Object.fromEntries(elecItems.map(i => [i.key, roomElectrics[type][i.key] ?? 0]));
const elecOn: Field["when"] = [{ any: [{ key: "electrics", not: "NONE" }, { key: "kitchenRefit", is: true }, { key: "bathroomRefit", is: true }] }];
const elecLabels: Record<string, string> = {
  downlights: "Recessed spotlights", pendants: "Pendant light points", switches: "Light switches", sockets: "Double sockets", spurs: "Fused spurs",
  fanIsolators: "Fan isolators (extractor)", data: "Data points", tv: "TV points", cooker: "Cooker circuit (45 A)", shaver: "Shaver socket", outside: "Outside lights",
  wallLights: "Wall lights", ledStrips: "LED strip / under-cabinet lights", dimmers: "Dimmer / smart switches", usbSockets: "USB double sockets", outdoorSockets: "Outdoor sockets",
  extractFans: "New extractor fans (through the wall)", smokeAlarms: "Mains smoke / heat alarms",
};

// ---------------------------------------------------------------- Bathroom by parts
const BP: Field["when"] = [{ key: "roomType", in: WET }, { key: "bathroomRefit", is: true }, { key: "bathScope", is: "PARTS" }];
const bpYes = (key: string, label: string, group: string, extra: Partial<Field> = {}): Field => ({ key, label, type: "boolean", default: false, group, when: BP, ...extra });
const tileExtentOptions: [string, string][] = [["NONE", "None"], ["WET_ZONES", "Around the bath / shower / basin only"], ["HALF", "Half height (1.2 m)"], ["FULL", "Full height – every wall"], ["AREA", "Measured area (enter m²)"]];
const fitOptions: [string, string][] = [["NONE", "None / not touched"], ["NEW", "New – we supply & fit"], ["CLIENT", "Client supplies – we fit"], ["REFIT", "Existing – take off & refit"]];
const TAKE = "Bathroom – take out", PUT = "Bathroom – put in";
export const bathroomPartFields: Field[] = [
  bpYes("bpRemoveBath", "Take out the bath", TAKE),
  bpYes("bpRemoveShower", "Take out the shower tray / enclosure / screen", TAKE),
  bpYes("bpRemoveBasin", "Take out the basin", TAKE),
  bpYes("bpRemoveWc", "Take out the WC", TAKE),
  bpYes("bpRemoveTowelRail", "Take out the towel rail / radiator", TAKE),
  { key: "bpRemoveWallTiles", label: "Wall tiles to take off", type: "select", default: "NONE", group: TAKE, when: BP, options: tileExtentOptions },
  { key: "bpRemoveWallTilesArea", label: "Wall tiles to take off", type: "number", unit: "m²", default: 4, min: 0, max: 100, group: TAKE, when: [...BP, { key: "bpRemoveWallTiles", is: "AREA" }] },
  { key: "bpRemoveFloor", label: "Floor to take up", type: "select", default: "NONE", group: TAKE, when: BP, options: [
    ["NONE", "Leave the floor"], ["TILES", "Floor tiles"], ["SHEET", "Vinyl / lino / carpet"], ["BOARDS", "Floorboards – lift & lay new 18 mm boards"]] },
  bpYes("bpRemoveCeiling", "Pull down the ceiling (new moisture-resistant ceiling)", TAKE),
  { key: "bpWallsAfter", label: "Walls where tiles came off", type: "select", default: "MAKE_GOOD", group: TAKE, when: [...BP, { key: "bpRemoveWallTiles", not: "NONE" }],
    hint: "Only for the part not tiled again (boarding covers it all)", options: [
      ["NONE", "Leave as found"], ["MAKE_GOOD", "Fill & make good"], ["REPLASTER", "Hack off & re-plaster"], ["BOARD", "Moisture-resistant boards (ready for tiles / paint)"]] },

  { key: "bpBath", label: "Bath", type: "select", default: "NONE", clientChoice: true, group: PUT, when: BP, options: fitOptions },
  { key: "bpBathType", label: "New bath", type: "select", default: "ACRYLIC", clientChoice: true, group: PUT, when: [...BP, { key: "bpBath", is: "NEW" }], options: [["ACRYLIC", "Acrylic 1700 × 700"], ["STEEL", "Steel 1700 × 700"]] },
  { key: "bpShower", label: "Shower", type: "select", default: "NONE", clientChoice: true, group: PUT, when: BP, options: [
    ["NONE", "No shower work"], ["TRAY", "Shower tray 1200 & sliding door"], ["QUADRANT", "Quadrant enclosure & 800 tray"], ["WALK_IN", "Walk-in shower"], ["OVER_BATH", "Shower over the bath with screen"]] },
  { key: "bpShowerBy", label: "Shower supplied by", type: "select", default: "NEW", group: PUT, when: [...BP, { key: "bpShower", not: "NONE" }], options: [["NEW", "Us – supply & fit"], ["CLIENT", "Client supplies – we fit"]] },
  { key: "bpBasin", label: "Basin", type: "select", default: "NONE", clientChoice: true, group: PUT, when: BP, options: [
    ["NONE", "None / not touched"], ["PEDESTAL", "New basin & pedestal"], ["VANITY", "New vanity unit & basin"], ["CLIENT", "Client supplies – we fit"], ["REFIT", "Existing – take off & refit"]] },
  { key: "bpWc", label: "WC", type: "select", default: "NONE", clientChoice: true, group: PUT, when: BP, options: fitOptions },
  { key: "bpTowelRail", label: "Heated towel rail", type: "select", default: "NONE", clientChoice: true, group: PUT, when: BP, options: fitOptions },
  { key: "bpPositions", label: "Where the fittings go", type: "select", default: "SAME", group: PUT, when: BP, options: [
    ["SAME", "Same places as the old ones (reconnect)"], ["MOVED", "New positions (new supplies & wastes)"]] },
  { key: "bpWallTiling", label: "New wall tiles", type: "select", default: "NONE", clientChoice: true, group: PUT, when: BP, options: tileExtentOptions },
  { key: "bpWallTilingArea", label: "New wall tiles", type: "number", unit: "m²", default: 4, min: 0, max: 100, group: PUT, when: [...BP, { key: "bpWallTiling", is: "AREA" }] },
  { key: "bpFloor", label: "New floor", type: "select", default: "NONE", clientChoice: true, group: PUT, when: BP, options: [["NONE", "No new floor"], ["TILES", "Tiles (on backer board)"], ["LVT", "LVT"], ["VINYL", "Sheet vinyl"]] },
  { key: "bpCeiling", label: "Ceiling", type: "select", default: "NONE", group: PUT, when: [...BP, { key: "bpRemoveCeiling", is: false }], options: [["NONE", "Not touched"], ["SKIM", "Skim"], ["REPLACE", "Pull down & new moisture-resistant ceiling"]] },
  bpYes("bpExtractor", "New extractor fan ducted outside", PUT),
  { key: "bpDecorate", label: "Painting", type: "select", default: "NONE", group: PUT, when: BP, options: [["NONE", "No painting"], ["CEILING", "Ceiling only"], ["CEILING_WALLS", "Ceiling & walls"]] },
  { key: "bpPaintWalls", label: "Walls to paint (0 = every wall without new tiles)", type: "number", unit: "m²", default: 0, min: 0, max: 200, group: PUT, when: [...BP, { key: "bpDecorate", is: "CEILING_WALLS" }] },
];

// ---------------------------------------------------------------- Kitchen by parts
const KP: Field["when"] = [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }, { key: "kitchenScope", is: "PARTS" }];
const KTAKE = "Kitchen – take out", KPUT = "Kitchen – put in";
const supplyOptions: [string, string][] = [["NONE", "Not touched"], ["NEW", "New – we supply & fit"], ["CLIENT", "Client supplies – we fit"]];
export const kitchenPartFields: Field[] = [
  { key: "kpStrip", label: "Take out", type: "select", default: "NONE", group: KTAKE, when: KP, options: [["NONE", "Nothing"], ["WORKTOPS", "Old worktops only"], ["WALL_UNITS", "Wall units only"], ["ALL", "The whole kitchen (units, worktops, appliances)"]] },
  { key: "kpStripTiles", label: "Take off the splashback tiles", type: "boolean", default: false, group: KTAKE, when: KP },
  { key: "kpStripFloor", label: "Floor to take up", type: "select", default: "NONE", group: KTAKE, when: KP, options: [["NONE", "Leave the floor"], ["TILES", "Floor tiles"], ["SHEET", "Vinyl / lino"]] },
  { key: "kpUnits", label: "Units (sizes above)", type: "select", default: "NONE", clientChoice: true, group: KPUT, when: KP, options: supplyOptions },
  { key: "kpDoors", label: "New doors & drawer fronts on the existing units", type: "select", default: "NONE", clientChoice: true, group: KPUT, when: KP, options: supplyOptions },
  { key: "kpDoorCount", label: "Doors & drawer fronts", type: "int", default: 15, min: 0, max: 80, group: KPUT, when: [...KP, { key: "kpDoors", not: "NONE" }] },
  { key: "kpHandles", label: "New handles", type: "boolean", default: true, group: KPUT, when: [...KP, { key: "kpDoors", not: "NONE" }] },
  { key: "kpWorktops", label: "Worktops (base run + island)", type: "select", default: "NONE", clientChoice: true, group: KPUT, when: KP, options: supplyOptions },
  { key: "kpSink", label: "Sink & tap", type: "select", default: "NONE", clientChoice: true, group: KPUT, when: KP, options: [["NONE", "Not touched"], ["NEW", "New sink & tap"], ["TAP", "New tap only"], ["CLIENT", "Client supplies – we fit"], ["REFIT", "Existing – take off & refit"]] },
  { key: "kpSplashback", label: "Tiled splashback", type: "select", default: "NONE", clientChoice: true, group: KPUT, when: KP, options: [["NONE", "None"], ["RUN", "Along the wall units (0.6 m high)"], ["AREA", "Measured area (enter m²)"]] },
  { key: "kpSplashArea", label: "Splashback", type: "number", unit: "m²", default: 2, min: 0, max: 30, group: KPUT, when: [...KP, { key: "kpSplashback", is: "AREA" }] },
  { key: "kpAppliances", label: "Appliances to fit", type: "int", default: 0, min: 0, max: 10, group: KPUT, when: KP },
  { key: "kpPlumbing", label: "Plumbing", type: "select", default: "NONE", group: KPUT, when: KP, options: [["NONE", "Not touched"], ["SAME", "Reconnect in the same places"], ["MOVED", "New positions (new supplies & wastes)"]] },
  { key: "kpHood", label: "Cooker hood ducted outside", type: "boolean", default: false, group: KPUT, when: KP },
  { key: "kpFloor", label: "New floor", type: "select", default: "NONE", options: flooringOptions, clientChoice: true, group: KPUT, when: KP },
  { key: "kpDecorate", label: "Painting", type: "select", default: "NONE", group: KPUT, when: KP, options: [["NONE", "No painting"], ["CEILING", "Ceiling only"], ["CEILING_WALLS", "Ceiling & walls"]] },
];

/** Walls coming down, a new partition, or an old bathroom / kitchen taken out for a change of use. */
export const changesRoom = (v: Values) => ["BATHROOM", "KITCHEN", "UTILITY"].includes(String(v.convertFrom)) || (v.openUp ?? "NONE") !== "NONE" || Number(v.newWall) > 0;

/** A bathroom priced part by part that takes nothing out makes no waste or dust (e.g. a client's own basin fitted). */
export const bathRemovesNothing = (v: Values) => v.bathroomRefit === true && v.bathScope === "PARTS"
  && !["bpRemoveBath", "bpRemoveShower", "bpRemoveBasin", "bpRemoveWc", "bpRemoveTowelRail", "bpRemoveCeiling"].some(k => v[k] === true)
  && v.bpRemoveWallTiles === "NONE" && v.bpRemoveFloor === "NONE" && v.bpCeiling !== "REPLACE";

/** What can be done in a room. `roomType` is available to conditions. */
export const roomFields: Field[] = [
  // Picked with the "Jobs in this room" buttons; comma list of ROOM_JOBS ids ("" = every job is open).
  { key: "jobs", label: "Jobs in this room", type: "text", default: "", group: "Jobs" },
  { key: "convertFrom", label: "What is this room now (before the work)?", type: "select", default: "SAME", public: true, group: "Conversion", options: [
    ["SAME", "Same use – not a conversion"], ["BATHROOM", "A bathroom / en-suite / WC"], ["KITCHEN", "A kitchen"], ["UTILITY", "A utility room"], ["DRY", "A bedroom, living room or other dry room"]],
    hint: "Changing a room's use: the old fittings come out and the services are capped, or new services are brought in" },
  { key: "convertTiles", label: "Old wall tiles to take off (0 = typical for the old room)", type: "number", unit: "m²", default: 0, min: 0, max: 200, group: "Conversion", when: [{ key: "convertFrom", in: ["BATHROOM", "KITCHEN", "UTILITY"] }] },
  { key: "openUp", label: "Open this room up", type: "select", default: "NONE", group: "Walls & openings", options: [
    ["NONE", "No walls taken down"], ["PARTITION", "Take down a non-load-bearing wall (join two rooms)"], ["STEEL", "Remove a load-bearing wall – steel beam (join two rooms)"],
    ["LINTEL", "Form an opening up to 1.5 m with a steel lintel"], ["DOORWAY", "Form a new doorway / archway"]] },
  { key: "openUpLength", label: "Wall length / opening width", type: "number", unit: "m", default: 3, min: 0.6, max: 12, group: "Walls & openings", when: [{ key: "openUp", in: ["PARTITION", "STEEL", "LINTEL"] }] },
  { key: "openUpWall", label: "Wall being taken down", type: "select", default: "STUD", group: "Walls & openings", options: [["STUD", "Stud (timber & plasterboard)"], ["BLOCK", "Block / brick"]], when: [{ key: "openUp", is: "PARTITION" }] },
  { key: "newWall", label: "New partition to split the room", type: "number", unit: "m", default: 0, min: 0, max: 20, group: "Walls & openings", hint: "Length of new stud wall, full room height, boarded both sides" },
  { key: "newWallDoor", label: "Doorway & door in the new partition", type: "boolean", default: true, group: "Walls & openings", when: [{ key: "newWall", gt: 0 }] },
  { key: "strip", label: "Strip out", type: "select", default: "NONE", group: "Strip out", when: [{ key: "bathScope", not: "PARTS" }, { key: "kitchenScope", not: "PARTS" }], options: [["NONE", "Nothing to strip"], ["FLOORING", "Old flooring"], ["FULL", "Flooring, skirting & fittings"]] },

  { key: "oldTiles", label: "Old tiles to remove", type: "number", unit: "m²", default: 0, min: 0, max: 200, group: "Strip out", when: [{ key: "bathScope", not: "PARTS" }, { key: "kitchenScope", not: "PARTS" }] },
  { key: "walls", label: "Walls", type: "select", default: "NONE", public: true, group: "Plastering", when: notRefit, options: [
    ["NONE", "No plastering"], ["MAKE_GOOD", "Fill & make good"], ["SKIM", "Skim (PVA + multi-finish)"], ["BOND_SKIM", "Bonding coat + skim"],
    ["HACK_OFF", "Hack off, bonding + skim"], ["DRYLINE", "Dot & dab boards + skim"], ["LATH", "Lath & plaster: strip to studs, board + skim"]] },
  { key: "ceiling", label: "Ceiling", type: "select", default: "NONE", public: true, group: "Plastering", when: notRefit, options: [
    ["NONE", "No plastering"], ["SKIM", "Skim"], ["OVERBOARD", "Overboard + skim"], ["REPLACE", "Pull down, new board + skim"]] },
  { key: "wallsArea", label: "Wall area to plaster (0 = every wall)", type: "number", unit: "m²", default: 0, min: 0, max: 400, group: "Plastering", when: [...notRefit, { key: "walls", not: "NONE" }], hint: "e.g. one wall 3.5 × 2.4 = 8.4 m²" },
  yesNo("coving", "New coving", false, "Plastering", { when: notRefit }),

  yesNo("paintCeiling", "Paint ceiling", true, "Painting", { public: true, when: notRefit }),
  yesNo("paintWalls", "Paint walls", true, "Painting", { public: true, when: notRefit }),
  yesNo("paintSkirting", "Paint skirting", true, "Painting", { public: true, when: notRefit }),
  yesNo("paintDoors", "Paint doors & frames", true, "Painting", { public: true, when: notRefit }),
  { key: "doorLeaves", label: "Door leaves", type: "select", default: "AUTO", options: doorConditionOptions, group: "Painting", hint: "New / bare doors cost more to paint than a repaint", when: [...notRefit, { key: "paintDoors", is: true }] },
  { key: "doorLeavesNew", label: "New door leaves (of the doors)", type: "int", default: 0, min: 0, max: 10, group: "Painting", when: [...notRefit, { key: "paintDoors", is: true }, { key: "doorLeaves", is: "MIXED" }] },
  { key: "doorFrames", label: "Door frames / linings", type: "select", default: "AUTO", options: doorConditionOptions, group: "Painting", when: [...notRefit, { key: "paintDoors", is: true }] },
  { key: "doorFramesNew", label: "New frames (of the doors)", type: "int", default: 0, min: 0, max: 10, group: "Painting", when: [...notRefit, { key: "paintDoors", is: true }, { key: "doorFrames", is: "MIXED" }] },
  { key: "architraves", label: "Architraves", type: "select", default: "AUTO", options: doorConditionOptions, group: "Painting", when: [...notRefit, { key: "paintDoors", is: true }] },
  { key: "architravesNew", label: "Doors with new architraves", type: "int", default: 0, min: 0, max: 10, group: "Painting", when: [...notRefit, { key: "paintDoors", is: true }, { key: "architraves", is: "MIXED" }] },
  yesNo("paintWindows", "Paint windows", false, "Painting", { when: notRefit }),
  { key: "windowCondition", label: "Window condition", type: "select", default: "EXISTING", group: "Painting", options: [["EXISTING", "Existing – repaint"], ["NEW", "New / bare timber – full paint system"], ["STRIP", "Poor – strip back, prime & repaint"]], when: [...notRefit, { key: "paintWindows", is: true }] },
  yesNo("paintStairs", "Paint staircase (spindles, strings, handrail)", false, "Painting", { when: [...notRefit, { key: "roomType", in: ["STAIRS", "HALL", "LANDING"] }] }),
  yesNo("paintRadiators", "Paint radiators", false, "Painting", { when: notRefit }),
  { key: "prep", label: "Preparation", type: "select", default: "STANDARD", group: "Painting", when: notRefit, options: [["STANDARD", "Standard (light filling included)"], ["HEAVY", "Heavy (cracks, stains, sanding)"]] },
  { key: "paintWallsArea", label: "Wall area to paint (0 = every wall)", type: "number", unit: "m²", default: 0, min: 0, max: 400, group: "Painting", when: [...notRefit, { key: "paintWalls", is: true }] },
  { key: "featureWalls", label: "Feature walls (2nd colour)", type: "int", default: 0, min: 0, max: 4, group: "Painting", when: [...notRefit, { key: "paintWalls", is: true }] },
  { key: "coats", label: "Finish coats", type: "select", default: "2", group: "Painting", options: coatOptions, when: notRefit },
  yesNo("mistCoat", "Mist coat on new plaster", true, "Painting", { when: notRefit }),
  { key: "paintColour", label: "Wall colour", type: "text", default: "", clientChoice: true, group: "Painting", when: [...notRefit, { key: "paintWalls", is: true }] },
  { key: "paintSystem", label: "Paint type", type: "select", default: "STANDARD", options: paintSystemOptions, clientChoice: true, public: true, group: "Painting", when: notRefit },
  { key: "wallFinish", label: "Wall finish", type: "select", default: "MATT", options: [["MATT", "Matt"], ["SILK", "Silk"], ["EGGSHELL", "Eggshell"]], clientChoice: true, group: "Painting", when: [...notRefit, { key: "paintWalls", is: true }] },
  { key: "woodPaint", label: "Woodwork paint", type: "select", default: "STANDARD", options: [["STANDARD", "Standard trade"], ["PREMIUM", "Premium"]], clientChoice: true, group: "Painting", when: notRefit },
  { key: "woodFinish", label: "Woodwork finish", type: "select", default: "SATIN", options: [["SATIN", "Satin"], ["GLOSS", "Gloss"], ["EGGSHELL", "Eggshell"]], clientChoice: true, group: "Painting", when: notRefit },

  { key: "flooring", label: "Flooring", type: "select", default: "NONE", options: flooringOptions, clientChoice: true, public: true, group: "Floor & joinery", when: notRefit },
  { key: "subfloor", label: "Floor underneath", type: "select", default: "GOOD", group: "Floor & joinery", hint: "What the new floor goes onto", when: [...notRefit, { key: "flooring", not: "NONE" }], options: [
    ["GOOD", "Sound and level – lay straight on"], ["LEVEL", "Uneven – prime & latex level"], ["PLY", "Old boards – 6 mm ply overlay"], ["RELAY", "Poor boards – lift & re-board"]] },
  yesNo("newSkirting", "New skirting", false, "Floor & joinery", { when: notRefit }),
  yesNo("refitSkirting", "Take off & refit the existing skirting", false, "Floor & joinery", { when: [...notRefit, { key: "newSkirting", is: false }] }),
  yesNo("refitArchitraves", "Take off & refit the existing architraves", false, "Floor & joinery", { when: notRefit }),

  { key: "electrics", label: "Electrics", type: "select", default: "NONE", group: "Electrics & heating", public: true, hint: "Items below start from typical numbers for this room – change any count", options: [["NONE", "No electrical work"], ["ADD", "New items as listed"], ["REWIRE", "Full rewire (all items listed)"], ["SWAP", "Change fittings only – new faceplates & light fittings on the existing cables"]] },
  { key: "swapFinish", label: "New sockets & switches", type: "select", default: "socket_double", clientChoice: true, group: "Electrics & heating", when: [{ key: "electrics", is: "SWAP" }], options: [
    ["socket_double", "White moulded"], ["socket_screwless", "Screwless flat white"], ["socket_chrome", "Brushed chrome"], ["socket_black", "Matt black"]] },
  ...elecItems.map((i): Field => ({ key: i.key, label: elecLabels[i.key], type: "int", default: 0, min: 0, max: 40, group: "Electrics & heating", when: elecOn })),
  { key: "fittingsBy", label: "Light fittings (pendants, wall lights, LED strips)", type: "select", default: "CLIENT", group: "Electrics & heating", when: elecOn,
    hint: "Clients usually choose their own – we wire and fit them", options: [["CLIENT", "Client buys – we fit"], ["US", "We supply standard fittings"]] },
  { key: "newRadiators", label: "New radiators", type: "int", default: 0, min: 0, max: 6, group: "Electrics & heating" },
  { key: "radWork", label: "Radiator work", type: "select", default: "NEW", group: "Electrics & heating", when: [{ key: "newRadiators", gt: 0 }], options: [
    ["NEW", "New position – new pipework from the nearest circuit"], ["SWAP", "Swap the old one – same place, same pipes"]] },
  { key: "radType", label: "Radiator", type: "select", default: "radiator", clientChoice: true, group: "Electrics & heating", when: [{ key: "newRadiators", gt: 0 }], options: [
    ["radiator", "600 × 1000 double"], ["rad_t22_600x600", "600 × 600 double"], ["rad_t22_600x800", "600 × 800 double"], ["rad_t22_600x1400", "600 × 1400 double"], ["rad_t22_400x1000", "400 × 1000 double"],
    ["rad_t22_300x1200", "300 × 1200 double (low)"], ["radiator_single_600x800", "600 × 800 single"], ["radiator_column", "Column radiator"], ["towel_rail", "Heated towel rail"], ["CLIENT", "Client supplies – we fit"]] },
  yesNo("floorHeating", "Electric underfloor heating (mat, insulation, thermostat & floor sensor)", false, "Electrics & heating", { when: [{ key: "bathroomRefit", not: true }] }),

  { key: "newDoors", label: "New doors", type: "int", default: 0, min: 0, max: 6, group: "Doors & windows" },
  { key: "doorType", label: "Door style", type: "select", default: "door_standard", clientChoice: true, group: "Doors & windows", options: [["door_standard", "Standard"], ["door_fire", "Fire door FD30"], ["door_premium", "Premium"],
    ["door_flush_white", "Flush white"], ["door_moulded_4p", "Moulded 4 panel white"], ["door_moulded_6p", "Moulded 6 panel white"], ["door_shaker_1p", "Shaker 1 panel white primed"], ["door_shaker_glazed", "Shaker glazed"],
    ["door_cottage_pine", "Cottage ledged pine"], ["door_oak_veneer", "Oak veneer pre-finished"], ["door_oak_solid", "Solid oak"], ["door_grey_laminate", "Grey laminate pre-finished"], ["door_industrial_glazed", "Black framed industrial glazed"], ["door_fire_oak", "FD30 fire door – oak"]], when: [{ key: "newDoors", gt: 0 }] },
  { key: "doorBy", label: "Doors supplied by", type: "select", default: "US", group: "Doors & windows", options: [["US", "Us – supply & hang"], ["CLIENT", "Client buys the doors & handles – we hang them"]], when: [{ key: "newDoors", gt: 0 }] },
  { key: "doorFit", label: "Frames", type: "select", default: "NEW", group: "Doors & windows", options: [["NEW", "New linings & architraves"], ["KEEP", "Hang in the existing frames (new hinges & handles only)"]], when: [{ key: "newDoors", gt: 0 }] },
  { key: "refurbDoors", label: "Doors to refurbish", type: "int", default: 0, min: 0, max: 6, group: "Doors & windows" },
  { key: "newWindows", label: "New windows", type: "int", default: 0, min: 0, max: 8, group: "Doors & windows" },
  { key: "windowType", label: "Window type", type: "select", default: "UPVC", clientChoice: true, group: "Doors & windows", options: [["UPVC", "uPVC"], ["ALU", "Aluminium"]], when: [{ key: "newWindows", gt: 0 }] },

  yesNo("kitchenRefit", "New kitchen", false, "Kitchen", { public: true, when: [{ key: "roomType", in: ["KITCHEN"] }] }),
  { key: "baseRun", label: "Base units run", type: "number", unit: "m", default: 4.2, min: 0.6, max: 20, public: true, group: "Kitchen", when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }] },
  { key: "wallRun", label: "Wall units run", type: "number", unit: "m", default: 3, min: 0, max: 15, public: true, group: "Kitchen", when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }] },
  { key: "tallUnits", label: "Tall units", type: "int", default: 1, min: 0, max: 6, group: "Kitchen", when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }] },
  { key: "island", label: "Island length (0 = none)", type: "number", unit: "m", default: 0, min: 0, max: 5, public: true, group: "Kitchen", when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }] },
  { key: "kitchenGrade", label: "Unit grade", type: "select", default: "MID", options: gradeOptions, clientChoice: true, public: true, group: "Kitchen", when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }] },
  { key: "worktop", label: "Worktop", type: "select", default: "LAMINATE", clientChoice: true, public: true, group: "Kitchen", options: [["LAMINATE", "Laminate"], ["WOOD", "Solid wood"], ["QUARTZ", "Quartz"]], when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }] },
  { key: "appliances", label: "Appliances to install", type: "int", default: 4, min: 0, max: 10, group: "Kitchen", when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }, { key: "kitchenScope", not: "PARTS" }] },
  { key: "splashbackTile", label: "Splashback tile", type: "select", default: "METRO_75x150", options: tileOptions, clientChoice: true, group: "Kitchen", when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }] },
  { key: "splashbackColour", label: "Splashback tile colour", type: "text", default: "", clientChoice: true, group: "Kitchen", when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }] },
  { key: "kitchenFloor", label: "Kitchen flooring", type: "select", default: "LVT", options: flooringOptions, clientChoice: true, group: "Kitchen", when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }, { key: "kitchenScope", not: "PARTS" }] },
  yesNo("washingMachine", "Washing machine point", true, "Kitchen", { when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }] }),
  yesNo("dishwasher", "Dishwasher point", true, "Kitchen", { when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }] }),
  { key: "kitchenScope", label: "Kitchen work", type: "select", default: "FULL", options: [...kitchenScopeOptions, ["PARTS", "Pick each part – worktops only, new doors, sink, splashback…"]], public: true, group: "Kitchen", when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }] },
  ...kitchenPartFields,
  { key: "kitchenFitBy", label: "Who fits the kitchen", type: "select", default: "US", options: fitByOptions, group: "Kitchen", when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }, { key: "kitchenScope", not: "PARTS" }] },
  yesNo("hobCircuit", "New hob / cooker circuit (10 mm² cable, 45 A switch)", false, "Kitchen", { when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }] }),
  yesNo("hood", "Cooker hood ducted outside", true, "Kitchen", { when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }, { key: "kitchenScope", not: "PARTS" }] }),
  { key: "hoodType", label: "Extract route", type: "select", default: "WALL", group: "Kitchen", options: [["WALL", "Through the wall (core drill)"], ["CEILING", "Through the ceiling void to outside"]], when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }, { any: [{ key: "hood", is: true }, { key: "kpHood", is: true }] }] },
  yesNo("boilerMove", "Move the boiler", false, "Kitchen", { when: [{ key: "roomType", in: ["KITCHEN", "UTILITY"] }] }),
  { key: "boilerRun", label: "Boiler pipe & flue run", type: "number", unit: "m", default: 3, min: 0.5, max: 25, group: "Kitchen", hint: "Up to 3 m is the standard price; each metre after costs extra", when: [{ key: "roomType", in: ["KITCHEN", "UTILITY"] }, { key: "boilerMove", is: true }] },
  { key: "sinkSupplyRun", label: "Sink to nearest supply", type: "number", unit: "m", default: 3, min: 0.5, max: 25, group: "Kitchen", when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }] },
  { key: "sinkWasteRun", label: "Sink to drain / stack", type: "number", unit: "m", default: 2, min: 0.5, max: 15, group: "Kitchen", when: [{ key: "roomType", in: ["KITCHEN"] }, { key: "kitchenRefit", is: true }] },

  yesNo("bathroomRefit", "New bathroom", false, "Bathroom", { public: true, when: [{ key: "roomType", in: WET }] }),
  { key: "bathScope", label: "Bathroom work", type: "select", default: "FULL", public: true, group: "Bathroom", when: [{ key: "roomType", in: WET }, { key: "bathroomRefit", is: true }],
    hint: "Pick each part to price only what the client wants – e.g. new floor tiles only, or keep the bath and change the basin", options: [
      ["FULL", "Full refit – everything out, new suite, tiles & floor"], ["PARTS", "Pick each part – take out and put in only what's needed"]] },
  ...bathroomPartFields,
  { key: "layout", label: "Layout", type: "select", default: "BATH_SHOWER", public: true, group: "Bathroom", options: [["BATH", "Bath only"], ["BATH_SHOWER", "Bath with shower over"], ["SHOWER", "Shower enclosure"], ["WALK_IN", "Walk-in shower"]], when: [{ key: "roomType", in: WET }, { key: "bathroomRefit", is: true }, { key: "bathScope", is: "FULL" }] },
  { key: "bathGrade", label: "Suite & tile grade", type: "select", default: "MID", options: gradeOptions, clientChoice: true, public: true, group: "Bathroom", when: [{ key: "roomType", in: WET }, { key: "bathroomRefit", is: true }, { key: "bathScope", is: "FULL" }] },
  { key: "wallTiling", label: "Wall tiling", type: "select", default: "FULL", group: "Bathroom", options: [["FULL", "Full height"], ["HALF", "Half height"], ["WET_ZONES", "Wet zones only"]], when: [{ key: "roomType", in: WET }, { key: "bathroomRefit", is: true }, { key: "bathScope", is: "FULL" }] },
  { key: "wallTileSize", label: "Wall tile size", type: "select", default: "PORCELAIN_300x600", options: tileOptions, clientChoice: true, group: "Bathroom", when: [{ key: "roomType", in: WET }, { key: "bathroomRefit", is: true }] },
  { key: "floorTileSize", label: "Floor tile size", type: "select", default: "PORCELAIN_600x600", options: tileOptions, clientChoice: true, group: "Bathroom", when: [{ key: "roomType", in: WET }, { key: "bathroomRefit", is: true }, { any: [{ key: "floorTiling", is: true }, { key: "bpFloor", is: "TILES" }] }] },
  { key: "tileColour", label: "Tile colour", type: "text", default: "", clientChoice: true, group: "Bathroom", when: [{ key: "roomType", in: WET }, { key: "bathroomRefit", is: true }] },
  { key: "groutColour", label: "Grout colour", type: "text", default: "", clientChoice: true, group: "Bathroom", when: [{ key: "roomType", in: WET }, { key: "bathroomRefit", is: true }] },
  yesNo("floorTiling", "Tiled floor (else LVT)", true, "Bathroom", { when: [{ key: "roomType", in: WET }, { key: "bathroomRefit", is: true }, { key: "bathScope", is: "FULL" }] }),
  yesNo("ufh", "Electric underfloor heating", false, "Bathroom", { when: [{ key: "roomType", in: WET }, { key: "bathroomRefit", is: true }] }),
  yesNo("towelRail", "Heated towel rail", true, "Bathroom", { when: [{ key: "roomType", in: WET }, { key: "bathroomRefit", is: true }, { key: "bathScope", is: "FULL" }] }),
  { key: "supplyRun", label: "Distance to nearest hot & cold supply", type: "number", unit: "m", default: 4, min: 0.5, max: 25, group: "Bathroom", when: [{ key: "roomType", in: WET }, { key: "bathroomRefit", is: true }] },
  { key: "soilRun", label: "Distance to soil stack / drain", type: "number", unit: "m", default: 2, min: 0.5, max: 15, group: "Bathroom", when: [{ key: "roomType", in: WET }, { key: "bathroomRefit", is: true }] },
  yesNo("newSoilStack", "Soil stack needs extending / new connection", false, "Bathroom", { when: [{ key: "roomType", in: WET }, { key: "bathroomRefit", is: true }] }),
  { key: "pipe", label: "Pipework", type: "select", default: "COPPER", options: pipeOptions, group: "Plumbing", when: [{ any: [{ key: "kitchenRefit", is: true }, { key: "bathroomRefit", is: true }, { key: "roomType", in: ["UTILITY"] }] }] },
  yesNo("utilitySink", "Utility sink", true, "Plumbing", { when: [{ key: "roomType", in: ["UTILITY"] }] }),
  yesNo("utilityWasher", "Washing machine / dryer point", true, "Plumbing", { when: [{ key: "roomType", in: ["UTILITY"] }] }),
  { key: "utilityRun", label: "Utility to nearest supply / drain", type: "number", unit: "m", default: 3, min: 0.5, max: 25, group: "Plumbing", when: [{ key: "roomType", in: ["UTILITY"] }] },
];

/** Validated works for a room; refit options only apply to the right room types. */
export function roomValues(room: RoomInput): Values {
  const v = readValues({ fields: roomFields }, { ...roomTypeDefaults(room.type), ...room.works });
  if (room.type !== "KITCHEN") v.kitchenRefit = false;
  if (!WET.includes(room.type)) v.bathroomRefit = false;
  // Only the jobs the client asked for: everything else in the room is switched off.
  const jobs = roomJobs(v);
  if (jobs) for (const j of ROOM_JOBS) if (!jobs.includes(j.id)) Object.assign(v, j.off);
  return v;
}

/** The trades / processes in a room. Picking some of them prices only those; `on` is what a job starts with when it is picked. */
export const ROOM_JOBS: { id: string; label: string; groups: string[]; off: Values; on?: Values; types?: RoomInput["type"][] }[] = [
  { id: "WALLS", label: "Walls & openings", groups: ["Walls & openings"], off: { openUp: "NONE", newWall: 0 }, on: { openUp: "PARTITION" } },
  { id: "STRIP", label: "Strip out", groups: ["Strip out"], off: { strip: "NONE", oldTiles: 0 }, on: { strip: "FLOORING" } },
  { id: "PLASTER", label: "Plastering", groups: ["Plastering"], off: { walls: "NONE", ceiling: "NONE", coving: false }, on: { walls: "SKIM", ceiling: "SKIM" } },
  { id: "ELECTRICS", label: "Electrics", groups: ["Electrics & heating"], off: { electrics: "NONE" }, on: { electrics: "ADD" } },
  { id: "HEATING", label: "Radiators / UFH", groups: ["Electrics & heating"], off: { newRadiators: 0, floorHeating: false }, on: { newRadiators: 1 } },
  { id: "PLUMBING", label: "Plumbing", groups: ["Plumbing"], off: { utilitySink: false, utilityWasher: false, boilerMove: false } },
  { id: "KITCHEN", label: "Kitchen", groups: ["Kitchen", "Kitchen – take out", "Kitchen – put in"], off: { kitchenRefit: false, boilerMove: false }, on: { kitchenRefit: true }, types: ["KITCHEN"] },
  { id: "BATHROOM", label: "Bathroom", groups: ["Bathroom", "Bathroom – take out", "Bathroom – put in", "Plumbing"], off: { bathroomRefit: false }, on: { bathroomRefit: true }, types: ["BATHROOM", "ENSUITE", "WC"] },
  { id: "FLOOR", label: "Flooring", groups: ["Floor & joinery"], off: { flooring: "NONE", kitchenFloor: "NONE" }, on: { flooring: "LAMINATE" } },
  { id: "JOINERY", label: "Skirting & doors", groups: ["Floor & joinery", "Doors & windows"], off: { newSkirting: false, refitSkirting: false, refitArchitraves: false, newDoors: 0, refurbDoors: 0 }, on: { newSkirting: true } },
  { id: "WINDOWS", label: "Windows", groups: ["Doors & windows"], off: { newWindows: 0 }, on: { newWindows: 1 } },
  { id: "PAINT", label: "Painting", groups: ["Painting"], off: { paintCeiling: false, paintWalls: false, paintSkirting: false, paintDoors: false, paintWindows: false, paintStairs: false, paintRadiators: false } },
];

/** The picked jobs, or null when the room is open to every job. */
export function roomJobs(v: Values): string[] | null {
  const j = String(v.jobs ?? "").split(",").map(x => x.trim()).filter(Boolean);
  return j.length ? j : null;
}

/** Room geometry used by every formula. */
export function roomGeometry(r: Pick<RoomInput, "length" | "width" | "height" | "doors" | "windows">) {
  const floor = qty2(r.length * r.width), perimeter = qty2(2 * (r.length + r.width));
  const walls = qty2(Math.max(0, perimeter * r.height - r.doors * 1.9 - r.windows * 1.5)); // door 0.9 × 2.1, window ≈1.5 m²
  const skirting = qty2(Math.max(0, perimeter - r.doors * 0.9));
  return { floor, perimeter, walls, skirting, ceiling: floor };
}

/** The loft conversion lowers the first floor ceilings (new loft floor joists hung lower). */
export function loftLowersCeilings(input: Ctx["input"]) {
  const loft = input.packages.loft;
  return !!loft?.enabled && loft.values.lowerCeiling === true;
}

/** Walls taken down, openings formed and new partitions in a room – priced with the job library's own wall jobs. */
export function roomExtraJobs(room: Pick<RoomInput, "height">, v: Values): { job: string; values: Values }[] {
  const out: { job: string; values: Values }[] = [], o = str(v, "openUp"), L = num(v, "openUpLength");
  if (o === "PARTITION") out.push({ job: "wall_remove", values: { length: L, height: room.height, type: str(v, "openUpWall") || "STUD", makeGood: true } });
  if (o === "STEEL") out.push({ job: "structural_opening", values: { width: L } });
  if (o === "LINTEL") out.push({ job: "lintel_opening", values: { width: Math.min(1.5, L) } });
  if (o === "DOORWAY") out.push({ job: "doorway_new", values: { count: 1, door: "NONE" } });
  const nw = num(v, "newWall");
  if (nw > 0) { out.push({ job: "stud_wall_build", values: { length: nw, height: room.height } }); if (bool(v, "newWallDoor")) out.push({ job: "door_internal", values: { count: 1, lining: true, architrave: true } }); }
  return out;
}

const WET_FROM = ["BATHROOM"], KITCHEN_FROM = ["KITCHEN", "UTILITY"];
/** What a change of use adds: the old room taken out and capped, or new services brought to a room that never had them. */
function buildConversion(ctx: Ctx, room: RoomInput, v: Values, g: ReturnType<typeof roomGeometry>) {
  const from = str(v, "convertFrom") || "SAME", R = room.name, X = "Strip out";
  const isWet = WET.includes(room.type), isKitchen = room.type === "KITCHEN" || room.type === "UTILITY";
  const res = { stripped: false, newWet: false, newKitchen: false };
  if (from === "SAME") return res;
  const tilesAuto = from === "BATHROOM" ? qty2(g.walls * 0.6) : qty2(g.perimeter * 0.3);
  const tiles = num(v, "convertTiles") > 0 ? num(v, "convertTiles") : tilesAuto;
  if (WET_FROM.includes(from) && !isWet) {
    ctx.labour(X, "strip_bathroom", 1, `${R}: the old bathroom suite, boxing & fittings out`); ctx.labour(X, "services_cap", 1, `${R}: old supplies & wastes capped, soil branch sealed`);
    ctx.labour(X, "tile_remove", tiles, `${R}: old bathroom tiles ${fmt(tiles)} m²`, "Remove the old bathroom wall tiles");
    ctx.scope(`${R} (was a bathroom): strip out the old suite and tiles (${fmt(tiles)} m²), cap off the supplies and wastes and seal the soil branch, ready to make good as a ${room.type.toLowerCase()}.`, X);
    res.stripped = true;
  }
  if (KITCHEN_FROM.includes(from) && !(isKitchen && from === (room.type === "UTILITY" ? "UTILITY" : "KITCHEN"))) {
    ctx.labour(X, "strip_kitchen", 1, `${R}: the old ${from === "UTILITY" ? "utility" : "kitchen"} units, worktops & appliances out`);
    if (!isKitchen) ctx.labour(X, "services_cap", 1, `${R}: old sink & appliance supplies, wastes and cooker supply capped`);
    ctx.labour(X, "tile_remove", tiles, `${R}: old splashback tiles ${fmt(tiles)} m²`, "Remove the old splashback tiles");
    ctx.scope(`${R} (was a ${from === "UTILITY" ? "utility room" : "kitchen"}): take out the old units, worktops and appliances and the splashback tiles (${fmt(tiles)} m²)${isKitchen ? "" : ", and cap off the old services"}.`, X);
    res.stripped = true;
  }
  if (isWet && !WET_FROM.includes(from)) {
    // A bathroom where there was none: a new soil connection and Building Control notice.
    if (!bool(v, "newSoilStack")) {
      ctx.material("First fix", "soil_110", 2, "2 × 3 m to reach the stack", "110 mm soil pipe – new bathroom connection");
      ctx.material("First fix", "soil_coupler", 2, "branch & coupler");
      ctx.labour("First fix", "soil_stack_extend", 1, `${R}: new connection to the soil stack (new bathroom)`);
    }
    ctx.assume(`${R}: a new bathroom where there was none – Building Control is notified (drainage & ventilation), and the soil run must reach the stack with a proper fall; a macerator is an alternative if it can't.`);
    res.newWet = true;
  }
  if (isKitchen && !KITCHEN_FROM.includes(from)) {
    ctx.assume(`${R}: a new ${room.type === "UTILITY" ? "utility" : "kitchen"} where there was none – new water, waste and (for a kitchen) cooker circuit are brought to it.`);
    res.newKitchen = true;
  }
  return res;
}

export function buildRoom(ctx: Ctx, room: RoomInput, v: Values) {
  const g = roomGeometry(room);
  const R = room.name;
  const did: string[] = [];
  // First floor rooms under a loft with lowered ceilings: the ceiling is renewed here, once (the loft prices only the rest of the floor).
  const lowered = room.floor === "FIRST" && loftLowersCeilings(ctx.input);
  // Change of use first: the old room out and capped, or new services in.
  const conv = buildConversion(ctx, room, v, g);

  // Kitchen / bathroom refits cover the room's own finishes.
  const kitchenParts = bool(v, "kitchenRefit") && str(v, "kitchenScope") === "PARTS";
  if (kitchenParts) {
    buildKitchenParts(ctx, s => s, { length: room.length, width: room.width, height: room.height, baseRun: num(v, "baseRun"), wallRun: num(v, "wallRun"), tallUnits: num(v, "tallUnits"), island: num(v, "island"),
      grade: str(v, "kitchenGrade"), worktop: str(v, "worktop"), strip: str(v, "kpStrip") as "NONE", stripTiles: bool(v, "kpStripTiles"), stripFloor: str(v, "kpStripFloor") as "NONE",
      units: str(v, "kpUnits") as "NONE", doors: str(v, "kpDoors") as "NONE", doorCount: num(v, "kpDoorCount"), handles: bool(v, "kpHandles"), worktops: str(v, "kpWorktops") as "NONE",
      sink: str(v, "kpSink") as "NONE", splashback: str(v, "kpSplashback") as "NONE", splashArea: num(v, "kpSplashArea"), splashbackTile: str(v, "splashbackTile"), appliances: num(v, "kpAppliances"),
      plumbing: (conv.newKitchen && str(v, "kpPlumbing") !== "NONE" ? "MOVED" : str(v, "kpPlumbing")) as "NONE", dishwasher: bool(v, "dishwasher"), washingMachine: bool(v, "washingMachine"), supplyRun: num(v, "sinkSupplyRun"), wasteRun: num(v, "sinkWasteRun"), pipe: str(v, "pipe") as PipeSystem,
      hood: bool(v, "kpHood"), hoodType: str(v, "hoodType") as "WALL", floor: str(v, "kpFloor"), decorate: str(v, "kpDecorate") as "NONE" }, R);
    if (bool(v, "hobCircuit")) electricsItems(ctx, "First fix", { cooker: 1 }, { label: `${R} hob circuit` });
  }
  if (bool(v, "kitchenRefit") && !kitchenParts) {
    buildKitchen(ctx, s => s, { length: room.length, width: room.width, height: room.height, baseRun: num(v, "baseRun"), wallRun: num(v, "wallRun"),
      tallUnits: num(v, "tallUnits"), island: num(v, "island"), grade: str(v, "kitchenGrade"), worktop: str(v, "worktop"), appliances: num(v, "appliances"),
      splashback: true, points: 0, flooring: str(v, "kitchenFloor"), strip: str(v, "strip") !== "NONE" && !conv.stripped, decorate: !roomJobs(v) || roomJobs(v)!.some(j => j === "PAINT" || j === "PLASTER"), splashbackTile: str(v, "splashbackTile"),
      scope: (str(v, "kitchenScope") || "FULL") as KitchenScope,
      washingMachine: bool(v, "washingMachine"), dishwasher: bool(v, "dishwasher"), hood: bool(v, "hood"), supplyRun: num(v, "sinkSupplyRun"), wasteRun: num(v, "sinkWasteRun"), pipe: str(v, "pipe") as PipeSystem,
      fitBy: (str(v, "kitchenFitBy") || "US") as "US", hob: bool(v, "hobCircuit"), hoodType: str(v, "hoodType") as "WALL" }, R);
  }
  if (bool(v, "boilerMove") && (room.type === "KITCHEN" || room.type === "UTILITY")) {
    const run = num(v, "boilerRun");
    ctx.labour("First fix", "boiler_move", 1, `${R}: move boiler (first 3 m)`);
    if (run > 3) ctx.labour("First fix", "boiler_move_extra", qty2(run - 3), `${fmt(run)} m − 3 m included = ${fmt(run - 3)} m`);
    did.push(`move the boiler (${fmt(run)} m run)`);
  }
  const bathParts = bool(v, "bathroomRefit") && str(v, "bathScope") === "PARTS";
  if (bathParts) {
    buildBathroomParts(ctx, s => s, { length: room.length, width: room.width, height: room.height,
      removeBath: bool(v, "bpRemoveBath"), removeShower: bool(v, "bpRemoveShower"), removeBasin: bool(v, "bpRemoveBasin"), removeWc: bool(v, "bpRemoveWc"), removeTowelRail: bool(v, "bpRemoveTowelRail"),
      removeWallTiles: str(v, "bpRemoveWallTiles") as TileExtent, removeWallTilesArea: num(v, "bpRemoveWallTilesArea"), removeFloor: str(v, "bpRemoveFloor") as "NONE", removeCeiling: bool(v, "bpRemoveCeiling"),
      wallsAfter: str(v, "bpWallsAfter") as "NONE", bath: str(v, "bpBath") as FitChoice, bathType: str(v, "bpBathType") as "ACRYLIC", shower: str(v, "bpShower") as "NONE", showerBy: str(v, "bpShowerBy") as "NEW",
      basin: str(v, "bpBasin") as "NONE", wc: str(v, "bpWc") as FitChoice, towelRail: str(v, "bpTowelRail") as FitChoice, positions: (conv.newWet ? "MOVED" : str(v, "bpPositions")) as "SAME",
      wallTiling: str(v, "bpWallTiling") as TileExtent, wallTilingArea: num(v, "bpWallTilingArea"), floor: str(v, "bpFloor") as "NONE", ceiling: str(v, "bpCeiling") as "NONE",
      extractor: bool(v, "bpExtractor"), ufh: bool(v, "ufh"), decorate: str(v, "bpDecorate") as "NONE", paintWalls: num(v, "bpPaintWalls"),
      wallTileSize: str(v, "wallTileSize"), floorTileSize: str(v, "floorTileSize"), supplyRun: num(v, "supplyRun"), wasteRun: num(v, "soilRun"), pipe: str(v, "pipe") as PipeSystem }, R);
  }
  if (bool(v, "bathroomRefit") && !bathParts) {
    buildBathroom(ctx, s => s, { length: room.length, width: room.width, height: room.height, layout: str(v, "layout") as "BATH",
      grade: str(v, "bathGrade") as "MID", wallTiling: str(v, "wallTiling") as "FULL", floorTiling: bool(v, "floorTiling"), ufh: bool(v, "ufh"),
      towelRail: bool(v, "towelRail"), extractor: true, downlights: 0, strip: str(v, "strip") !== "NONE" && !conv.stripped, ceiling: true, decorate: true,
      wallTileSize: str(v, "wallTileSize"), floorTileSize: str(v, "floorTileSize"), supplyRun: num(v, "supplyRun"), wasteRun: num(v, "soilRun"), pipe: str(v, "pipe") as PipeSystem }, R);
    if (bool(v, "newSoilStack")) {
      ctx.material("First fix", "soil_110", 2, "2 × 3 m to extend the stack", "110 mm soil pipe – stack extension");
      ctx.material("First fix", "soil_coupler", 2, "branch & coupler");
      ctx.labour("First fix", "soil_stack_extend", 1, `${R}: connect to soil stack`);
    }
  }
  if (bathParts && bool(v, "newSoilStack")) {
    ctx.material("First fix", "soil_110", 2, "2 × 3 m to extend the stack", "110 mm soil pipe – stack extension");
    ctx.material("First fix", "soil_coupler", 2, "branch & coupler");
    ctx.labour("First fix", "soil_stack_extend", 1, `${R}: connect to soil stack`);
  }
  if (room.type === "UTILITY" && (bool(v, "utilitySink") || bool(v, "utilityWasher"))) {
    ctx.labour("First fix", "utility_plumbing", 1, `${R}: ${[bool(v, "utilitySink") && "sink", bool(v, "utilityWasher") && "washing machine"].filter(Boolean).join(" & ")}`);
    plumbFixtures(ctx, "First fix", [["UTILITY_SINK", bool(v, "utilitySink") ? 1 : 0], ["WASHING_MACHINE", bool(v, "utilityWasher") ? 1 : 0]], { pipe: str(v, "pipe") as PipeSystem, supplyRun: num(v, "utilityRun"), wasteRun: num(v, "utilityRun"), label: R });
    if (bool(v, "utilitySink")) ctx.material("Second fix", "sink_tap", 1, "utility sink & tap");
    did.push("utility plumbing");
  }
  const oldTiles = bathParts || kitchenParts ? 0 : num(v, "oldTiles");
  if (oldTiles > 0) {
    ctx.labour("Strip out", "tile_remove", oldTiles, `${R} ${fmt(oldTiles)} m²`);
    ctx.material("Strip out", "skip_8yd", Math.max(1, Math.ceil(oldTiles / 40 - 1e-9)), "1 skip per 40 m² of tiles", "Skip for old tiles");
    did.push(`remove ${fmt(oldTiles)} m² of old tiles`);
  }
  const refit = bool(v, "kitchenRefit") || bool(v, "bathroomRefit");
  if (lowered && refit) {
    ctx.labour("Strip out", "ceiling_pull_down", g.ceiling, `${R} ceiling ${fmt(g.ceiling)} m² – lowered with the loft floor`);
    did.push("ceiling lowered with the loft floor");
  }

  if (!refit) {
    // Strip out
    const strip = str(v, "strip");
    if (strip !== "NONE") { stripOut(ctx, "Strip out", strip === "FULL" ? g.floor * 1.5 : g.floor, `${R}: ${strip === "FULL" ? "flooring, skirting & fittings (floor × 1.5)" : "flooring"}`); did.push(strip === "FULL" ? "strip out" : "lift flooring"); }

    // Plastering
    const P = "Plastering", walls = str(v, "walls"), ceiling = lowered ? "REPLACE" : str(v, "ceiling");
    // Part of the walls only (one wall, a chimney breast…) when an area is given.
    const wallsArea = num(v, "wallsArea") > 0 ? qty2(Math.min(g.walls, num(v, "wallsArea"))) : g.walls, partWalls = wallsArea < g.walls;
    const beads = room.windows * 3; // reveals
    let newPlaster = 0;
    switch (walls) {
      case "MAKE_GOOD": makeGood(ctx, P, wallsArea, `${R} walls${partWalls ? " (part)" : ""}`); did.push("make good walls"); break;
      case "SKIM": skim(ctx, P, wallsArea, `${R} walls${partWalls ? " (part)" : ""}`, { beads }); newPlaster += wallsArea; did.push("skim walls"); break;
      case "BOND_SKIM": bondAndSkim(ctx, P, wallsArea, `${R} walls${partWalls ? " (part)" : ""}`, beads); newPlaster += wallsArea; did.push("bond and skim walls"); break;
      case "HACK_OFF":
        ctx.labour("Strip out", "hack_off_plaster", wallsArea, `${R} walls ${fmt(wallsArea)} m²`);
        ctx.material("Strip out", "skip_8yd", Math.max(1, Math.ceil(wallsArea / 60)) , `1 skip per 60 m² of plaster`, "Skip for plaster waste");
        bondAndSkim(ctx, P, wallsArea, `${R} walls${partWalls ? " (part)" : ""}`, beads); newPlaster += wallsArea; did.push("hack off and re-plaster walls"); break;
      case "DRYLINE": boardAndSkim(ctx, P, wallsArea, `${R} walls${partWalls ? " (part)" : ""}`, { fixing: "dab", beads }); newPlaster += wallsArea; did.push("dry-line walls"); break;
      case "LATH":
        ctx.labour("Strip out", "lath_strip", wallsArea, `${R} walls ${fmt(wallsArea)} m²`);
        ctx.material("Strip out", "skip_8yd", Math.max(1, Math.ceil(wallsArea / 50)), `1 skip per 50 m² of lath & plaster`, "Skip for lath & plaster waste");
        boardAndSkim(ctx, P, wallsArea, `${R} walls${partWalls ? " (part)" : ""}`, { beads }); newPlaster += wallsArea; did.push("strip the old lath & plaster, board and skim walls"); break;
    }
    switch (ceiling) {
      case "SKIM": skim(ctx, P, g.ceiling, `${R} ceiling`); newPlaster += g.ceiling; did.push("skim ceiling"); break;
      case "OVERBOARD": boardAndSkim(ctx, P, g.ceiling, `${R} ceiling`); newPlaster += g.ceiling; did.push("overboard ceiling"); break;
      case "REPLACE":
        ctx.labour("Strip out", "ceiling_pull_down", g.ceiling, `${R} ceiling ${fmt(g.ceiling)} m²${lowered ? " – lowered with the loft floor" : ""}`);
        boardAndSkim(ctx, P, g.ceiling, `${R} ceiling`); newPlaster += g.ceiling; did.push(lowered ? "new lowered ceiling (with the loft)" : "replace ceiling"); break;
    }
    if (bool(v, "coving")) {
      const lengths = Math.ceil(g.perimeter * 1.1 / 3 - 1e-9);
      ctx.material(P, "coving", lengths, `${fmt(g.perimeter)} m × 1.1 ÷ 3 m`);
      ctx.material(P, "coving_adhesive", Math.ceil(lengths / 3), "1 tube per 3 lengths");
      ctx.labour(P, "skirting_fit", g.perimeter, `${fmt(g.perimeter)} m coving`, "Fit coving");
      did.push("new coving");
    }

    // Joinery
    if (bool(v, "newSkirting")) { skirting(ctx, "Second fix", g.skirting); did.push("new skirting"); }
    else if (bool(v, "refitSkirting")) { ctx.labour("Second fix", "skirting_refit", g.skirting, `${R} ${fmt(g.skirting)} m`); ctx.material("Second fix", "gripfill", Math.ceil(g.skirting / 10 - 1e-9), "1 tube per 10 m"); did.push("take off and refit the skirting"); }
    if (bool(v, "refitArchitraves") && room.doors) { ctx.labour("Second fix", "architrave_refit", room.doors, `${room.doors} door${room.doors > 1 ? "s" : ""}`); did.push("refit the architraves"); }

    // Painting
    const paintWalls = bool(v, "paintWalls"), paintCeiling = bool(v, "paintCeiling") || lowered;
    const fitted = num(v, "newDoors"), totalDoors = Math.max(room.doors, fitted);
    const doorsToPaint = bool(v, "paintDoors") ? totalDoors : 0;
    const parts = doorsToPaint ? doorPartsFor(totalDoors, fitted, { leaves: str(v, "doorLeaves"), frames: str(v, "doorFrames"), architraves: str(v, "architraves"),
      leavesNew: num(v, "doorLeavesNew"), framesNew: num(v, "doorFramesNew"), architravesNew: num(v, "architravesNew") }) : undefined;
    const wc = str(v, "windowCondition"), winPaint = bool(v, "paintWindows") ? room.windows : 0, stairs = bool(v, "paintStairs") ? 1 : 0;
    paint(ctx, "Decoration", {
      label: R,
      ceilings: paintCeiling ? g.ceiling : 0,
      walls: paintWalls ? (num(v, "paintWallsArea") > 0 ? qty2(Math.min(g.walls, num(v, "paintWallsArea"))) : g.walls) : 0,
      skirting: bool(v, "paintSkirting") ? g.skirting : 0,
      doorParts: parts, windows: winPaint, windowsNew: wc === "NEW" ? winPaint : 0, windowsStrip: wc === "STRIP" ? winPaint : 0, stairs,
      skirtingNew: bool(v, "newSkirting"), radiators: bool(v, "paintRadiators") ? room.radiators : 0,
      newPlaster: Math.min(newPlaster, (paintWalls ? (num(v, "paintWallsArea") > 0 ? Math.min(g.walls, num(v, "paintWallsArea")) : g.walls) : 0) + (paintCeiling ? g.ceiling : 0)),
      featureWalls: paintWalls ? num(v, "featureWalls") : 0,
      prep: str(v, "prep") as "STANDARD" | "HEAVY", system: str(v, "paintSystem"), wood: str(v, "woodPaint") as "STANDARD" | "PREMIUM",
      coats: Number(str(v, "coats")), mistCoat: bool(v, "mistCoat"),
    });
    const doorText = parts ? (() => {
      const split = (nw: number, old: number, what: string) => nw && old ? `${what} (${nw} new, ${old} existing)` : `${nw ? "new " : ""}${what}`;
      const allNew = parts.leavesOld + parts.framesOld + parts.architravesOld === 0, allOld = parts.leavesNew + parts.framesNew + parts.architravesNew === 0;
      const d = `door${totalDoors > 1 ? "s" : ""}`;
      return allNew ? `${totalDoors > 1 ? `${totalDoors} ` : ""}new ${d}, frames & architraves (full paint system)` : allOld ? `${d}, frames & architraves`
        : [split(parts.leavesNew, parts.leavesOld, d), split(parts.framesNew, parts.framesOld, "frames"), split(parts.architravesNew, parts.architravesOld, "architraves")].join(", ");
    })() : "";
    const painted = [paintCeiling && "ceiling", paintWalls && "walls", bool(v, "paintSkirting") && (bool(v, "newSkirting") ? "new skirting" : "skirting"), doorText,
      winPaint && (wc === "NEW" ? "new windows" : wc === "STRIP" ? "windows (stripped back)" : "windows"), bool(v, "paintRadiators") && room.radiators && "radiators", stairs && "staircase"].filter(Boolean);
    if (painted.length) did.push(`paint ${painted.join(", ")}${str(v, "prep") === "HEAVY" ? " (heavy preparation)" : ""}`);

    // Flooring
    const fl = str(v, "flooring");
    if (fl !== "NONE") {
      const sub = str(v, "subfloor");
      if (sub === "LEVEL") { ctx.material("Second fix", "latex_leveller", Math.ceil(g.floor / 4 - 1e-9), `${fmt(g.floor)} m² ÷ 4 m² per bag`); ctx.labour("Second fix", "floor_level", g.floor, `${R} ${fmt(g.floor)} m²`); }
      if (sub === "PLY") { ctx.material("Second fix", "ply_6", Math.ceil(g.floor * 1.1 / 2.98 - 1e-9), `${fmt(g.floor)} m² × 1.1 ÷ 2.98 m²`); ctx.material("Second fix", "flooring_screws", 1, "1 box"); ctx.labour("Second fix", "ply_overlay", g.floor, `${R} ${fmt(g.floor)} m²`); }
      if (sub === "RELAY") { ctx.material("Strip out", "floorboard_18", Math.ceil(g.floor * 1.1 / 0.72 - 1e-9), `${fmt(g.floor)} m² × 1.1 ÷ 0.72 m²`); ctx.material("Strip out", "flooring_screws", 1, "1 box"); ctx.labour("Strip out", "floor_relay", g.floor, `${R} ${fmt(g.floor)} m²`); }
      flooring(ctx, "Second fix", g.floor, fl, { perimeter: g.skirting, doors: room.doors });
      did.push(`${sub === "LEVEL" ? "level the floor and lay " : sub === "PLY" ? "ply-line the old boards and lay " : sub === "RELAY" ? "re-board the floor and lay " : ""}${flooringOptions.find(([k]) => k === fl)?.[1].toLowerCase()} floor`);
    }
  }

  // Electrics, heating, doors, windows (all room types). Refits always include their electrics.
  const el = str(v, "electrics");
  // A refit brings its own electrics, except a kitchen installed onto the existing services.
  const installOnly = bool(v, "kitchenRefit") && str(v, "kitchenScope") === "INSTALL";
  // A bathroom priced part by part only gets electrics when they are chosen for the room.
  const mode = el !== "NONE" ? el : refit && !installOnly && !bathParts && !kitchenParts ? "ADD" : "NONE";
  if (mode === "SWAP") {
    // Like for like: same positions, existing cables and boxes; only the accessories and light fittings change.
    const fin = str(v, "swapFinish") || "socket_double", sw = fin === "socket_double" ? "light_switch" : fin.replace("socket_", "switch_");
    const sockets = num(v, "sockets") + num(v, "usbSockets") + num(v, "outdoorSockets"), switches = num(v, "switches") + num(v, "dimmers"), spurs = num(v, "spurs") + num(v, "fanIsolators");
    const lights = num(v, "pendants") + num(v, "downlights") + num(v, "wallLights") + num(v, "outside");
    const acc = sockets + switches + spurs;
    if (sockets) ctx.material("Second fix", fin, sockets, `${R}: ${sockets} socket${sockets > 1 ? "s" : ""}`);
    if (switches) ctx.material("Second fix", sw, switches, `${R}: ${switches} switch${switches > 1 ? "es" : ""}`);
    if (spurs) ctx.material("Second fix", "fused_spur", spurs, `${R}: ${spurs} spur${spurs > 1 ? "s" : ""} / isolators`);
    if (acc) ctx.labour("Second fix", "elec_accessory_swap", acc, `${R}: ${acc} sockets, switches & spurs`);
    if (lights) {
      if (str(v, "fittingsBy") === "US") { if (num(v, "pendants")) ctx.material("Second fix", "pendant_fitting", num(v, "pendants"), `${num(v, "pendants")} pendants`); if (num(v, "downlights")) ctx.material("Second fix", "downlight", num(v, "downlights"), `${num(v, "downlights")} downlights`); if (num(v, "wallLights")) ctx.material("Second fix", "wall_light_fitting", num(v, "wallLights"), `${num(v, "wallLights")} wall lights`); }
      ctx.labour("Second fix", "light_fitting_swap", lights, `${R}: ${lights} light fitting${lights > 1 ? "s" : ""}`);
    }
    if (acc || lights) did.push(`change ${[acc && `${acc} sockets, switches & spurs`, lights && `${lights} light fittings`].filter(Boolean).join(" and ")} like for like (existing cables)`);
  } else if (mode !== "NONE") {
    const spec: ElecSpec = Object.fromEntries(elecItems.map(i => [i.key, num(v, i.key)]));
    if (electricsItems(ctx, "First fix", spec, { label: R, rewire: mode === "REWIRE", fittingsByClient: str(v, "fittingsBy") !== "US" })) did.push(`${mode === "REWIRE" ? "rewire" : "electrics"}: ${elecSummary(spec)}`);
  }
  else if (lowered) {
    const lights = Math.max(1, num(v, "pendants") + num(v, "downlights"));
    ctx.labour("First fix", "elec_reposition", lights, `${R}: ${lights} light point${lights > 1 ? "s" : ""} dropped to the new ceiling`);
  }
  if (bool(v, "floorHeating") && !(refit && bool(v, "ufh"))) { electricUfh(ctx, "First fix", g.floor, room.type === "KITCHEN" || room.type === "UTILITY" ? 0.6 : 0.8, R); did.push("electric underfloor heating with thermostat and floor sensor"); }
  const nr = num(v, "newRadiators");
  if (nr) {
    const rt = str(v, "radType") || "radiator", swap = str(v, "radWork") === "SWAP", plural = nr > 1 ? "s" : "";
    if (!swap) radiators(ctx, "First fix", nr, 4, rt);
    else {
      if (rt !== "CLIENT") ctx.material("First fix", rt, nr, `${nr} radiator${plural}`);
      ctx.material("First fix", "rad_valves", nr, `${nr} pair${plural}`); ctx.material("First fix", "inhibitor", 1, "refill");
      ctx.labour("First fix", "radiator_replace", nr, `${R}: ${nr} radiator${plural} swapped like for like`);
    }
    did.push(swap ? `swap ${nr} radiator${plural} like for like` : `${nr} new radiator${plural}`);
  }
  if (num(v, "newDoors")) {
    const nd = num(v, "newDoors"), keepFrames = str(v, "doorFit") === "KEEP", byClient = str(v, "doorBy") === "CLIENT", pl = nd > 1 ? "s" : "";
    if (keepFrames) {
      if (!byClient) ctx.material("Second fix", str(v, "doorType"), nd, `${nd} door${pl}`);
      ctx.material("Second fix", "hinges_pair", Math.ceil(nd * 1.5), `${nd} × 3 hinges`); if (!byClient) ctx.material("Second fix", "handle_set", nd, `${nd} set${pl}`);
      ctx.labour("Second fix", "door_hang_only", nd, `${R}: ${nd} door${pl} hung in the existing frames`);
    } else newDoors(ctx, "Second fix", nd, str(v, "doorType"), { paint: false, label: R, doorByClient: byClient });
    did.push(`${nd} new door${pl}${byClient ? " (supplied by the client)" : ""}${keepFrames ? " hung in the existing frames" : ""}`);
  }
  if (num(v, "refurbDoors")) { ctx.labour("Second fix", "door_refurb", num(v, "refurbDoors"), `${num(v, "refurbDoors")} doors`); did.push(`refurbish ${num(v, "refurbDoors")} door${num(v, "refurbDoors") > 1 ? "s" : ""}`); }
  const nw = num(v, "newWindows");
  if (nw) {
    fitWindows(ctx, "First fix", nw, str(v, "windowType") === "ALU" ? "window_alu" : "window_upvc", "windows");
    did.push(`${nw} new window${nw > 1 ? "s" : ""}`);
  }

  if (did.length && !refit) ctx.scope(`${R} (${fmt(room.length)} × ${fmt(room.width)} m): ${did.join(", ")}.`);
  else if (did.length) ctx.scope(`${R}: also ${did.join(", ")}.`);
}
