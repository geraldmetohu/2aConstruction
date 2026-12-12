// How the price is set out for the client. Three formats share one structure:
//   SIMPLE   – each step (activity) with what is done and its price
//   NORMAL   – the same, plus what each step includes (quantities, no prices)
//   ITEMISED – every product and job in each step with its price
// Selling prices per line are the cost line with the job's waste, contingency and markup applied,
// so the rows always add up to the quotation total.

import type { TakeoffInput, Wording } from "./schema";
import type { CostKind, TakeoffLine, TakeoffResult, Trade } from "./types";
import { ROOMS_SITE_AREA, workPhaseLabels } from "./types";
import { money } from "./util";
import { explainProcess } from "./process-explained";

export type QuoteFormat = "SIMPLE" | "NORMAL" | "ITEMISED";
export type QuoteGroupBy = "AREA" | "TRADE";

export interface QuoteItem {
  id: string;
  description: string;
  quantity: number;
  unit: string;
  /** Selling price for this item (itemised quotes only). */
  net?: number;
  /** Selling price per unit (itemised quotes only). */
  rate?: number;
  /** The client buys this item. */
  byClient?: boolean;
  kind: "MATERIAL" | "LABOUR" | "OTHER";
}

export interface QuoteRow {
  /** Key for wording edits: "<area>::<stage>" or "trade:<TRADE>::<area>". */
  key: string;
  title: string;
  text: string;
  net: number;
  days: number;
  /** Main trade (most of the value) – for our own screens only, never printed for the client. */
  trade?: string;
  /** Every trade working in this step, largest share first – for our own screens only. */
  trades?: string[];
  items?: QuoteItem[];
  /** VAT rate for this step when it differs from the quote's (e.g. 0% energy-saving materials). */
  vatPercent?: number;
  /** A provisional sum, adjusted to the actual cost. */
  provisional?: boolean;
  /** The project phase the row belongs to (rows are set out project → phase → process). */
  phase?: string;
  /** What this step is, in plain English for the client (from the step's name). */
  explain?: string;
}

export interface QuoteGroup { key: string; title: string; text?: string; net: number; rows: QuoteRow[] }

export interface QuoteLayout {
  format: QuoteFormat;
  groupBy: QuoteGroupBy;
  intro: string;
  groups: QuoteGroup[];
  options: { title: string; price: number | null; chosen?: boolean; gross?: number | null }[];
  notes: string;
  /** The same total split by trade (electrics, plumbing, plastering …), so the client sees what each trade costs
   *  even when the quote is set out room by room. Adds up to the total ex VAT. Missing on older quotes. */
  byTrade?: { trade: string; net: number }[];
}

const SITE_TITLE = "Site set-up & preliminaries";
const stageTitle = (stage: string) => stage.includes(" · ") ? stage.split(" · ").slice(1).join(" · ") : stage;
const sentence = (s: string) => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
const PLURAL: Record<string, string> = { delivery: "deliveries", box: "boxes", day: "days", pair: "pairs", each: "" };
/** Unit for a quantity, as a person would write it: 1 bag / 6 bags, 2 m², 12 (no "each"). */
export const unitText = (u: string, q = 2) => {
  const m = u.replace(/^m2$/, "m²").replace(/^m3$/, "m³");
  if (m === "each") return "";
  if (/^(m|m²|m³|kg|t|l|m²·week)$/i.test(m) || q === 1 || /s$/.test(m) || m.includes(" ")) return m;
  return PLURAL[m] ?? `${m}s`;
};
const kindOf = (k: CostKind): QuoteItem["kind"] => k === "LABOUR" ? "LABOUR" : k === "MATERIAL" || k === "SUPPORTING" ? "MATERIAL" : "OTHER";

/** Selling price of each line: cost × (1 + waste for materials) × (1 + contingency) × (1 + markup). */
export function sellingPrices(result: TakeoffResult, input?: Pick<TakeoffInput, "commercial">) {
  const direct = result.lines.reduce((s, l) => s + l.total, 0);
  const c = input?.commercial;
  const sell = new Map<TakeoffLine, number>();
  if (c) {
    // Each line at its own waste (by material) and contingency (by project risk) when the quote sets them.
    for (const l of result.lines) sell.set(l, l.total * (1 + (l.kind === "MATERIAL" || l.kind === "SUPPORTING" ? l.wastePercent ?? c.wastePercent : 0) / 100) * (1 + (l.contingencyPercent ?? c.contingencyPercent) / 100) * (1 + c.markupPercent / 100));
  } else {
    const f = direct > 0 ? (result.totals.netBeforeDiscount ?? result.totals.net) / direct : 0;
    for (const l of result.lines) sell.set(l, l.total * f);
  }
  return sell;
}

