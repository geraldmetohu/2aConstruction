"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { defaultSectionsAction, linkQuoteAction, loadCaseAction, saveEstimateAction, sendEstimateAction, withdrawEstimateAction } from "../actions";
import { estimateTotals, planningText, type EstimateInput } from "@/app/lib/takeoff/estimates";
import { describeStage, STANDARD_STAGES, STORY_PROMPTS, suggestedExtras } from "@/app/lib/takeoff/estimate-wording";
import { EstimateDocument } from "@/app/componets/takeoff/EstimateDocument";

type CaseJob = { id: string; reference: string; siteAddress: string; area: string; acceptedAt: string | null; gross: number | null; packages: string[]; weeks: number | null; photos: number };
type CasePhoto = { url: string; caption: string; stage: string; favourite: boolean };
type Busy = "" | "save" | "send" | "case" | "link" | "withdraw";

const input = "w-full rounded-lg border px-3 py-2 text-sm";
const card = "rounded-xl border bg-white p-4";
const gbp = (x: number) => `£${x.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function EstimateEditor(p: {
  id: string; reference: string; status: "DRAFT" | "SENT" | "WITHDRAWN"; sentAt: string | null; viewedAt: string | null; requestedAt: string | null; linkedQuoteId: string | null;
  initial: EstimateInput; types: [string, string][]; cases: CaseJob[]; quotes: { id: string; label: string; same: boolean }[];
  company?: { name?: string; phone?: string; email?: string; website?: string };
}) {
  const router = useRouter();
  const [e, setE] = useState<EstimateInput>(p.initial);
  const [busy, setBusy] = useState<Busy>("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [photos, setPhotos] = useState<CasePhoto[]>([]);
  const [caseId, setCaseId] = useState<string>(p.initial.caseStudy.quoteId ?? "");
  const [linked, setLinked] = useState<string>(p.linkedQuoteId ?? "");
  const [dirty, setDirty] = useState(false);
  const [view, setView] = useState<"edit" | "doc">("edit");
  const locked = p.status === "WITHDRAWN";
  const t = estimateTotals(e);

  const up = (patch: Partial<EstimateInput>) => { setE(x => ({ ...x, ...patch })); setDirty(true); };
  const upCase = (patch: Partial<EstimateInput["caseStudy"]>) => up({ caseStudy: { ...e.caseStudy, ...patch } });
  const setLine = (i: number, patch: Partial<EstimateInput["lines"][number]>) => up({ lines: e.lines.map((l, j) => j === i ? { ...l, ...patch } : l) });
  const setExtra = (i: number, patch: Partial<EstimateInput["extras"][number]>) => up({ extras: e.extras.map((l, j) => j === i ? { ...l, ...patch } : l) });
  const setSection = (i: number, patch: Partial<EstimateInput["sections"][number]>) => up({ sections: e.sections.map((s, j) => j === i ? { ...s, ...patch } : s) });
  const move = <T,>(list: T[], i: number, d: number) => { const j = i + d; if (j < 0 || j >= list.length) return list; const c = [...list]; [c[i], c[j]] = [c[j], c[i]]; return c; };

  async function run(kind: Busy, f: () => Promise<{ ok: true; message?: string } | { ok: false; error: string }>) {
    setBusy(kind); setMsg(null);
    try { const r = await f(); setMsg(r.ok ? { ok: true, text: r.message ?? "Done." } : { ok: false, text: r.error }); if (r.ok && (kind === "save" || kind === "send")) setDirty(false); if (r.ok) router.refresh(); }
    catch { setMsg({ ok: false, text: "Something went wrong." }); }
    setBusy("");
  }

  /** Load a previous job: its photos always; its figures and story only when asked (they replace what's there). */
  async function loadCase(copyFigures: boolean) {
    if (!caseId) return;
    setBusy("case"); setMsg(null);
    const r = await loadCaseAction(caseId);
    setBusy("");
    if (!r.ok) { setMsg({ ok: false, text: r.error }); return; }
    setPhotos(r.data.photos);
    const job = p.cases.find(c => c.id === caseId);
    if (copyFigures) {
      if (e.lines.length && !window.confirm("Replace the cost lines with this job's figures?")) return;
      up({
        lines: r.data.lines,
        caseStudy: {
          ...e.caseStudy,
          quoteId: caseId, photos: e.caseStudy.quoteId === caseId ? e.caseStudy.photos : [],
          title: e.caseStudy.title || `${p.types.find(([k]) => k === e.projectType)?.[1] ?? "Project"}${r.data.area ? ` in ${r.data.area}` : ""}`,
          area: r.data.area, weeks: r.data.weeks ? Math.round(r.data.weeks) : null,
          summary: e.caseStudy.summary || r.data.scope.join(" "),
        },
      });
      setMsg({ ok: true, text: `Copied ${r.data.lines.length} stages from ${job?.reference ?? "the job"}. Edit them, then Save.` });
    } else setMsg({ ok: true, text: `${r.data.photos.length} photos from ${job?.reference ?? "the job"}.` });
  }

  const chosen = (url: string) => e.caseStudy.photos.some(x => x.url === url);
  const togglePhoto = (ph: CasePhoto) => upCase({ photos: chosen(ph.url) ? e.caseStudy.photos.filter(x => x.url !== ph.url) : [...e.caseStudy.photos, { url: ph.url, caption: ph.caption }].slice(0, 24) });

  const status = p.status === "SENT" ? `Sent ${p.sentAt ? new Date(p.sentAt).toLocaleDateString("en-GB") : ""}${p.viewedAt ? " · seen by the client" : " · not opened yet"}` : p.status === "WITHDRAWN" ? "Withdrawn (kept on record)" : "Draft – the client can't see it";

  return (
    <div className="space-y-4">
      <div className={`${card} flex flex-wrap items-center justify-between gap-3`}>
        <div>
          <h1 className="text-xl font-bold text-[#071a33]">Budget estimate {p.reference}</h1>
          <p className="text-sm text-neutral-600">{status}{p.requestedAt ? " · the client asked for a full quote" : ""}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={`/dashboard/estimates/${p.id}/estimate.pdf`} target="_blank" className="rounded-lg border px-3 py-2 text-sm" title="Shows the last saved version">Preview PDF</a>
          {p.status === "SENT" ? <a href={`/my-quotes/estimate/${p.id}`} target="_blank" className="rounded-lg border px-3 py-2 text-sm">Client portal (as they see it)</a> : null}
          <button disabled={!!busy || locked} onClick={() => run("save", () => saveEstimateAction(p.id, e))} className="rounded-lg bg-[#071a33] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy === "save" ? "Saving…" : dirty ? "Save changes" : "Save"}</button>
          <button disabled={!!busy || locked} onClick={() => { if (window.confirm(`Email this estimate (PDF attached) to ${e.clientEmail || "the client"} and show it in their client area?`)) void run("send", () => sendEstimateAction(p.id, e)); }}
            className="rounded-lg bg-[#f5b400] px-4 py-2 text-sm font-semibold text-[#071a33] disabled:opacity-50">{busy === "send" ? "Sending…" : p.status === "SENT" ? "Send again" : "Send to client"}</button>
        </div>
      </div>
      {msg ? <p className={`rounded-lg p-3 text-sm ${msg.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"}`}>{msg.text}</p> : null}
      {dirty ? <p className="text-xs text-amber-700">Unsaved changes – press Save. (The PDF shows the last saved version; the document on the right is always live.)</p> : null}

      <div className="flex gap-1 rounded-xl bg-neutral-100 p-1 text-sm xl:hidden">
        {(["edit", "doc"] as const).map(v => <button key={v} type="button" onClick={() => setView(v)} className={`flex-1 rounded-lg px-3 py-2 font-medium ${view === v ? "bg-white shadow" : "text-neutral-600"}`}>{v === "edit" ? "Edit" : "Document (live)"}</button>)}
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(380px,460px)_1fr]">
      <div className={`space-y-4 ${view === "doc" ? "hidden xl:block" : ""}`}>

      <section className={card}>
        <h2 className="mb-3 font-semibold text-[#071a33]">1. Client and what they want</h2>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
          <label className="text-sm">Client name<input className={input} value={e.clientName} onChange={x => up({ clientName: x.target.value })} /></label>
          <label className="text-sm">Email<input className={input} type="email" value={e.clientEmail} onChange={x => up({ clientEmail: x.target.value })} /></label>
          <label className="text-sm">Phone<input className={input} value={e.clientPhone} onChange={x => up({ clientPhone: x.target.value })} /></label>
          <label className="text-sm">Kind of work<select className={input} value={e.projectType} onChange={x => up({ projectType: x.target.value })}>{p.types.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={e.conservation} onChange={x => {
            const on = x.target.checked, body = planningText(e.projectType, on);
            // The planning section follows the tick (only the standard one – anything else is left as written).
            up({ conservation: on, sections: e.sections.map(s => s.title === "Drawings and planning" ? { ...s, body } : s) });
          }} />In a conservation area (planning permission needed; the planning section is updated)</label>
          <label className="text-sm sm:col-span-2">Property address<textarea className={input} rows={2} value={e.siteAddress} onChange={x => up({ siteAddress: x.target.value })} /></label>
          <label className="text-sm sm:col-span-2">What they want to do (shown to the client)<textarea className={input} rows={3} value={e.brief} onChange={x => up({ brief: x.target.value })} /></label>
          <label className="text-sm sm:col-span-2">Opening note (shown to the client)<textarea className={input} rows={5} value={e.intro} onChange={x => up({ intro: x.target.value })} /></label>
        </div>
      </section>

      <section className={card}>
        <h2 className="mb-1 font-semibold text-[#071a33]">2. Case study – a similar job we&apos;ve built</h2>
        <p className="mb-3 text-xs text-neutral-500">Accepted jobs. Only the area (postcode district or town) goes to the client – never the previous client&apos;s name or street.</p>
        <div className="flex flex-wrap gap-2">
          <select className={`${input} max-w-xl`} value={caseId} onChange={x => setCaseId(x.target.value)}>
            <option value="">Pick a previous job…</option>
            {p.cases.map(c => <option key={c.id} value={c.id}>{c.reference} · {c.area || c.siteAddress.split("\n")[0]} · {c.packages.join(", ") || "job"}{c.gross ? ` · ${gbp(c.gross)}` : ""}{c.weeks ? ` · ${Math.round(c.weeks)} wks` : ""} · {c.photos} photos</option>)}
          </select>
          <button disabled={!caseId || !!busy || locked} onClick={() => loadCase(true)} className="rounded-lg bg-[#071a33] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy === "case" ? "Loading…" : "Copy its figures"}</button>
          <button disabled={!caseId || !!busy} onClick={() => loadCase(false)} className="rounded-lg border px-3 py-2 text-sm disabled:opacity-50">Show its photos</button>
        </div>
        {!p.cases.length ? <p className="mt-2 text-sm text-neutral-500">No accepted jobs yet – add the cost lines by hand below.</p> : null}
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <label className="text-sm sm:col-span-2">Title<input className={input} value={e.caseStudy.title} onChange={x => upCase({ title: x.target.value })} placeholder="Rear dormer loft conversion in SW18" /></label>
          <label className="text-sm">Area<input className={input} value={e.caseStudy.area} onChange={x => upCase({ area: x.target.value })} /></label>
          <label className="text-sm">Weeks on site<input className={input} type="number" min={0} value={e.caseStudy.weeks ?? ""} onChange={x => upCase({ weeks: x.target.value === "" ? null : Number(x.target.value) })} /></label>
          <label className="text-sm sm:col-span-3">In short (the opening lines of the case study)<textarea className={input} rows={3} value={e.caseStudy.summary} onChange={x => upCase({ summary: x.target.value })}
            placeholder="The project in a sentence or two, and why it's a good guide for this client's job." /></label>
          {([["house", "The house & what they wanted"], ["work", "What we built"], ["found", "What we found along the way"], ["result", "The finished result"]] as const).map(([k, l]) =>
            <label key={k} className="text-sm sm:col-span-3">{l}<textarea className={input} rows={3} value={e.caseStudy[k]} onChange={x => upCase({ [k]: x.target.value })} placeholder={STORY_PROMPTS[k]} /></label>)}
        </div>
        {photos.length ? <div className="mt-3">
          <p className="mb-2 text-sm font-medium">Tick the photos to include ({e.caseStudy.photos.length} chosen; the PDF shows the first 6)</p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {photos.map(ph => <button key={ph.url} type="button" onClick={() => togglePhoto(ph)} className={`relative overflow-hidden rounded-lg border-2 ${chosen(ph.url) ? "border-[#f5b400]" : "border-transparent opacity-70"}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={ph.url} alt={ph.caption} className="aspect-[4/3] w-full object-cover" />
              {chosen(ph.url) ? <span className="absolute right-1 top-1 rounded bg-[#f5b400] px-1 text-xs font-bold">✓</span> : null}
            </button>)}
          </div>
        </div> : null}
        {e.caseStudy.photos.length ? <div className="mt-3 space-y-2">
          {e.caseStudy.photos.map((ph, i) => <div key={ph.url} className="flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={ph.url} alt="" className="h-12 w-16 rounded object-cover" />
            <input className={input} value={ph.caption} placeholder="Caption" onChange={x => upCase({ photos: e.caseStudy.photos.map((q, j) => j === i ? { ...q, caption: x.target.value } : q) })} />
            <button type="button" className="text-xs" onClick={() => upCase({ photos: move(e.caseStudy.photos, i, -1) })}>↑</button>
            <button type="button" className="text-xs" onClick={() => upCase({ photos: move(e.caseStudy.photos, i, 1) })}>↓</button>
            <button type="button" className="text-xs text-red-700" onClick={() => upCase({ photos: e.caseStudy.photos.filter((_, j) => j !== i) })}>Remove</button>
          </div>)}
        </div> : null}
      </section>

      <section className={card}>
        <h2 className="mb-1 font-semibold text-[#071a33]">3. Costs by stage (ex VAT)</h2>
        <p className="mb-3 text-xs text-neutral-500">Copied from the case study – adjust for this house (size, access, finish). The client sees a range of ± the percentage below.</p>
        <div className="space-y-2">
          {e.lines.map((l, i) => <div key={i} className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_140px_auto]">
            <input className={input} value={l.label} onChange={x => setLine(i, { label: x.target.value })} />
            <input className={`${input} text-right`} type="number" step="0.01" min={0} value={Number.isFinite(l.net) ? l.net : 0} onChange={x => setLine(i, { net: Math.max(0, Number(x.target.value) || 0) })} />
            <div className="flex items-center gap-1 text-xs">
              <button type="button" onClick={() => up({ lines: move(e.lines, i, -1) })}>↑</button>
              <button type="button" onClick={() => up({ lines: move(e.lines, i, 1) })}>↓</button>
              <button type="button" className="text-red-700" onClick={() => up({ lines: e.lines.filter((_, j) => j !== i) })}>Remove</button>
            </div>
            <textarea className={`${input} sm:col-span-3`} rows={3} value={l.note} placeholder="What this stage is and why it's needed (plain English)" onChange={x => setLine(i, { note: x.target.value })} />
          </div>)}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" disabled={locked} onClick={() => up({ lines: [...e.lines, { label: "New stage", note: "", net: 0 }] })} className="rounded-lg border px-3 py-1.5 text-sm">+ Add a line</button>
          <select disabled={locked} className="rounded-lg border px-2 py-1.5 text-sm" value="" onChange={x => { const st = STANDARD_STAGES.find(s => s.title === x.target.value); if (st) up({ lines: [...e.lines, { label: st.title, note: st.text, net: 0 }] }); }}>
            <option value="">+ Add a standard stage…</option>
            {STANDARD_STAGES.map(st => <option key={st.title} value={st.title}>{st.title}</option>)}
          </select>
          <button type="button" disabled={locked || !e.lines.length} className="rounded-lg border px-3 py-1.5 text-sm" title="Fills in the plain-English 'what and why' for each stage that has one"
            onClick={() => { const blanks = e.lines.some(l => !l.note.trim()); const all = !blanks || window.confirm("Use the standard wording for every stage? (Cancel = only the stages with no description.)");
              up({ lines: e.lines.map(l => { const st = describeStage(l.label); return st && (all || !l.note.trim()) ? { ...l, note: st.text } : l; }) }); }}>Use standard wording</button>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          <label className="text-sm">Range ±%<input className={input} type="number" min={0} max={50} value={e.rangePct} onChange={x => up({ rangePct: Math.min(50, Math.max(0, Number(x.target.value) || 0)) })} /></label>
          <label className="text-sm">VAT %<input className={input} type="number" min={0} max={25} value={e.vatRate} onChange={x => up({ vatRate: Math.min(25, Math.max(0, Number(x.target.value) || 0)) })} /></label>
          <label className="text-sm">Valid for (days)<input className={input} type="number" min={7} max={180} value={e.validDays} onChange={x => up({ validDays: Math.min(180, Math.max(7, Math.round(Number(x.target.value) || 30))) })} /></label>
          <div className="rounded-lg bg-neutral-50 p-2 text-sm">
            <div>Net {gbp(t.net)} · VAT {gbp(t.vat)}</div>
            <div className="font-semibold">Total {gbp(t.gross)}</div>
            <div className="text-xs text-neutral-600">Client sees £{t.low.toLocaleString("en-GB")} – £{t.high.toLocaleString("en-GB")}</div>
          </div>
        </div>
      </section>

      <section className={card}>
        <h2 className="mb-1 font-semibold text-[#071a33]">4. Optional extras</h2>
        <p className="mb-3 text-xs text-neutral-500">Shown with their own price and never added to the total. Leave the price empty for &quot;price on request&quot;.</p>
        <div className="space-y-2">
          {e.extras.map((x, i) => <div key={i} className="grid gap-2 rounded-lg border p-2 sm:grid-cols-[1fr_120px_auto]">
            <input className={input} value={x.label} onChange={v => setExtra(i, { label: v.target.value })} />
            <input className={`${input} text-right`} type="number" step="0.01" min={0} placeholder="£" value={x.net || ""} onChange={v => setExtra(i, { net: Math.max(0, Number(v.target.value) || 0) })} />
            <button type="button" className="text-xs text-red-700" onClick={() => up({ extras: e.extras.filter((_, j) => j !== i) })}>Remove</button>
            <textarea className={`${input} sm:col-span-3`} rows={2} value={x.note} placeholder="What it is and why it's worth having" onChange={v => setExtra(i, { note: v.target.value })} />
          </div>)}
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" disabled={locked} onClick={() => up({ extras: [...e.extras, { label: "New extra", note: "", net: 0 }] })} className="rounded-lg border px-3 py-1.5 text-sm">+ Add an extra</button>
          <button type="button" disabled={locked} onClick={() => { const have = new Set(e.extras.map(x => x.label)); up({ extras: [...e.extras, ...suggestedExtras(e.projectType).filter(x => !have.has(x.label))].slice(0, 30) }); }} className="rounded-lg border px-3 py-1.5 text-sm">Add the usual extras for this kind of work</button>
        </div>
      </section>

      <section className={card}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-[#071a33]">5. Building Control, party wall and other approvals</h2>
          <button type="button" disabled={locked} className="rounded-lg border px-3 py-1.5 text-xs" onClick={async () => { if (!e.sections.length || window.confirm("Replace these explanations with the standard ones for this kind of work?")) up({ sections: await defaultSectionsAction(e.projectType, e.conservation) }); }}>Reset to standard for this kind of work</button>
        </div>
        <div className="space-y-3">
          {e.sections.map((s, i) => <div key={i} className="rounded-lg border p-2">
            <div className="flex items-center gap-2">
              <input type="checkbox" checked={s.show} onChange={x => setSection(i, { show: x.target.checked })} title="Show to the client" />
              <input className={input} value={s.title} onChange={x => setSection(i, { title: x.target.value })} />
              <button type="button" className="text-xs" onClick={() => up({ sections: move(e.sections, i, -1) })}>↑</button>
              <button type="button" className="text-xs" onClick={() => up({ sections: move(e.sections, i, 1) })}>↓</button>
            </div>
            <textarea className={`${input} mt-2`} rows={3} value={s.body} onChange={x => setSection(i, { body: x.target.value })} />
          </div>)}
        </div>
        <button type="button" disabled={locked} onClick={() => up({ sections: [...e.sections, { title: "New section", body: "", show: true }] })} className="mt-2 rounded-lg border px-3 py-1.5 text-sm">+ Add a section</button>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <label className="text-sm">What this estimate assumes<textarea className={input} rows={4} value={e.assumptions} onChange={x => up({ assumptions: x.target.value })} placeholder="e.g. Similar size to the case study, normal access, mid-range finishes, no surprises in the existing structure." /></label>
          <label className="text-sm">Not included<textarea className={input} rows={4} value={e.exclusions} onChange={x => up({ exclusions: x.target.value })} placeholder="e.g. Architect and engineer fees, Building Control fees, party wall surveyor, furniture." /></label>
        </div>
      </section>

      <section className={card}>
        <h2 className="mb-1 font-semibold text-[#071a33]">6. The full quote that follows</h2>
        <p className="mb-3 text-xs text-neutral-500">Some clients only get the estimate, some only the full quote, some both. Link the full quote here when there is one – the client&apos;s estimate page then points to it.</p>
        <div className="flex flex-wrap gap-2">
          <select className={`${input} max-w-xl`} value={linked} onChange={x => setLinked(x.target.value)}>
            <option value="">No full quote yet</option>
            {p.quotes.map(q => <option key={q.id} value={q.id}>{q.same ? "★ " : ""}{q.label}</option>)}
          </select>
          <button disabled={!!busy} onClick={() => run("link", () => linkQuoteAction(p.id, linked || null))} className="rounded-lg border px-3 py-2 text-sm">{busy === "link" ? "Saving…" : "Save link"}</button>
          {p.status !== "WITHDRAWN" ? <button disabled={!!busy} onClick={() => { if (window.confirm("Withdraw this estimate? The client won't see it any more; it stays on record.")) void run("withdraw", () => withdrawEstimateAction(p.id)); }} className="ml-auto rounded-lg border border-red-300 px-3 py-2 text-sm text-red-700">Withdraw</button> : null}
        </div>
      </section>
      </div>

      <div className={view === "edit" ? "hidden xl:block" : ""}>
        <div className="xl:sticky xl:top-4 xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto xl:rounded-[30px] xl:bg-[#eef0f3] xl:p-5">
          <p className="mb-3 flex items-center justify-between text-xs text-neutral-500"><span><b className="text-[#071a33]">Live document</b> – exactly what the client sees. Click any text or price to change it.</span>{dirty ? <span className="text-amber-700">Unsaved</span> : <span className="text-emerald-700">Saved</span>}</p>
          <EstimateDocument e={e} reference={p.reference} issued={p.sentAt} company={p.company} edit={locked ? undefined : up} />
        </div>
      </div>
      </div>
    </div>
  );
}
