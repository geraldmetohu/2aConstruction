import type { TakeoffLine } from "./types";

/** One material in one room / project that is needed at several steps of the work, shown as one line. */
export interface MergedMaterial {
  /** The line it is shown on (the first step it is needed for). */
  line: TakeoffLine;
  quantity: number;
  total: number;
  /** Each step it is needed for, in order of work (including the first). */
  parts: TakeoffLine[];
}

/**
 * Our breakdown and order list: the same material in the same room / project is one line (total to buy), showing
 * where each part is used. The client's quote keeps each step separate. Lines taken out of the quote, client
 * supplies and hand-priced items are kept as they are.
 */
export function mergeMaterials(lines: TakeoffLine[], stageOrder: (stage: string) => number = () => 0) {
  const groups = new Map<string, TakeoffLine[]>();
  for (const l of lines) {
    if ((l.kind !== "MATERIAL" && l.kind !== "SUPPORTING") || l.customId || l.excluded) continue;
    const k = `${l.area}::${l.rateKey}::${l.unit}::${l.clientSupplied ? "client" : "us"}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(l);
  }
  const merged = new Map<string, MergedMaterial>(), hidden = new Set<string>();
  for (const g of groups.values()) {
    if (g.length < 2) continue;
    const parts = [...g].sort((a, b) => stageOrder(a.stage) - stageOrder(b.stage) || lines.indexOf(a) - lines.indexOf(b));
    const host = parts[0];
    merged.set(host.lineId, {
      line: host, parts,
      quantity: Math.round(parts.reduce((s, l) => s + l.quantity, 0) * 100) / 100,
      total: Math.round(parts.reduce((s, l) => s + l.total, 0) * 100) / 100,
    });
    for (const l of parts.slice(1)) hidden.add(l.lineId);
  }
  return { merged, hidden };
}

/** The step name without the project ("Loft · Roof structure" → "Roof structure"). */
export const stepName = (stage: string) => stage.replace(/^[^·]+· /, "");
