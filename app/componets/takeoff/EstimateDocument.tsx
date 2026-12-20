"use client";
// The budget estimate as the client sees it – used in the client area (read only) and as the live preview in the
// office editor, where every text and price can be edited in place (click and type). One layout for both, so what the
// office sees while editing is exactly what the client gets.
import { useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import { CalendarClock, Camera, Clock3, FileText, HardHat, Info, ListChecks, MapPin, Ruler, ShieldCheck, Sparkles, Users } from "lucide-react";
import { estimateTotals, typeLabel, type EstimateInput } from "@/app/lib/takeoff/estimates";

type Patch = (p: Partial<EstimateInput>) => void;
export interface EstimateDocumentProps {
  e: EstimateInput;
  reference: string;
  issued?: string | null;
  company?: { name?: string; phone?: string; email?: string; website?: string };
  /** When given, the document is editable in place and every change is passed back. */
  edit?: Patch;
}

const gbp = (x: number, p = 0) => `£${x.toLocaleString("en-GB", { minimumFractionDigits: p, maximumFractionDigits: p })}`;
const NAVY = "#071a33", GOLD = "#f5b400";

/** Text that's editable in place when `onSave` is given (saved when you click away). */
function T({ value, onSave, multiline, className = "", placeholder = "Click to write…", as = "span" }: {
  value: string; onSave?: (v: string) => void; multiline?: boolean; className?: string; placeholder?: string; as?: "span" | "p" | "div" | "h2" | "h3";
}) {
  const ref = useRef<HTMLElement | null>(null);
  // The text is set directly (not as React children) so typing here never fights React; outside changes (the form on
  // the left) are copied in unless you're typing in this very spot.
  useLayoutEffect(() => { const el = ref.current; if (el && document.activeElement !== el && el.innerText !== value) el.innerText = value; }, [value]);
  const Tag = as as "span";
  if (!onSave) return value ? <Tag className={`${className} ${multiline ? "whitespace-pre-line" : ""}`}>{value}</Tag> : null;
  return (
    <Tag ref={ref as Ref<HTMLSpanElement>} contentEditable suppressContentEditableWarning data-placeholder={placeholder} spellCheck
      onBlur={ev => { const v = (ev.currentTarget as HTMLElement).innerText.replace(/\u00a0/g, " ").trim(); if (v !== value) onSave(v); }}
      onKeyDown={ev => { if (!multiline && ev.key === "Enter") { ev.preventDefault(); (ev.currentTarget as HTMLElement).blur(); } }}
      className={`${className} ${multiline ? "whitespace-pre-line" : ""} cursor-text rounded-md outline-none ring-[#f5b400]/60 transition hover:bg-amber-50/60 hover:ring-1 focus:bg-amber-50 focus:ring-2 empty:before:text-neutral-400 empty:before:content-[attr(data-placeholder)]`} />
  );
}

/** A price that's editable in place (type a number). */
function Money({ value, onSave, className = "" }: { value: number; onSave?: (v: number) => void; className?: string }) {
  if (!onSave) return <span className={className}>{value > 0 ? gbp(value) : "Price on request"}</span>;
  return <T value={value ? String(Math.round(value * 100) / 100) : ""} placeholder="£ price" className={className}
    onSave={v => { const n = Number(v.replace(/[£,\s]/g, "")); onSave(Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0); }} />;
}

const iconFor = (title: string) => {
  const t = title.toLowerCase();
  return /control/.test(t) ? ShieldCheck : /party/.test(t) ? Users : /planning|drawing/.test(t) ? FileText : /engineer/.test(t) ? Ruler
    : /safety|approval/.test(t) ? HardHat : /next/.test(t) ? ListChecks : Info;
};

const lines = (s: string) => s.split(/\n+/).map(x => x.replace(/^[-•*]\s*/, "").trim()).filter(Boolean);

export function EstimateDocument({ e, reference, issued, company, edit }: EstimateDocumentProps) {
  const t = estimateTotals(e), cs = e.caseStudy, on = !!edit;
  const set = <K extends keyof EstimateInput>(k: K) => edit ? (v: EstimateInput[K]) => edit({ [k]: v } as Partial<EstimateInput>) : undefined;
  const setCase = (k: keyof EstimateInput["caseStudy"]) => edit ? (v: string) => edit({ caseStudy: { ...cs, [k]: v } }) : undefined;
  const setLine = (i: number, k: "label" | "note") => edit ? (v: string) => edit({ lines: e.lines.map((l, j) => j === i ? { ...l, [k]: v } : l) }) : undefined;
  const setLineNet = (i: number) => edit ? (v: number) => edit({ lines: e.lines.map((l, j) => j === i ? { ...l, net: v } : l) }) : undefined;
  const setExtra = (i: number, k: "label" | "note") => edit ? (v: string) => edit({ extras: e.extras.map((l, j) => j === i ? { ...l, [k]: v } : l) }) : undefined;
  const setExtraNet = (i: number) => edit ? (v: number) => edit({ extras: e.extras.map((l, j) => j === i ? { ...l, net: v } : l) }) : undefined;
  const setSec = (i: number, k: "title" | "body") => edit ? (v: string) => edit({ sections: e.sections.map((s, j) => j === i ? { ...s, [k]: v } : s) }) : undefined;

  const date = issued ? new Date(issued) : new Date();
  const d = (x: Date) => x.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" });
  const until = new Date(date.getTime() + e.validDays * 86_400_000);
  const hero = cs.photos[0]?.url;
  const story: [keyof EstimateInput["caseStudy"], string][] = [["house", "The house & what they wanted"], ["work", "What we built"], ["found", "What we found along the way"], ["result", "The finished result"]];
  const shownStory = story.filter(([k]) => on || String(cs[k] ?? "").trim());
  const sections = e.sections.filter(s => s.show && (on || s.body));
  const hasCase = on || cs.summary || cs.photos.length || shownStory.length;

  return (
    <article className="overflow-hidden rounded-[28px] bg-white text-[15px] leading-relaxed text-neutral-700 shadow-[0_30px_80px_-40px_rgba(7,26,51,0.45)] ring-1 ring-black/5">
      {/* Cover */}
      <header className="relative isolate overflow-hidden px-7 pb-10 pt-8 text-white sm:px-12" style={{ background: NAVY }}>
        {hero ? <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={hero} alt="" className="absolute inset-0 -z-10 h-full w-full object-cover opacity-30" />
          <div className="absolute inset-0 -z-10 bg-gradient-to-br from-[#071a33] via-[#071a33]/90 to-[#071a33]/50" />
        </> : <div className="absolute -right-24 -top-24 -z-10 h-72 w-72 rounded-full opacity-20 blur-3xl" style={{ background: GOLD }} />}
        <div className="flex items-start justify-between gap-6 text-xs text-white/60">
          <span className="font-semibold uppercase tracking-[0.3em] text-white/80">{company?.name || "2A Construction"}</span>
          <span className="text-right">Ref {reference}<br />{d(date)}</span>
        </div>
        <p className="mt-10 text-[11px] font-semibold uppercase tracking-[0.32em]" style={{ color: GOLD }}>Budget estimate · not a fixed quote</p>
        <h1 className="mt-3 max-w-2xl text-3xl font-semibold leading-tight sm:text-4xl">Your {typeLabel(e.projectType).toLowerCase()}, <span className="text-white/70">priced from a project we&apos;ve built</span></h1>
        <p className="mt-3 text-sm text-white/70">Prepared for <T value={e.clientName} onSave={set("clientName") as ((v: string) => void) | undefined} className="font-semibold text-white" />{e.siteAddress ? <> · <MapPin className="inline h-3.5 w-3.5" /> {e.siteAddress.replace(/\n/g, ", ")}</> : null}</p>
        <div className="mt-8 inline-flex flex-col rounded-2xl bg-white/10 px-6 py-4 ring-1 ring-white/15 backdrop-blur">
          <span className="text-xs uppercase tracking-widest text-white/60">Likely cost, including VAT</span>
          <span className="mt-1 text-3xl font-semibold tabular-nums sm:text-4xl" style={{ color: GOLD }}>{gbp(t.low)} – {gbp(t.high)}</span>
        </div>
      </header>

      {/* At a glance */}
      <div className="grid grid-cols-2 gap-px bg-neutral-100 sm:grid-cols-4">
        {[[Sparkles, "Based on", cs.title || "A similar project"], [Clock3, "Time on site", cs.weeks ? `About ${Math.round(cs.weeks)} weeks` : "To be confirmed"],
          [Camera, "Case study area", cs.area || "–"], [CalendarClock, "Valid until", d(until)]].map(([I, k, v]) => {
          const Icon = I as typeof Clock3;
          return <div key={k as string} className="bg-white px-5 py-4"><Icon className="h-4 w-4 text-[#b07f00]" /><p className="mt-2 text-[11px] uppercase tracking-wider text-neutral-500">{k as string}</p><p className="font-semibold text-[#071a33]">{v as string}</p></div>;
        })}
      </div>

      <div className="space-y-14 px-7 py-12 sm:px-12">
        {(on || e.intro) && <T as="p" value={e.intro} onSave={set("intro") as ((v: string) => void) | undefined} multiline className="block text-[16px] text-neutral-700" placeholder="A friendly opening note to the client…" />}

        {(on || e.brief) && <section>
          <Eyebrow>What you&apos;d like to do</Eyebrow>
          <T as="p" value={e.brief} onSave={set("brief") as ((v: string) => void) | undefined} multiline className="mt-2 block rounded-2xl bg-[#f7f5ef] p-5 text-neutral-800" placeholder="What the client wants, in their words…" />
        </section>}

        {/* The work, step by step */}
        <section>
          <Eyebrow>The work, step by step</Eyebrow>
          <h2 className="mt-1 text-2xl font-semibold text-[#071a33]">What&apos;s involved – and why</h2>
          <p className="mt-1 text-sm text-neutral-500">Each stage, what it means for your home, and what it cost on the case study (ex VAT).</p>
          <ol className="mt-6 space-y-3">
            {e.lines.map((l, i) => {
              const pct = t.net ? Math.max(1, Math.round(l.net / t.net * 100)) : 0;
              return <li key={i} className="group grid grid-cols-[auto_1fr] gap-4 rounded-2xl border border-neutral-200/80 p-5 transition hover:border-[#f5b400]/60">
                <span className="flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold text-[#071a33]" style={{ background: `${GOLD}33` }}>{i + 1}</span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <T as="h3" value={l.label} onSave={setLine(i, "label")} className="text-[17px] font-semibold text-[#071a33]" />
                    <Money value={l.net} onSave={setLineNet(i)} className="font-semibold tabular-nums text-[#071a33]" />
                  </div>
                  <T as="p" value={l.note} onSave={setLine(i, "note")} multiline className="mt-1.5 block text-[14.5px] text-neutral-600" placeholder="What this stage is and why it's needed…" />
                  <div className="mt-3 h-1 rounded-full bg-neutral-100"><div className="h-1 rounded-full" style={{ width: `${pct}%`, background: GOLD }} /></div>
                </div>
              </li>;
            })}
            {!e.lines.length && <li className="rounded-2xl border border-dashed p-6 text-center text-sm text-neutral-400">The stages appear here once you copy a case study or add lines.</li>}
          </ol>
          <div className="mt-6 grid gap-3 rounded-2xl p-6 text-white sm:grid-cols-[1fr_auto]" style={{ background: NAVY }}>
            <div className="space-y-1 text-sm text-white/75">
              <div className="flex justify-between gap-6 sm:block"><span>Total ex VAT</span> <span className="tabular-nums sm:ml-2">{gbp(t.net, 2)}</span></div>
              <div className="flex justify-between gap-6 sm:block"><span>VAT {e.vatRate}%</span> <span className="tabular-nums sm:ml-2">{gbp(t.vat, 2)}</span></div>
              <div className="flex justify-between gap-6 font-semibold text-white sm:block"><span>Total inc. VAT</span> <span className="tabular-nums sm:ml-2">{gbp(t.gross, 2)}</span></div>
            </div>
            <div className="sm:text-right">
              <p className="text-xs uppercase tracking-widest text-white/60">Your likely range (± {e.rangePct}%)</p>
              <p className="text-2xl font-semibold tabular-nums" style={{ color: GOLD }}>{gbp(t.low)} – {gbp(t.high)}</p>
            </div>
          </div>
        </section>

        {/* Optional extras */}
        {(on || e.extras.length > 0) && <section>
          <Eyebrow>Optional extras</Eyebrow>
          <h2 className="mt-1 text-2xl font-semibold text-[#071a33]">Popular additions</h2>
          <p className="mt-1 text-sm text-neutral-500">Not included in the figures above – add any of them when we prepare your full quote (ex VAT).</p>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {e.extras.map((x, i) => <div key={i} className="rounded-2xl bg-[#f7f5ef] p-5">
              <div className="flex items-baseline justify-between gap-3">
                <T as="h3" value={x.label} onSave={setExtra(i, "label")} className="font-semibold text-[#071a33]" />
                <Money value={x.net} onSave={setExtraNet(i)} className="shrink-0 text-sm font-semibold tabular-nums text-[#7a5800]" />
              </div>
              <T as="p" value={x.note} onSave={setExtra(i, "note")} multiline className="mt-1 block text-sm text-neutral-600" placeholder="What it is and why it's worth having…" />
            </div>)}
            {on && !e.extras.length && <p className="rounded-2xl border border-dashed p-5 text-sm text-neutral-400 sm:col-span-2">No extras yet – add them on the left (there are suggestions for this kind of work).</p>}
          </div>
        </section>}

        {/* Case study */}
        {hasCase && <section>
          <Eyebrow>Case study</Eyebrow>
          <T as="h2" value={cs.title} onSave={setCase("title")} className="mt-1 block text-2xl font-semibold text-[#071a33]" placeholder="Title – e.g. Rear dormer loft in SW18" />
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            {cs.area && <Chip><MapPin className="h-3 w-3" />{cs.area}</Chip>}
            {cs.weeks ? <Chip><Clock3 className="h-3 w-3" />{Math.round(cs.weeks)} weeks on site</Chip> : null}
            <Chip>{gbp(t.net)} + VAT</Chip>
          </div>
          {(on || cs.summary) && <T as="p" value={cs.summary} onSave={setCase("summary")} multiline className="mt-4 block text-[16px] text-neutral-700" placeholder="In a sentence or two: the project and why it's a good guide for yours…" />}
          {cs.photos.length > 0 && <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {cs.photos.map((p, i) => <figure key={p.url} className={i === 0 ? "col-span-2 row-span-2" : ""}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={p.caption || "Project photo"} loading="lazy" className={`w-full rounded-2xl object-cover ${i === 0 ? "aspect-[4/3]" : "aspect-square"}`} />
              {p.caption && <figcaption className="mt-1 text-xs text-neutral-500">{p.caption}</figcaption>}
            </figure>)}
          </div>}
          {shownStory.length > 0 && <div className="mt-8 grid gap-6 sm:grid-cols-2">
            {shownStory.map(([k, title], i) => <div key={k} className="relative pl-5">
              <span className="absolute left-0 top-1 h-[calc(100%-4px)] w-[3px] rounded-full" style={{ background: i % 2 ? NAVY : GOLD }} />
              <h3 className="font-semibold text-[#071a33]">{title}</h3>
              <T as="p" value={String(cs[k] ?? "")} onSave={setCase(k)} multiline className="mt-1 block text-[14.5px] text-neutral-600" />
            </div>)}
          </div>}
        </section>}

        {/* Approvals explained */}
        {sections.length > 0 && <section>
          <Eyebrow>Good to know</Eyebrow>
          <h2 className="mt-1 text-2xl font-semibold text-[#071a33]">Approvals & paperwork, explained simply</h2>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {e.sections.map((s, i) => {
              if (!s.show || (!on && !s.body)) return null;
              const Icon = iconFor(s.title);
              return <div key={i} className="rounded-2xl border border-neutral-200/80 p-5">
                <div className="flex items-center gap-2.5"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#071a33] text-white"><Icon className="h-4 w-4" /></span>
                  <T as="h3" value={s.title} onSave={setSec(i, "title")} className="font-semibold text-[#071a33]" /></div>
                <T as="p" value={s.body} onSave={setSec(i, "body")} multiline className="mt-2 block text-[14px] text-neutral-600" />
              </div>;
            })}
          </div>
        </section>}

        {(on || e.assumptions || e.exclusions) && <section className="grid gap-4 sm:grid-cols-2">
          {[["assumptions", "What this estimate assumes"], ["exclusions", "Not included"]].map(([k, title]) => {
            const v = e[k as "assumptions" | "exclusions"];
            if (!on && !v) return null;
            return <div key={k} className="rounded-2xl bg-[#f7f5ef] p-6">
              <h3 className="font-semibold text-[#071a33]">{title}</h3>
              {on ? <T as="p" value={v} onSave={set(k as "assumptions") as ((v: string) => void) | undefined} multiline className="mt-2 block text-sm text-neutral-600" placeholder="One point per line…" />
                : <ul className="mt-2 space-y-1.5 text-sm text-neutral-600">{lines(v).map((x, i) => <li key={i} className="flex gap-2"><span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: GOLD }} />{x}</li>)}</ul>}
            </div>;
          })}
        </section>}

        <footer className="border-t pt-6 text-xs text-neutral-500">
          This is a budget estimate to help you plan, based on a similar project we&apos;ve built. It isn&apos;t an offer or a contract: your fixed price comes in a full quote once there are drawings and the engineer&apos;s calculations.
          {company && (company.phone || company.email) ? <> Questions? {[company.phone, company.email].filter(Boolean).join(" · ")}.</> : null}
        </footer>
      </div>
    </article>
  );
}

const Eyebrow = ({ children }: { children: ReactNode }) => <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-[#b07f00]">{children}</p>;
const Chip = ({ children }: { children: ReactNode }) => <span className="inline-flex items-center gap-1 rounded-full bg-[#071a33]/5 px-2.5 py-1 font-medium text-[#071a33]">{children}</span>;
