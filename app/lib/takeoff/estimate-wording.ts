// Standard plain-English wording for budget estimates: what each stage of the work is and why it's needed, an opening
// note, what the estimate assumes and leaves out, and the optional extras clients usually ask about. Written for a
// homeowner, not a builder – no jargon without saying what it means. Everything here is a starting point the office
// can edit on each estimate. Pure: no database, safe in the browser.

export interface StageText { title: string; text: string }

/** Matched in order against the stage name (lower case); the first match wins. */
const STAGES: [RegExp, StageText][] = [
  [/scaffold|site set|prelim|site prep|welfare|setting up/, { title: "Scaffolding & setting up the site",
    text: "We put up scaffolding with a temporary roof over it, so your house stays dry while the roof is open and the team has a safe place to work. It includes protecting your stairs and floors, a chute to the skip, and taking all the rubbish away." }],
  [/running the job|management|supervis/, { title: "Running the job",
    text: "A site manager plans the work, books the trades and deliveries in the right order, checks the quality at each stage and keeps you updated, so you always know what's happening next." }],
  [/strip|demoli|clear|opening up/, { title: "Opening up",
    text: "We clear and protect the area, then carefully take out what has to go – for a loft, the part of the roof where the new room will be. Everything goes straight to the skip, and we keep the house weathertight at the end of every day." }],
  [/truss/, { title: "Supporting a trussed roof",
    text: "Your roof is held up by factory-made trusses. Before any are removed, each one is propped and braced, the new steels go in, and only then are the trusses cut out – in the order the engineer sets – so the roof is supported at every moment." }],
  [/dormer|flat roof struct|pitched roof struct|roof struct|framing|partition|side & back|stud/, { title: "Building the new shape",
    text: "We build the timber frame – the side walls, back wall and roof of the dormer, and any inside walls. This is what turns a sloping roof space into a full-height room you can stand up and walk around in." }],
  [/floor struct|joist|new floor|floor board/, { title: "The new floor",
    text: "The existing ceiling joists were only built to hold up a ceiling, not people and furniture. We fit new, deeper joists, put sound insulation between them so you won't hear footsteps below, and lay a solid boarded floor." }],
  [/steel|beam|padstone|structur/, { title: "Structural steels",
    text: "Steel beams, designed by the structural engineer, carry the new floor and the new roof. They sit on concrete pads built into the walls. This is what makes the new space strong and safe, and it's checked by Building Control." }],
  [/roof|weather|lead|tile|slate|clad|fascia|gutter/, { title: "Roof & weatherproofing",
    text: "The new roof gets a long-lasting waterproof covering, the outside walls are clad to suit the house, and lead flashings seal every joint with the old roof so water can't get in. New gutters and fascias finish the edges." }],
  [/window|roof light|rooflight|velux|juliet|door.*outside|outside door/, { title: "Windows & roof lights",
    text: "New windows bring in daylight and fresh air. Roof windows on the front slope keep the look from the street, and they're fitted and flashed so they stay watertight." }],
  [/insulat|fire stop|fire protect/, { title: "Insulation & fire protection",
    text: "High-performance insulation in the roof, walls and floor keeps the room warm in winter, cooler in summer and cuts heating bills. Fire-resistant boards and seals are added where the regulations ask for them." }],
  [/plasterboard|plaster|skim|drylin/, { title: "Plasterboard & plastering",
    text: "Walls and ceilings are boarded and given a smooth plaster skim, ready for painting." }],
  [/electric/, { title: "Electrics",
    text: "New lighting, sockets and switches, plus the smoke alarms, wired by a qualified electrician. You get an electrical certificate when it's finished." }],
  [/plumb|heating|radiator/, { title: "Heating & plumbing",
    text: "New radiators connected to your existing heating, and the hot and cold water and waste pipes for any bathroom." }],
  [/en-?suite|bathroom|shower/, { title: "Shower room",
    text: "We build the shower room: waterproofing, pipework, fitting the shower, toilet and basin, an extractor fan, and sealing everything so it stays watertight for years." }],
  [/stair/, { title: "Staircase",
    text: "A new staircase, made to measure, gives safe everyday access to the new floor. It's designed to meet the Building Regulations for head height and for a safe way out in a fire." }],
  [/kitchen/, { title: "Kitchen",
    text: "Fitting the kitchen units, worktops and appliances, with the plumbing and electrics connected and everything finished neatly." }],
  [/foundation|excavat|ground|drain|slab/, { title: "Foundations & drainage",
    text: "We dig and pour concrete foundations to the depth Building Control approves, lay the drains, and build up to floor level with a damp-proof layer so the new space stays dry." }],
  [/brick|block|masonry|wall/, { title: "Walls",
    text: "The new walls are built in brick and block with insulation in the cavity, tied into the house and finished to match as closely as possible." }],
  [/tiling|tile/, { title: "Tiling",
    text: "Wall and floor tiling, set out neatly and grouted." }],
  [/floor/, { title: "Flooring",
    text: "The floor finish – laid on a level base and finished at the edges." }],
  [/door|skirting|carpentry|joinery|second fix|eaves/, { title: "Doors & finishing joinery",
    text: "Internal doors (fire doors where needed), architraves, skirting boards and any storage doors – the finishing woodwork, ready for decorating." }],
  [/decor|paint/, { title: "Decoration",
    text: "Walls, ceilings and woodwork painted, so the room is ready to move into." }],
  [/snag|clean|handover/, { title: "Final clean & handover",
    text: "We check every detail, put right anything that isn't perfect, clean up and walk you through the finished space – with all the certificates." }],
];

