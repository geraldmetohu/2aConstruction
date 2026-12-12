// Builds the client document pack for a quote: quotation (description, chronological scope, programme
// with dates, price, stage payments, client supplies), contract, workmanship guarantee and the health &
// safety documents (construction phase plan, risk assessment, method statements, COSHH register).
// Works only from the customer projection (no costs, rates or margins) so it is safe to show clients.

import type { CustomerTakeoff } from "./engine";
import type { TakeoffInput } from "./schema";
import { ageOptions, constructionOptions, houseTypeOptions, roomTypeOptions } from "./schema";
import type { CompanyProfile, Signatory } from "./company";
import { safetySigns, siteZones, type SafetySign, type SiteZone } from "./hs-zones";
import { ACTIVITIES, COSHH, HAZARDS, ORDER, riskBand, riskScore, type ActivityId, type HazardId } from "./activities";
import { extTypeOptions } from "./modules/extension";
import { loftTypeOptions } from "./modules/loft";
import { coveringOptions } from "./modules/roofing";
import { phaseLabels, ROOMS_SITE_AREA, workPhaseLabels, workPhaseOrder, type ScopeItem, type WorkPhase } from "./types";
import { renderSystemOptions } from "./modules/external";
import type { QuoteLayout } from "./quote-format";
import { buildSitePack, type SitePack } from "./site-pack";
import { placeLine } from "./phases";
import type { TakeoffLine } from "./types";
import { BRAND_SITE } from "../brand";

/** The 10-year warranty: years of cover for each kind of work, from the completion certificate or Building Control
 *  sign-off, whichever is earlier. The same on every contract. */
export const WARRANTY: { years: number; what: string }[] = [
  { years: 10, what: "structural work and general building workmanship (foundations, walls, steel and timber structure, floors and roof structure), including the materials and labour to put defects right" },
  { years: 5, what: "roof coverings, flat roofs, flashings and other roofing work" },
  { years: 2, what: "electrical and plumbing work (including heating pipework and drainage connections)" },
  { years: 2, what: "the installation of windows, doors, roof windows and glazing" },
  { years: 1, what: "carpentry, joinery, tiling, flooring and decorating" },
];
export const WARRANTY_YEARS = 10;
/** Our reduction of the price for each full week the Works finish late through our fault, and its cap. */
export const DELAY_CREDIT_PER_WEEK = 250;
export const DELAY_CREDIT_CAP_PERCENT = 10;

