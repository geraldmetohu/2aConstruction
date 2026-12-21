"use client";
// Helpers that make the quote easier to start and to find your way round: describe the job in your own words,
// search for anything, and a short guide of where to begin.
import { useMemo, useState } from "react";
import { CheckCircle2, Search, Sparkles, Wand2 } from "lucide-react";
import { applyDescribe, describeJob, type Suggestion } from "@/app/lib/takeoff/describe";
import { roomFields } from "@/app/lib/takeoff/modules/rooms";
import { workPackages } from "@/app/lib/takeoff/modules/index";
import { SMALL_JOBS } from "@/app/lib/takeoff/small-jobs";
import type { TakeoffInput } from "@/app/lib/takeoff/schema";

const field = "mt-1 w-full rounded-lg border px-3 py-2 text-sm";
const KIND: Record<Suggestion["kind"], string> = { ROOM: "Room", PROJECT: "Project", JOB: "Job" };

/** Type the job the way the client said it; tick what was understood; it's set up ready to adjust. Free and private – nothing leaves this page. */
export function DescribeJob({ input, onApply }: { input: TakeoffInput; onApply: (next: TakeoffInput, go: "rooms" | "projects" | "extras") => void }) {
  const [text, setText] = useState("");
  const [found, setFound] = useState<Suggestion[] | null>(null);
  const [off, setOff] = useState<Set<string>>(new Set());
  const read = () => { const s = describeJob(text); setFound(s); setOff(new Set()); };
  const picked = (found ?? []).filter(s => !off.has(s.id));
  const apply = () => {
    const next = applyDescribe(input, picked);
    onApply(next, picked.some(s => s.room) ? "rooms" : picked.some(s => s.pkg) ? "projects" : "extras");
    setFound(null); setText("");
  };
  return (
    <section className="space-y-3 rounded-2xl border-2 border-sky-300 bg-gradient-to-br from-sky-50 via-white to-white p-4">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-black text-[#0d3b72]"><Wand2 className="h-5 w-5 text-sky-600" />Describe the job</h2>
        <p className="mt-0.5 text-xs text-neutral-600">Write it the way the client told you. We pick out the rooms, conversions, walls, projects and jobs – you tick what's right and adjust the sizes after. Free, and nothing you type leaves this page.</p>
      </div>
      <textarea value={text} onChange={e => { setText(e.target.value.slice(0, 3000)); setFound(null); }} rows={3} className={field}
        placeholder="e.g. Convert the bathroom into a bedroom, knock through from the kitchen to the dining room (load bearing), new kitchen, re-tile the front of the roof only" />
      {!found && <button disabled={text.trim().length < 4} onClick={read} className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-sky-700 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-40"><Sparkles className="h-4 w-4" />Read it</button>}
      {found && found.length === 0 && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">Nothing recognised – try naming the room and the work (e.g. "new kitchen", "bathroom floor tiles only", "6 windows"), or use the quick start below.</p>}
      {found && found.length > 0 && <>
        <p className="text-xs font-semibold text-neutral-700">We understood – untick anything that's wrong:</p>
        <ul className="space-y-1.5">{found.map(s => (
          <li key={s.id}><label className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2 text-sm ${off.has(s.id) ? "bg-neutral-50 opacity-60" : "bg-white"}`}>
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-sky-700" checked={!off.has(s.id)} onChange={e => setOff(o => { const n = new Set(o); if (e.target.checked) n.delete(s.id); else n.add(s.id); return n; })} />
            <span><span className="mr-1.5 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-sky-800">{KIND[s.kind]}</span><strong>{s.label}</strong>{s.job?.area ? <span className="text-neutral-500"> – in {s.job.area}</span> : null}
              <span className="mt-0.5 block text-[11px] italic text-neutral-500">“{s.from.slice(0, 140)}”</span></span>
          </label></li>))}</ul>
        <div className="flex gap-2">
          <button onClick={() => setFound(null)} className="rounded-full border px-4 py-2 text-sm font-semibold">Edit the text</button>
          <button disabled={!picked.length} onClick={apply} className="inline-flex flex-1 items-center justify-center gap-2 rounded-full bg-neutral-950 px-5 py-2 text-sm font-bold text-white disabled:opacity-40">Set up {picked.length} item{picked.length === 1 ? "" : "s"} →</button>
        </div>
        <p className="text-[11px] text-neutral-500">Rooms start at typical sizes – put in the real measurements on the Rooms step. Everything stays editable.</p>
      </>}
    </section>
  );
}

type Target = { step: string; label: string; where: string; job?: string };
/** Search everything in the calculator: steps, room questions, project questions, library jobs and site settings. */
export function FindAnything({ steps, onGo, onAddJob }: { steps: [string, string][]; onGo: (step: string) => void; onAddJob: (job: string) => void }) {
  const [q, setQ] = useState("");
  const index = useMemo<Target[]>(() => {
    const t: Target[] = steps.map(([k, name]) => ({ step: k, label: name, where: "Step" }));
    const seen = new Set<string>();
    for (const f of roomFields) { const k = `r:${f.label}`; if (seen.has(k) || f.key === "jobs") continue; seen.add(k); t.push({ step: "rooms", label: f.label, where: `Rooms → ${f.group ?? ""}` }); }
    for (const p of workPackages) { t.push({ step: "projects", label: p.label, where: "Projects" }); for (const f of p.fields) t.push({ step: "projects", label: f.label, where: `Projects → ${p.label}${f.group ? ` → ${f.group}` : ""}` }); }
    for (const j of SMALL_JOBS) t.push({ step: "extras", label: j.label, where: `Job library → ${j.group}`, job: j.id });
    for (const [label, where] of [["Scaffold", "Site & margins"], ["Skips", "Site & margins"], ["Parking & permits", "Site & margins"], ["Payment terms & deposit", "Site & margins → Quotation & contract terms"],
      ["Profit / markup", "Site & margins → Margins & VAT"], ["Contingency & waste", "Site & margins → Margins & VAT"], ["VAT", "Site & margins → Margins & VAT"], ["Discount", "Site & margins → Discount"],
      ["Who buys the finishes", "Site & margins"], ["Client details & email", "Start"], ["Quote layout (simple / itemised)", "Quote layout"]]) t.push({ step: where.startsWith("Start") ? "start" : where.startsWith("Quote layout") ? "wording" : "site", label, where });
    return t;
  }, [steps]);
  const words = q.toLowerCase().split(/\s+/).filter(w => w.length > 1);
  const hits = words.length ? index.map(t => {
    const hay = `${t.label} ${t.where} ${t.job ? SMALL_JOBS.find(j => j.id === t.job)?.keywords ?? "" : ""}`.toLowerCase();
    let score = 0; for (const w of words) { const st = w.length > 4 ? w.replace(/(ing|es|s)$/, "") : w; if (!hay.includes(st)) return null; score += t.label.toLowerCase().includes(st) ? 3 : 1; }
    return { t, score: score + (t.where === "Step" ? 2 : 0) };
  }).filter((x): x is { t: Target; score: number } => !!x).sort((a, b) => b.score - a.score).slice(0, 8) : [];
  return (
    <div className="relative">
      <label className="flex items-center gap-2 rounded-full border bg-white px-3 py-2 text-sm shadow-sm focus-within:border-amber-500">
        <Search className="h-4 w-4 text-neutral-400" />
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Find anything – skirting, velux, knock through, scaffold, VAT…" className="w-full bg-transparent outline-none" aria-label="Find anything in the quote" />
      </label>
      {hits.length > 0 && (
        <ul className="absolute inset-x-0 top-full z-30 mt-1 max-h-80 overflow-y-auto rounded-xl border bg-white p-1 shadow-xl">
          {hits.map(({ t }, i) => (
            <li key={i} className="flex items-center justify-between gap-2 rounded-lg px-3 py-2 hover:bg-amber-50">
              <button className="min-w-0 flex-1 text-left" onClick={() => { onGo(t.step); setQ(""); }}>
                <span className="block truncate text-sm font-semibold">{t.label}</span><span className="block truncate text-[11px] text-neutral-500">{t.where}</span>
              </button>
              {t.job && <button onClick={() => { onAddJob(t.job!); setQ(""); }} className="shrink-0 rounded-full bg-neutral-950 px-3 py-1 text-xs font-bold text-white">Add</button>}
            </li>))}
        </ul>
      )}
      {q.trim().length > 1 && !hits.length && <p className="absolute inset-x-0 top-full z-30 mt-1 rounded-xl border bg-white px-3 py-2 text-xs text-neutral-500 shadow">Nothing found – try another word, or add it by hand under Small jobs &amp; custom.</p>}
    </div>
  );
}

/** Where to start: the four things to do, ticked as they are done. */
export function StartGuide({ done }: { done: { client: boolean; work: boolean; sizes: boolean; saved: boolean } }) {
  const items: [boolean, string, string][] = [
    [done.client, "Who it's for", "Name, address and email – below."],
    [done.work, "What work", "Describe it in your own words, or tap the quick start."],
    [done.sizes, "Sizes & choices", "Go through the steps above; each gets a ✓ when it has something in it."],
    [done.saved, "Review, save, send", "Check the price on the right, save the draft, then Send to client."],
  ];
  return (
    <section className="rounded-2xl border bg-white p-4">
      <h2 className="text-sm font-black text-[#0d3b72]">How to do a quote</h2>
      <ol className="mt-2 grid gap-2 sm:grid-cols-2">{items.map(([ok, title, hint], i) => (
        <li key={title} className={`flex items-start gap-2 rounded-lg p-2 ${ok ? "bg-emerald-50" : "bg-neutral-50"}`}>
          {ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <span className="mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full bg-amber-500 text-[10px] font-black text-white">{i + 1}</span>}
          <span className="text-xs"><strong className="block text-sm">{title}</strong>{hint}</span>
        </li>))}</ol>
    </section>
  );
}
