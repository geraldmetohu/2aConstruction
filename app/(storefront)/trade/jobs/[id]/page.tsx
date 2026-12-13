import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, CalendarDays, CheckCircle2, Circle, FileText, KeyRound, Package, Phone, Timer } from "lucide-react";
import { currentUser } from "@/app/lib/auth/session.server";
import { db, jobsAvailable } from "@/app/lib/takeoff/jobs.server";
import { listAssignments } from "@/app/lib/takeoff/jobs-store";
import { crewSite } from "@/app/lib/takeoff/crew.server";
import { traderForSession } from "@/app/lib/takeoff/trader.server";
import { TRADER_SESSION, splitTrades, tradeKeysFor } from "@/app/lib/takeoff/trader";
import { CrewCheckIn } from "@/app/crew/[token]/CrewCheckIn";

export const metadata: Metadata = { title: "Job", robots: { index: false } };
export const dynamic = "force-dynamic";

const fmt = (d?: string | null) => d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "";
const CAT: Record<string, string> = { PLANS: "Drawings", STRUCTURAL: "Structural", PLANNING: "Planning", BUILDING_CONTROL: "Building Control", SURVEY: "Survey", HEALTH_SAFETY: "Health & safety" };
const STATUS: Record<string, string> = { NEEDED: "To order", ORDERED: "Ordered", DELIVERED: "On site", NOT_NEEDED: "Not needed", PENDING: "Client to buy", BOUGHT: "Client has it", ON_SITE: "On site" };

/** One job for a signed-in trader: what to do and when, the scope for their stages, drawings, materials and deliveries,
 *  and the same check-in, snags, photos and messages as the crew link. No prices anywhere. */
