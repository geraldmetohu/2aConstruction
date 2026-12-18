import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { FileDown } from "lucide-react";
import { getAuthSession } from "@/app/lib/auth/session.server";
import { markEstimateViewed } from "@/app/lib/takeoff/estimate-store";
import { estimateSchema, estimateTotals, typeLabel } from "@/app/lib/takeoff/estimates";
import { HelpCard, PortalHero } from "../../PortalParts";
import { clientEstimate } from "./access.server";
import { RequestQuote } from "./RequestQuote";

export const metadata: Metadata = { title: "Your budget estimate", robots: { index: false } };
export const dynamic = "force-dynamic";

const gbp = (x: number, p = 0) => `£${x.toLocaleString("en-GB", { minimumFractionDigits: p, maximumFractionDigits: p })}`;

/** A budget estimate in the client area – its own layout (a range and a case study), so it's never mistaken for a quote. */
export default async function ClientEstimatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getAuthSession().getUser();
  if (!user?.email) redirect("/my-quotes");
  const got = await clientEstimate(id, user);
  if (!got) return notFound();
  const { e: row, db, preview } = got;
  if (!preview) await markEstimateViewed(db, id);
  const e = estimateSchema.parse(row.data), t = estimateTotals(e), cs = e.caseStudy;
  const until = row.sentAt ? new Date(new Date(row.sentAt).getTime() + e.validDays * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "";
  return (
    <main className="bg-[#f7f5ef] pb-16">
      {preview ? <p className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-900">Preview – this is what {row.clientName} sees.</p> : null}
      <PortalHero back={{ href: "/my-quotes", label: "Your client area" }} eyebrow="Budget estimate – not a fixed quote" title={`${typeLabel(e.projectType)}: what it's likely to cost`}
        lead={<>Based on a similar project we&apos;ve built, so you can plan before there are drawings. Reference {row.reference}{until ? ` · valid until ${until}` : ""}.</>}
        right={<div className="rounded-2xl border border-white/15 bg-white/5 p-5 text-right">
          <p className="text-xs uppercase tracking-widest text-white/60">Likely cost inc. VAT</p>
          <p className="mt-1 text-3xl font-semibold text-[#f5b400]">{gbp(t.low)} – {gbp(t.high)}</p>
          <a href={`/my-quotes/estimate/${id}/estimate.pdf`} target="_blank" className="mt-3 inline-flex items-center gap-1.5 text-sm text-white/80 underline"><FileDown className="h-4 w-4" />Download PDF</a>
        </div>} />
      <div className="mx-auto grid max-w-6xl gap-6 px-5 pt-8 sm:px-8 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          {row.linkedQuoteId ? <div className="rounded-2xl border-2 border-[#f5b400] bg-white p-5">
            <p className="font-semibold text-[#071a33]">Your full quote is ready</p>
            <p className="mt-1 text-sm text-neutral-600">We&apos;ve now priced your actual project. The full quote replaces this estimate.</p>
            <Link href={`/my-quotes/${row.linkedQuoteId}`} className="mt-3 inline-block rounded-xl bg-[#071a33] px-4 py-2 text-sm font-semibold text-white">Open your full quote</Link>
          </div> : null}
          {e.intro || e.brief ? <section className="rounded-2xl bg-white p-6">
            {e.intro ? <p className="whitespace-pre-line text-neutral-700">{e.intro}</p> : null}
            {e.brief ? <><h2 className="mt-3 text-lg font-semibold text-[#071a33]">What you&apos;d like to do</h2><p className="mt-1 whitespace-pre-line text-neutral-700">{e.brief}</p></> : null}
          </section> : null}

          <section className="rounded-2xl bg-white p-6">
            <h2 className="text-lg font-semibold text-[#071a33]">How the cost breaks down</h2>
            <p className="mt-1 text-sm text-neutral-500">Stage by stage, as it came out on the case study below (ex VAT).</p>
            <div className="mt-4 divide-y">
              {e.lines.map((l, i) => {
                const pct = t.net ? Math.round(l.net / t.net * 100) : 0;
                return <div key={i} className="py-3">
                  <div className="flex items-baseline justify-between gap-4"><p className="font-medium text-[#071a33]">{l.label}</p><p className="font-semibold tabular-nums">{gbp(l.net, 2)}</p></div>
                  <div className="mt-1.5 h-1.5 rounded-full bg-neutral-100"><div className="h-1.5 rounded-full bg-[#f5b400]" style={{ width: `${Math.max(pct, 1)}%` }} /></div>
                  {l.note ? <p className="mt-1.5 text-sm text-neutral-600">{l.note}</p> : null}
                </div>;
              })}
            </div>
            <div className="mt-3 space-y-1 border-t pt-3 text-sm">
              <div className="flex justify-between"><span>Total ex VAT</span><span className="tabular-nums">{gbp(t.net, 2)}</span></div>
              <div className="flex justify-between"><span>VAT {e.vatRate}%</span><span className="tabular-nums">{gbp(t.vat, 2)}</span></div>
              <div className="flex justify-between font-semibold text-[#071a33]"><span>Total inc. VAT</span><span className="tabular-nums">{gbp(t.gross, 2)}</span></div>
              <p className="pt-1 text-xs text-neutral-500">Your project will differ in size and details, so we show it as {gbp(t.low)} – {gbp(t.high)} (± {e.rangePct}%).</p>
            </div>
          </section>

          {cs.summary || cs.photos.length ? <section className="rounded-2xl bg-white p-6">
            <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-[#b07f00]">Case study</p>
            <h2 className="mt-1 text-lg font-semibold text-[#071a33]">{cs.title || "A similar project we've built"}</h2>
            <p className="text-sm text-neutral-500">{[cs.area && `Area: ${cs.area}`, cs.weeks ? `About ${Math.round(cs.weeks)} weeks on site` : ""].filter(Boolean).join(" · ")}</p>
            {cs.summary ? <p className="mt-3 whitespace-pre-line text-neutral-700">{cs.summary}</p> : null}
            {cs.photos.length ? <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
              {cs.photos.map(ph => <figure key={ph.url}>
                <a href={ph.url} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={ph.url} alt={ph.caption || "Project photo"} loading="lazy" className="aspect-[4/3] w-full rounded-xl object-cover" />
                </a>
                {ph.caption ? <figcaption className="mt-1 text-xs text-neutral-500">{ph.caption}</figcaption> : null}
              </figure>)}
            </div> : null}
          </section> : null}

          {e.sections.filter(s => s.show && s.body).map((s, i) => <section key={i} className="rounded-2xl bg-white p-6">
            <h2 className="text-lg font-semibold text-[#071a33]">{s.title}</h2>
            <p className="mt-2 whitespace-pre-line text-neutral-700">{s.body}</p>
          </section>)}
          {e.assumptions || e.exclusions ? <section className="grid gap-4 sm:grid-cols-2">
            {e.assumptions ? <div className="rounded-2xl bg-white p-6"><h2 className="font-semibold text-[#071a33]">What this estimate assumes</h2><p className="mt-2 whitespace-pre-line text-sm text-neutral-700">{e.assumptions}</p></div> : null}
            {e.exclusions ? <div className="rounded-2xl bg-white p-6"><h2 className="font-semibold text-[#071a33]">Not included</h2><p className="mt-2 whitespace-pre-line text-sm text-neutral-700">{e.exclusions}</p></div> : null}
          </section> : null}
          <p className="text-xs text-neutral-500">This estimate is a guide to help you plan. It is not an offer or a contract – your fixed price comes in a full quote once there are drawings and the engineer&apos;s calculations.</p>
        </div>
        <aside className="space-y-4">
          {!row.linkedQuoteId ? <div className="rounded-2xl border border-[#071a33]/10 bg-white p-5">
            <p className="font-semibold text-[#071a33]">Ready for a fixed price?</p>
            <p className="mb-3 mt-1 text-sm text-neutral-600">We&apos;ll visit, measure and send you a full, itemised quote.</p>
            <RequestQuote id={id} done={!!row.requestedAt} />
          </div> : null}
          <HelpCard reference={row.reference} />
        </aside>
      </div>
    </main>
  );
}
