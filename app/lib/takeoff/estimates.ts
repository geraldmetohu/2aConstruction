// Budget estimates ("assumption quotes"): for a client with no plans yet. Built from a similar job we've done – its
// stage prices copied as a starting point (and edited), the job told as a case study with its photos, and plain
// explanations of Building Control, party wall and the other approvals. Shown to the client in its own format and as
// a PDF; clearly an estimate, not a quote. Pure: no database here.
import { z } from "zod";
import { describeStage } from "./estimate-wording";

export const ESTIMATE_TYPES: [string, string][] = [
  ["LOFT", "Loft conversion"], ["EXTENSION", "Extension"], ["WRAP", "Wrap-around extension"], ["SIDE_RETURN", "Side return extension"], ["KITCHEN", "Kitchen"],
  ["BATHROOM", "Bathroom"], ["GARAGE", "Garage conversion"], ["BASEMENT", "Basement"], ["REFURB", "Refurbishment"], ["ROOFING", "Roofing"], ["OTHER", "Other building work"],
];
export const typeLabel = (k: string) => ESTIMATE_TYPES.find(([x]) => x === k)?.[1] ?? "Building work";

export const lineSchema = z.object({
  label: z.string().trim().min(1, "Each line needs a name").max(120),
  note: z.string().trim().max(1500).default(""),
  net: z.number().min(0).max(5_000_000),
});
/** An optional extra: shown with its own price, never added to the total. 0 = price on request. */
export const extraSchema = lineSchema;
export const sectionSchema = z.object({ title: z.string().trim().min(1).max(120), body: z.string().trim().max(4000), show: z.boolean().default(true) });
export const caseSchema = z.object({
  quoteId: z.string().uuid().nullable().default(null),
  title: z.string().trim().max(160).default(""),
  area: z.string().trim().max(120).default(""),
  summary: z.string().trim().max(4000).default(""),
  /** The story, in parts: the house and what they wanted, what we built, what we found, the result. */
  house: z.string().trim().max(3000).default(""),
  work: z.string().trim().max(3000).default(""),
  found: z.string().trim().max(3000).default(""),
  result: z.string().trim().max(3000).default(""),
  weeks: z.number().min(0).max(200).nullable().default(null),
  photos: z.array(z.object({ url: z.string().url().startsWith("https://"), caption: z.string().trim().max(200).default("") })).max(24).default([]),
});
export const estimateSchema = z.object({
  clientName: z.string().trim().min(1, "Client name").max(120),
  clientEmail: z.string().trim().toLowerCase().max(254).refine(e => e === "" || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e), "Enter a valid email").default(""),
  clientPhone: z.string().trim().max(40).default(""),
  siteAddress: z.string().trim().max(400).default(""),
  projectType: z.string().max(20).default("LOFT"),
  /** In a conservation area: planning is needed and the council usually asks for matching materials. */
  conservation: z.boolean().default(false),
  brief: z.string().trim().max(4000).default(""),
  intro: z.string().trim().max(4000).default(""),
  lines: z.array(lineSchema).max(60).default([]),
  extras: z.array(extraSchema).max(30).default([]),
  rangePct: z.number().min(0).max(50).default(10),
  vatRate: z.number().min(0).max(25).default(20),
  caseStudy: caseSchema.default({}),
  sections: z.array(sectionSchema).max(20).default([]),
  assumptions: z.string().trim().max(4000).default(""),
  exclusions: z.string().trim().max(4000).default(""),
  validDays: z.number().int().min(7).max(180).default(30),
});
export type EstimateInput = z.infer<typeof estimateSchema>;
export type EstimateLine = z.infer<typeof lineSchema>;

const r2 = (x: number) => Math.round(x * 100) / 100;
/** Totals: net of the lines, VAT, gross, and the range shown to the client (± rangePct, rounded to £100). */
export function estimateTotals(e: Pick<EstimateInput, "lines" | "vatRate" | "rangePct">) {
  const net = r2(e.lines.reduce((s, l) => s + (Number(l.net) || 0), 0)), vat = r2(net * (e.vatRate / 100)), gross = r2(net + vat);
  const low = Math.floor(gross * (1 - e.rangePct / 100) / 100) * 100, high = Math.ceil(gross * (1 + e.rangePct / 100) / 100) * 100;
  return { net, vat, gross, low, high };
}

