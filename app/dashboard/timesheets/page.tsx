import type { Metadata } from "next";
import Link from "next/link";
import { ChevronLeft, ChevronRight, TriangleAlert } from "lucide-react";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { db, jobsAvailable } from "@/app/lib/takeoff/jobs.server";
import { listAssignments, listCheckIns, listJobs, listWorkers } from "@/app/lib/takeoff/jobs-store";
import { getVersionLite } from "@/app/lib/takeoff/store";
import { londonDay } from "@/app/lib/takeoff/jobs";
import { addDays, pricedLabourDays, weekSheet, weekStart, workedDays } from "@/app/lib/takeoff/timesheets";
import type { TakeoffResult } from "@/app/lib/takeoff/types";
import { PrintButton } from "../purchase-orders/[id]/PrintButton";

export const metadata: Metadata = { title: "Timesheets" };
export const dynamic = "force-dynamic";

const gbp = (n: number) => `£${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dayName = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** Hours from site check-ins, week by week, and labour days worked against what was priced on each job. */
export default async function TimesheetsPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  await requireCatalogueAdmin();
  if (!(await jobsAvailable())) return <main className="p-6 text-sm text-amber-900">Timesheets need the jobs tables (migration 20261102120000_add_takeoff_jobs).</main>;
  const { week } = await searchParams;
  const today = londonDay(new Date());
  const monday = weekStart(/^\d{4}-\d{2}-\d{2}$/.test(week ?? "") ? week! : today);
  const d = db();
  const back = Math.min(800, Math.max(14, Math.ceil((Date.now() - new Date(`${monday}T00:00:00Z`).getTime()) / 86_400_000) + 8));
  const [workers, assignments, jobs, recent, all] = await Promise.all([listWorkers(d), listAssignments(d), listJobs(d), listCheckIns(d, { sinceDays: back }), listCheckIns(d, { sinceDays: 800 })]);
  const rateFor = (workerId: string, quoteId: string) => {
    const a = assignments.find(x => x.workerId === workerId && x.quoteId === quoteId);
    if (a?.payBasis === "JOB") return null;
    return a?.dayRate ?? workers.find(w => w.id === workerId)?.dayRate ?? null;
  };
  const sheet = weekSheet(recent, monday, rateFor);
  const name = (id: string) => workers.find(w => w.id === id)?.name ?? "Former worker";
  const job = (id: string) => jobs.find(j => j.quoteId === id);
  const total = { hours: sheet.reduce((s, w) => s + w.hours, 0), days: sheet.reduce((s, w) => s + w.days, 0), cost: sheet.reduce((s, w) => s + w.cost, 0) };

  // Labour on each live job: person-days priced on the accepted quote against person-days worked so far.
  const live = jobs.filter(j => j.status === "IN_PROGRESS" || all.some(c => c.quoteId === j.quoteId && j.status !== "COMPLETED"));
  const labour = (await Promise.all(live.map(async j => {
    const v = await getVersionLite(d, j.quoteId, j.publishedVersion).catch(() => null);
    const lines = (v?.result as TakeoffResult | undefined)?.lines ?? [];
    const priced = pricedLabourDays(lines), worked = workedDays(all, j.quoteId);
    return { j, priced, worked, pricedCost: lines.filter(l => l.kind === "LABOUR" && !l.excluded).reduce((s, l) => s + l.total, 0) };
  }))).sort((a, b) => (b.priced ? b.worked / b.priced : 0) - (a.priced ? a.worked / a.priced : 0));

  return (
    <main className="space-y-6 p-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-black">Timesheets</h1><p className="text-sm text-neutral-600">From the team&apos;s check-ins. 6 hours or more counts as a day, less as half a day – the same as pay owed on each job.</p></div>
        <div className="flex items-center gap-2 print:hidden">
          <Link href={`/dashboard/timesheets?week=${addDays(monday, -7)}`} className="rounded-full border p-2" aria-label="Previous week"><ChevronLeft className="h-4 w-4" /></Link>
          <span className="text-sm font-semibold">Week of {dayName(monday)}</span>
          <Link href={`/dashboard/timesheets?week=${addDays(monday, 7)}`} className="rounded-full border p-2" aria-label="Next week"><ChevronRight className="h-4 w-4" /></Link>
          {monday !== weekStart(today) && <Link href="/dashboard/timesheets" className="text-xs font-semibold text-amber-700">This week</Link>}
          <PrintButton />
        </div>
      </header>

      <section className="grid gap-3 sm:grid-cols-3">
        {[["Hours on site", total.hours.toFixed(1)], ["Days (as paid)", String(total.days)], ["Day-rate pay this week", gbp(total.cost)]].map(([l, v]) =>
          <div key={l} className="rounded-2xl border bg-white p-4 shadow-sm"><p className="text-xs text-neutral-500">{l}</p><p className="text-2xl font-black">{v}</p></div>)}
      </section>

      <section className="space-y-3">
        {sheet.map(w => <div key={w.workerId} className="break-inside-avoid rounded-2xl border bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="font-bold">{name(w.workerId)}</h2>
            <p className="text-sm">{w.hours.toFixed(1)} h · {w.days} day{w.days === 1 ? "" : "s"} · <b>{gbp(w.cost)}</b>{w.unpriced ? <span className="text-neutral-500"> + {w.unpriced} day{w.unpriced === 1 ? "" : "s"} on a price-for-the-job</span> : null}</p></div>
          {w.missingOut > 0 && <p className="mt-1 inline-flex items-center gap-1 text-xs text-red-700"><TriangleAlert className="h-3.5 w-3.5" />{w.missingOut} day{w.missingOut === 1 ? "" : "s"} with no check-out (counted as a full day) – fix it in the job&apos;s Team tab.</p>}
          <div className="mt-2 overflow-x-auto"><table className="w-full text-sm [&_td]:py-1 [&_td]:pr-3 [&_th]:pr-3"><thead className="text-left text-xs text-neutral-500"><tr><th>Day</th><th>Job</th><th>In</th><th>Out</th><th className="text-right">Hours</th><th className="text-right">Counts as</th><th className="text-right">Pay</th></tr></thead>
            <tbody>{w.rows.map((r, i) => <tr key={i} className="border-t">
              <td>{dayName(r.date)}</td><td><Link href={`/dashboard/jobs/${r.quoteId}?tab=team`} className="underline">{job(r.quoteId)?.reference ?? "—"}</Link> <span className="text-neutral-500">{job(r.quoteId)?.siteAddress}</span></td>
              <td>{r.in ?? "—"}</td><td>{r.out ?? <span className="text-red-700">missing</span>}</td><td className="text-right">{r.hours?.toFixed(1) ?? "—"}</td><td className="text-right">{r.value} day</td><td className="text-right">{r.cost == null ? "job price" : gbp(r.cost)}</td></tr>)}</tbody></table></div>
        </div>)}
        {!sheet.length && <p className="rounded-2xl border bg-white p-4 text-sm text-neutral-500">No check-ins this week.</p>}
      </section>

      <section className="rounded-2xl border bg-white p-4 shadow-sm">
        <h2 className="font-bold">Labour on live jobs – days worked against days priced</h2>
        <p className="mb-3 text-xs text-neutral-500">Priced: each labour line&apos;s days × the people in its gang on the accepted quote. Worked: every check-in so far, counted as pay is. Over 100% before the job is finished means the labour is running over the price.</p>
        <div className="overflow-x-auto"><table className="w-full text-sm [&_td]:py-1.5 [&_td]:pr-3 [&_th]:pr-3"><thead className="text-left text-xs text-neutral-500"><tr><th>Job</th><th className="text-right">Priced days</th><th className="text-right">Worked days</th><th className="w-48">Used</th><th className="text-right">Labour priced</th></tr></thead>
          <tbody>{labour.map(({ j, priced, worked, pricedCost }) => {
            const pct = priced ? Math.round(worked / priced * 100) : 0;
            return <tr key={j.quoteId} className="border-t"><td><Link href={`/dashboard/jobs/${j.quoteId}?tab=team`} className="font-semibold underline">{j.reference}</Link> <span className="text-neutral-500">{j.siteAddress}</span></td>
              <td className="text-right">{priced.toFixed(1)}</td><td className="text-right">{worked}</td>
              <td><div className="flex items-center gap-2"><div className="h-2 flex-1 rounded-full bg-neutral-200"><div className={`h-2 rounded-full ${pct > 100 ? "bg-red-600" : pct > 85 ? "bg-amber-500" : "bg-emerald-600"}`} style={{ width: `${Math.min(100, pct)}%` }} /></div><span className={`w-10 text-right text-xs font-bold ${pct > 100 ? "text-red-700" : ""}`}>{priced ? `${pct}%` : "—"}</span></div></td>
              <td className="text-right">{gbp(pricedCost)}</td></tr>;
          })}</tbody></table></div>
        {!labour.length && <p className="text-sm text-neutral-500">No live jobs with check-ins.</p>}
      </section>
    </main>
  );
}