const label = (opts: readonly (readonly [string, string])[], k: unknown) => opts.find(([v]) => v === k)?.[1] ?? String(k ?? "");
const r2 = (x: number) => Math.round(x * 100) / 100;
const gbpText = (x: number) => `£${x.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// ---------------------------------------------------------------- Working-day calendar (England & Wales)

const BANK_HOLIDAYS = new Set([
  "2026-01-01", "2026-04-03", "2026-04-06", "2026-05-04", "2026-05-25", "2026-08-31", "2026-12-25", "2026-12-28",
  "2027-01-01", "2027-03-26", "2027-03-29", "2027-05-03", "2027-05-31", "2027-08-30", "2027-12-27", "2027-12-28",
  "2028-01-03", "2028-04-14", "2028-04-17", "2028-05-01", "2028-05-29", "2028-08-28", "2028-12-25", "2028-12-26",
]);
const iso = (d: Date) => d.toISOString().slice(0, 10);
// ---------------------------------------------------------------- The office's own wording, by type of project
/** Documents the office can edit on the Document wording page. */
export const EDITABLE_DOCS = [["contract", "Contract"], ["guarantee", "10-year warranty"], ["cpp", "Construction phase plan"]] as const;
export type EditableDoc = (typeof EDITABLE_DOCS)[number][0];
/** A changed section: hidden, or its points replaced (placeholders like {client} are filled per quote). */
export interface DocSectionEdit { hide?: boolean; items?: string[] }
export interface DocEditSet { sections?: Record<string, DocSectionEdit>; extra?: { title: string; items: string[] }[] }
/** By type of project ("ALL" for every project, or a project such as "loft" or "extension"), then by document. */
export type DocEdits = Record<string, Partial<Record<EditableDoc, DocEditSet>>>;
/** Types of project for the wording: every project, plus the projects on this quote (and "rooms" for room-by-room work). */
export function projectTypesOf(input: TakeoffInput): string[] {
  const types = Object.entries(input.packages ?? {}).filter(([, p]) => p?.enabled).map(([k]) => k.split("#")[0]);
  if (input.rooms?.length) types.push("rooms");
  return ["ALL", ...new Set(types)];
}
/** Placeholders the office can use in its own wording, filled for each quote. */
export const DOC_PLACEHOLDERS: [string, string][] = [
  ["{client}", "Client's name"], ["{site}", "Site address"], ["{contractor}", "Our company name"], ["{reference}", "Quote reference"],
  ["{price}", "Contract price inc VAT"], ["{start}", "Start date"], ["{finish}", "Completion date"], ["{days}", "Working days"],
  ["{website}", "Our website"], ["{hours}", "Working hours"],
];
const heading = (h: string) => h.replace(/^\d+\.\s*/, "").trim();
/** Apply the office's wording: every-project edits first, then each project type on the quote; numbered documents are re-numbered. */
export function applyDocEdits(sections: DocSection[], doc: EditableDoc, edits: DocEdits | undefined, types: string[], vars: Record<string, string>): DocSection[] {
  if (!edits) return sections;
  const sets = types.map(t => edits[t]?.[doc]).filter(Boolean) as DocEditSet[];
  if (!sets.length) return sections;
  const fill = (x: string) => x.replace(/\{(\w+)\}/g, (m, k) => vars[`{${k}}`] ?? m);
  const numbered = sections.some(s => /^\d+\.\s/.test(s.heading));
  let out = sections.map(s => ({ ...s }));
  for (const set of sets) {
    out = out.flatMap(s => {
      const e = set.sections?.[heading(s.heading)];
      if (!e) return [s];
      if (e.hide) return [];
      return [e.items ? { ...s, items: e.items.map(fill), paragraphs: undefined } : s];
    });
    for (const x of set.extra ?? []) if (x.title.trim() && x.items.length) out.push({ heading: x.title.trim(), items: x.items.map(fill) });
  }
  return numbered ? out.map((s, i) => ({ ...s, heading: `${i + 1}. ${heading(s.heading)}` })) : out;
}

/** The key of one line in the client's lists, for hiding it on a quote. */
export const clientItemKey = (list: "assume" | "finish" | "others", text: string) => `${list}:${text}`;

/** Working hours for documents: the company's, with Saturday 08:00–13:00 when the job works Saturdays. */
export function workingHoursText(co: { workingHours?: string }, t: { workSaturdays?: boolean }) {
  const sat = t.workSaturdays !== false;
  const base = (co.workingHours || "").trim();
  if (!base) return sat ? "08:00–17:30 Monday to Friday and 08:00–13:00 on Saturdays" : "08:00–17:30 Monday to Friday";
  if (!sat) return base.replace(/,?\s*(and\s*)?[^,]*Saturdays?[^,]*/i, "").trim() || "08:00–17:30 Monday to Friday";
  return /saturday/i.test(base) ? base : `${base} and 08:00–13:00 on Saturdays`;
}
/** Never Sundays or bank holidays; Saturdays only when the job works Saturdays. */
const isWorkingDay = (d: Date, saturdays = false) => d.getUTCDay() !== 0 && (saturdays || d.getUTCDay() !== 6) && !BANK_HOLIDAYS.has(iso(d));
/** The date of working day `n` (0 = start date or next working day). */
export function workingDate(start: string, n: number, saturdays = false) {
  const d = new Date(`${start}T00:00:00Z`);
  while (!isWorkingDay(d, saturdays)) d.setUTCDate(d.getUTCDate() + 1);
  let left = Math.max(0, Math.floor(n));
  while (left > 0) { d.setUTCDate(d.getUTCDate() + 1); if (isWorkingDay(d, saturdays)) left--; }
  return iso(d);
}
const addDays = (date: string, days: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return iso(d); };
export const longDate = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

// ---------------------------------------------------------------- Types

export interface DocParty { name: string; email: string; phone: string; address: string; siteAddress: string }
export interface ProgrammeRow { stage: string; label: string; days: number; startDay: number; endDay: number; start?: string; end?: string }
/** kind/stages say when the stage invoice is raised: deposit on acceptance, a stage payment when its stages are done, final on completion. */
export interface PaymentRow { n: number; label: string; when: string; date?: string; percent: number; amount: number; kind?: "DEPOSIT" | "STAGE" | "FINAL" | "VARIATION"; stages?: string[]; net?: number }
export interface SupplyRow { area: string; item: string; quantity: number; unit: string; spec: string; neededBy: string }
export interface DocSection { heading: string; paragraphs?: string[]; items?: string[] }

export interface QuoteDocs {
  company: CompanyProfile; client: DocParty; reference: string; version: number; issueDate: string; validUntil: string; title: string;
  /** Working hours for this job (Saturday 08:00–13:00 when it works Saturdays). */
  workingHours?: string;
  /** Covering letter: greeting and opening paragraphs (the admin's own wording when given). */
  letter: { greeting: string; paragraphs: string[] };
  /** Scope & price table in the chosen format; missing on versions saved before formats existed. */
  layout?: QuoteLayout;
  description: string[]; programme: ProgrammeRow[]; workingDays: number; weeks: number; daysPerWeek?: number; start?: string; finish?: string; startProvisional?: boolean; signer?: Signatory; clientSigned?: { name: string; signatureUrl: string; date: string; ip?: string };
  scope: { heading: string; dates?: string; items: string[] }[];
  price: { areas: { area: string; net: number }[]; phases: { label: string; total: number }[]; net: number; vat: number; gross: number; scaffolding: boolean;
    discount?: { label: string; amount: number; netBeforeDiscount: number }; vatBreakdown?: { percent: number; net: number; vat: number }[] };
  payments: PaymentRow[]; paymentDays: number; supplies: SupplyRow[]; exclusions: string[]; assumptions: string[];
  /** What we order early, inspections and sign-offs the programme waits on; day-work rates for extras (missing on older documents). */
  holdPoints?: string[]; dayworks?: { name: string; rate: number }[];
  /** To finish the job completely – not in our price: what the client provides and work by others (missing on older documents). */
  toFinish?: { area: string; item: string; quantity: number; unit: string; note?: string }[]; byOthers?: { area: string; work: string }[];
  contract: DocSection[]; cancellationForm: string[]; guarantee: { years: number; sections: DocSection[] };
  cpp: DocSection[]; risks: { id: HazardId; title: string; who: string; harm: string; before: number; after: number; beforeBand: string; afterBand: string; controls: string[]; activities: string[]; beforeLS?: [number, number]; afterLS?: [number, number] }[];
  methods: { id: ActivityId; title: string; steps: string[]; plant: string[]; ppe: string[]; competence: string; hazards: string[] }[];
  coshh: { activity: string; substances: string[] }[];
  /** Red / amber / green site zones and the signs to put up (missing on documents saved before zoning). */
  zones?: SiteZone[]; signs?: SafetySign[];
  /** Full project pack: RAMS per activity, permits, registers, Building Regulations, client letters, completion. */
  pack?: SitePack;
}

export interface DocArgs {
  customer: CustomerTakeoff; input: TakeoffInput; company: CompanyProfile;
  client: { name: string; email: string; siteAddress: string };
  reference: string; version: number; issueDate: string;
  /** Quotes get a provisional start date when none is agreed; live jobs pass false so nothing shows as late against a guess. */
  autoStart?: boolean;
  /** The start date is confirmed (a live job with its start date set). Otherwise every start date on a quote is
   *  provisional: we agree the final date with the client, and it can be changed. */
  startConfirmed?: boolean;
  /** Who signs for the company (name, role and uploaded signature); blank signature lines when missing. */
  signer?: Signatory;
  /** The client's signature from accepting online (name, drawn image, date). */
  clientSigned?: { name: string; signatureUrl: string; date: string; ip?: string };
}

// ---------------------------------------------------------------- Description

function describe(input: TakeoffInput, c: CustomerTakeoff): string[] {
  const p = input.property;
  const out: string[] = [];
  // One plain description: "semi-detached" (or end-of-terrace when the notes say so), "cavity walls" – never "a / b" or "wall walls".
  const house = p.houseType === "SEMI_OR_END" ? (/end[- ]?(of[- ]?)?terrace/i.test(p.notes ?? "") ? "end-of-terrace" : "semi-detached") : label(houseTypeOptions, p.houseType).toLowerCase();
  const walls = ({ SOLID_BRICK: " with solid brick walls", CAVITY: " with cavity walls", TIMBER_FRAME: " with a timber frame" } as Record<string, string>)[p.construction] ?? "";
  const built = /^\d{4}–\d{4}$/.test(label(ageOptions, p.age)) ? `between ${label(ageOptions, p.age).replace("–", " and ")}` : label(ageOptions, p.age).toLowerCase().replace("victorian", "Victorian").replace("edwardian", "Edwardian");
  out.push(`The property is a ${house} house of ${p.storeys} storeys with ${p.bedrooms} bedrooms, built ${built}${walls}${p.occupancy === "OCCUPIED" ? ", and will be occupied during the works" : ""}.${p.notes ? ` ${p.notes}` : ""}`);
  const works: string[] = [];
  const loft = input.packages.loft, ext = input.packages.extension, roof = input.packages.roofing;
  if (loft?.enabled) {
    const v = loft.values;
    works.push(`a ${label(loftTypeOptions, v.loftType ?? "REAR_DORMER").toLowerCase()} loft conversion (loft about ${Number(v.loftWidth) || p.width} × ${Number(v.loftLength) || p.length} m) creating ${v.bedrooms ?? 1} bedroom${Number(v.bedrooms ?? 1) > 1 ? "s" : ""}${v.ensuite !== false ? " with an en-suite shower room" : ""}${v.lowerCeiling ? ", lowering the first floor ceilings for head height" : ""}`);
  }
  if (ext?.enabled) {
    const v = ext.values, w = Number(v.width ?? 4.5), d = Number(v.depth ?? 4);
    works.push(`a ${label(extTypeOptions, v.extType ?? "REAR").toLowerCase()} extension of about ${r2(w * d)} m² (${w} × ${d} m)${v.knockThrough !== false ? " opened up into the house with a steel beam" : ""}`);
  }
  if (roof?.enabled) works.push(`re-roofing in ${label(coveringOptions, roof.values.covering ?? "SLATE").toLowerCase()}${roof.values.slopes === "FRONT" ? " (front slope)" : roof.values.slopes === "REAR" ? " (rear slope)" : ""}`);
  const extW = input.packages.external, garden = input.packages.garden, cleaning = input.packages.cleaning;
  if (extW?.enabled) {
    const v = extW.values;
    works.push(`${v.system === "PAINT_ONLY" ? "repainting the outside walls" : `${v.hackOff ? "re-rendering" : "rendering"} the outside walls in ${label(renderSystemOptions, v.system ?? "SILICONE").toLowerCase()}`}${v.insulation ? " over external wall insulation" : ""} (about ${v.area ?? 60} m²)`);
  }
  const pk = (id: string) => input.packages[id]?.enabled ? input.packages[id]!.values : undefined;
  const bm = pk("basement"); if (bm) works.push(`${bm.newDig ? "a new basement" : "a cellar conversion"} of about ${bm.floorArea ?? 25} m², waterproofed to BS 8102 with a sump`);
  if (pk("damp")) works.push("damp proofing and structural repairs");
  const al = pk("internal");
  if (al) {
    const bits = [al.stairs && al.stairs !== "NONE" && "a new staircase", (Number(al.partitions) > 0 || Number(al.doorways) > 0) && "layout changes", (Number(al.fireDoors) > 0 || (al.alarm && al.alarm !== "NONE")) && "fire safety upgrades"].filter(Boolean) as string[];
    works.push(bits.length ? bits.join(", ").replace(/, ([^,]*)$/, " and $1") : "internal alterations");
  }
  const wd = pk("windows"); if (wd) works.push(Number(wd.windows ?? 0) + Number(wd.large ?? 0) > 0 ? `replacing ${Number(wd.windows ?? 0) + Number(wd.large ?? 0)} windows${wd.front && wd.front !== "NONE" ? " and the front door" : ""}` : "new external doors");
  const ht = pk("heating"); if (ht) works.push(ht.heatPump ? "an air source heat pump installation" : ht.boiler && ht.boiler !== "NONE" ? "a new boiler and heating upgrades" : "heating upgrades");
  const ac = pk("aircon"); if (ac) { const u = Number(ac.wallUnits ?? 2) + Number(ac.cassettes ?? 0); works.push(`air conditioning to ${u} room${u === 1 ? "" : "s"}`); }
  const jn = pk("joinery"); if (jn) { const k = Number(jn.items ?? 1); works.push(`fitted joinery (${k} item${k === 1 ? "" : "s"}: wardrobes, shelving and storage)`); }
  const en = pk("energy"); if (en) works.push([Number(en.panels) > 0 && `${en.panels} solar panels`, en.battery && en.battery !== "NONE" && "a home battery", en.ev && "an EV charger", (Number(en.loftArea) > 0 || Number(en.cavityArea) > 0) && "insulation"].filter(Boolean).join(", ").replace(/, ([^,]*)$/, " and $1") || "energy-saving works");
  const dm = pk("demolition"); if (dm) { const n = Number(dm.chimneyBreasts ?? 0); works.push(n > 0 ? `removing ${n === 1 ? "the chimney breast" : `${n} chimney breasts`}${dm.breastSupport === "STEEL" ? " with the chimney above carried on a new steel beam" : ""}` : "demolition and strip-out"); }
  if (garden?.enabled) works.push("garden and landscaping works");
  if (cleaning?.enabled) works.push("exterior cleaning");
  // Rooms by name ("the ground floor shower room"); hand-priced items only when they stand on their own – an item
  // that belongs to a project or room is part of it, not "a further item".
  const roomText = (r: TakeoffInput["rooms"][number]) => `${/^(the|a|an) /i.test(r.name) ? "" : "the "}${r.name.charAt(0).toLowerCase()}${r.name.slice(1)} (${r.length} × ${r.width} m)`;
  if (input.rooms.length) works.push(input.rooms.length === 1 ? `works to ${roomText(input.rooms[0])}` : `works to ${input.rooms.length} rooms: ${input.rooms.map(roomText).join(", ")}`);
  const owned = new Set([...input.rooms.map(r => r.name), ...input.smallJobs.map(j => j.area), "Loft conversion", "Extension", "Chimney breast removal", "Demolition & strip-out"]);
  const loose = input.customItems.filter(ci => !ci.area || !owned.has(ci.area));
  if (loose.length) works.push(loose.length === 1 ? loose[0].title.charAt(0).toLowerCase() + loose[0].title.slice(1) : `${loose.length} further items: ${loose.map(ci => ci.title).join("; ")}`);
  if (works.length) out.push(`We will carry out ${works.length > 1 ? `${works.slice(0, -1).join("; ")}; and ${works[works.length - 1]}` : works[0]}.`);
  out.push(`The work takes about ${c.programme.workingDays} working days (≈ ${c.programme.weeks} weeks) on site${c.programme.bufferDays ? `, including ${c.programme.bufferDays} days of extra time at the end for weather, inspections and deliveries` : ""}. We work ${c.programme.daysPerWeek === 6 ? "Monday to Friday 08:00–17:30 and Saturdays 08:00–13:00" : "Monday to Friday 08:00–17:30"} – never on Sundays or bank holidays. All work is carried out by our own trades and approved specialists, to current Building Regulations and British Standards, with the site kept safe, clean and protected throughout.`);
  return out;
}

// ---------------------------------------------------------------- Programme, scope, payments

const stageLabel = (stage: string, pkg?: string) => {
  // A room or separate job reads under its own name ("Ground floor shower room – Tiling"), never "Rooms – Tiling"
  // or the name of a library job.
  const job = pkg && !/^(Loft conversion|Extension|Chimney breast removal|Demolition|Rooms|Site)/.test(pkg) ? pkg : "";
  const [pre, ...more] = stage.split(" · "), rest = more.join(" · ");
  if (job && rest && (pre === "Rooms" || pre === "Extra")) return `${job} – ${rest}`;
  if (job && rest && pre !== job) return `${job} – ${pre}`;
  return stage.replace(/^Site · /, "").replace(/^Rooms · /, "Rooms – ").replace(" · ", " – ");
};

function programme(c: CustomerTakeoff, start: string, sat = false) {
  // Projects one after the other, each in the order of its phases (as priced); site set-up takes no time of its own.
  const setup = / · (Preliminaries|Health & safety|Scaffolding|Welfare & protection|Fees & approvals)$/;
  const legacy = c.sections.some(s => s.stage.startsWith("Site · "));
  const first = legacy ? c.sections.filter(s => /Site · (Preliminaries|Health & safety)/.test(s.stage)) : [];
  const services = legacy ? c.sections.filter(s => /Site · Water services/.test(s.stage)) : [];
  const last = legacy ? c.sections.filter(s => /electrical testing/i.test(s.stage)) : [];
  const middle = c.sections.filter(s => !first.includes(s) && !last.includes(s) && !services.includes(s));
  const rows: ProgrammeRow[] = [];
  let day = 0;
  for (const s of [...first, ...services, ...middle, ...last]) {
    const days = setup.test(s.stage) ? 0 : s.days;
    const from = Math.floor(day), row: ProgrammeRow = { stage: s.stage, label: stageLabel(s.stage, s.package), days, startDay: from, endDay: Math.max(from, Math.ceil(day + days) - 1) };
    if (start) { row.start = workingDate(start, row.startDay, sat); row.end = workingDate(start, row.endDay, sat); }
    rows.push(row);
    day += days;
  }
  // Extra time at the end (weather, inspections, deliveries) – or up to the number of weeks fixed for the job.
  const extra = Math.max(0, (c.programme.workingDays ?? 0) - Math.ceil(day));
  if (extra > 0 && rows.length) {
    const from = Math.ceil(day), row: ProgrammeRow = { stage: "Site · Extra time", label: "Extra time at the end – weather, inspections, deliveries", days: extra, startDay: from, endDay: from + extra - 1 };
    if (start) { row.start = workingDate(start, row.startDay, sat); row.end = workingDate(start, row.endDay, sat); }
    rows.push(row);
  }
  return rows;
}

function scopeByStage(c: CustomerTakeoff, rows: ProgrammeRow[]) {
  const items = c.scopeItems ?? c.scope.map(text => ({ text, area: "", stage: "" }));
  // Project → phase: each project's work set out phase by phase, with the dates of that phase's steps.
  if (items.some(x => "workPhase" in x && x.workPhase)) {
    const groups: { key: string; area: string; phase?: WorkPhase; stages: Set<string>; items: string[] }[] = [];
    for (const x of items as ScopeItem[]) {
      const key = `${x.area}::${x.workPhase ?? ""}`;
      let g = groups.find(y => y.key === key);
      if (!g) { g = { key, area: x.area, phase: x.workPhase, stages: new Set(), items: [] }; groups.push(g); }
      g.stages.add(x.stage); g.items.push(x.text);
    }
    const stageAt = new Map(rows.map((r, i) => [r.stage, i]));
    // Projects in the order they are done (their first step in the programme), each in the order of its phases; the
    // rooms' shared snagging comes after the rooms.
    const at = (g: (typeof groups)[number]) => Math.min(...[...g.stages].map(st => stageAt.get(st) ?? 1e6));
    const areaAt = new Map<string, number>();
    for (const g of groups) areaAt.set(g.area, Math.min(areaAt.get(g.area) ?? 1e6, at(g)));
    const rank = (g: (typeof groups)[number]) => g.area === ROOMS_SITE_AREA && g.phase !== "SITE_PREP" && g.phase !== "STRIP_OUT" ? at(g) : areaAt.get(g.area)!;
    groups.sort((x, y) => rank(x) - rank(y) || workPhaseOrder(x.phase) - workPhaseOrder(y.phase));
    const projects = new Set(groups.map(g => g.area)).size;
    const single = (area: string) => groups.filter(g => g.area === area).length === 1;
    return groups.map((g, i) => {
      const mine = rows.filter(r => g.stages.has(r.stage) && r.days > 0).sort((x, y) => (stageAt.get(x.stage) ?? 0) - (stageAt.get(y.stage) ?? 0));
      const from = mine[0], to = mine.reduce((a, r) => (r.endDay > a.endDay ? r : a), mine[0] ?? rows[0]);
      const dates = !from ? undefined : from.start ? (from.start === to.end ? longDate(from.start) : `${longDate(from.start)} – ${longDate(to.end!)}`) : `Day ${from.startDay + 1}${to.endDay > from.startDay ? `–${to.endDay + 1}` : ""}`;
      const phase = g.phase ? workPhaseLabels[g.phase] : "Completion";
      return { heading: `${i + 1}. ${projects > 1 ? (single(g.area) ? g.area : `${g.area} – ${phase}`) : phase}`, ...(dates ? { dates } : {}), items: g.items };
    });
  }
  const out: { heading: string; dates?: string; items: string[] }[] = [];
  const used = new Set<number>();
  const before = items.map((x, i) => [x, i] as const).filter(([x]) => /Site · (Preliminaries|Health & safety)/.test(x.stage));
  if (before.length) { out.push({ heading: "Before work starts", items: before.map(([x]) => x.text) }); before.forEach(([, i]) => used.add(i)); }
  for (const r of rows) {
    if (/Site · (Preliminaries|Health & safety)/.test(r.stage)) continue;
    const mine = items.map((x, i) => [x, i] as const).filter(([x, i]) => !used.has(i) && x.stage === r.stage);
    if (!mine.length) continue;
    mine.forEach(([, i]) => used.add(i));
    out.push({ heading: r.label, dates: r.start ? (r.start === r.end ? longDate(r.start) : `${longDate(r.start)} – ${longDate(r.end!)}`) : `Day ${r.startDay + 1}${r.endDay > r.startDay ? `–${r.endDay + 1}` : ""}`, items: mine.map(([x]) => x.text) });
  }
  const rest = items.filter((_, i) => !used.has(i)).map(x => x.text);
  if (rest.length) out.push({ heading: "Completion", items: rest });
  return out.map((s, i) => ({ ...s, heading: `${i + 1}. ${s.heading}` }));
}

/** The deposit is invoiced once the start date is confirmed and is payable within 3 days, like every other invoice. */
export const DEPOSIT_DUE_DAYS = 3;
export const INVOICE_DUE_DAYS = 3;
export const dueDaysFor = (kind?: PaymentRow["kind"]) => (kind === "DEPOSIT" ? DEPOSIT_DUE_DAYS : INVOICE_DUE_DAYS);
/** Loft conversions and extensions are paid in 17 smaller payments: deposit, 15 stage payments, final payment. */
export const BIG_PROJECT_PAYMENTS = 17;
const bigProject = (input: TakeoffInput) => Object.entries(input.packages ?? {}).some(([k, p]) => p?.enabled && /^(loft|extension)/.test(k));
/** Jobs over this (inc VAT) are paid stage by stage of the work rather than in a few equal parts. */
export const LARGE_JOB = 120000;
/** Interim stage payments by job size (inc VAT), for quotes on the "by size" payment plan. */
export function stagesForSize(gross: number): number {
  return gross < 15000 ? 1 : gross < 40000 ? 2 : gross < 75000 ? 3 : 4;
}
const MILESTONE: Record<WorkPhase, string> = {
  SITE_PREP: "Site set-up & strip-out", STRIP_OUT: "Site set-up & strip-out", GROUNDWORKS: "Groundworks & foundations", STRUCTURE: "Structure",
  WEATHERPROOF: "Weatherproofing", FIRST_FIX: "First fix", PLASTERING: "Drylining & plastering", STAIRS: "Staircase", SECOND_FIX: "Second fix",
  DECORATION: "Decoration", EXTERNAL: "Outside works", SNAGGING: "",
};
/**
 * The payment stages of a large job: one per stage of the work, in programme order (deposit and final payment
 * are added around them). Structure splits into beams / roof structure / floor structure. Stages worth under 4%
 * of the interim money ride with the next one so nobody is invoiced for a few hundred pounds.
 */
export function workMilestones(c: CustomerTakeoff, work: ProgrammeRow[], netOf: (r: ProgrammeRow) => number): { label: string; rows: ProgrammeRow[]; net: number }[] {
  const items = (c.scopeItems ?? []) as ScopeItem[];
  // The stage's place in the work: from its step name (the same table the quote's phases use), else from its scope.
  const placeOf = (r: ProgrammeRow): { phase?: WorkPhase; process?: string } => {
    try { return placeLine({ stage: r.stage, rateKey: "", description: r.label } as TakeoffLine); } catch { /* fall back to the scope */ }
    const it = items.find(x => x.stage === r.stage && x.workPhase);
    return it ? { phase: it.workPhase, process: it.process } : {};
  };
  const labelOf = (r: ProgrammeRow) => {
    const { phase, process = "" } = placeOf(r), text = `${process} ${r.label}`;
    if (!phase) return /roof|tile|slate/i.test(text) ? "Weatherproofing" : "Building work";
    if (phase === "STRUCTURE") return /beam|steel|opening|needle|column|padstone/i.test(text) ? "Beam preparation & installation" : /roof|dormer|rafter|mansard|gable/i.test(text) ? "Roof structure" : /floor|joist/i.test(text) ? "Floor structure" : "Structure & walls";
    return MILESTONE[phase] || "";
  };
  // In programme order: the next payment starts when the work moves on to another stage. A stage that comes round
  // again later (another project's strip-out, say) is its own payment, named after its project.
  const groups: { label: string; rows: ProgrammeRow[]; net: number }[] = [];
  for (const r of work) {
    if (/extra time/i.test(r.stage)) continue;
    const label = labelOf(r);
    if (!label) continue; // snagging & handover is the final payment
    const last = groups[groups.length - 1];
    if (last && (last.label === label || last.label.startsWith(`${label} – `))) { last.rows.push(r); last.net += netOf(r); continue; }
    const project = r.stage.includes(" · ") ? r.stage.split(" · ")[0] : "";
    const name = groups.some(g => g.label === label) && project && project !== "Extra" ? `${label} – ${project}` : label;
    groups.push({ label: name, rows: [r], net: netOf(r) });
  }
  const total = groups.reduce((s, g) => s + g.net, 0) || 1;
  for (let i = 0; i < groups.length; i++) {
    if (groups.length > 1 && groups[i].net / total < 0.04) {
      const into = groups[i + 1] ?? groups[i - 1];
      into.rows = i + 1 < groups.length ? [...groups[i].rows, ...into.rows] : [...into.rows, ...groups[i].rows]; into.net += groups[i].net;
      groups.splice(i, 1); i--;
    }
  }
  return groups.length ? groups : [{ label: "The works", rows: work, net: total }];
}

/**
 * Split the work, in programme order, into n payments of about the same value. Every payment gets at least one
 * step of the work; a step is never split. With fewer steps than n, each step is its own payment.
 */
export function evenChunks(work: ProgrammeRow[], netOf: (r: ProgrammeRow) => number, n: number): ProgrammeRow[][] {
  if (work.length <= n) return work.map(r => [r]);
  const total = work.reduce((s, r) => s + Math.max(0, netOf(r)), 0) || 1;
  const out: ProgrammeRow[][] = [];
  let acc = 0;
  work.forEach((r, i) => {
    const left = work.length - i, slots = n - out.length;
    // Start a new payment when this one has reached its share, or when every remaining step must have its own.
    const cur = out[out.length - 1];
    if (!cur || (slots > 0 && (acc >= (total * out.length) / n - 1e-9 || left <= slots))) out.push([r]); else cur.push(r);
    acc += Math.max(0, netOf(r));
  });
  return out;
}

export function paymentSchedule(c: CustomerTakeoff, input: TakeoffInput, rows: ProgrammeRow[], _issueDate?: string): PaymentRow[] {
  const t = input.terms, gross = c.gross;
  const deposit = r2(gross * t.depositPercent / 100), final = r2(gross * t.finalPercent / 100);
  const middle = r2(gross - deposit - final);
  const work = rows.filter(r => r.days > 0 && !/electrical testing/i.test(r.stage));
  const netOf = (r: ProgrammeRow) => c.sections.find(s => s.stage === r.stage)?.net ?? 0;
  const totalNet = work.reduce((s, r) => s + netOf(r), 0) || 1;
  // BY_SIZE: bigger jobs get more stage payments; over £120k one payment per stage of the work (beams, roof
  // structure, weatherproofing, first fix, plastering …). Quotes saved before this option keep their fixed count.
  const bySize = t.paymentPlan === "BY_SIZE";
  // Loft conversions and extensions: 17 payments in all, so each one is smaller and the money keeps coming in with the work.
  const many = bigProject(input) ? BIG_PROJECT_PAYMENTS - (deposit > 0 ? 1 : 0) - (final > 0 ? 1 : 0) : 0;
  const milestones = !many && bySize && gross > LARGE_JOB ? workMilestones(c, work, netOf) : null;
  const n = Math.max(1, Math.min(many || (bySize ? stagesForSize(gross) : t.stagePayments), work.length || 1));
  const chunks: ProgrammeRow[][] = Array.from({ length: n }, () => []);
  let acc = 0;
  // A separate job alongside the big project (a room, a bathroom, a job from the library) is paid on its own: 1–3
  // payments by its size, never mixed into the project's stages.
  const jobOf = new Map<string, string>();
  if (many) {
    const projects = new Set(c.sections.filter(s => /^(Loft conversion|Extension|Chimney breast removal|Demolition)/.test(s.package ?? "")).map(s => s.package));
    const roomJobs = input.rooms.map(r => r.name);
    const others = new Set([...roomJobs, ...input.smallJobs.map(j => j.area), ...input.customItems.map(ci => ci.area)].filter(a => a && !projects.has(a) && a !== "Optional extras"));
    for (const sec of c.sections) {
      const pkg = sec.package ?? "";
      const job = others.has(pkg) ? pkg : /^Rooms/.test(pkg) && roomJobs.length === 1 ? roomJobs[0] : "";
      if (job) jobOf.set(sec.stage, job);
    }
  }
  let mainCount = Infinity;
  const jobNames = [...new Set(work.map(r => jobOf.get(r.stage)).filter(Boolean) as string[])];
  const jobPayments = (job: string) => { const g = work.filter(r => jobOf.get(r.stage) === job).reduce((a, r) => a + netOf(r), 0) * (1 + (input.commercial.vatPercent ?? 20) / 100); return g >= 8000 ? 3 : g >= 3000 ? 2 : 1; };
  if (many && jobNames.length) {
    const main = work.filter(r => !jobOf.has(r.stage) && !/extra time|snagging/i.test(`${r.stage} ${r.label}`));
    const split = jobNames.map(j => ({ j, k: jobPayments(j) })), kJobs = split.reduce((a, x) => a + x.k, 0);
    const mainChunks = evenChunks(main, netOf, Math.max(1, n - kJobs));
    mainCount = mainChunks.length;
    chunks.splice(0, n, ...mainChunks, ...split.flatMap(({ j, k }) => evenChunks(work.filter(r => jobOf.get(r.stage) === j), netOf, k)));
  } else if (many) chunks.splice(0, n, ...evenChunks(work.filter(r => !/extra time|snagging/i.test(`${r.stage} ${r.label}`)), netOf, n));
  else if (!milestones) for (const r of work) { const k = Math.min(n - 1, Math.floor((acc / totalNet) * n + 1e-9)); chunks[k].push(r); acc += netOf(r); }
  const filled = milestones ? milestones.map(m => m.rows) : chunks.filter(ch => ch.length);
  // Split a very large stage in two (set per quote): the biggest single step worth over 1.4× an even share is paid
  // half-way through and on completion; two small neighbouring payments are joined so the count stays the same.
  const halves: (1 | 2 | undefined)[] = filled.map(() => undefined);
  if (many && t.splitBigStages && Math.min(filled.length, mainCount) > 3) {
    const sum = (ch: ProgrammeRow[]) => ch.reduce((a, r) => a + netOf(r), 0);
    const avg = filled.reduce((a, ch) => a + sum(ch), 0) / filled.length;
    // Only the big project's own stages are split or joined; a separate job keeps its payments.
    const inMain = (i: number) => i < mainCount;
    const big = filled.map((ch, i) => ({ i, v: sum(ch) })).filter(x => inMain(x.i) && filled[x.i].length === 1 && x.v > avg * 1.4).sort((a, b) => b.v - a.v)[0];
    if (big) {
      let pair = -1, least = Infinity;
      for (let i = 0; i + 1 < filled.length; i++) if (inMain(i + 1) && i !== big.i && i + 1 !== big.i && sum(filled[i]) + sum(filled[i + 1]) < least) { least = sum(filled[i]) + sum(filled[i + 1]); pair = i; }
      if (pair >= 0) {
        filled.splice(pair, 2, [...filled[pair], ...filled[pair + 1]]); halves.splice(pair, 2, undefined);
        const at = big.i > pair ? big.i - 1 : big.i;
        filled.splice(at, 1, filled[at], filled[at]); halves.splice(at, 1, 1, 2);
      }
    }
  }
  const out: PaymentRow[] = [];
  if (deposit > 0) out.push({ n: 0, label: "Deposit", when: `Invoiced when we confirm your start date, payable within ${DEPOSIT_DUE_DAYS} days – it secures your start date and pays for the first materials`, percent: t.depositPercent, amount: deposit, kind: "DEPOSIT" });
  let paid = 0;
  filled.forEach((ch, i) => {
    const half = halves[i];
    const share = ch.reduce((s, r) => s + netOf(r), 0) / totalNet * (half ? 0.5 : 1);
    const amount = i === filled.length - 1 ? r2(middle - paid) : r2(middle * share);
    paid = r2(paid + amount);
    const lastRow = ch[ch.length - 1];
    const m = milestones?.[i];
    const end = ch.reduce((a, r) => (r.end && (!a || r.end > a) ? r.end : a), lastRow.end);
    if (half === 1) {
      // Half-way: invoiced on its planned date (half-way through the step), not when the step is ticked off.
      const mid = lastRow.start && lastRow.end ? addDays(lastRow.start, Math.floor((Date.parse(lastRow.end) - Date.parse(lastRow.start)) / 864e5 / 2)) : lastRow.end;
      out.push({ n: 0, label: `Stage ${i + 1}: ${lastRow.label} – half-way`, when: `Half-way through ${lastRow.label.toLowerCase()} (about half of this stage's work done)`, date: mid, percent: r2(amount / gross * 100), amount, kind: "STAGE" });
      return;
    }
    const job = jobOf.get(lastRow.stage), jobLabel = job && !lastRow.label.startsWith(job) ? `${job} – ${lastRow.label.replace(/^(Rooms|Extra) – /, "")}` : lastRow.label;
    out.push({ n: 0, label: m ? `Stage ${i + 1}: ${m.label}` : half === 2 ? `Stage ${i + 1}: ${lastRow.label} – completed` : many ? `Stage ${i + 1}: ${jobLabel}` : `Stage payment ${i + 1}`, when: m ? `On completion of ${m.label.toLowerCase()} (${ch.map(r => r.label).join(", ")})` : `On completion of: ${ch.map(r => r.label).join(", ")}`,
      date: m ? end : lastRow.end, percent: r2(amount / gross * 100), amount, kind: "STAGE", stages: ch.map(r => r.stage) });
  });
  if (final > 0) {
    const end = rows.length ? rows[rows.length - 1].end : undefined;
    out.push({ n: 0, label: "Final payment", when: "At handover, once every item on the snagging list has been put right", date: end, percent: t.finalPercent, amount: final, kind: "FINAL" });
  }
  const drift = r2(gross - out.reduce((s, p) => s + p.amount, 0));
  if (drift && out.length) out[out.length - 1].amount = r2(out[out.length - 1].amount + drift);
  return out.map((p, i) => ({ ...p, n: i + 1 }));
}