/** The plain-English explanations every estimate carries (editable per estimate), tuned to the kind of work. */
export function defaultSections(type: string, conservation = false): EstimateInput["sections"] {
  const loft = type === "LOFT", ext = ["EXTENSION", "WRAP", "SIDE_RETURN", "BASEMENT"].includes(type), struct = loft || ext || type === "GARAGE";
  const s: EstimateInput["sections"] = [
    { title: "What this estimate is", show: true, body: "This is a budget estimate, not a quote. You don't have drawings yet, so we've based it on a similar project we've built, with the costs of each stage as they came out on that job. It shows you what a project like yours usually costs, stage by stage, so you can plan. Once there are drawings and the engineer's calculations, we price your actual project and send a fixed quote." },
    { title: "Drawings and planning", show: true, body: conservation ? planningText(type, true) : loft
      ? "Most loft conversions are permitted development and don't need planning permission – unless the house is in a conservation area, is a flat or maisonette, or the dormer faces the road. An architect or designer draws the plans; we can recommend one. A Lawful Development Certificate is worth having to prove the work is permitted."
      : ext ? "Many single-storey rear extensions are permitted development within set sizes; larger ones, two-storey and side extensions usually need planning permission (about 8 weeks to decide). An architect or designer draws the plans and makes the application; we can recommend one."
      : "Most of this work doesn't need planning permission. If the house is listed or in a conservation area, check with the council first." },
    ...(struct ? [{ title: "Structural engineer", show: true, body: "A structural engineer designs the steels, beams, floor and roof structure and writes the calculations Building Control needs. This is arranged before we start and is shown separately unless included above." }] : []),
    { title: "Building Control", show: true, body: struct || ["BATHROOM", "KITCHEN", "REFURB"].includes(type)
      ? "Building Regulations apply (structure, fire escape, insulation, ventilation, electrics and drainage). Building Control – the council or an approved inspector – checks the plans and inspects the work at set stages, then issues a completion certificate, which you'll need when you sell. Their fees are paid to them directly." : "Where Building Regulations apply (for example new electrics, drainage or structure), Building Control inspects and signs the work off." },
    ...(struct ? [{ title: "Party wall agreement", show: true, body: "If the work cuts into or builds on a wall shared with a neighbour (steels into the party wall are typical), the Party Wall Act means you must serve notice on them 1–2 months before work starts. If they agree in writing, there's no further cost; if not, a party wall surveyor prepares an award (usually £900–£1,500 per neighbour)." }] : []),
    { title: "Other approvals and safety", show: true, body: "Electrical work is certified under Part P; gas work by a Gas Safe engineer. On site we follow the CDM Regulations with a construction phase plan. If the house was built before 2000, an asbestos survey before any strip-out is sensible." },
    { title: "What happens next", show: true, body: "1. You get drawings (and planning, if needed).  2. The engineer's calculations.  3. We visit, measure and send a fixed, itemised quote.  4. Party wall notices and Building Control application.  5. We agree a start date." },
  ];
  return s;
}

/**
 * A previous job's stages (from its client-safe breakdown) as estimate lines in plain English: stages that are the same
 * thing to a homeowner (e.g. steels + beam preparation) are joined, each with the standard "what & why" wording.
 * Stages with no standard wording keep their own name and the job's scope notes.
 */
/**
 * A previous client's job is shown to someone else, so its wording is cleaned first: the case-study client's name (full and
 * first name) becomes "the client", emails and phone numbers are removed, and leftovers about zero items ("hang 0 fire doors") go.
 */
export function scrubCaseText(text: string, clientName = ""): string {
  let t = text;
  const parts = clientName.trim().split(/\s+/).filter(w => w.length > 1);
  const names = [clientName.trim(), ...parts].filter(n => n.length > 1).sort((a, b) => b.length - a.length);
  for (const n of names) t = t.replace(new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}('s)?\\b`, "gi"), (_m, s) => s ? "the client's" : "the client");
  t = t.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "").replace(/(\+44\s?|\b0)\d[\d\s]{8,12}\d\b/g, "");
  t = t.replace(/(^|[.;]\s*|,\s*|\s+(?:and|or)\s+)(hang|fit|supply|install|lay|add|build|form|move|fix)\s+0\s[^.;,]*(?=[.;,]|$)([.;]?)/gi, (_m, pre: string, _v: string, end: string) => /and|or/i.test(pre) ? end : pre);
  for (let i = 0; i < 2; i++) t = t.replace(/\b(on|at|via|or|and)\s+(?=(?:on|at|via|or|and)\b|[.,;]|$)/gi, "");
  t = t.replace(/\s+([.;,])/g, "$1").replace(/([.;]){2,}/g, "$1").replace(/\s{2,}/g, " ").trim().replace(/^[;,.]\s*/, "");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function linesFromCase(customer: unknown, label: (stage: string, pkg?: string) => string, clientName = ""): EstimateLine[] {
  const c = (customer ?? {}) as { sections?: { stage: string; package?: string; net: number }[]; scopeItems?: { stage: string; text: string }[] };
  const out: EstimateLine[] = [];
  for (const sec of (c.sections ?? []).filter(x => x.net > 0)) {
    const name = label(sec.stage, sec.package), std = describeStage(name) ?? describeStage(sec.stage);
    const title = std?.title ?? name;
    const same = out.find(l => l.label === title);
    if (same) { same.net = r2(same.net + sec.net); continue; }
    out.push({ label: scrubCaseText(title, clientName), net: r2(sec.net),
      note: std?.text ?? scrubCaseText((c.scopeItems ?? []).filter(x => x.stage === sec.stage).slice(0, 2).map(x => x.text).join(" "), clientName).slice(0, 1500) });
  }
  return out;
}

/** Only the area of a previous job's address goes in a case study (never the street): the postcode district or town. */
export function caseArea(address: string) {
  const pc = address.toUpperCase().match(/\b([A-Z]{1,2}\d[A-Z\d]?)\s*\d[A-Z]{2}\b/);
  if (pc) return pc[1];
  const parts = address.split(/[,\n]/).map(x => x.trim()).filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 1] : "";
}

export const estimateRef = (n: number) => `E${String(n).padStart(6, "0")}`;

/** The planning paragraph when the house is in a conservation area. */
export function planningText(type: string, conservation: boolean) {
  if (!conservation) return defaultSections(type).find(s => s.title === "Drawings and planning")?.body ?? "";
  const ext = ["LOFT", "EXTENSION", "WRAP", "SIDE_RETURN", "BASEMENT", "GARAGE"].includes(type);
  return ext
    ? `Your house is in a conservation area, so ${type === "LOFT" ? "a dormer" : "this work"} is not permitted development: it needs full planning permission before we start (the council usually decides in about 8 weeks). The council normally asks for materials that match the house – for a loft that is usually tile or slate hung cheeks, timber windows and conservation-style rooflights – and may want the dormer set back from the eaves and below the ridge. An architect or designer draws the plans and makes the application; we can recommend one.`
    : "Your house is in a conservation area. Inside work usually needs no permission, but anything that changes the outside (windows, doors, roof, render, cladding) may need planning permission and matching materials – check with the council before we start.";
}