/** The plain-English description for a stage of work (null if nothing standard fits). */
export function describeStage(label: string): StageText | null {
  const k = label.toLowerCase();
  return STAGES.find(([re]) => re.test(k))?.[1] ?? null;
}

/** All standard stage titles and texts (for "add a standard stage" in the editor). */
export const STANDARD_STAGES: StageText[] = STAGES.map(([, s]) => s);

const WORK: Record<string, string> = {
  LOFT: "loft conversion", EXTENSION: "extension", WRAP: "wrap-around extension", SIDE_RETURN: "side return extension", KITCHEN: "new kitchen",
  BATHROOM: "new bathroom", GARAGE: "garage conversion", BASEMENT: "basement", REFURB: "refurbishment", ROOFING: "roofing work", OTHER: "building work",
};

/** The opening note: friendly, what this document is and how to read it. */
export function defaultIntro(type: string, firstName = "") {
  const w = WORK[type] ?? "building work";
  return `${firstName ? `Dear ${firstName},\n\n` : ""}Thank you for inviting us to look at your ${w}. As there are no drawings yet, we can't give you a fixed price today – but we can show you what a project like yours really costs, based on a very similar one we've just built.\n\nBelow you'll find what each stage of the work is and why it's needed, what it cost on that project, the story of how that job went, and a plain-English guide to the approvals. We hope it helps you plan with confidence.`;
}

export function defaultAssumptions(type: string) {
  if (type === "LOFT") return "A similar size and shape of room to the case study.\nNormal access for scaffolding at the back of the house.\nMid-range finishes – standard sanitaryware, painted doors, white sockets.\nNo hidden problems in the existing roof or walls (we check this when we visit).";
  if (["EXTENSION", "WRAP", "SIDE_RETURN"].includes(type)) return "A similar size of extension to the case study.\nNormal ground conditions and foundations about 1 m deep.\nNo large trees or public sewers close by.\nMid-range finishes.";
  return "A similar size and specification to the case study.\nNormal access to the property.\nMid-range finishes.\nNo hidden problems once we open up.";
}

export function defaultExclusions(type: string) {
  const base = "Architect's drawings and the structural engineer's calculations.\nPlanning and Building Control fees (paid to the council or inspector).\nParty wall surveyor fees, if needed.\nFloor finishes and decoration, unless listed above.\nFurniture, curtains and blinds.";
  return type === "LOFT" ? `${base}\nSupply of bathroom fittings and tiles (we fit them).` : base;
}

/** Extras clients usually ask about – offered with no price until the office fills one in. */
export function suggestedExtras(type: string): { label: string; note: string; net: number }[] {
  const loft = [
    { label: "Built-in eaves wardrobes", note: "Made-to-measure storage built into the low sides of the room – great use of space you can't stand in.", net: 0 },
    { label: "Extra roof window", note: "More daylight – especially good over a desk or above the stairs.", net: 0 },
    { label: "Underfloor heating in the shower room", note: "Warm tiles underfoot and no radiator on the wall.", net: 0 },
    { label: "Aluminium or timber windows", note: "Slimmer frames and a premium look in place of white uPVC.", net: 0 },
    { label: "Flooring", note: "Carpet or engineered wood laid throughout the new room.", net: 0 },
    { label: "Decoration", note: "We paint the new room so it's ready to move into.", net: 0 },
  ];
  const ext = [
    { label: "Bi-fold or sliding glass doors", note: "Opens the room up to the garden.", net: 0 },
    { label: "Roof lantern", note: "A glazed roof light that floods the middle of the room with daylight.", net: 0 },
    { label: "Underfloor heating", note: "Even, comfortable warmth with no radiators on the walls.", net: 0 },
    { label: "Flooring", note: "Tiles or engineered wood throughout.", net: 0 },
    { label: "Decoration", note: "We paint the new space so it's ready to use.", net: 0 },
  ];
  return type === "LOFT" ? loft : ["EXTENSION", "WRAP", "SIDE_RETURN", "BASEMENT"].includes(type) ? ext : [
    { label: "Decoration", note: "We paint the finished space so it's ready to use.", net: 0 },
    { label: "Flooring", note: "A new floor finish throughout.", net: 0 },
  ];
}

/** Prompts for each part of the case-study story (shown as placeholders in the editor). */
export const STORY_PROMPTS = {
  house: "The house and what the family wanted – e.g. a 1930s terrace; they needed a third bedroom with a shower room for a growing family.",
  work: "What we built – e.g. a rear dormer with a double bedroom and shower room, new staircase over the existing one, two roof windows at the front.",
  found: "What we found and how we dealt with it – e.g. the ceiling joists were smaller than expected, so the engineer added two more; we sorted it in a day and it's in the figures.",
  result: "The finished result – e.g. finished in 10 weeks; a bright room with a view over the gardens; the family stayed at home throughout.",
};