// ---------------------------------------------------------------- Contract & guarantee

function contract(d: Omit<QuoteDocs, "contract" | "guarantee" | "cpp" | "risks" | "methods" | "coshh" | "cancellationForm">, input: TakeoffInput): DocSection[] {
  const co = d.company, t = input.terms, cl = d.client;
  const name = co.registeredName || co.name;
  const contractor = `${name}${co.companyNo ? ` (company no. ${co.companyNo})` : ""}${co.address ? `, ${co.address}` : ""}`;
  const pounds = (x: number) => `£${x.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const hours = workingHoursText(co, input.terms);
  const manager = co.siteManager ? `${co.siteManager}${co.siteManagerPhone ? ` (${co.siteManagerPhone})` : ""}` : "your site manager";
  const occupied = input.property.occupancy === "OCCUPIED";
  const sections: (Omit<DocSection, "heading"> & { title: string })[] = [
    { title: "The parties", paragraphs: [`This contract is between ${contractor} ("we", "us", "the Contractor") and ${cl.name || "the client named on the quotation"}${cl.address ? ` of ${cl.address}` : ""} ("you", "the Client"), for works at ${cl.siteAddress || "the site address on the quotation"} ("the Site").`, "You are entering into this contract as a consumer, for work to your own home, unless the quotation says otherwise.",
      `We are the contractor you appoint, not an agent or introducer: we carry out and manage the Works ourselves, with our own team and with specialist sub-contractors that we choose, supervise and remain fully responsible for. You pay us, and only us, for the Works.`] },
    { title: "Definitions", items: [
      '"Works" means the work described in the quotation and any agreed variations. "Quotation" means the quotation referred to in the contract particulars, including its scope of works, programme, payment schedule, client supplies, exclusions and assumptions.',
      input.terms.workSaturdays !== false ? '"Working day" means Monday to Saturday (Saturdays 08:00–13:00), excluding Sundays, bank holidays in England and the period between Christmas Eve and New Year\'s Day inclusive.' : '"Working day" means Monday to Friday, excluding bank holidays in England and the period between Christmas Eve and New Year\'s Day inclusive.',
      '"Practical completion" means the Works are finished apart from minor items (snags) that do not stop you using the area for its intended purpose.',
      '"Variation" means any change to the Works, their specification, sequence or timing that is agreed in writing after this contract is made.',
      '"Provisional sum" means an allowance in the price for work or fees whose exact cost cannot be known in advance; it is adjusted to the actual cost.',
      `"In writing" includes email and anything written, confirmed, accepted or signed through your client area on our website${BRAND_SITE ? ` (${BRAND_SITE})` : ""} ("the Website").`,
      '"Building Control sign-off" means the completion certificate (or final certificate) issued by Building Control or an approved inspector for the Works, where the Works need one.',
      '"Contract price" means the price in the "Price and payment" clause as adjusted by agreed variations, provisional sums and changes in VAT.',
    ] },
    { title: "The works and the contract documents", items: [
      `We will carry out the Works described in quotation ${d.reference} version ${d.version} dated ${longDate(d.issueDate)} in a good and workmanlike manner, with reasonable care and skill, using materials of satisfactory quality and fit for purpose, in accordance with the Building Regulations 2010 and current British Standards and manufacturers' instructions.`,
      "The contract is made up of, in order of priority: (a) any written variation agreed by both of us; (b) these contract particulars and terms; (c) the quotation; (d) drawings, specifications and the structural engineer's design (where applicable); (e) the health & safety documents.",
      "Anything not described in the quotation is not included. Provisional sums and allowances (for example Building Control fees and party wall surveyors) are adjusted to the actual cost, with the invoice shown to you.",
      "All project documents – this contract, the health & safety documents, guarantees, certificates we issue and the handover pack – are included in the price at no extra charge. Council permits for skips, scaffolds on the road and parking suspensions are included where the quotation lists them; any others are your responsibility.",
      "Where the quotation offers a choice of finish or grade, the one you confirm in writing or in your portal forms part of the Works.",
    ] },
    { title: "Agreeing things through the Website", items: [
      `Everything that you and we write, confirm, accept or sign through the Website${BRAND_SITE ? ` (${BRAND_SITE})` : ""} – including accepting the quotation, signing this contract, choices of finishes, start dates, variations and their prices, snagging items, completion and messages – is valid and binding on both of us, in the same way as a document signed on paper. Both of us agree to deal with each other electronically in this way.`,
      "When you accept or sign through the Website we record your typed name, your drawn signature (where asked for), the date and time, and the device and internet address used. That record is evidence of what was agreed. Either of us can download a copy of the signed documents at any time.",
      "Anything done while signed in to your client account is treated as done by you. Please keep your password private and tell us straight away if you think someone else has used your account.",
      "Instructions given verbally on site – to our site manager, our team or our sub-contractors – are not variations and do not change the price or the programme until they are confirmed in writing, preferably through the Website.",
      "If the Website is unavailable, email to the addresses in the contract particulars has the same effect; we will add it to the Website record.",
    ] },
    { title: "Price and payment", items: [
      `The contract price is ${pounds(d.price.gross)} including VAT at the current rate (${pounds(d.price.net)} plus VAT). The price is fixed for the Works as described, except for agreed variations, provisional sums and changes in the rate of VAT.`,
      `The prices in the quotation are held for ${t.validityDays} days. If the work starts more than 3 months after you accept, we may update the price of materials to the merchants' prices at the time (we will show you the evidence); labour prices stay as quoted.`,
      `You will pay in line with the payment schedule in the quotation: a deposit of ${t.depositPercent}%, stage payments as each stage is completed, and the final ${t.finalPercent}% on practical completion. We will send an invoice for each payment by email and through the Website.`,
      `The deposit: when you accept the quotation you tell us your preferred start date. We then confirm the start date in writing (or offer the nearest date we can do), and send you the deposit invoice, payable within ${DEPOSIT_DUE_DAYS} days. Your start date is secured once the deposit has been received; if it is not paid on time we may offer you a later start date.`,
      `Every other invoice is payable within ${INVOICE_DUE_DAYS} days by bank transfer${co.accountNumber ? ` to ${co.accountName || co.registeredName}, sort code ${co.sortCode}, account ${co.accountNumber}` : ""}, quoting the invoice number. A stage is invoiced when it is complete; it does not need to be inspected by you first, but you are welcome to look at it.`,
      "We will never ask you to change our bank details by email or text. If you receive such a request, do not pay – phone us on the number in this contract first.",
      "Payments are for work completed and materials delivered to the Site. We do not ask for payment in advance of the work beyond the deposit, which secures your start date and pays for materials and specialist items ordered for you.",
      "If a payment is late we may charge interest at 4% a year above the Bank of England base rate from the due date until it is paid, and our reasonable costs of recovering it.",
      "We do not start the next stage until the invoice for the previous stage has been paid. Time lost waiting for payment is added to the programme.",
      "If you disagree with part of an invoice, tell us in writing within 7 days saying why; you must still pay the part that is not disputed by the due date.",
    ] },
    { title: "Variations and unforeseen work", items: [
      "Any change you ask for, and any extra work, will be agreed in writing (a variation order, email or your portal) with its price and effect on the programme before we carry it out. We will not charge for a variation you have not agreed.",
      "If we find something that could not reasonably have been seen at survey (for example rotten timbers, defective drains, poor ground, asbestos, hidden services, structural defects or previous non-compliant work), we will stop that part of the work, show you with photographs, and agree the remedy and cost with you before continuing.",
      "We will only carry out unagreed work if it is urgently needed to keep the property safe, secure or weathertight; we will tell you the same day and charge it at the rates in the quotation.",
      d.dayworks?.length ? `Where a variation is charged by time rather than a fixed price, our day-work rates are: ${d.dayworks.map(x => `${x.name.toLowerCase()} ${pounds(x.rate)}`).join(", ")} a day plus VAT; materials at cost plus ${input.commercial.markupPercent}%.` : "Where a variation is charged by time, it is at our standard day rates; materials at cost plus our usual margin.",
      "Variations are paid with the next stage payment unless agreed otherwise. Where a variation needs materials to be ordered specially, we may ask for their cost in advance.",
      "Prices in the quotation are for the specification shown. A change of specification – for example a different tile size, format or layout, a different floor finish, sockets and switches other than standard white, or skirting and architraves other than the standard profiles – is a variation and can change the price and the programme.",
    ] },
    { title: "Start, programme and completion", items: [
      "When you accept the quotation you choose your preferred start date. We will confirm the start date in writing within 5 working days, or offer you the nearest date we can do. The date is fixed once we have confirmed it and the deposit has been paid.",
      d.start && d.startProvisional ? `The start date of ${longDate(d.start)} is provisional, with practical completion on or around ${longDate(d.finish!)} (${d.workingDays} working days). We will agree the final start date with you in writing, giving you at least 7 days' notice, and either of us can ask to move it; the completion date moves with it.`
        : d.start ? `We plan to start on ${longDate(d.start)} and expect to reach practical completion on or around ${longDate(d.finish!)} (${d.workingDays} working days).` : `The Works take about ${d.workingDays} working days. We will confirm the start date in writing, giving you at least 7 days' notice.`,
      "The programme in the quotation shows our planned sequence. Stages may overlap or change order where that is sensible; we will keep you informed of the week ahead.",
      "We will work regularly and diligently. Days lost to bad weather, waiting for inspections or waiting for your decisions are not counted against us.",
      "If you ask us to postpone the confirmed start date by more than 4 weeks, or to pause the Works once started, we may re-price materials to current prices and charge our reasonable costs of the delay (for example scaffold hire, welfare and skip hire), and the programme will be re-arranged around our other commitments.",
    ] },
    { title: "Delays and extensions of time", items: [
      "The completion date will be extended by a fair period for delay caused by: variations; bad weather that stops safe work; late or wrong client-supplied items or decisions; delays by Building Control, the local authority, utility companies, the network operator or the structural engineer; unforeseen conditions; lack of access; your other contractors; or any other event outside our reasonable control.",
      "We will tell you in writing as soon as we know of a delay, its cause and the new expected completion date.",
      "If we are late for a reason that is our fault, you may ask us in writing to put more resources on site; we will respond within 3 working days with a plan to recover the programme.",
      `If the Works are not practically complete by the completion date (as extended under this clause) because of our fault, we will reduce the contract price by ${pounds(DELAY_CREDIT_PER_WEEK)} for each full week of delay, up to a maximum of ${DELAY_CREDIT_CAP_PERCENT}% of the contract price. The reduction is taken off the final payment. Both of us agree it is a fair estimate of your loss from the delay, and it is in place of any other claim for losses caused by the delay itself, except where the law does not allow this.`,
      "No reduction applies to delay caused by any of the events above, by you, by people working for you, or by a suspension for late payment.",
    ] },
    { title: "Access, working hours and site rules", items: [
      `Our normal working hours are ${hours}. Noisy work (breaking, cutting, drilling) is kept to the hours allowed by the local authority. Work outside these hours is only by agreement.`,
      "You will give us safe access to the Site during working hours, use of water and electricity, and agreed space to store materials and place a skip or welfare unit.",
      "Keys, alarm codes and access arrangements are recorded at the pre-start meeting and kept securely; keys are returned at completion.",
      "Our team will not smoke or vape inside the property, play loud music, or use your facilities without permission; a toilet and welfare arrangements are agreed at the pre-start meeting.",
      occupied ? "As you will live in the property during the Works, we will agree daily no-go areas, keep escape routes clear, make the work areas safe at the end of each day and tell you in advance about any interruption to water, heating or electricity." : "As the property will be empty during the Works, we are responsible for securing it at the end of each working day while we have the keys.",
    ] },
    { title: "Health, safety and CDM", items: [
      "For your project we act as principal contractor (and principal designer for any design we do) under the Construction (Design and Management) Regulations 2015. As a domestic client, your client duties pass to us by law.",
      "We provide a construction phase plan, risk assessments and method statements for the Works (attached) and keep them up to date, at no extra charge. Hazard zones on site are marked red (no entry), amber (authorised persons only) and green (safe areas) – please keep children, pets and visitors out of red and amber areas.",
      "You will tell us about anything you know that affects safety, including asbestos, hidden services, previous structural work and access restrictions.",
      "We may stop work at any time if it is unsafe to continue; this is not a breach of contract.",
    ] },
    { title: "Approvals, Building Regulations and the Party Wall Act", items: [
      input.prelims.planning === "GRANTED" ? "Planning permission has been granted for the Works. You, as the owner, hold the permission; we build to the approved drawings and planning conditions, and you make sure any conditions that must be met before work starts are discharged in time (we are happy to help with the information needed)."
        : input.prelims.planning === "HOUSEHOLDER" ? "The Works need planning permission through a householder planning application. You, as the owner, are the applicant: the application is made in your name (by you or your architect or designer), and planning permission – with any conditions that must be met before work starts – must be granted before we start. We will build to the approved drawings and conditions, and we are happy to help with information you need for the application."
        : input.prelims.planning === "PRIOR_APPROVAL" ? "The Works need prior approval from the local authority (larger home extension). You, as the owner, are the applicant, and approval must be given before we start. We will build to the approved drawings and are happy to help with information you need."
        : input.prelims.planning === "LDC" ? "The Works are to be confirmed as lawful through a lawful development certificate. You, as the owner, are the applicant. We recommend the certificate is granted before we start; we will build to the drawings it covers."
        : "You, as the owner, are responsible for any planning permission the Works need (a planning application, prior approval or lawful development certificate) and it must be in place before we start. We will build to the approved drawings and any conditions.",
      "You are also responsible for any listed building or conservation area consent, freeholder or landlord consent, and approvals needed under covenants, before we start.",
      "Building Regulations: you, as the owner, make the building regulations application (full plans or building notice) to Building Control or an approved inspector, with our help when needed – we will provide drawings, specifications, calculations and information about our work, and attend site inspections. Building Control fees are paid by you unless the quotation includes them as a provisional sum. Where work can be self-certified through a competent person scheme (for example electrics, heating, windows), we arrange it. At the end we give you the electrical, gas, FENSA, MCS and other certificates for our work, so that Building Control can issue the completion certificate.",
      "Party walls: if the Works come under the Party Wall etc. Act 1996, you, as the owner, serve the party wall notices on your neighbours (yourself or through a party wall surveyor) in good time, and any awards must be agreed before the notifiable work starts. We will give you the drawings and method information the notices and surveyors need, and we work to the award. Surveyors' fees are paid by you unless the quotation includes them as a provisional sum.",
      "Delay caused by waiting for planning permission, Building Control approval or party wall agreements extends the programme.",
    ] },
    { title: "Design and specification", items: [
      "Where drawings or a structural design are provided by you or your designer, you are responsible for their accuracy; we will build to them and tell you of any error we notice.",
      "Where we design part of the Works, we will use reasonable skill and care and design to the Building Regulations.",
      "We may use an equivalent product of the same or better quality where a specified item is unavailable, after telling you and with your agreement.",
      "Building work is finished to the tolerances accepted in the industry (we use the NHBC Standards as the guide). Natural materials vary in colour, shade and grain, and new work may not exactly match existing work; this is not a defect. Minor shrinkage cracks in new plaster and timber are normal as a building dries out.",
    ] },
    { title: "Your responsibilities", items: [
      "Supply the items listed as client supplies, of the right specification and quantity, by the dates in the quotation. Delays caused by late or wrong items may cost extra and extend the programme. We are responsible for fitting them properly, but not for faults in the items themselves.",
      "Remove or protect valuables, furniture, fragile items and anything of sentimental value from the work areas before we start.",
      "Keep children and pets away from work areas and do not enter red or amber zones unless accompanied by our site manager.",
      "Tell your home insurer about the Works before we start.",
      "Make decisions and approvals in good time when we ask for them – through the Website where you can.",
      "Do not give instructions directly to our team or sub-contractors; please speak to the site manager or use the Website, so that everything is recorded.",
      "Do not bring in other contractors to work in our work areas during the Works without agreeing it with us first. We are not responsible for their work, or for damage or delay they cause.",
      "Treat our team with respect. We may withdraw our team from site if they are threatened or abused, and the programme will be extended.",
      "Items you supply are your responsibility: their quality, specification, delivery and any manufacturer's warranty. If they arrive late, damaged or wrong, any extra work, waiting time or return visits are a variation.",
    ] },
    { title: "Our responsibilities", items: [
      "Use competent, insured trades: registered electricians (Part P), Gas Safe engineers, FENSA / MCS installers and other registered specialists where required.",
      `Appoint a site manager – ${manager} – as your main point of contact, and keep you informed of progress, inspections and any issues.`,
      "Protect your property, keep the Site tidy, remove our waste under our waste duty of care, and leave the Site clean on completion.",
      "Respect your neighbours: keep shared areas clear, park considerately and deal promptly with any concern raised.",
    ] },
    { title: "Protection of the property and existing condition", items: [
      "Before we start we will photograph the condition of the work areas, access routes and shared walls. A copy is available to you.",
      "We will protect floors, stairs, doors and fittings on our access routes and seal off work areas against dust as far as practical. Some dust and disruption is unavoidable in building work.",
      "We are not responsible for existing defects, or for hairline cracks to existing finishes caused by normal building vibration, but we will make good any damage caused by our negligence.",
    ] },
    { title: "Materials and ownership", items: [
      "Materials and goods remain ours until they are paid for, and then become yours. Materials delivered to the Site are at our risk until fixed, and yours once fixed and paid for.",
      "Surplus materials we have paid for remain ours. Items you supply remain yours at all times.",
      "Anything removed in the Works (old fittings, materials) is disposed of as waste unless you ask us in writing before the work starts to keep it.",
    ] },
    { title: "Insurance", items: [
      `We hold public liability insurance${co.publicLiability ? ` of ${co.publicLiability}` : ""}${co.employersLiability ? ` and employer's liability insurance of ${co.employersLiability}` : ""}${co.contractorsAllRisk ? ` and contractor's all-risks cover of ${co.contractorsAllRisk} for the new works` : ""}${co.insurer ? ` with ${co.insurer}${co.policyNo ? ` (policy ${co.policyNo})` : ""}` : ""}. A copy is available on request.`,
      "The existing structure and contents remain your responsibility to insure, and you must tell your insurer about the Works. Our insurance covers loss or damage caused by our negligence.",
    ] },
    { title: "Practical completion and handover", items: [
      "When we believe the Works are practically complete we will walk round with you, agree a snagging list in writing and complete it within 14 days (or as soon as specialist items allow).",
      "At handover we give you the certificates, guarantees, manuals and the health & safety file relevant to the Works, and show you how to use new systems.",
      "The final payment is due at handover, once every item on the snagging list has been put right. If a snag cannot be finished straight away (for example a specialist part is awaited), the job is handed over and you may hold back a sum in proportion to the value of that item only, paid when it is done.",
    ] },
    { title: "The 10-year warranty", items: [
      "Promptly, and within 14 days after we receive the Building Control sign-off (or, where none is needed, after practical completion), we will give you our written 10-year warranty for the Works, provided the contract price has been paid in full – including agreed variations and any interest due under this contract. No warranty is issued while any sum properly due to us under this contract is unpaid.",
      `The warranty period starts on the date of the certificate of practical completion or the Building Control sign-off, whichever is earlier. It covers defects that arise because of our default, poor workmanship or materials of unsatisfactory quality that we supplied, for: ${WARRANTY.map(w => `${w.what} – ${w.years} year${w.years === 1 ? "" : "s"}`).join("; ")}. No claim under the warranty may be brought more than 10 years after the start of the warranty period.`,
      "Please tell us in writing (through the Website or by email) as soon as you notice a defect. We will inspect within 7 days and put right, at our cost, any defect covered by the warranty. In an emergency (for example a leak) we will attend as soon as possible.",
      "For products we supply, we pass on the manufacturers' guarantees to you, and we may pass a claim about the quality of a product to its manufacturer, supplier or their agent; we will help you make it.",
      "Materials and items supplied by you are not covered by the warranty. You are responsible for the cost of materials and labour to repair or replace them if they fail; our fitting of them is covered for 1 year.",
      "Work changed in a variation that was not agreed in writing through the Website or by email, and work altered or repaired by anyone other than us, are not covered.",
      "The warranty does not cover fair wear and tear, misuse, neglect, lack of normal maintenance, accidental damage, condensation, or damage from causes outside the Works. The full terms are in the warranty document.",
      "Nothing in this contract or the warranty affects your statutory rights under the Consumer Rights Act 2015.",
    ] },
    { title: "Your right to cancel", items: [
      "If this contract is made at your home or online (away from our premises), you have the right to cancel within 14 days of the day the contract is made without giving a reason, under the Consumer Contracts (Information, Cancellation and Additional Charges) Regulations 2013. Use the cancellation form attached or tell us clearly in writing.",
      "If you cancel within that period we will refund any payment within 14 days. If you have asked us in writing to start work within the 14-day cancellation period and then cancel, you must pay for the work done and materials ordered for you up to the time you tell us. Materials made or ordered to your specification cannot be returned.",
      "After the cancellation period, if you end the contract without a legal reason you must pay for work done, materials ordered and our reasonable losses.",
    ] },
    { title: "Suspension and ending the contract", items: [
      "If a payment is more than 14 days overdue and not disputed, we may suspend the Works after giving you 7 days' written notice. The programme will be extended and you will pay our reasonable costs of suspending and restarting.",
      "Either of us may end the contract by written notice if the other seriously breaks it and does not put it right within 14 days of being asked in writing.",
      "We may end the contract if you become insolvent or do not pay an undisputed amount within 28 days of a written reminder. You may end it if we stop work for 21 days without good reason, or become insolvent.",
      "On ending, you pay for work properly done and materials delivered or ordered for you; we hand over materials that are paid for and leave the Site safe and weathertight.",
    ] },
    { title: "Events outside our control", items: [
      "Neither of us is responsible for delay or failure caused by events outside our reasonable control, such as extreme weather, fire, flood, epidemic, strikes affecting suppliers, shortages of materials or acts of government.",
      "If such an event stops the Works for more than 60 days, either of us may end the contract by written notice, and you pay for work done and materials delivered.",
    ] },
    { title: "Liability", items: [
      "We are responsible for loss or damage that is a foreseeable result of our breach of this contract or our negligence. We are not responsible for loss that was not foreseeable, or for business losses.",
      "Apart from the cases in the next point, our total liability to you under or in connection with this contract is limited to the contract price.",
      "We do not exclude or limit liability for death or personal injury caused by negligence, for fraud, or for anything that cannot be excluded by law, including your rights as a consumer.",
      "Equally, you are responsible to us for loss we suffer because of your breach of this contract, for example late payment, lack of access or the late supply of items you agreed to provide.",
    ] },
    { title: "Personal data and photographs", items: [
      "We use your personal data only to carry out this contract, for accounting and as required by law, under the UK GDPR and the Data Protection Act 2018. We share it only with our trades, suppliers, Building Control and certification bodies as needed for the Works.",
      "We take progress photographs for quality, safety and the health & safety file. We will only use photographs of your home for marketing (without showing your address or people) if you agree in writing; you can withdraw that agreement at any time.",
    ] },
    { title: "Complaints and disputes", items: [
      `If you are unhappy, please tell ${manager} first. We will acknowledge a complaint within 2 working days, respond in full within 7 days and aim to resolve it quickly and fairly.`,
      `If we cannot agree, either of us may refer the dispute to ${co.disputeScheme || "an independent mediator"} before going to court. Using mediation does not stop you going to court.`,
      "This contract is governed by the law of England and Wales and the courts of England and Wales have jurisdiction.",
    ] },
    { title: "Sub-contracting, notices and general", items: [
      "We may use specialist sub-contractors (for example scaffolding, steel fabrication, plastering, specialist installers) but remain responsible for their work. Neither of us may transfer this contract to anyone else without the other's written agreement.",
      `Notices under this contract must be in writing and sent to the addresses or email addresses in the contract particulars${co.email ? ` (ours: ${co.email})` : ""}.`,
      "This contract (with the documents in clause 3) is the whole agreement between us. Changes must be agreed in writing. If any part is found unenforceable, the rest remains in force.",
      "You sign the quotation and this contract separately on the Website, with your typed full name and your signature – drawn on the screen, typed as your name and surname, or uploaded as a photo of your signature. Each has the same effect as signing on paper. Both must be signed before we confirm the start date and send the deposit invoice.",
      "If either of us does not enforce a right straight away, that does not mean we have given it up. Clauses that by their nature should last after the Works are finished (payment, the warranty, liability, data and disputes) continue to apply.",
      "Only you and we have rights under this contract; nobody else can enforce it under the Contracts (Rights of Third Parties) Act 1999, except a later owner of the property for the warranty as the warranty document says.",
    ] },
  ];
  return sections.map(({ title, ...rest }, i) => ({ heading: `${i + 1}. ${title}`, ...rest }));
}