/** Client text without the measured quantities the office works from: "(21.22 m²)", "(12 m in all)", "(6 bags)". */
export const clientText = (t: string) => t
  .replace(/\s*\((?:about |approx\.? |≈ ?)?[\d.,]+(?: ?[×x] ?[\d.,]+)* ?(?:m²|m2|m³|m3|m|mm|lm|kg|t|no\.?|nr|bags?|sheets?|lengths?|litres?|boxes|box|rolls?|tubes?|packs?)(?: in all| total)?\)/gi, "")
  .replace(/ {2,}/g, " ").replace(/ ([,.;])/g, "$1");

/** Fallback description of a row: the jobs in it (or the items when it has no labour), without quantities. */
function describeLines(ls: TakeoffLine[]) {
  const labour = ls.filter(l => l.kind === "LABOUR" && !l.excluded);
  const pick = labour.length ? labour : ls.filter(l => !l.excluded);
  const seen = new Map<string, { q: number; unit: string }>();
  for (const l of pick) {
    const d = l.description.replace(/\s+–\s+.*$/, "");
    const cur = seen.get(d);
    seen.set(d, { q: (cur?.q ?? 0) + l.quantity, unit: l.unit });
  }
  // Clients never see quantities of materials or jobs, only what is done.
  const bits = [...seen.keys()];
  return bits.length ? `${sentence(bits.join("; "))}.` : "";
}

/** Items in a row: identical products / jobs merged, client-supplied kept (no price). */
function itemsOf(ls: TakeoffLine[], sell: Map<TakeoffLine, number>, wording: Wording) {
  const map = new Map<string, QuoteItem & { raw: number }>();
  for (const l of ls) {
    if (l.excluded) continue;
    const k = `${l.rateKey}|${l.description}|${l.unit}|${l.clientSupplied ? 1 : 0}`;
    const cur = map.get(k);
    if (cur) { cur.quantity = Math.round((cur.quantity + l.quantity) * 100) / 100; cur.raw += sell.get(l) ?? 0; continue; }
    map.set(k, { id: l.lineId, description: wording.lines[l.lineId] || l.description, quantity: l.quantity, unit: l.unit, byClient: l.clientSupplied || undefined, kind: kindOf(l.kind), raw: sell.get(l) ?? 0 });
  }
  return [...map.values()].map(({ raw, ...it }) => ({ ...it, unit: unitText(it.unit, it.quantity), net: money(raw), rate: it.quantity > 0 ? money(raw / it.quantity) : 0 }));
}

/**
 * Build the scope table. Groups are rooms / projects (AREA) or trades (TRADE); site set-up comes first.
 * Wording edits (titles, descriptions, hidden rows) are applied here. Hidden rows fold into the
 * first visible row of the same group, so nothing drops out of the price.
 */
