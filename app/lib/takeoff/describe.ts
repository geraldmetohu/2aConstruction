/**
 * "Describe the job": turns a plain-English description ("convert the bathroom into a bedroom, knock through from the
 * kitchen to the dining room, re-tile the front of the roof") into rooms, projects and library jobs to set up.
 * Free and private: it runs here on the job library's own words – nothing is sent anywhere. Every suggestion is shown
 * to the user to tick before anything is added, and everything stays editable.
 */
import { newRoom, type RoomInput, type TakeoffInput } from "./schema";
import { searchJobs, smallJobById } from "./small-jobs";

type Works = Record<string, string | number | boolean>;
export interface Suggestion {
  id: string;
  kind: "ROOM" | "PROJECT" | "JOB";
  /** What it is, in plain words, e.g. "Bathroom → bedroom: strip out, cap, then make good". */
  label: string;
  /** The words it was found from. */
  from: string;
  room?: { type: RoomInput["type"]; name: string; works: Works; size?: { length: number; width: number } };
  pkg?: { id: string; label: string; values: Works };
  job?: { id: string; label: string; values: Works; area?: string };
}

// ---------------------------------------------------------------- Words
const ROOM_WORDS: [RegExp, RoomInput["type"], string][] = [
  [/\ben[- ]?suite\b/, "ENSUITE", "En-suite"], [/\b(downstairs )?(wc|toilet|cloakroom|loo)\b/, "WC", "WC"],
  [/\b(bathroom|shower ?room|wet ?room)\b/, "BATHROOM", "Bathroom"], [/\butility\b/, "UTILITY", "Utility"], [/\bkitchen\b/, "KITCHEN", "Kitchen"],
  [/\b(bed ?room|nursery|box ?room)\b/, "BEDROOM", "Bedroom"], [/\b(living ?room|lounge|reception|sitting ?room|front room|family room)\b/, "LIVING", "Living room"],
  [/\bdining( room)?\b/, "DINING", "Dining room"], [/\b(hall|hallway)\b/, "HALL", "Hall"], [/\blanding\b/, "LANDING", "Landing"],
  [/\b(stairs|staircase)\b/, "STAIRS", "Stairs"], [/\b(office|study)\b/, "OFFICE", "Office"],
];
const WET = new Set<RoomInput["type"]>(["BATHROOM", "ENSUITE", "WC"]);
const FROM_KIND = (t: RoomInput["type"]) => WET.has(t) ? "BATHROOM" : t === "KITCHEN" ? "KITCHEN" : t === "UTILITY" ? "UTILITY" : "DRY";
const NUM_WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };
const num = (s: string) => NUM_WORDS[s] ?? Number(s);
const roomsIn = (c: string) => ROOM_WORDS.map(([re, type, name]) => { const m = re.exec(c); return m ? { type, name, at: m.index } : null; }).filter(Boolean).sort((a, b) => a!.at - b!.at) as { type: RoomInput["type"]; name: string; at: number }[];

