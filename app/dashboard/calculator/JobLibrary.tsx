"use client";
import { useMemo, useState } from "react";
import { Plus, Search, Trash2 } from "lucide-react";
import { PackageFields } from "@/app/componets/takeoff/PackageFields";
import type { TakeoffInput } from "@/app/lib/takeoff/schema";
import type { TakeoffResult } from "@/app/lib/takeoff/types";
import { SMALL_JOB_GROUPS, searchJobs, smallJobById, smallJobPrefixes } from "@/app/lib/takeoff/small-jobs";

type SmallJobInput = TakeoffInput["smallJobs"][number];
const gbp = (x: number) => x.toLocaleString("en-GB", { style: "currency", currency: "GBP", maximumFractionDigits: 0 });

/**
 * Job library: search any job (a wall, insulation, a window, an extra skip, a trade by the day…), add it, give its
 * measurements – the materials, labour, days and price come from the same rates as the projects.
 */
export function JobLibrary({ jobs, onChange, areas, result, inputClass }: {
  jobs: SmallJobInput[]; onChange: (jobs: SmallJobInput[]) => void; areas: string[]; result: TakeoffResult | null; inputClass: string;
}) {
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("");
  const found = useMemo(() => searchJobs(q, 200).filter(j => !group || j.group === group), [q, group]);
  const prefixes = useMemo(() => smallJobPrefixes(jobs), [jobs]);
  const set = (id: string, v: Partial<SmallJobInput>) => onChange(jobs.map(j => j.id === id ? { ...j, ...v } : j));
  const add = (job: string) => onChange([...jobs, { id: `sj-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, job, area: "Small works", values: {} }]);
  // What one job costs (before contingency, markup and VAT): its own lines on the quote.
  const costOf = (sj: SmallJobInput) => {
    const p = prefixes.get(sj.id), area = sj.area || "Small works";
    const own = (result?.lines ?? []).filter(l => l.area === area && l.stage.startsWith(`${p} · `) && !l.excluded);
    const lab = own.filter(l => l.kind === "LABOUR" && l.byUnit !== undefined);
    return {
      total: own.reduce((a, l) => a + l.total, 0),
      materials: own.filter(l => !(l.kind === "LABOUR" && l.byUnit !== undefined)).reduce((a, l) => a + l.total, 0),
      byUnit: lab.reduce((a, l) => a + (l.byUnit ?? 0), 0),
      byDay: lab.reduce((a, l) => a + (l.byDay ?? 0), 0),
      days: lab.reduce((a, l) => a + (l.chargedDays ?? 0), 0),
      hasLabour: lab.length > 0,
    };
  };
  return (
    <section className="space-y-3 rounded-xl border bg-white p-4">
      <h2 className="flex items-center gap-2 font-bold text-[#0d3b72]"><span aria-hidden className="h-5 w-1.5 rounded-full bg-amber-500" />Job library – any job on its own</h2>
      <p className="text-xs text-neutral-500">Search a job, add it and give its sizes – materials, labour, days and price come from your rates, the same as the projects. Use it for small jobs, trades-only work and variations: put the job in “Small works” or in the project / room it belongs to.</p>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-[14rem]"><Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search: remove wall, insulate ceiling, window, skip, socket…" className={`${inputClass} mt-0 pl-9`} /></label>
        <select value={group} onChange={e => setGroup(e.target.value)} className={`${inputClass} mt-0 w-auto`} aria-label="Group">
          <option value="">All groups</option>{SMALL_JOB_GROUPS.map(g => <option key={g} value={g}>{g}</option>)}
        </select>
      </div>
      <div className="grid max-h-80 gap-1.5 overflow-y-auto sm:grid-cols-2">
        {found.map(j => (
          <button key={j.id} type="button" onClick={() => add(j.id)} className="flex items-start gap-2 rounded-lg border border-neutral-200 p-2 text-left hover:border-amber-500 hover:bg-amber-50">
            <Plus className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <span><span className="block text-sm font-semibold">{j.label}</span><span className="block text-[11px] text-neutral-500">{j.group} · {j.description}</span></span>
          </button>
        ))}
        {!found.length && <p className="text-sm text-neutral-500">Nothing found – try another word, or price it by hand in Custom work below.</p>}
      </div>

      {jobs.length > 0 && <div className="space-y-3 border-t pt-3">
        <p className="text-sm font-semibold">On this quote ({jobs.length})</p>
        {jobs.map(sj => {
          const def = smallJobById.get(sj.job);
          if (!def) return <p key={sj.id} className="text-sm text-red-700">A job that is no longer in the library ({sj.job}). <button onClick={() => onChange(jobs.filter(x => x.id !== sj.id))} className="underline">Remove</button></p>;
          const spec = { fields: def.fields, defaults: Object.fromEntries(def.fields.map(f => [f.key, f.default])) };
          const c = costOf(sj);
          const opt = (basis: SmallJobInput["basis"], label: string, value?: string) => (
            <button type="button" onClick={() => set(sj.id, { basis })} className={`rounded-md border px-2 py-1 text-xs ${sj.basis === basis ? "border-amber-500 bg-amber-50 font-semibold text-amber-900" : "border-neutral-200 text-neutral-600 hover:border-amber-400"}`}>
              {label}{value && <span className="ml-1 font-semibold">{value}</span>}
            </button>
          );
          return (
            <div key={sj.id} className="space-y-3 rounded-lg border border-neutral-200 p-3">
              <div className="flex flex-wrap items-end gap-2">
                <label className="block min-w-[12rem] flex-1 text-xs font-semibold text-neutral-700">Name on the quote
                  <input className={inputClass} value={sj.title ?? ""} placeholder={def.label} maxLength={120} onChange={e => set(sj.id, { title: e.target.value || undefined })} /></label>
                <label className="block text-xs font-semibold text-neutral-700">Where
                  <select className={inputClass} value={sj.area || "Small works"} onChange={e => set(sj.id, { area: e.target.value })}>
                    {["Small works", ...areas.filter(a => a !== "Small works")].map(a => <option key={a} value={a}>{a}</option>)}
                  </select></label>
                <span className="pb-2 text-sm"><strong>{gbp(c.total)}</strong> <span className="text-xs text-neutral-500">cost</span></span>
                <button title="Remove" onClick={() => onChange(jobs.filter(x => x.id !== sj.id))} className="pb-2 text-neutral-400 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
              </div>
              <p className="text-xs text-neutral-500">{def.description}</p>
              {c.hasLabour && <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-neutral-500">Labour priced:</span>
                {opt(undefined, "Quote setting")}
                {opt("UNIT", "By unit", gbp(c.byUnit))}
                {opt("DAY", `By days (${Math.round(c.days * 10) / 10} d)`, gbp(c.byDay))}
                <span className="text-neutral-500">+ materials &amp; site {gbp(c.materials)}</span>
              </div>}
              {def.fields.length > 0 && <PackageFields pkg={spec} values={sj.values as Record<string, string | number | boolean>} onChange={values => set(sj.id, { values })} inputClass={inputClass} />}
            </div>
          );
        })}
      </div>}
    </section>
  );
}