function guarantee(d: Pick<QuoteDocs, "company" | "client" | "reference">): DocSection[] {
  const co = d.company.registeredName || d.company.name;
  return [
    { heading: "1. The warranty", paragraphs: [
      `${co} ("the Contractor") gives this 10-year warranty for the works carried out under contract ${d.reference} at ${d.client.siteAddress || "the property"} ("the Works") to ${d.client.name || "the client"} ("the Client").`,
      "We issue it promptly, and within 14 days after we receive the Building Control sign-off for the Works (or, where none is needed, after practical completion), provided the contract price has been paid in full – including agreed variations, and any loss and expense, damages and interest due under the contract. No warranty is issued while any sum properly due to us under the contract is unpaid.",
      "The warranty period starts on the date of the certificate of practical completion or the Building Control sign-off, whichever is earlier. No proceedings may be brought against us under this warranty more than 10 years after that date.",
    ] },
    { heading: "2. What is covered, and for how long", items: [
      ...WARRANTY.map(w => `${w.years} year${w.years === 1 ? "" : "s"}: ${w.what}.`),
      "Cover is for defects that arise because of our default, poor workmanship, or materials of unsatisfactory quality that we supplied. We will put such a defect right free of charge, including making good the affected area.",
    ] },
    { heading: "3. Materials and items supplied by you", items: [
      "Products and materials we supply carry their manufacturers' guarantees, which we pass on to you. In respect of the quality of materials, we may pass any claim, complaint or fault on to the manufacturer, its agent or representative, and we will help you with it.",
      "Materials and items supplied directly by you are not covered by this warranty. You are responsible for all costs – materials and labour – of repairing or replacing them. Our fitting of them is covered for 1 year.",
    ] },
    { heading: "4. What is not covered", items: [
      "Any variation that was not agreed in writing through our website or by email.",
      "Fair wear and tear, misuse, neglect, accidental damage, or lack of normal maintenance (for example clearing gutters, re-sealing silicone, bleeding radiators, servicing).",
      "Work altered or repaired by anyone other than us.",
      "Hairline cracks from normal drying shrinkage and settlement of new plaster and timber (we will fill and touch up once, between 6 and 12 months after completion, on request).",
      "Condensation, or damage from causes outside the Works (for example the existing structure, ground movement beyond our foundations' design, storm, flood or fire).",
      "Existing parts of the building we did not work on.",
      "Consequential losses beyond the cost of the remedial work.",
    ] },
    { heading: "5. Making a claim", items: [
      "Tell us in writing – through your client area on our website or by email – within 14 days of noticing a defect, with photographs if you can.",
      "Give us reasonable access to inspect within 7 days and to carry out the repair. In an emergency (for example a leak) we will attend as soon as possible.",
      "The warranty transfers to a new owner of the property if you sell within the warranty period; please give them this document.",
      "An insurance-backed guarantee (which protects you if we cease trading) is available on request at extra cost.",
      "This warranty is in addition to your statutory rights under the Consumer Rights Act 2015.",
    ] },
  ];
}

