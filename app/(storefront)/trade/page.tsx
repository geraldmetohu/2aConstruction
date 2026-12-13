import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertTriangle, CalendarDays, ChevronRight, HardHat, MapPin, UserRound } from "lucide-react";
import { currentUser } from "@/app/lib/auth/session.server";
import { db, jobsAvailable } from "@/app/lib/takeoff/jobs.server";
import { listAssignments, listJobs } from "@/app/lib/takeoff/jobs-store";
import { crewSite } from "@/app/lib/takeoff/crew.server";
import { traderForSession } from "@/app/lib/takeoff/trader.server";
import { traderReady } from "@/app/lib/takeoff/trader-store";
import { insuranceWarning, splitTrades, tradeKeysFor } from "@/app/lib/takeoff/trader";

export const metadata: Metadata = { title: "Your jobs", robots: { index: false } };
export const dynamic = "force-dynamic";

const fmt = (d?: string | null) => d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }) : "";

/** The trader's home: the jobs they are booked on, when their part starts, and anything the office is waiting for. No prices. */
export default async function TradePage() {
  const user = await currentUser();
  if (!user) redirect("/login?next=/trade");
  if (user.role === "ADMIN") redirect("/dashboard");
  if (user.role === "CLIENT") redirect("/my-quotes");
  const ready = (await jobsAvailable()) && (await traderReady(db()).catch(() => false));
  const s = ready ? await traderForSession() : null;
  const first = (user.given_name ?? s?.trader.name ?? "").split(" ")[0];
  if (!s) return (
    <Shell first={first}>
      <p className="rounded-2xl bg-amber-50 p-4 text-amber-900">Your sign-in isn't linked to the team yet. Ask the office to send you an invite from the Team page – then your jobs show up here.</p>
    </Shell>
  );
  const t = s.trader, d = db();
  if (!t.active) return (
    <Shell first={first}>
      <p className="rounded-2xl bg-amber-50 p-4 text-amber-900">Thanks for joining. The office will check your details and approve you – you'll see your jobs here once they have.</p>
      {!t.profileCompletedAt && <Link href="/trade/profile" className="mt-4 inline-flex rounded-xl bg-[#071a33] px-5 py-3 text-sm font-bold text-white">Add your details</Link>}
    </Shell>
  );
  const mine = splitTrades(t.trades || t.trade), keys = tradeKeysFor(mine);
  const [assignments, jobs] = await Promise.all([listAssignments(d, { workerId: t.id, activeOnly: true }), listJobs(d)]);
  const booked = assignments.map(a => jobs.find(j => j.quoteId === a.quoteId)).filter((j): j is NonNullable<typeof j> => !!j && j.status !== "COMPLETED");
  const sites = (await Promise.all(booked.map(j => crewSite(j.quoteId, t).catch(() => null)))).filter((x): x is NonNullable<typeof x> => !!x);
  const today = new Date().toISOString().slice(0, 10);
  const rows = sites.map(site => {
    const ours = site.steps.filter(x => !keys.length || x.trades?.some(k => (keys as string[]).includes(k)));
    const list = ours.length ? ours : site.steps;
    const next = list.find(x => x.status !== "DONE");
    return { site, ours: ours.length, start: list.find(x => x.start)?.start, end: [...list].reverse().find(x => x.end)?.end, next, now: !!next?.start && next.start <= today };
  }).sort((a, b) => (a.start ?? "9999").localeCompare(b.start ?? "9999"));
  const warn = insuranceWarning(t.insuranceExpiry);
  return (
    <Shell first={first} trades={mine.join(", ")}>
      {!t.profileCompletedAt && <Banner href="/trade/profile" text="Please add your details (phone, trades, insurance) so the office has them." />}
      {warn && <Banner href="/trade/profile" text={warn === "EXPIRED" ? "Your insurance has expired – upload the new certificate." : "Your insurance runs out soon – upload the new certificate when you have it."} />}
      <h2 className="mt-8 text-lg font-bold text-[#071a33]">Your jobs</h2>
      {!rows.length ? <p className="mt-2 text-neutral-600">You're not booked on any jobs right now. The office will add you when there's work.</p> : (
        <ul className="mt-3 space-y-3">{rows.map(({ site, ours, start, end, next, now }) => (
          <li key={site.quoteId}><Link href={`/trade/jobs/${site.quoteId}`} className="flex items-center gap-3 rounded-2xl border bg-white p-4 shadow-sm hover:border-[#071a33]">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1 font-bold text-[#071a33]"><MapPin className="h-4 w-4 shrink-0" /><span className="truncate">{site.name}</span></p>
              <p className="mt-1 flex items-center gap-1 text-sm text-neutral-600"><CalendarDays className="h-4 w-4" />{start ? `${fmt(start)}${end && end !== start ? ` – ${fmt(end)}` : ""}` : "Dates to be confirmed"}{ours ? ` · ${ours} stage${ours === 1 ? "" : "s"} for you` : ""}</p>
              {next && <p className={`mt-1 text-sm ${now ? "font-semibold text-emerald-700" : "text-neutral-700"}`}>{now ? "Now: " : "Next: "}{next.label}{next.start && !now ? ` (from ${fmt(next.start)})` : ""}</p>}
              {(() => { const n = site.snags.filter(x => x.status === "OPEN").length; return n > 0 && <p className="mt-1 text-xs font-semibold text-amber-700">{n} snag{n === 1 ? "" : "s"} open</p>; })()}
            </div>
            <ChevronRight className="h-5 w-5 text-neutral-400" />
          </Link></li>))}</ul>)}
    </Shell>
  );
}

function Shell({ first, trades, children }: { first: string; trades?: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto max-w-3xl px-5 py-10 sm:px-8">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#071a33] text-[#f5b400]"><HardHat className="h-6 w-6" /></span>
          <div><h1 className="text-2xl font-semibold tracking-[-0.02em] text-[#071a33]">Hi {first}</h1>{trades && <p className="text-sm text-neutral-600">{trades}</p>}</div>
        </div>
        <Link href="/trade/profile" className="inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-sm font-semibold text-[#071a33]"><UserRound className="h-4 w-4" />Your details</Link>
      </div>
      <div className="mt-6">{children}</div>
    </main>
  );
}
function Banner({ href, text }: { href: string; text: string }) {
  return <Link href={href} className="mt-3 flex items-center gap-2 rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900"><AlertTriangle className="h-4 w-4 shrink-0" />{text}<ChevronRight className="ml-auto h-4 w-4" /></Link>;
}
