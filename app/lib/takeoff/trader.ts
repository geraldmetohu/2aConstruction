// Trader & subcontractor accounts: the profile they fill in, and how their trades match the programme.
// Plain data and validation – safe in the browser. Storage (encrypted) is in trader-store.ts.
import { z } from "zod";
import type { Trade } from "./types";

/** Used by the site actions in place of a check-in link when the trader is signed in to their account. */
export const TRADER_SESSION = "signed-in-trader-account";

/** The trades a person can pick (same names as the Team page). */
export const TRADER_TRADES = ["General builder", "Labourer", "Groundworker", "Bricklayer", "Carpenter", "Roofer", "Plasterer", "Dryliner", "Electrician", "Plumber",
  "Gas engineer", "Tiler", "Decorator", "Kitchen fitter", "Renderer", "Scaffolder", "Steel fabricator", "Landscaper", "Other"] as const;

/** Programme trades each name covers (a gas engineer works the plumber's steps, a renderer the renderer's…). */
const TRADE_KEYS: Record<string, Trade[]> = {
  "general builder": ["GENERAL_BUILDER"], labourer: ["LABOURER"], groundworker: ["GROUNDWORKER"], bricklayer: ["BRICKLAYER"], carpenter: ["CARPENTER"],
  roofer: ["ROOFER"], plasterer: ["PLASTERER"], dryliner: ["DRYLINER"], electrician: ["ELECTRICIAN"], plumber: ["PLUMBER"], "gas engineer": ["PLUMBER"], tiler: ["TILER"],
  decorator: ["DECORATOR"], "kitchen fitter": ["KITCHEN_FITTER"], renderer: ["RENDERER"], landscaper: ["LANDSCAPER"],
} as Record<string, Trade[]>;
/** Programme trade keys for a person's trades (free text or picked); empty = show every step. */
export function tradeKeysFor(names: string[]): Trade[] {
  const out = new Set<Trade>();
  for (const n of names) for (const k of TRADE_KEYS[n.trim().toLowerCase()] ?? []) out.add(k);
  return [...out];
}
export const splitTrades = (s: string) => s.split(",").map(t => t.trim()).filter(Boolean);

export const CARD_KINDS = [["CSCS", "CSCS card"], ["GAS_SAFE", "Gas Safe"], ["NICEIC", "NICEIC / NAPIT"], ["CPCS", "CPCS / plant"], ["IPAF", "IPAF / PASMA"], ["ASBESTOS", "Asbestos awareness"], ["FIRST_AID", "First aid"], ["OTHER", "Other"]] as const;
export const UPLOAD_KINDS = [["INSURANCE", "Insurance certificate"], ["CARD", "Card / qualification"], ["ID", "ID / right to work"], ["OTHER", "Other"]] as const;

const t = (max: number) => z.string().trim().max(max).default("");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")).default("");

/** The profile a trader fills in. Required: name, phone, email (their account) and at least one trade. The rest is optional. */
export const traderProfileSchema = z.object({
  name: z.string().trim().min(2, "Your full name.").max(120),
  phone: z.string().trim().min(7, "A phone number we can call you on.").max(30),
  trades: z.array(z.string().trim().min(2).max(40)).min(1, "Pick at least one trade.").max(8),
  company: t(120),
  address: t(300),
  emergencyName: t(120), emergencyPhone: t(30),
  // Tax (optional)
  cisStatus: z.enum(["NONE", "GROSS", "NET20", "NET30", "UNKNOWN"]).default("UNKNOWN"),
  utr: z.string().trim().max(20).default("").refine(v => !v || /^\d{10}$/.test(v.replace(/\s/g, "")), "The UTR is 10 digits."),
  vatNumber: t(20), companyNo: t(20),
  // Insurance (optional)
  insurer: t(120), policyNo: t(60), cover: t(40), insuranceExpiry: day,
  // Cards & qualifications (optional)
  cards: z.array(z.object({ kind: z.enum(CARD_KINDS.map(([k]) => k) as [string, ...string[]]), number: t(60), expiry: day })).max(12).default([]),
  // Bank details for paying them (optional)
  bankName: t(80), accountName: t(120),
  sortCode: z.string().trim().max(10).default("").refine(v => !v || /^\d{6}$/.test(v.replace(/[\s-]/g, "")), "The sort code is 6 digits."),
  accountNumber: z.string().trim().max(12).default("").refine(v => !v || /^\d{8}$/.test(v.replace(/\s/g, "")), "The account number is 8 digits."),
  // Files they uploaded (certificates, cards)
  uploads: z.array(z.object({ kind: z.enum(UPLOAD_KINDS.map(([k]) => k) as [string, ...string[]]), url: z.string().url().max(500), fileName: t(200), at: z.string().max(40) })).max(20).default([]),
});
export type TraderProfile = z.output<typeof traderProfileSchema>;