export default async function TraderJob({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ all?: string }> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!(await currentUser())) redirect(`/login?next=/trade/jobs/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !(await jobsAvailable())) notFound();
  const s = await traderForSession();
  if (!s || !s.trader.active) redirect("/trade");
  const t = s.trader;
  if (!(await listAssignments(db(), { workerId: t.id, activeOnly: true })).some(a => a.quoteId === id)) notFound();
  const found = await crewSite(id, t, new Date(), { detail: true });
  if (!found) notFound();
  const site = found!;
  const det = site.detail!;
  const keys = tradeKeysFor(splitTrades(t.trades || t.trade)) as string[];
  const mine = site.steps.filter(x => x.trades?.some(k => keys.includes(k)));
  const all = sp.all === "1" || !mine.length;
  const steps = all ? site.steps : mine, stages = new Set(steps.map(x => x.stage));
  const scope = det.scope.filter(x => stages.has(x.stage));
  const materials = det.materials.filter(m => stages.has(m.stage));
  const today = new Date().toISOString().slice(0, 10);

  return (
    <main className="mx-auto max-w-3xl px-5 py-8 sm:px-8">
      <Link href="/trade" className="inline-flex items-center gap-1 text-sm font-semibold text-neutral-600"><ArrowLeft className="h-4 w-4" />Your jobs</Link>
      <h1 className="mt-3 text-2xl font-semibold tracking-[-0.02em] text-[#071a33]">{site.name}</h1>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-neutral-600">
        <span className="inline-flex items-center gap-1"><CalendarDays className="h-4 w-4" />{det.start ? `${fmt(det.start)}${det.end ? ` – ${fmt(det.end)}` : ""}` : "Dates to be confirmed"}</span>
        {site.manager.name && <span className="inline-flex items-center gap-1"><Phone className="h-4 w-4" />Site manager: {site.manager.name}{site.manager.phone && <a className="font-semibold text-[#071a33] underline" href={`tel:${site.manager.phone.replace(/\s/g, "")}`}>{site.manager.phone}</a>}</span>}
      </p>
      {det.accessNotes && <p className="mt-3 flex gap-2 rounded-xl bg-sky-50 p-3 text-sm text-sky-950"><KeyRound className="mt-0.5 h-4 w-4 shrink-0" /><span className="whitespace-pre-line"><strong>Access & parking: </strong>{det.accessNotes}</span></p>}

      <Section title="What to do and when" right={mine.length > 0 && <Link href={all ? `/trade/jobs/${id}` : `/trade/jobs/${id}?all=1`} className="text-sm font-semibold text-[#071a33] underline">{all ? "Only my work" : "Show the whole job"}</Link>}>
        {!steps.length ? <p className="text-neutral-600">The office hasn't set out the stages yet.</p> : <ol className="space-y-3">{steps.map(x => {
          const now = x.status !== "DONE" && !!x.start && x.start <= today && (!x.end || x.end >= today);
          return <li key={x.n} className={`rounded-xl border p-3 ${now ? "border-emerald-500 bg-emerald-50/50" : "bg-white"}`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-bold text-[#071a33]">{x.n}. {x.label}</p>
              <p className="text-xs font-semibold text-neutral-600">{x.start ? `${fmt(x.start)}${x.end && x.end !== x.start ? ` – ${fmt(x.end)}` : ""}` : "Date to be confirmed"} · {x.status === "DONE" ? "Done" : now ? "Now" : x.status === "IN_PROGRESS" ? `${x.percent}% done` : "Not started"}</p>
            </div>
            {x.before.length > 0 && x.status !== "DONE" && <p className="mt-1 flex items-start gap-1 text-xs text-amber-800"><Timer className="mt-0.5 h-3.5 w-3.5 shrink-0" />Before starting: {x.before.join("; ")}</p>}
            {x.tasks.length > 0 && <ul className="mt-2 space-y-1 text-sm">{x.tasks.map((k, i) => { const done = x.done.includes(k); return <li key={i} className="flex items-start gap-2">{done ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <Circle className="mt-0.5 h-4 w-4 shrink-0 text-neutral-300" />}<span className={done ? "text-neutral-500 line-through" : ""}>{k}</span></li>; })}</ul>}
          </li>;
        })}</ol>}
      </Section>

      {scope.length > 0 && <Section title="The work in detail"><div className="space-y-3">{[...new Set(scope.map(x => x.stage))].map(st => <div key={st}>
        <p className="text-sm font-bold text-neutral-700">{scope.find(x => x.stage === st)!.label}</p>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-neutral-800">{scope.filter(x => x.stage === st).map((x, i) => <li key={i}>{x.text}</li>)}</ul></div>)}</div></Section>}

      <Section title="Drawings, specs & safety">
        {!det.drawings.length ? <p className="text-neutral-600">No drawings shared yet.</p> : <ul className="grid gap-2 sm:grid-cols-2">{det.drawings.map(d => <li key={d.id}>
          <a href={d.url} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-xl border bg-white p-3 text-sm hover:border-[#071a33]"><FileText className="h-5 w-5 shrink-0 text-[#071a33]" /><span className="min-w-0"><span className="block truncate font-semibold">{d.title || d.fileName}</span><span className="text-xs text-neutral-500">{CAT[d.category] ?? d.category}</span></span></a></li>)}</ul>}
        {site.rams.sections.length > 0 && <p className="mt-2 text-sm text-neutral-600">The site induction and method statement are in the check-in section below{site.signed ? " – you've signed it." : " – please read and sign before starting."}</p>}
      </Section>

      <Section title="Materials & deliveries">
        {!materials.length && !det.clientSupplies.length ? <p className="text-neutral-600">Nothing listed for your stages yet.</p> : <div className="space-y-3">
          {materials.map(m => <div key={m.stage}><p className="flex items-center gap-1 text-sm font-bold text-neutral-700"><Package className="h-4 w-4" />{m.label}{m.neededBy ? ` · needed by ${fmt(m.neededBy)}` : ""}</p>
            <ul className="mt-1 divide-y rounded-xl border bg-white text-sm">{m.items.map((i, k) => <li key={k} className="flex items-center justify-between gap-2 px-3 py-2"><span>{i.description}<span className="text-neutral-500"> – {+i.quantity.toFixed(2)} {i.unit}{i.byClient ? " (client supplies)" : i.supplier ? ` · ${i.supplier}` : ""}</span></span>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${i.status === "DELIVERED" ? "bg-emerald-50 text-emerald-800" : i.status === "ORDERED" ? "bg-sky-50 text-sky-800" : "bg-neutral-100 text-neutral-700"}`}>{STATUS[i.status] ?? i.status}</span></li>)}</ul></div>)}
          {det.clientSupplies.length > 0 && <div><p className="text-sm font-bold text-neutral-700">Items the client is buying</p>
            <ul className="mt-1 divide-y rounded-xl border bg-white text-sm">{det.clientSupplies.map((c, k) => <li key={k} className="flex items-center justify-between gap-2 px-3 py-2"><span>{c.item}{c.neededBy ? <span className="text-neutral-500"> · by {fmt(c.neededBy)}</span> : null}</span><span className="shrink-0 text-xs font-semibold text-neutral-600">{STATUS[c.status] ?? c.status}</span></li>)}</ul></div>}
          <p className="text-xs text-neutral-500">Need something that isn't here? Ask for it under "Need" in the on-site section below.</p>
        </div>}
      </Section>

      <Section title="On site: check in, induction, snags, photos & messages">
        <CrewCheckIn token={TRADER_SESSION} name={t.name} sites={[site]} embedded />
      </Section>
    </main>
  );
}

function Section({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return <section className="mt-8"><div className="mb-3 flex items-center justify-between gap-2"><h2 className="text-lg font-bold text-[#071a33]">{title}</h2>{right}</div>{children}</section>;
}