// ---------------------------------------------------------------- Health & safety

function cpp(d: Pick<QuoteDocs, "company" | "client" | "reference" | "start" | "finish" | "workingDays" | "title" | "startProvisional">, input: TakeoffInput, acts: ActivityId[]): DocSection[] {
  const co = d.company, p = input.property;
  const old = p.age !== "POST_2000";
  return [
    { heading: "1. Project information", items: [
      `Project: ${d.title} (${d.reference})`, `Site: ${d.client.siteAddress || "as quotation"}`, `Client: ${d.client.name}`,
      `Principal contractor (and principal designer for a single-contractor domestic project, taking on the client's CDM duties): ${co.registeredName || co.name}`,
      `Programme: ${d.start ? `${longDate(d.start)} to ${longDate(d.finish!)}${d.startProvisional ? " (provisional – the final dates are agreed with you)" : ""}` : `${d.workingDays} working days, start date to be confirmed`}`,
      `Property: ${label(houseTypeOptions, p.houseType)}, ${label(ageOptions, p.age).toLowerCase()}, ${label(constructionOptions, p.construction).toLowerCase()}; ${p.occupancy === "OCCUPIED" ? "occupied during works" : "empty during works"}; access: ${p.access === "EASY" ? "easy" : "restricted"}.`,
    ] },
    { heading: "2. Management and contacts", items: [
      `Site manager: ${co.siteManager || "________________"}${co.siteManagerPhone ? ` – ${co.siteManagerPhone}` : ""}`,
      ...(input.terms.siteSupervisor ? [`Site supervisor: ${input.terms.siteSupervisor}${input.terms.siteSupervisorPhone ? ` – ${input.terms.siteSupervisorPhone}` : ""}`] : []),
      `Health & safety lead: ${co.healthSafetyLead || co.siteManager || "________________"}`, `First aider: ${co.firstAider || "________________"}`,
      `Office: ${co.phone}${co.email ? ` · ${co.email}` : ""}`,
      `Emergency services: 999 · Nearest A&E: ${input.terms.nearestHospital || "____________________ (site manager to complete and display)"}`,
      "Gas emergency: 0800 111 999 · Power cut: 105 · Water: your water company's emergency line",
    ] },
    { heading: "3. Site rules", items: [
      `Working hours: ${workingHoursText(co, input.terms)}. No noisy work outside these hours.`,
      "Everyone working on site receives a site induction and signs the induction register before starting.",
      "PPE: safety boots and hi-vis at all times; hard hats outside and below work at height; other PPE as the method statements require.",
      "No alcohol or drugs; no smoking or vaping in the house or on scaffolds.",
      "Keep work areas tidy; walkways and fire exits clear; waste to the skip daily.",
      "Report every accident, near miss and unsafe condition to the site manager immediately.",
      "Only trained and authorised people operate plant and power tools.",
    ] },
    { heading: "4. Welfare (Schedule 2, CDM 2015)", items: [
      input.prelims.welfare ? "Welfare unit with toilet and hand-washing on site." : "Use of a toilet and wash basin in the property agreed with the client.",
      "Drinking water, somewhere to rest and eat, and to dry clothing; hot water and soap for washing.",
      "First aid kit and trained first aider on site; accident book kept.",
    ] },
    { heading: "5. Fire and emergency arrangements", items: [
      "Fire extinguishers (CO₂ and water / foam) at the work area and with every hot work; fire blanket in the kitchen area.",
      "Escape routes agreed with occupants and kept clear; the house smoke alarms stay working (covered only while dust is being made, then uncovered).",
      "Assembly point: front of the property on the pavement (or as agreed with the client).",
      "Accidents: give first aid, call 999 if needed, make the area safe, inform the site manager. RIDDOR-reportable incidents are reported to the HSE.",
    ] },
    { heading: "6. Existing information and significant risks", items: [
      old ? "The property was built before 2000: an asbestos survey is required before intrusive work. Any suspect material found: stop, isolate and inform." : "Built after 2000: asbestos not expected; stop work and inform if any suspect material is found.",
      "Existing services (gas, water, electrics, drains) located before work; electrical isolations by our electrician only.",
      ...acts.filter(a => !["SITE_SETUP", "WASTE"].includes(a)).map(a => `${ACTIVITIES[a].title}: see method statement and risk assessment.`),
    ] },
    { heading: "7. Protecting occupants, neighbours and the public", items: [
      "Work areas separated with dust screens and zip doors; floors and stairs protected.",
      "Daily briefing to occupants of areas to keep away from; children and pets kept away.",
      "Site secured at the end of each day: tools locked away, scaffold ladder removed, excavations covered or fenced.",
      "Deliveries booked and supervised; pavements kept clear; skip licensed when on the road.",
      "Neighbours informed before noisy work, scaffolding and deliveries.",
    ] },
    { heading: "8. Monitoring and review", items: [
      "Site manager checks the site daily; scaffold and excavation inspections recorded weekly and after bad weather.",
      "This plan is reviewed and updated when the work, programme or risks change, and all operatives are briefed on changes.",
    ] },
  ];
}

