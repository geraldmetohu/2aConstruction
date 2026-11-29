"use client";
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { searchPriceList, type PriceListItem } from "@/app/lib/takeoff/price-list";

/** Search the whole price list (labour and materials) and pick a job to add. */
export function PriceListPicker({ list, onPick, price, placeholder = "Search the price list – e.g. close doorway, partition, socket, coving…" }: {
  list: PriceListItem[]; onPick: (item: PriceListItem) => void;
  /** Price shown next to each item (e.g. what the client pays per unit). */
  price?: (item: PriceListItem) => number;
  placeholder?: string;
}) {
  const [q, setQ] = useState("");
  const hits = useMemo(() => searchPriceList(list, q), [list, q]);
  const gbp = (x: number) => `£${x.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return (
    <div className="rounded-lg border border-neutral-200 bg-white">
      <label className="flex items-center gap-2 px-3 py-2"><Search className="h-4 w-4 shrink-0 text-neutral-400" />
        <input className="w-full bg-transparent text-sm outline-none" placeholder={placeholder} value={q} onChange={e => setQ(e.target.value)} /></label>
      {q.trim() && <ul className="max-h-72 overflow-y-auto border-t text-sm">
        {hits.map(i => <li key={`${i.kind}:${i.key}`}><button type="button" onClick={() => { onPick(i); setQ(""); }} className="flex w-full items-start justify-between gap-3 px-3 py-2 text-left hover:bg-amber-50">
          <span className="min-w-0"><span className="block">{i.name}</span><span className="block text-xs text-neutral-500">{i.group}</span></span>
          <span className="shrink-0 text-xs font-semibold tabular-nums text-neutral-700">{gbp(price ? price(i) : i.cost)}/{i.unit}</span></button></li>)}
        {!hits.length && <li className="px-3 py-2 text-neutral-500">Nothing found – add it as your own job instead.</li>}
      </ul>}
    </div>
  );
}
