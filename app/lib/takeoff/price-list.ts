// The labour and material price list as one searchable list: used to add any job from the list to a quote
// ("Custom work") or to a variation on a live job, so nothing has to be typed in by hand.
import type { RateBook, Trade } from "./types";

export interface PriceListItem {
  key: string;
  kind: "LABOUR" | "MATERIAL";
  name: string;
  unit: string;
  /** Our cost per unit, ex VAT (margins are added on top). */
  cost: number;
  group: string;
  trade: Trade;
  /** Working days for one unit (programme). */
  daysPerUnit: number;
  /** A saved job whose price is already what the client pays (no margins added). */
  fixed?: number;
  description?: string;
}

export function priceList(rates: RateBook): PriceListItem[] {
  const labour = Object.entries(rates.labour).map(([key, l]) => ({
    key, kind: "LABOUR" as const, name: l.name, unit: l.unit, cost: l.price, group: l.group, trade: (l.gang[0]?.trade ?? "GENERAL_BUILDER") as Trade,
    daysPerUnit: l.daysPerUnit ?? (l.perDay ? 1 / l.perDay : 0),
  }));
  const materials = Object.entries(rates.materials).filter(([, m]) => m.price > 0).map(([key, m]) => ({
    key, kind: "MATERIAL" as const, name: m.name, unit: m.unit, cost: m.price, group: "Materials", trade: "GENERAL_BUILDER" as Trade, daysPerUnit: 0,
  }));
  return [...labour, ...materials];
}

/** What the client pays per unit: cost + waste (materials) + contingency + markup. */
export function clientRate(item: Pick<PriceListItem, "kind" | "cost" | "fixed">, m: { wastePercent: number; contingencyPercent: number; markupPercent: number }) {
  if (item.fixed !== undefined) return item.fixed;
  const w = item.kind === "MATERIAL" ? 1 + m.wastePercent / 100 : 1;
  return Math.round(item.cost * w * (1 + m.contingencyPercent / 100) * (1 + m.markupPercent / 100) * 100) / 100;
}

/** Search by words in any order ("block door" finds "Block up doorway …"). */
export function searchPriceList(list: PriceListItem[], q: string, limit = 40) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return list.filter(i => { const t = `${i.name} ${i.group} ${i.key}`.toLowerCase(); return words.every(w => t.includes(w)); }).slice(0, limit);
}

/** Your saved jobs (from the calculator) as price-list items. */
export function savedJobsList(jobs: { id: string; title: string; description: string; trade: string; unit: string; price: number; materialPrice: number; priceMode: "CLIENT" | "COST"; kind: "LABOUR" | "MATERIAL"; days: number; quantity: number }[]): PriceListItem[] {
  return jobs.map(j => ({
    key: `saved:${j.id}`, kind: j.kind, name: j.title, unit: j.unit, cost: j.price + j.materialPrice, group: "Your saved jobs", trade: j.trade as Trade,
    daysPerUnit: j.quantity > 0 ? j.days / j.quantity : 0, description: j.description, ...(j.priceMode === "CLIENT" ? { fixed: j.price + j.materialPrice } : {}),
  }));
}
