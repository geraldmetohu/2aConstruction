"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, Plus, RotateCcw, Search, X } from "lucide-react";
import type { GangMember, RateBook } from "@/app/lib/takeoff/types";
import { categoryOrder, materialCategory } from "@/app/lib/takeoff/material-categories";
import { saveRates } from "./actions";

type Overrides = Record<string, Record<string, unknown>>;
type Edits = { materials: Record<string, { price: number }>; labour: Record<string, { price: number; perDay?: number; daysPerUnit?: number; difficulty?: number; gang?: GangMember[] }>; trades: Record<string, { dayRate: number }> };

export function RatesEditor({ rates, defaults, version, overrides, storage }: { rates: RateBook; defaults: RateBook; version: number; overrides: Overrides; storage: boolean }) {
  const router = useRouter();
  const initial: Edits = { materials: { ...(overrides.materials as Edits["materials"]) }, labour: { ...(overrides.labour as Edits["labour"]) }, trades: { ...(overrides.trades as Edits["trades"]) } };
  const [edits, setEdits] = useState<Edits>(initial);
  const [tab, setTab] = useState<"labour" | "trades" | "materials">("labour");
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const dayRate = (t: string) => edits.trades[t]?.dayRate ?? defaults.trades[t as keyof RateBook["trades"]].dayRate;
  const setTrade = (t: string, v: number) => setEdits(e => { const trades = { ...e.trades }; if (v === defaults.trades[t as keyof RateBook["trades"]].dayRate) delete trades[t]; else trades[t] = { dayRate: v }; return { ...e, trades }; });
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // Saved automatically a moment after each change – no save button, no "what changed" box.
  const [state, setState] = useState<"saved" | "pending" | "saving" | "error">("saved");
  const ver = useRef(version), saved = useRef(JSON.stringify(initial)), timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!storage) return;
    const body = JSON.stringify(edits);
    if (body === saved.current) return;
    setState("pending");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      setState("saving");
      const r = await saveRates(ver.current, edits);
      if (r.ok) { ver.current = r.version; saved.current = body; setState("saved"); setMsg(null); }
      else { setState("error"); setMsg({ ok: false, text: `${r.message} – reload the page to see the latest rates.` }); router.refresh(); }
    }, 900);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [edits, storage, router]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (state === "pending" || state === "saving") { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
  }, [state]);

  const labourGroups = useMemo(() => {
    const g = new Map<string, string[]>();
    for (const [k, item] of Object.entries(defaults.labour)) { if (q && !item.name.toLowerCase().includes(q.toLowerCase())) continue; g.set(item.group, [...(g.get(item.group) ?? []), k]); }
    return [...g.entries()];
  }, [defaults, q]);
  const materialGroups = useMemo(() => {
    const g = new Map<string, string[]>();
    // Sorted by what they are: timber, steel & metalwork, roofing, electrical, plumbing, walls …
    for (const [k, m] of Object.entries(defaults.materials)) { if (q && !m.name.toLowerCase().includes(q.toLowerCase())) continue; const grp = materialCategory(k, m.name); g.set(grp, [...(g.get(grp) ?? []), k]); }
    return [...g.entries()].sort(([a], [b]) => categoryOrder(a) - categoryOrder(b)).map(([grp, keys]) => [grp, keys.sort((a, b) => defaults.materials[a].name.localeCompare(defaults.materials[b].name, "en", { numeric: true }))] as [string, string[]]);
  }, [defaults, q]);

  const setLabour = (k: string, v: Partial<Edits["labour"][string]>) => setEdits(e => {
    const base = defaults.labour[k], start = { price: base.price, ...(base.perDay ? { perDay: base.perDay } : {}), ...(base.daysPerUnit !== undefined ? { daysPerUnit: base.daysPerUnit } : {}), ...(base.difficulty ? { difficulty: base.difficulty } : {}) };
    const cur = { ...start, ...e.labour[k], ...v };
    if (cur.gang && sameGang(cur.gang, base.gang)) delete cur.gang;
    const same = cur.price === base.price && (cur.perDay ?? base.perDay) === base.perDay && (cur.daysPerUnit ?? base.daysPerUnit) === base.daysPerUnit && (cur.difficulty ?? 1) === (base.difficulty ?? 1) && !cur.gang;
    const labour = { ...e.labour }; if (same) delete labour[k]; else labour[k] = cur;
    return { ...e, labour };
  });
  const setMaterial = (k: string, price: number) => setEdits(e => {
    const materials = { ...e.materials }; if (price === defaults.materials[k].price) delete materials[k]; else materials[k] = { price };
    return { ...e, materials };
  });

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3 rounded-2xl border bg-white p-4">
        <div>
          <h1 className="text-xl font-black">Labour & material rates</h1>
          <p className="mt-1 max-w-2xl text-sm text-neutral-600">Your standard prices for every quote. Change a price, who does a job or how long it takes and it saves on its own; every new calculation uses it. Saved quotes keep their own prices until you re-save them.</p>
        </div>
        <p className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold ${state === "error" ? "bg-red-50 text-red-800" : state === "saved" ? "bg-emerald-50 text-emerald-800" : "bg-neutral-100 text-neutral-700"}`}>
          {!storage ? "Not saved – database update needed" : state === "saved" ? <><Check className="h-4 w-4" />All changes saved</> : state === "error" ? "Not saved" : <><Loader2 className="h-4 w-4 animate-spin" />Saving…</>}</p>
        {msg && <p className={`w-full rounded-lg px-3 py-2 text-sm ${msg.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-800"}`}>{msg.text}</p>}
        {!storage && <p className="w-full rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-900">You can look through the rates now. Saving needs the new database tables (migration 20261101120000_add_takeoff_quotes).</p>}
      </header>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex rounded-full bg-neutral-100 p-1 text-sm font-semibold">
          {(["labour", "trades", "materials"] as const).map(t => <button key={t} onClick={() => setTab(t)} className={`rounded-full px-4 py-1.5 ${tab === t ? "bg-white shadow" : "text-neutral-600"}`}>{t === "labour" ? "Labour price list" : t === "trades" ? "Day rates" : "Materials & site costs"}</button>)}
        </div>
        <label className="flex items-center gap-2 rounded-full border bg-white px-3 py-1.5 text-sm"><Search className="h-4 w-4 text-neutral-400" /><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search" className="w-40 outline-none" /></label>
        <span className="text-xs text-neutral-500"><span className="rounded bg-amber-100 px-1.5 text-amber-800">default</span> = researched price you haven&apos;t confirmed yet</span>
      </div>

      {tab === "labour" && labourGroups.map(([group, keys]) => (
        <section key={group} className="overflow-x-auto rounded-xl border bg-white">
          <h2 className="bg-neutral-50 px-4 py-2 font-bold">{group}</h2>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-neutral-500"><tr><th className="px-4 py-1.5">Job</th><th className="px-2">Who does it (people × trade)</th><th className="px-2 text-right">Price</th><th className="px-2 text-right">Output / time</th><th className="px-2 text-right" title="Hard jobs are charged for more days than they take when priced by day rates">Hard job ×</th><th className="px-2 text-right" title="The same job priced by days: time × hard-job factor × the gang's day rates">By day rates</th><th className="px-4 text-right">≈ per person-day</th></tr></thead>
            <tbody>
              {keys.map(k => {
                const base = defaults.labour[k], cur = { ...base, ...edits.labour[k] }, changed = !!edits.labour[k];
                const gangNow = edits.labour[k]?.gang ?? base.gang, crew = gangNow.reduce((s, m) => s + m.n, 0) || 1;
                const perPersonDay = cur.perDay ? cur.price * cur.perDay / crew : cur.daysPerUnit ? cur.price / cur.daysPerUnit / crew : 0;
                // The same job by days: days per unit × difficulty × the gang's day rates; compared with the unit price.
                const gangDay = gangNow.reduce((s, m) => s + m.n * dayRate(m.trade), 0), diff = cur.difficulty ?? 1;
                const daysPer = cur.perDay ? 1 / cur.perDay : cur.daysPerUnit ?? 0, byDay = Math.round(daysPer * diff * gangDay * 100) / 100;
                const gap = cur.price > 0 ? byDay / cur.price - 1 : 0;
                return (
                  <tr key={k} className={`border-t ${changed ? "bg-violet-50" : ""}`}>
                    <td className="px-4 py-2">{base.name} {!base.confirmed && !changed && <span className="ml-1 rounded bg-amber-100 px-1.5 text-xs text-amber-800">default</span>}</td>
                    <td className="px-2 py-2 text-xs"><GangCell gang={edits.labour[k]?.gang ?? base.gang} trades={rates.trades} onChange={gang => setLabour(k, { gang })} /></td>
                    <td className="px-2 py-2 text-right"><NumCell value={cur.price} prefix="£" suffix={`/${base.unit}`} onChange={v => setLabour(k, { price: v })} /></td>
                    <td className="px-2 py-2 text-right">{base.perDay
                      ? <NumCell value={cur.perDay!} suffix={` ${base.unit}/day`} onChange={v => v > 0 && setLabour(k, { perDay: v })} />
                      : <NumCell value={cur.daysPerUnit ?? 0} suffix={` day/${base.unit}`} onChange={v => setLabour(k, { daysPerUnit: v })} />}</td>
                    <td className="px-2 py-2 text-right"><NumCell value={diff} onChange={v => v >= 1 && v <= 5 && setLabour(k, { difficulty: v })} /></td>
                    <td className="whitespace-nowrap px-2 py-2 text-right text-xs">£{byDay}/{base.unit}
                      {Math.abs(gap) > 0.25 && <span title={gap > 0 ? "Day rates come out higher than the unit price – the unit price may be too low, or the output too slow" : "Day rates come out lower than the unit price – the unit price may be high, or the output too fast"} className={`ml-1 rounded px-1 ${gap > 0 ? "bg-red-50 text-red-700" : "bg-sky-50 text-sky-800"}`}>{gap > 0 ? "+" : ""}{Math.round(gap * 100)}%</span>}</td>
                    <td className="px-4 py-2 text-right text-xs text-neutral-600">{perPersonDay ? `£${Math.round(perPersonDay)}` : "–"}
                      {changed && <button title="Back to default" onClick={() => setEdits(e => { const labour = { ...e.labour }; delete labour[k]; return { ...e, labour }; })} className="ml-2 text-neutral-400 hover:text-neutral-800"><RotateCcw className="inline h-3 w-3" /></button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ))}

      {tab === "trades" && (
        <section className="overflow-x-auto rounded-xl border bg-white">
          <h2 className="bg-neutral-50 px-4 py-2 font-bold">Day rates – what each trade costs you a day</h2>
          <table className="w-full text-sm"><tbody>
            {Object.entries(defaults.trades).map(([t, base]) => {
              const changed = !!edits.trades[t];
              return (
                <tr key={t} className={`border-t ${changed ? "bg-violet-50" : ""}`}>
                  <td className="px-4 py-2">{base.name} {!base.confirmed && !changed && <span className="ml-1 rounded bg-amber-100 px-1.5 text-xs text-amber-800">default</span>}</td>
                  <td className="px-4 py-2 text-right"><NumCell value={dayRate(t)} prefix="£" suffix="/day" onChange={v => setTrade(t, v)} />
                    {changed && <button title="Back to default" onClick={() => setTrade(t, base.dayRate)} className="ml-2 text-neutral-400 hover:text-neutral-800"><RotateCcw className="inline h-3 w-3" /></button>}</td>
                </tr>
              );
            })}
          </tbody></table>
          <p className="px-4 py-3 text-xs text-neutral-500">Defaults are London 2026 day rates for self-employed trades (researched Dec 2026). They price labour when a quote uses day rates, and set the day-work rates in the contract (plus your contingency and markup). Each quote can still change them for that job. These general trade rates are the only rates the calculator and job library price with – the named workers’ own rates on the Team page are for pay and the company financial plan, not for quotes.</p>
        </section>
      )}

      {tab === "materials" && materialGroups.map(([group, keys]) => (
        <section key={group} className="overflow-x-auto rounded-xl border bg-white">
          <h2 className="flex items-center justify-between bg-neutral-50 px-4 py-2 font-bold">{group}<span className="text-xs font-normal text-neutral-500">{keys.length} materials</span></h2>
          <table className="w-full text-sm"><tbody>
            {/* Long groups (the full catalogue) show the edited ones and the first 40; search or "Show all" for the rest. */}
            {(q || openGroups.has(group) ? keys : [...keys.filter(k => edits.materials[k]), ...keys.filter(k => !edits.materials[k])].slice(0, 40)).map(k => {
              const base = defaults.materials[k], changed = !!edits.materials[k];
              return (
                <tr key={k} className={`border-t ${changed ? "bg-violet-50" : ""}`}>
                  <td className="px-4 py-2">{base.name} {!base.confirmed && !changed && <span className="ml-1 rounded bg-amber-100 px-1.5 text-xs text-amber-800">default</span>}</td>
                  <td className="px-4 py-2 text-right"><NumCell value={edits.materials[k]?.price ?? base.price} prefix="£" suffix={`/${base.unit}`} onChange={v => setMaterial(k, v)} />
                    {changed && <button title="Back to default" onClick={() => setMaterial(k, base.price)} className="ml-2 text-neutral-400 hover:text-neutral-800"><RotateCcw className="inline h-3 w-3" /></button>}</td>
                </tr>
              );
            })}
          </tbody></table>
          {!q && !openGroups.has(group) && keys.length > 40 && <button onClick={() => setOpenGroups(g => new Set(g).add(group))} className="w-full border-t px-4 py-2 text-left text-sm font-semibold text-violet-700">Show all {keys.length} {group.toLowerCase()} materials</button>}
        </section>
      ))}
      <p className="text-xs text-neutral-500">Material prices here are your fallback. Where a Selco or Builder Depot product is linked on the Supplier prices page, the daily supplier price is used instead.</p>
    </div>
  );
}

function NumCell({ value, onChange, prefix = "", suffix = "" }: { value: number; onChange: (v: number) => void; prefix?: string; suffix?: string }) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  const shown = focused ? text : String(value);
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap">{prefix}
      <input className="w-20 rounded border border-neutral-200 px-1.5 py-0.5 text-right focus:border-amber-600 focus:outline-none" inputMode="decimal" value={shown}
        onFocus={() => { setText(String(value)); setFocused(true); }}
        onChange={e => { setText(e.target.value); }}
        onBlur={() => { setFocused(false); const v = Number(text); if (text.trim() !== "" && Number.isFinite(v) && v >= 0 && v !== value) onChange(v); }} />
      <span className="text-xs text-neutral-500">{suffix}</span>
    </span>
  );
}

const sameGang = (a: GangMember[], b: GangMember[]) => a.length === b.length && a.every((g, i) => g.trade === b[i].trade && g.n === b[i].n);

/** Who does the job: any trades, any number of people each. */
function GangCell({ gang, trades, onChange }: { gang: GangMember[]; trades: RateBook["trades"]; onChange: (g: GangMember[]) => void }) {
  const set = (i: number, v: Partial<GangMember>) => onChange(gang.map((g, j) => (j === i ? { ...g, ...v } : g)));
  const unused = (Object.keys(trades) as GangMember["trade"][]).find(t => !gang.some(g => g.trade === t)) ?? "LABOURER";
  return (
    <span className="flex flex-wrap items-center gap-1">
      {gang.map((g, i) => (
        <span key={i} className="inline-flex items-center gap-0.5 rounded-full border border-neutral-200 bg-white py-0.5 pl-1 pr-1.5">
          <input aria-label="People" type="number" min={1} max={20} value={g.n} onChange={e => { const n = Math.round(Number(e.target.value)); if (n >= 1 && n <= 20) set(i, { n }); }} className="w-9 rounded px-0.5 text-right" />
          <select aria-label="Trade" value={g.trade} onChange={e => set(i, { trade: e.target.value as GangMember["trade"] })} className="max-w-[9rem] bg-transparent">
            {Object.entries(trades).map(([t, tr]) => <option key={t} value={t}>{tr.name.toLowerCase()}</option>)}
          </select>
          {gang.length > 1 && <button type="button" title="Remove" onClick={() => onChange(gang.filter((_, j) => j !== i))} className="text-neutral-400 hover:text-red-700"><X className="h-3 w-3" /></button>}
        </span>
      ))}
      {gang.length < 8 && <button type="button" title="Add a trade" onClick={() => onChange([...gang, { trade: unused, n: 1 }])} className="inline-flex items-center rounded-full border border-dashed border-neutral-300 px-1.5 py-0.5 text-neutral-500 hover:text-neutral-900"><Plus className="h-3 w-3" /></button>}
    </span>
  );
}