/** Sentences and "and / then / also" parts, each read on its own; a follow-on ("it's load bearing", "tiles only", "quartz") joins the part before it. */
function clauses(text: string) {
  const parts = text.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ")
    .split(/[.;\n!?]+|,(?![^(]*\))| and then | then | also | plus | as well as /).map(s => s.trim()).filter(s => s.length > 1)
    .flatMap(s => s.split(/ and (?=(?:a |an |the |new |re|replace|fit|paint|knock|remove|take|add|build|install|change|convert|turn|lay|skim|plaster|rewire|put|move|open|split|vault|raise|swap)\b)/));
  const out: string[] = [];
  for (const p of parts) {
    const followOn = /^(it'?s|it is|its|which|that'?s|that is|this is|they'?re|both|with|including|in (the|a)|on (the|a)|only|just|nothing else|tiles only|all of it|load[- ]?bearing|structural)\b/.test(p) || p.split(" ").length <= 2;
    if (followOn && out.length) out[out.length - 1] += ` ${p}`; else out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------- Room work from words
function roomWork(c: string, type: RoomInput["type"]): Works {
  const w: Works = {};
  const any = (re: RegExp) => re.test(c);
  if (WET.has(type)) {
    const full = any(/\b(new|full|complete|refit|refurb|renovat|redo|modern|replace|install|fit)\w*\b.*\b(bathroom|en[- ]?suite|shower ?room|wet ?room|wc|toilet|cloakroom)\b|\b(bathroom|en[- ]?suite|shower ?room)\b.*\b(refit|refurb|renovat|redo|makeover)/);
    const parts = any(/\b(only|just)\b/) || any(/\b(floor|wall) tiles?\b|\bbasin|\bsink|\btoilet|\bwc\b(?! room)|\bshower\b(?! ?room)|\bbath\b(?! ?room)|towel rail|vanity/) && !(full && !any(/\b(only|just)\b/));
    if (!parts && full) { w.bathroomRefit = true; if (any(/walk[- ]in/)) w.layout = "WALK_IN"; else if (any(/shower (room|only|enclosure)|wet ?room/)) w.layout = "SHOWER"; }
    else if (parts) {
      Object.assign(w, { bathroomRefit: true, bathScope: "PARTS" });
      if (any(/floor/)) Object.assign(w, { bpRemoveFloor: "TILES", bpFloor: any(/lvt|vinyl/) ? (any(/lvt/) ? "LVT" : "VINYL") : "TILES" });
      if (any(/wall tiles?|retile|re-tile|tiles? (on|to) the walls/)) Object.assign(w, { bpRemoveWallTiles: any(/half/) ? "HALF" : "FULL", bpWallsAfter: "BOARD", bpWallTiling: any(/half/) ? "HALF" : "FULL" });
      if (any(/basin|sink/)) Object.assign(w, { bpRemoveBasin: true, bpBasin: any(/vanity/) ? "VANITY" : any(/(client|their own|supplied)/) ? "CLIENT" : "PEDESTAL" });
      if (any(/toilet|\bwc\b/)) Object.assign(w, { bpRemoveWc: true, bpWc: any(/(client|their own|supplied)/) ? "CLIENT" : "NEW" });
      if (any(/\bbath\b(?! ?room)/) && !any(/shower over/)) Object.assign(w, any(/(bath) (out|removed)|remove the bath|replace the bath with/) ? { bpRemoveBath: true } : { bpRemoveBath: true, bpBath: "NEW" });
      if (any(/shower/)) Object.assign(w, { bpRemoveShower: any(/(new|replace|change)/) && !any(/bath (out|removed)/), bpShower: any(/walk[- ]in/) ? "WALK_IN" : any(/quadrant/) ? "QUADRANT" : any(/over (the )?bath/) ? "OVER_BATH" : "TRAY" });
      if (any(/towel rail/)) w.bpTowelRail = "NEW";
      if (any(/\bfan\b|extract/)) w.bpExtractor = true;
    }
  }
  if (type === "KITCHEN" || type === "UTILITY") {
    const full = any(/\b(new|full|complete|refit|whole|replace|install|fit|modern|redo)\w*\b.*\bkitchen\b|kitchen (refit|fit|makeover)/);
    const parts = any(/worktops?|doors?|fronts?|\btap\b|\bsink\b|splash ?back|appliances?/) && !(full && !any(/\b(only|just)\b/));
    if (!parts && full && type === "KITCHEN") w.kitchenRefit = true;
    if (parts) {
      Object.assign(w, { kitchenRefit: true, kitchenScope: "PARTS" });
      if (any(/worktops?/)) Object.assign(w, { kpStrip: "WORKTOPS", kpWorktops: any(/(client|their own|supplied)/) ? "CLIENT" : "NEW", worktop: any(/quartz/) ? "QUARTZ" : any(/(oak|wood)/) ? "WOOD" : "LAMINATE" });
      if (any(/doors?|fronts?/)) Object.assign(w, { kpDoors: any(/(client|their own|supplied)/) ? "CLIENT" : "NEW" });
      if (any(/\bsink\b/)) w.kpSink = "NEW"; else if (any(/\btap\b/)) w.kpSink = "TAP";
      if (any(/splash ?back/)) Object.assign(w, { kpSplashback: "RUN", kpStripTiles: true });
      const ap = /(\d+|two|three|four|five) appliances?/.exec(c); if (ap) w.kpAppliances = num(ap[1]); else if (any(/appliances?/)) w.kpAppliances = 3;
    }
  }
  // Finishes and services in any room
  if (any(/\b(hack off|re-?plaster)\b/)) w.walls = "HACK_OFF"; else if (any(/\b(skim|plaster)/)) w.walls = "SKIM"; else if (any(/make good|fill/)) w.walls = "MAKE_GOOD";
  if (any(/ceiling/) && any(/(replace|new|pull down|take down|collapsed)/) && !any(/vault/)) w.ceiling = "REPLACE"; else if (any(/ceiling/) && any(/skim|plaster|artex/)) w.ceiling = "SKIM";
  if (any(/\brewire\b/)) w.electrics = "REWIRE";
  else if (any(/(change|swap|replace|new) (the )?(sockets?|switches|face ?plates?|light fittings?)/) && !any(/(extra|more|additional|add)/)) w.electrics = "SWAP";
  else if (any(/\b(sockets?|spot ?lights?|down ?lights?|lights?|switches)\b/) && any(/(extra|more|add|new|additional|fit)/)) w.electrics = "ADD";
  if (any(/\bcarpet/)) w.flooring = "CARPET"; else if (any(/\blaminate/)) w.flooring = "LAMINATE"; else if (any(/engineered|oak floor|wood floor/)) w.flooring = "ENGINEERED"; else if (any(/\blvt\b/) && !WET.has(type)) w.flooring = "LVT";
  else if (any(/(new )?floor ?(ing)?\b/) && any(/(new|lay|replace)/) && !WET.has(type) && type !== "KITCHEN") w.flooring = "LAMINATE";
  const rad = /(\d+|a|an|one|two|three) (new )?radiators?/.exec(c); if (rad) w.newRadiators = num(rad[1]); else if (any(/radiator/) && any(/(new|replace|swap|change)/)) w.newRadiators = 1;
  if (any(/radiator/) && any(/(swap|replace|change)/)) w.radWork = "SWAP";
  const dr = /(\d+|a|an|one|two|three|four|five) (new )?(internal )?doors?\b/.exec(c); if (dr && !any(/kitchen doors|cupboard|wardrobe|front door|patio|french|bi-?fold/)) w.newDoors = num(dr[2] ? dr[1] : dr[1]);
  if (any(/skirting/)) w.newSkirting = true;
  if (any(/\b(paint|decorat)/)) { w.paintWalls = true; w.paintCeiling = true; }
  return w;
}

// ---------------------------------------------------------------- Projects & library jobs
const PROJECTS: [RegExp, string, string, (c: string) => Works][] = [
  [/\bloft\b|dormer|hip[- ]to[- ]gable|mansard/, "loft", "Loft conversion", c => ({ ...(/hip[- ]to[- ]gable/.test(c) ? { loftType: "HIP_TO_GABLE" } : /mansard/.test(c) ? { loftType: "MANSARD" } : /velux|roof ?light/.test(c) && !/dormer/.test(c) ? { loftType: "VELUX" } : {}) })],
  [/\bextension\b|side return|wrap ?around|build out the back/, "extension", "Extension", c => { const dbl = /(double|two)[- ]stor(e)?y/.test(c); return { ...(/side return/.test(c) ? { extType: "SIDE_RETURN" } : /wrap ?around/.test(c) ? { extType: dbl ? "WRAP_DOUBLE_REAR" : "WRAPAROUND" } : /\bside\b/.test(c) ? { extType: dbl ? "DOUBLE_SIDE" : "SIDE" } : dbl ? { extType: "DOUBLE" } : {}) }; }],
  [/garage conversion|convert the garage|garage into/, "conversion", "Garage conversion", () => ({})],
  [/\b(re-?roof|retile|re-tile the roof|new roof|roof tiles|slates?|roof)\b(?!.*\b(light|window|lantern)\b)/, "roofing", "Roof", c => ({
    ...(/front/.test(c) ? { slopes: "FRONT" } : /(rear|back)/.test(c) ? { slopes: "REAR" } : {}),
    ...(/(tiles only|just the tiles|only the tiles|nothing else)/.test(c) ? { battens: "KEEP" } : {}),
    ...(/rafters?/.test(c) ? { structure: /(new|renew|replace all)/.test(c) ? "RENEW" : "REPAIR", rafterRepair: 8 } : {}),
    ...(/insulat/.test(c) ? { rafterInsulation: /warm roof|over the rafters/.test(c) ? "OVER" : "BETWEEN" } : {}),
    ...(/flat roof/.test(c) ? {} : {}) })],
  [/\bwindows?\b|sash|double glaz|triple glaz/, "windows", "Windows & doors", c => {
    const n = /(\d+|two|three|four|five|six|seven|eight|nine|ten|twelve) (new )?(\w+ )?windows?/.exec(c);
    return { windows: n ? num(n[1]) : 0, ...(/sash/.test(c) && !/(overhaul|repair|re-?cord)/.test(c) ? { type: "SASH" } : /alu/.test(c) ? { type: "ALU" } : {}),
      ...(/(misted|glass only|broken glass|sealed unit)/.test(c) ? { glassOnly: n ? num(n[1]) : 2, windows: 0 } : {}), ...(/(overhaul|repair|re-?cord).*sash|sash.*(overhaul|repair|re-?cord)/.test(c) ? { sashOverhaul: n ? num(n[1]) : 2, windows: 0 } : {}) };
  }],
  [/front door|bi-?fold|french doors|patio doors?|sliding doors?/, "windows", "Windows & doors", c => ({ ...(/front door/.test(c) ? { front: "COMPOSITE" } : {}), ...(/bi-?fold/.test(c) ? { rear: "BIFOLD" } : /french|patio/.test(c) ? { rear: "FRENCH" } : /sliding/.test(c) ? { rear: "SLIDING" } : {}) })],
  [/\b(render|pebble ?dash|masonry paint|external wall insulation|ewi)\b/, "external", "Render / outside walls", () => ({})],
  [/\b(boiler|combi|central heating|heat pump)\b/, "heating", "Boiler & heating", c => ({ ...(/heat pump/.test(c) ? { heatPump: true } : {}) })],
  [/\b(patio|fence|fencing|turf|lawn|decking|driveway|garden)\b/, "garden", "Garden & landscaping", () => ({})],
  [/\b(garden room|garden office|summer ?house|outbuilding)\b/, "outbuilding", "Garden room", () => ({})],
  [/\b(solar|ev charger|battery)\b/, "energy", "Solar, EV & insulation", () => ({})],
  [/\b(air ?con|air conditioning)\b/, "aircon", "Air conditioning", () => ({})],
  [/\b(wardrobes?|alcove|media wall)\b/, "joinery", "Wardrobes & joinery", () => ({})],
  [/\b(damp|dpc|rising damp|repoint)\b/, "damp", "Damp & repairs", () => ({})],
  [/\b(basement|cellar)\b/, "basement", "Basement / cellar", () => ({})],
];
/** Phrases that mean one library job, checked before the projects (they are more specific). */
const JOBS: [RegExp, string, (c: string) => Works][] = [
  [/vault(ed)? (the )?ceiling|open (the )?(room|ceiling) up (in)?to the roof|cathedral ceiling/, "vaulted_ceiling", c => ({ ...(/steel|ridge beam/.test(c) ? { support: "STEEL" } : {}) })],
  [/raise (the )?roof|roof higher|increase the height|higher ceiling/, "raise_roof", (c): Works => { const m = /by (\d+(?:\.\d+)?) ?(m|metres?|cm)/.exec(c); return m ? { raise: m[2] === "cm" ? Number(m[1]) / 100 : Number(m[1]) } : {}; }],
  [/chimney breast/, "chimney_breast", () => ({})],
  [/consumer unit|fuse ?(box|board)/, "consumer_unit", () => ({})],
  [/\beicr\b|electrical (test|certificate|inspection)/, "eicr", () => ({})],
  [/\bleak\b/, "leak_repair", () => ({})],
  [/\bskip\b/, "skip", () => ({})],
  [/\bscaffold/, "scaffold", () => ({})],
  [/misted|glass only|sealed units?/, "glass_units", () => ({})],
  [/(velux|roof window)(?!.*loft)/, "roof_window", () => ({})],
  [/\b(gutters?|downpipes?|guttering)\b/, "gutters", () => ({})],
  [/fascias?|soffits?/, "fascia_soffit", () => ({})],
  [/flat roof/, "flat_roof", () => ({})],
  [/\bstaircase\b|new stairs/, "staircase_replace", () => ({})],
  [/\bev charger\b/, "ev_charger", () => ({})],
];

let seq = 0;
const sid = () => `d${Date.now().toString(36)}${(seq++).toString(36)}`;
const labelWorks = (w: Works) => {
  const parts: string[] = [];
  if (w.convertFrom && w.convertFrom !== "SAME") parts.push(`was a ${String(w.convertFrom).toLowerCase() === "dry" ? "dry room" : String(w.convertFrom).toLowerCase()}`);
  if (w.bathroomRefit) parts.push(w.bathScope === "PARTS" ? "bathroom – chosen parts" : "full bathroom refit");
  if (w.kitchenRefit) parts.push(w.kitchenScope === "PARTS" ? "kitchen – chosen parts" : "new kitchen");
  if (w.openUp && w.openUp !== "NONE") parts.push(w.openUp === "STEEL" ? "load-bearing wall out (steel)" : w.openUp === "DOORWAY" ? "new doorway" : w.openUp === "LINTEL" ? "new opening (lintel)" : "wall taken down");
  if (Number(w.newWall) > 0) parts.push("new partition");
  if (w.walls) parts.push(w.walls === "HACK_OFF" ? "re-plaster" : w.walls === "SKIM" ? "skim" : "make good");
  if (w.ceiling) parts.push(w.ceiling === "REPLACE" ? "new ceiling" : "skim ceiling");
  if (w.electrics) parts.push(w.electrics === "REWIRE" ? "rewire" : w.electrics === "SWAP" ? "change fittings" : "extra electrics");
  if (w.flooring) parts.push(String(w.flooring).toLowerCase().replace("_", " ") + " floor");
  if (w.newRadiators) parts.push(`${w.newRadiators} radiator${Number(w.newRadiators) > 1 ? "s" : ""}`);
  if (w.newDoors) parts.push(`${w.newDoors} door${Number(w.newDoors) > 1 ? "s" : ""}`);
  if (w.paintWalls) parts.push("decorate");
  return parts.join(", ");
};

/** Read a description and suggest what to set up. Nothing is added until the user ticks and confirms. */
export function describeJob(text: string): Suggestion[] {
  const out: Suggestion[] = [];
  const rooms = new Map<string, Suggestion>(); // one card per room name
  const addRoom = (type: RoomInput["type"], name: string, works: Works, from: string, size?: { length: number; width: number }) => {
    const prev = rooms.get(name);
    if (prev) { Object.assign(prev.room!.works, works); prev.from += `; ${from}`; prev.label = `${name}: ${labelWorks(prev.room!.works) || "work to choose"}`; if (size) prev.room!.size = size; return prev; }
    const s: Suggestion = { id: sid(), kind: "ROOM", label: "", from, room: { type, name, works: { ...works }, size } };
    s.label = `${name}: ${labelWorks(s.room!.works) || "work to choose"}`;
    rooms.set(name, s); out.push(s); return s;
  };
  const pkgs = new Map<string, Suggestion>();
  const addPkg = (id: string, label: string, values: Works, from: string) => {
    const prev = pkgs.get(id);
    if (prev) { Object.assign(prev.pkg!.values, values); prev.from += `; ${from}`; return; }
    const s: Suggestion = { id: sid(), kind: "PROJECT", label, from, pkg: { id, label, values } }; pkgs.set(id, s); out.push(s);
  };
  const jobs = new Set<string>();
  const addJob = (id: string, values: Works, from: string, area?: string) => {
    const def = smallJobById.get(id); if (!def || jobs.has(id)) return; jobs.add(id);
    out.push({ id: sid(), kind: "JOB", label: def.label, from, job: { id, label: def.label, values, area } });
  };

  let lastRoom: { type: RoomInput["type"]; name: string } | null = null;
  for (const c of clauses(text)) {
    let found = roomsIn(c);
    // Whole-house rewire / decorate: the usual rooms of a house.
    if (/\b(rewire|decorate|paint)\b.*\b(house|flat|home|property|throughout|everywhere)\b/.test(c) && !found.length) {
      const beds = /(\d+|two|three|four|five) bed/.exec(c), n = beds ? num(beds[1]) : 3;
      const w: Works = /rewire/.test(c) ? { electrics: "REWIRE", walls: "MAKE_GOOD" } : { paintWalls: true, paintCeiling: true };
      for (const [t, name] of [["LIVING", "Living room"], ["KITCHEN", "Kitchen"], ["HALL", "Hall"], ["LANDING", "Landing"], ["BATHROOM", "Bathroom"]] as [RoomInput["type"], string][]) addRoom(t, name, { ...w }, c);
      for (let i = 0; i < Math.min(n, 6); i++) addRoom("BEDROOM", n > 1 ? `Bedroom ${i + 1}` : "Bedroom", { ...w }, c);
      continue;
    }
    // No room named: the work belongs to the room just mentioned ("…bathroom floor, and a new basin").
    if (!found.length && lastRoom && Object.keys(roomWork(c, lastRoom.type)).length && !PROJECTS.some(([re]) => re.test(c)) && !JOBS.some(([re]) => re.test(c))) found = [{ ...lastRoom, at: 0 }];
    const size = /(\d+(?:\.\d+)?) ?(?:m )?(?:x|by|×) ?(\d+(?:\.\d+)?) ?m?/.exec(c);
    const dims = size ? { length: Number(size[1]), width: Number(size[2]) } : undefined;
    // Change of use: "convert / turn / change the bathroom into a bedroom", "make the utility a kitchen"
    const conv = /\b(convert|turn|change|make|use)\b.*\b(into|to|as)\b/.test(c) && found.length >= 2;
    // Joining rooms: "knock through from the kitchen to the dining room", "remove the wall between…"
    const join = /(knock(ing)? through|knock down|open (it |them )?up|remove (the )?wall|take (down )?(the )?wall|join|open[- ]plan|wall between)/.test(c);
    const split = /\b(split|divide|partition|stud wall|new wall)\b/.test(c);
    let handled = false;
    for (const [re, id, values] of JOBS) if (re.test(c)) { addJob(id, values(c), c, found[0] ? found[0].name : undefined); handled = true; }
    if (conv) {
      const [a, b] = found;
      addRoom(b.type, b.name, { convertFrom: FROM_KIND(a.type), ...roomWork(c.slice(c.indexOf(b.name.toLowerCase().split(" ")[0])), b.type), ...(WET.has(b.type) && !/only|just/.test(c) ? { bathroomRefit: true } : b.type === "KITCHEN" ? { kitchenRefit: true } : {}) }, c, dims);
      handled = true;
    } else if (join && found.length) {
      const steel = /(load[- ]?bearing|steel|rsj|beam|structural|supporting)/.test(c), small = /(doorway|arch)/.test(c);
      const target = found[0];
      const len = /(\d+(?:\.\d+)?) ?m(?:etres?)? (wide|long|wall|opening)/.exec(c);
      addRoom(target.type, target.name, { openUp: small ? "DOORWAY" : steel ? "STEEL" : "PARTITION", ...(len ? { openUpLength: Number(len[1]) } : {}), ...roomWork(c, target.type) }, c, dims);
      handled = true;
    } else if (split && found.length) {
      const len = /(\d+(?:\.\d+)?) ?m/.exec(c);
      addRoom(found[0].type, found[0].name, { newWall: len ? Number(len[1]) : 3, newWallDoor: !/no door/.test(c), ...roomWork(c.replace(/stud wall|new wall/g, ""), found[0].type) }, c, dims);
      handled = true;
    } else if (found.length && !/(loft|extension|garage conversion)/.test(c)) {
      const many = /(\d+|two|three|four|five|six) (bed ?rooms?|bathrooms?|rooms?)/.exec(c);
      const n = many ? num(many[1]) : 1;
      for (const r of found.slice(0, many ? 1 : 3)) {
        const works = roomWork(c, r.type);
        if (!Object.keys(works).length) continue;
        for (let i = 0; i < Math.min(n, 8); i++) addRoom(r.type, n > 1 ? `${r.name} ${i + 1}` : r.name, works, c, dims);
        handled = true;
      }
    }
    if (found.length) lastRoom = { type: found[found.length - 1].type, name: found[found.length - 1].name };
    if ((conv || join) && found.length >= 2) lastRoom = { type: found[conv ? 1 : 0].type, name: found[conv ? 1 : 0].name };
    for (const [re, id, label, values] of PROJECTS) if (re.test(c) && !(id === "roofing" && /(raise|vault|flat roof|roof window|velux)/.test(c) && !/re-?roof|retile|tiles|slates/.test(c))) { addPkg(id, label, values(c), c); handled = true; }
    if (!handled) {
      // Anything else: the best match in the job library by its own words.
      const words = c.replace(/\b(the|a|an|to|of|in|on|for|and|my|our|their|some|new|please|want|need|would|like|we|i|it|is|be|get|have|with|from|all|just|fit|fix|replace|install|put|add|change|do|make|old|existing|house|room|rooms|only|also|need|needs|wants?)\b/g, " ").split(/\s+/).filter(w => w.length > 2);
      for (let k = Math.min(words.length, 3); k >= 1 && !handled; k--) {
        const hit = searchJobs(words.slice(0, k).join(" "), 1)[0] ?? searchJobs(words.slice(-k).join(" "), 1)[0];
        if (hit) { addJob(hit.id, {}, c); handled = true; }
      }
    }
  }
  return out;
}

/** Add the ticked suggestions to the quote: rooms (unique names), projects switched on with the words' settings, library jobs. */
export function applyDescribe(input: TakeoffInput, picked: Suggestion[], notes?: string): TakeoffInput {
  const used = new Set(input.rooms.map(r => r.name));
  const rooms: RoomInput[] = [];
  // Rooms already on the quote are updated (as new objects – the quote is never changed in place).
  const current = input.rooms.map(r => ({ ...r }));
  for (const s of picked) if (s.room) {
    const existing = current.find(r => r.name.toLowerCase() === s.room!.name.toLowerCase() && r.type === s.room!.type);
    if (existing) { existing.works = { ...existing.works, ...s.room.works } as RoomInput["works"]; continue; }
    let name = s.room.name, k = 2; while (used.has(name)) name = `${s.room.name} ${k++}`; used.add(name);
    rooms.push({ ...newRoom(s.room.type, name), ...(s.room.size ?? {}), works: { ...s.room.works } as RoomInput["works"] });
  }
  const untouched = !input.rooms.length && !input.customItems.length && !input.smallJobs.length && Object.values(input.packages).every(p => !p.enabled || !Object.keys(p.values ?? {}).length);
  const packages = untouched ? {} as TakeoffInput["packages"] : { ...input.packages };
  for (const s of picked) if (s.pkg) packages[s.pkg.id] = { enabled: true, values: { ...(packages[s.pkg.id]?.values ?? {}), ...s.pkg.values } as Record<string, string | number | boolean> };
  const smallJobs = [...input.smallJobs];
  for (const s of picked) if (s.job) smallJobs.push({ id: sid(), job: s.job.id, area: s.job.area && [...used, ...input.rooms.map(r => r.name)].includes(s.job.area) ? s.job.area : "Small works", values: s.job.values });
  const anyRooms = input.rooms.length + rooms.length > 0, anyPkg = Object.values(packages).some(p => p.enabled);
  const mode = input.mode === "WHOLE_HOME" ? "WHOLE_HOME" : anyRooms ? "ROOMS" : anyPkg ? "PROJECT" : input.mode;
  return { ...input, mode, packages, rooms: [...current, ...rooms], smallJobs, property: notes && !input.property.notes ? { ...input.property, notes: notes.slice(0, 2000) } : input.property };
}