export const emptyProfile = (p: Partial<TraderProfile> = {}): TraderProfile => traderProfileSchema.parse({ name: p.name || "Name", phone: p.phone || "0000000", trades: p.trades?.length ? p.trades : ["Other"], ...p });

/** What's still missing for the office (required first, then the useful optional ones). */
export function profileGaps(p: Partial<TraderProfile> | null): { required: string[]; optional: string[] } {
  const required: string[] = [], optional: string[] = [];
  if (!p?.name || p.name.length < 2) required.push("Name");
  if (!p?.phone || p.phone.length < 7) required.push("Phone");
  if (!p?.trades?.length) required.push("Trade");
  if (!p?.insurer && !p?.insuranceExpiry) optional.push("Insurance");
  if (!p?.cards?.length) optional.push("Cards (CSCS…)");
  if (!p?.utr && p?.cisStatus !== "NONE") optional.push("UTR / CIS");
  if (!p?.sortCode || !p?.accountNumber) optional.push("Bank details");
  if (!p?.emergencyPhone) optional.push("Emergency contact");
  return { required, optional };
}

/** Insurance that has run out, or runs out within 30 days. */
export function insuranceWarning(expiry: string | null | undefined, today = new Date().toISOString().slice(0, 10)): "EXPIRED" | "SOON" | null {
  if (!expiry) return null;
  if (expiry < today) return "EXPIRED";
  const soon = new Date(`${today}T00:00:00Z`); soon.setUTCDate(soon.getUTCDate() + 30);
  return expiry <= soon.toISOString().slice(0, 10) ? "SOON" : null;
}

/** Job documents a trader may see: drawings, engineer's calcs, approvals, surveys, health & safety. Never contracts or money. */
export const TRADER_DOC_CATEGORIES = ["PLANS", "STRUCTURAL", "PLANNING", "BUILDING_CONTROL", "SURVEY", "HEALTH_SAFETY"] as const;

// ---------------------------------------------------------------- Booking email & expiry reminders (pure)

/** A trader's part of a job from its work plan steps: their stages (by trade), first start and last end. Falls back to
 *  the whole job when none of the steps name their trade. */
export function bookingSummary(steps: { n: number; label: string; start?: string; end?: string; trades?: string[] }[], keys: string[]) {
  const mine = steps.filter(s => s.trades?.some(t => keys.includes(t)));
  const list = mine.length ? mine : steps;
  return { own: mine.length > 0, stages: list.map(s => ({ label: s.label, start: s.start ?? null, end: s.end ?? null })),
    start: list.find(s => s.start)?.start ?? null, end: [...list].reverse().find(s => s.end)?.end ?? null };
}

export type ExpiryStage = "30" | "7" | "EXPIRED";
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000);
/** Which reminders are due today: one per item at its most urgent stage (30 days, 7 days, expired), each sent once
 *  (`sent` = tags already sent). Expired items are reminded once only, not every day. */
export function expiryReminders(items: { key: string; label: string; expiry: string }[], today: string, sent: string[]) {
  const done = new Set(sent);
  return items.flatMap(i => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(i.expiry)) return [];
    const left = dayDiff(i.expiry, today);
    const stage: ExpiryStage | null = left < 0 ? "EXPIRED" : left <= 7 ? "7" : left <= 30 ? "30" : null;
    if (!stage) return [];
    const tag = `${i.key}:${i.expiry}:${stage}`;
    return done.has(tag) ? [] : [{ ...i, stage, daysLeft: left, tag }];
  });
}
/** The items to watch on a profile: insurance and each card with an expiry date. */
export function expiringItems(p: Pick<TraderProfile, "insuranceExpiry" | "insurer" | "cards"> | null, insuranceExpiry: string | null) {
  const out: { key: string; label: string; expiry: string }[] = [];
  const ins = p?.insuranceExpiry || insuranceExpiry || "";
  if (ins) out.push({ key: "insurance", label: `Public liability insurance${p?.insurer ? ` (${p.insurer})` : ""}`, expiry: ins });
  (p?.cards ?? []).forEach((c, i) => { if (c.expiry) out.push({ key: `card${i}-${c.kind}`, label: `${CARD_KINDS.find(([k]) => k === c.kind)?.[1] ?? c.kind}${c.number ? ` ${c.number}` : ""}`, expiry: c.expiry }); });
  return out;
}