export function buildQuoteLayout(result: TakeoffResult, input: TakeoffInput | undefined, trades: Partial<Record<Trade, { name: string }>> = {}): QuoteLayout {
  const terms = input?.terms;
  const format: QuoteFormat = terms?.format ?? "SIMPLE", groupBy: QuoteGroupBy = terms?.groupBy ?? "AREA";
  const wording: Wording = input?.wording ?? { intro: "", rows: {}, lines: {}, options: [], notes: "" };
  const sell = sellingPrices(result, input);
  const live = result.lines.filter(l => !l.excluded && (l.total > 0 || l.clientSupplied));

  type Raw = { key: string; group: string; groupTitle: string; title: string; lines: TakeoffLine[]; scope: string[]; days: number; trade?: string; trades?: string[] };
  const raws: Raw[] = [];
  const at = new Map<string, Raw>();
  const add = (key: string, group: string, groupTitle: string, title: string, l: TakeoffLine, trade?: string) => {
    let r = at.get(key);
    if (!r) { r = { key, group, groupTitle, title, lines: [], scope: [], days: 0, trade }; at.set(key, r); raws.push(r); }
    r.lines.push(l);
  };
  // Project → phase → process: each project is a group, its rows are the processes in the order of its phases.
  // (Quotes saved before phases existed keep their steps and a separate site set-up group.)
  const phased = live.some(l => l.process);
  const rowKeyOf = (l: TakeoffLine) => `${l.area}::${phased && l.process ? l.process : l.stage}`;
  // Several projects on one quote: site set-up, health & safety, fees, waste and the like are shown once for the whole
  // job at the start, and the final clean, snagging & handover once at the end – not repeated for every project.
  // (Each project still prices its own share; only the way they are set out changes.)
  const projects = new Set(live.filter(l => !l.customId).map(l => l.area));
  const once = phased && groupBy === "AREA" && projects.size > 1;
  const onceGroup = (l: TakeoffLine) => !once || !l.process ? null : l.workPhase === "SITE_PREP" || l.process === "Skips & waste removal" ? "site" : l.workPhase === "SNAGGING" ? "end" : null;
  for (const l of live) {
    const site = !phased && l.phase === "SITE";
    const og = onceGroup(l);
    if (og) {
      const key = `${og === "site" ? "whole-job" : "whole-job-end"}::${l.process}`;
      add(key, og, og === "site" ? "Site set-up, health & safety – for the whole job" : "Final clean, snagging & handover – for the whole job", l.process!, l);
      at.set(rowKeyOf(l), at.get(key)!); // the projects' scope sentences find the shared row
    } else if (groupBy === "TRADE" && l.phase !== "SITE") {
      const t = l.trade ?? "GENERAL_BUILDER";
      add(`trade:${t}::${l.area}`, `trade:${t}`, trades[t]?.name ?? t, l.area, l, trades[t]?.name);
    } else if (groupBy === "TRADE") add(`${l.area}::${l.stage}`, "site", SITE_TITLE, stageTitle(l.stage), l);
    else if (phased && l.area === ROOMS_SITE_AREA && (l.workPhase === "SNAGGING" || l.workPhase === "SECOND_FIX")) add(rowKeyOf(l), `${l.area}::end`, "Rooms – snagging & handover", l.process!, l);
    else add(rowKeyOf(l), site ? "site" : l.area, site ? SITE_TITLE : l.area, phased && l.process ? l.process : stageTitle(l.stage), l, l.trade ? trades[l.trade]?.name : undefined);
  }

  // Scope sentences: a room's single sentence describes the whole room (group text); otherwise each sentence belongs to its stage.
  const groupText = new Map<string, string[]>();
  if (groupBy === "AREA") {
    const byArea = new Map<string, typeof result.scopeItems>();
    for (const s of result.scopeItems) byArea.set(s.area, [...(byArea.get(s.area) ?? []), s]);
    for (const [area, items] of byArea) {
      const rows = raws.filter(r => r.lines[0]?.area === area);
      const isSite = rows.some(r => r.group === "site");
      // Hand-priced jobs always describe their own row.
      const own = items.filter(s => !s.stage.startsWith("Extra · ")), work = rows.filter(r => !r.lines[0].stage.startsWith("Extra · "));
      let rest = items;
      if (!isSite && own.length === 1 && work.length > 1) { groupText.set(area, [own[0].text]); rest = items.filter(s => s !== own[0]); }
      // Each sentence belongs to the step priced just before it was written; summaries of several steps introduce the group.
      for (const s of rest) {
        const r = s.summary && !isSite ? undefined : at.get(`${s.area}::${phased && s.process ? s.process : s.stage}`) ?? at.get(`${s.area}::${s.stage}`) ?? (isSite ? rows.filter(x => x.group === "site").at(-1) ?? raws.filter(x => x.group === "site").at(-1) ?? rows.filter(x => x.group !== "end").at(-1) : undefined);
        if (r) { if (!r.scope.includes(s.text)) r.scope.push(s.text); } else groupText.set(area, [...(groupText.get(area) ?? []), s.text]);
      }
    }
  }
  // Days on site for a row: trades work side by side, the same trade in sequence. Trade shown = the one with most of the value.
  for (const r of raws) {
    if (groupBy === "AREA") {
      const val = new Map<string, number>();
      for (const l of r.lines) if (l.trade) val.set(l.trade, (val.get(l.trade) ?? 0) + (sell.get(l) ?? 0));
      const ranked = [...val.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t as Trade);
      r.trade = ranked[0] ? trades[ranked[0]]?.name : undefined;
      r.trades = ranked.map(t => trades[t]?.name ?? t);
    }
    const by = new Map<string, number>();
    for (const l of r.lines) if (l.days && l.gang?.length) by.set(l.gang[0].trade, (by.get(l.gang[0].trade) ?? 0) + l.days);
    r.days = Math.ceil(Math.max(0, ...by.values()) * 2 - 1e-9) / 2;
  }

  // Groups in order: site first, then the order work appears.
  const order: string[] = [];
  for (const r of raws) if (!order.includes(r.group)) order.push(r.group);
  order.sort((a, b) => (a === "site" ? -1 : b === "site" ? 1 : 0) || (a === "end" ? 1 : b === "end" ? -1 : 0));

  const groups: QuoteGroup[] = order.map(g => {
    const rs = raws.filter(r => r.group === g);
    const built = rs.map(r => {
      const w = wording.rows[r.key];
      const items = itemsOf(r.lines, sell, wording);
      const siteRow = r.group === "site" || r.lines.every(l => l.kind === "PRELIM" || l.kind === "HEALTH_SAFETY");
      const includes = siteRow && r.scope.length ? ` Includes: ${[...new Set(r.lines.map(l => l.description.replace(/\s+\(.*\)$/, "")))].join("; ")}.` : "";
      const custom = r.lines[0].customId ? input?.customItems.find(c => c.id === r.lines[0].customId) : undefined;
      const option = r.lines[0].customId?.startsWith("option:") ? "Optional extra you chose – added to the price." : "";
      const text = w?.text || option || (custom ? custom.description || `${custom.title}.` : r.scope.length ? clientText(r.scope.join(" ")) + includes : describeLines(r.lines));
      const wp = r.lines[0].workPhase;
      // A step with no written description (only a list of jobs or materials) shows the plain-English explanation instead.
      const explain = explainProcess(r.title), listOnly = !w?.text && !option && !custom && !r.scope.length;
      const row: QuoteRow = { key: r.key, title: w?.title || r.title, text: listOnly && explain ? explain : text, ...(explain && !listOnly ? { explain } : {}), net: money(items.reduce((s, i) => s + (i.net ?? 0), 0)), days: r.days, trade: r.trade, trades: r.trades, items, ...(phased && wp && groupBy === "AREA" ? { phase: workPhaseLabels[wp] } : {}) };
      const std = input?.commercial.vatPercent ?? 20, rates = new Set(r.lines.map(l => l.vatPercent ?? std));
      if (rates.size === 1 && !rates.has(std)) row.vatPercent = [...rates][0];
      if (r.lines.every(l => l.provisional)) row.provisional = true;
      return { row, hidden: w?.hidden === true };
    });
    // Fold hidden rows into the first visible one.
    const visible = built.filter(b => !b.hidden).map(b => b.row);
    const rows = visible.length ? visible : built.map(b => b.row);
    if (visible.length) for (const b of built) if (b.hidden) {
      const host = visible[0];
      host.net = money(host.net + b.row.net); host.items = [...(host.items ?? []), ...(b.row.items ?? [])]; host.days = Math.round((host.days + b.row.days) * 10) / 10;
    }
    const title = rs[0].groupTitle;
    return { key: g, title, text: groupText.get(g)?.join(" "), net: money(rows.reduce((s, r) => s + r.net, 0)), rows };
  });

  // Pennies from rounding go on the largest row so the table adds up to the quotation total.
  const all = groups.flatMap(g => g.rows);
  const drift = money((result.totals.netBeforeDiscount ?? result.totals.net) - all.reduce((s, r) => s + r.net, 0));
  if (all.length && drift) {
    const big = all.reduce((a, b) => (b.net > a.net ? b : a));
    big.net = money(big.net + drift);
    const g = groups.find(x => x.rows.includes(big))!;
    g.net = money(g.net + drift);
    const it = big.items?.reduce((a, b) => ((b.net ?? 0) > (a.net ?? 0) ? b : a));
    if (it) { it.net = money((it.net ?? 0) + drift); it.rate = it.quantity > 0 ? money((it.net ?? 0) / it.quantity) : it.rate; }
  }

  // Totals by trade: every line's selling price under its trade (site set-up on its own), pennies on the largest.
  const tradeTotals = new Map<string, number>();
  for (const l of live) {
    const name = l.phase === "SITE" ? SITE_TITLE : l.trade ? trades[l.trade]?.name ?? l.trade : "General building";
    tradeTotals.set(name, (tradeTotals.get(name) ?? 0) + (sell.get(l) ?? 0));
  }
  const byTrade = [...tradeTotals.entries()].map(([trade, net]) => ({ trade, net: money(net) })).filter(t => t.net !== 0).sort((a, b) => b.net - a.net);
  const tradeDrift = money(all.reduce((s, r) => s + r.net, 0) - byTrade.reduce((s, t) => s + t.net, 0));
  if (byTrade.length && tradeDrift) byTrade[0].net = money(byTrade[0].net + tradeDrift);

  // What the client sees depends on the format.
  for (const r of all) {
    if (format === "SIMPLE") delete r.items;
    else if (format === "NORMAL") r.items = r.items?.map(({ net: _n, rate: _r, ...i }) => i);
  }
  // The price by trade is for the office only: clients never see it (byTrade stays off the client layout).
  void byTrade;
  const vat = input?.commercial?.vatPercent ?? 20;
  return { format, groupBy, intro: wording.intro, groups, options: wording.options.map(o => ({ ...o, gross: o.price == null ? null : Math.round(o.price * (1 + vat / 100) * 100) / 100 })), notes: wording.notes };
}
