import type { Metadata } from "next";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { db, jobsAvailable } from "@/app/lib/takeoff/jobs.server";
import { listAssignments, listCheckIns, listExpenses, listJobs, listWorkers } from "@/app/lib/takeoff/jobs-store";
import { payOwed } from "@/app/lib/takeoff/jobs";
import { mailConfigured } from "@/app/lib/takeoff/mail.server";
import { TeamManager } from "./TeamManager";
import { joinLinkOn, listTraders, traderReady } from "@/app/lib/takeoff/trader-store";
import { insuranceWarning } from "@/app/lib/takeoff/trader";

export const metadata: Metadata = { title: "Workers & subcontractors" };
export const dynamic = "force-dynamic";

export default async function TeamPage() {
  await requireCatalogueAdmin();
  if (!(await jobsAvailable())) return <main className="p-6 text-sm text-amber-900">Workers need the new database tables (migration 20261102120000_add_takeoff_jobs).</main>;
  const d = db();
  const ready = await traderReady(d).catch(() => false);
  const [workers, assignments, checkIns, expenses, jobs, traders, joinOn] = await Promise.all([listWorkers(d), listAssignments(d), listCheckIns(d), listExpenses(d), listJobs(d),
    ready ? listTraders(d) : [], ready ? joinLinkOn(d) : false]);
  const traderOf = new Map(traders.map(t => [t.id, t]));
  const jobName = new Map(jobs.map(j => [j.quoteId, `${j.reference} · ${j.clientName}`]));
  const rows = workers.map(w => {
    const mine = assignments.filter(a => a.workerId === w.id);
    const owed = mine.map(a => ({ ...payOwed(a, checkIns, expenses, w.dayRate), job: jobName.get(a.quoteId) ?? a.quoteId, active: a.active }));
    return {
      ...w, createdAt: new Date(w.createdAt).toISOString(),
      jobs: owed, owed: owed.reduce((s, o) => s + Math.max(0, o.balance), 0), paid: expenses.filter(e => !e.void && e.workerId === w.id).reduce((s, e) => s + e.amount, 0),
      days: owed.reduce((s, o) => s + o.days, 0), activeJobs: mine.filter(a => a.active).length,
      // Their own sign-in: invited / signed up, waiting for approval, details filled in, insurance running out.
      app: (() => { const t = traderOf.get(w.id); return t ? { linked: !!t.accountId, invited: !!t.invitedAt, joined: t.joinedVia === "JOIN", profile: !!t.profileCompletedAt,
        company: t.company, trades: t.trades, insurance: t.insuranceExpiry, insuranceWarning: insuranceWarning(t.insuranceExpiry) } : null; })(),
    };
  });
  return <TeamManager workers={rows} email={mailConfigured()} joinOn={joinOn} accounts={ready} />;
}