// ---------------------------------------------------------------- Build

/** With no start date agreed yet, the quote is dated from a provisional start: the first Monday at least two weeks after the quote date. */
export function provisionalStart(issueDate: string) {
  const d = new Date(`${issueDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 14);
  while (d.getUTCDay() !== 1) d.setUTCDate(d.getUTCDate() + 1);
  return iso(d);
}

export function buildDocuments(a: DocArgs): QuoteDocs {
  const { customer: c, company } = a;
  // Every quote's start date is provisional (presumed) until the job's start date is confirmed; with none entered we
  // presume one two weeks on.
  const startProvisional = !a.startConfirmed && (!!a.input.terms.startDate || a.autoStart !== false);
  const input = !a.input.terms.startDate && a.autoStart !== false ? { ...a.input, terms: { ...a.input.terms, startDate: provisionalStart(a.issueDate) } } : a.input;
  const t = input.terms;
  const sat = t.workSaturdays !== false;
  const rows = programme(c, t.startDate, sat);
  const start = t.startDate ? rows[0]?.start ?? workingDate(t.startDate, 0, sat) : undefined;
  const lastDay = rows.reduce((m, r) => Math.max(m, r.endDay), 0);
  const finish = t.startDate ? workingDate(t.startDate, lastDay, sat) : undefined;
  const client: DocParty = { name: a.client.name, email: a.client.email, phone: t.clientPhone, address: t.clientAddress || a.client.siteAddress, siteAddress: a.client.siteAddress };
  const pkgTitles = [input.packages.loft?.enabled && "Loft conversion", input.packages.extension?.enabled && "Extension", input.packages.roofing?.enabled && "Re-roof",
    input.packages.external?.enabled && (input.packages.external.values.insulation ? "External wall insulation" : "External render"), input.packages.garden?.enabled && "Garden & landscaping",
    input.packages.cleaning?.enabled && "Exterior cleaning", input.packages.conversion?.enabled && "Garage conversion", input.packages.outbuilding?.enabled && "Garden building",
    input.packages.demolition?.enabled && (c.projectNames?.demolition ?? "Demolition"), input.packages.basement?.enabled && "Basement", input.packages.damp?.enabled && "Damp & repairs",
    input.packages.internal?.enabled && "Internal alterations", input.packages.windows?.enabled && "Windows & doors", input.packages.heating?.enabled && (input.packages.heating.values.heatPump ? "Heat pump" : "Heating"),
    input.packages.energy?.enabled && "Solar & energy", input.rooms.length > 0 && "Internal refurbishment"].filter(Boolean) as string[];
  const title = t.title || (pkgTitles.length ? pkgTitles.join(", ").replace(/, ([^,]*)$/, " and $1") : "Building works");
  const stageStart = new Map(rows.map(r => [r.stage, r.start ?? `Day ${r.startDay + 1}`]));
  const layout = c.layout;
  const first = a.client.name.trim().split(/\s+/)[0] ?? "";
  const how = layout?.format === "ITEMISED" ? "every item and job priced" : layout?.format === "NORMAL" ? "what each stage includes and its price" : "what we will do at each stage and its price";
  const custom = layout?.intro?.split(/\n\s*\n/).map(x => x.trim()).filter(Boolean) ?? [];
  const letter = {
    greeting: `Dear ${first || "Sir / Madam"},`,
    paragraphs: custom.length ? custom : [
      `Thank you for asking us to quote for the ${title.toLowerCase()}${a.client.siteAddress ? ` at ${a.client.siteAddress.split("\n")[0]}` : ""}. Following our visit we have set out below exactly what is included, with ${how}.`,
      `Our price for the works is ${gbpText(c.net)} plus VAT (${gbpText(c.gross)} including VAT). The work takes about ${c.programme.workingDays} working days (≈ ${c.programme.weeks} week${c.programme.weeks > 1 ? "s" : ""})${t.startDate ? `, starting ${startProvisional ? "provisionally " : ""}${longDate(start ?? t.startDate)}${startProvisional ? " – this date is provisional: we agree the final start date with you and it can be changed" : ""}` : ""}.`,
      "Everything listed in the scope below is included. Anything not listed, or listed under \"Not included\", is not part of this price – if you would like something added, just ask and we will price it before any work is done.",
    ],
  };
  const hidden = new Set(a.input.terms.hideClientItems ?? []);
  const base = {
    company, client, reference: a.reference, version: a.version, issueDate: a.issueDate, validUntil: addDays(a.issueDate, t.validityDays), title, letter, layout,
    workingHours: workingHoursText(company, t),
    description: describe(input, c), programme: rows, workingDays: c.programme.workingDays, weeks: c.programme.weeks, daysPerWeek: sat ? 6 : 5, start, finish, startProvisional, signer: a.signer, clientSigned: a.clientSigned,
    scope: scopeByStage(c, rows),
    price: { areas: c.areas, phases: c.phases.map(p => ({ label: phaseLabels[p.phase], total: p.total })), net: c.net, vat: c.vat, gross: c.gross, scaffolding: c.scaffolding.included, discount: c.discount, vatBreakdown: c.vatBreakdown },
    payments: paymentSchedule(c, input, rows, a.issueDate), paymentDays: INVOICE_DUE_DAYS,
    supplies: c.clientOrders.map(o => {
      const when = o.stage ? stageStart.get(o.stage) : undefined;
      return { area: o.area, item: o.description, quantity: o.quantity, unit: o.unit, spec: o.spec ?? "", neededBy: when ? (when.startsWith("Day") ? `before ${when.toLowerCase()}` : `by ${longDate(addDays(when, -3))}`) : "before the start" };
    }),
    exclusions: [
      ...t.exclusions.split("\n").map(s => s.trim()).filter(Boolean),
      input.prelims.planning === "GRANTED" ? "Freeholder consents (planning permission is already granted). Building control and party wall surveyor fees are included only where listed in the price, as provisional sums adjusted to the actual invoices." : "Planning permission and freeholder consents. Building control and party wall surveyor fees are included only where listed in the price, as provisional sums adjusted to the actual invoices.",
      "Council permits for a skip or scaffold on the road and parking bay suspensions – arranged and paid for by you (we tell you exactly which permits are needed and when).",
      "Items listed as supplied by you, and their delivery.",
      "Work to hidden defects found once work starts (priced and agreed before we carry it out).",
      "Asbestos survey and removal, unless listed.",
      "Gas work other than that listed; boiler replacement.",
      "Decoration of areas not listed; moving or storing furniture.",
    ],
    // Lines the office left out of the client's lists for this quote (wording only – the price is unchanged).
    assumptions: c.assumptions.filter(x => !hidden.has(clientItemKey("assume", x))),
    holdPoints: c.holdPoints ?? [],
    toFinish: (c.toFinish ?? []).filter(f => !hidden.has(clientItemKey("finish", `${f.area}: ${f.item}`))),
    byOthers: (c.byOthers ?? []).filter(b => !hidden.has(clientItemKey("others", `${b.area}: ${b.work}`))),
    dayworks: (c.dayworks ?? []).map(x => ({ name: x.name, rate: x.rate })),
  };
  const acts = (c.activities?.length ? c.activities : ORDER) as ActivityId[];
  const hazardActs = new Map<HazardId, string[]>();
  for (const id of acts) for (const h of ACTIVITIES[id].hazards) hazardActs.set(h, [...(hazardActs.get(h) ?? []), ACTIVITIES[id].title]);
  // The office's own wording for this type of project (Document wording page), with placeholders filled in.
  const types = projectTypesOf(input);
  const vars: Record<string, string> = {
    "{client}": client.name || "the client", "{site}": client.siteAddress || "the site", "{contractor}": company.registeredName || company.name,
    "{reference}": a.reference, "{price}": `£${c.gross.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    "{start}": start ? longDate(start) : "the agreed start date", "{finish}": finish ? longDate(finish) : "the completion date", "{days}": String(c.programme.workingDays),
    "{website}": BRAND_SITE || company.website || "our website", "{hours}": base.workingHours,
  };
  return {
    ...base,
    contract: applyDocEdits(contract(base, input), "contract", company.docEdits, types, vars),
    cancellationForm: [
      `To: ${company.registeredName || company.name}${company.address ? `, ${company.address}` : ""}${company.email ? `, ${company.email}` : ""}`,
      `I/We hereby give notice that I/we cancel my/our contract for the supply of the following service: ${title} (${a.reference}).`,
      "Ordered on: ____________________    Name of consumer(s): ______________________________",
      "Address of consumer(s): ______________________________________________",
      "Signature of consumer(s) (only if this form is notified on paper): ______________________    Date: ____________",
    ],
    guarantee: { years: WARRANTY_YEARS, sections: applyDocEdits(guarantee(base), "guarantee", company.docEdits, types, vars) },
    cpp: applyDocEdits(cpp(base, input, acts), "cpp", company.docEdits, types, vars),
    risks: [...hazardActs.entries()].map(([id, activities]) => {
      const h = HAZARDS[id], b = riskScore(h.before), f = riskScore(h.after);
      return { id, title: h.title, who: h.who, harm: h.harm, before: b, after: f, beforeBand: riskBand(b), afterBand: riskBand(f), controls: h.controls, activities, beforeLS: h.before, afterLS: h.after };
    }).sort((x, y) => y.before - x.before),
    methods: acts.map(id => ({ id, ...ACTIVITIES[id], hazards: ACTIVITIES[id].hazards.map(h => HAZARDS[h].title) })),
    coshh: acts.filter(id => COSHH[id]).map(id => ({ activity: ACTIVITIES[id].title, substances: COSHH[id]! })),
    zones: siteZones(acts, input.property.occupancy === "OCCUPIED"), signs: safetySigns(acts),
    pack: buildSitePack({ c, input, company, acts, title, reference: a.reference, client: { name: a.client.name, siteAddress: a.client.siteAddress },
      programme: rows, start, finish, net: c.net, gross: c.gross }),
  };
}
