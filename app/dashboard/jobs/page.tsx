import type { Metadata } from "next";
import Link from "next/link";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { db, jobsAvailable } from "@/app/lib/takeoff/jobs.server";
import { listJobs } from "@/app/lib/takeoff/jobs-store";
import { listSentQuotes } from "@/app/lib/takeoff/store";
import { Eye, FileText, Pencil } from "lucide-react";

export const metadata: Metadata = { title: "Jobs" };
export const dynamic = "force-dynamic";

const gbp = (x: number) => `£${Math.round(x).toLocaleString("en-GB")}`;
const tone = { PLANNED: "bg-sky-100 text-sky-800", IN_PROGRESS: "bg-amber-100 text-amber-800", ON_HOLD: "bg-red-100 text-red-800", COMPLETED: "bg-emerald-100 text-emerald-800" } as const;
const label = { PLANNED: "Planned", IN_PROGRESS: "In progress", ON_HOLD: "On hold", COMPLETED: "Completed" } as const;

export default async function JobsPage() {
  await requireCatalogueAdmin();
  if (!(await jobsAvailable())) return <main className="p-6"><h1 className="text-2xl font-black">Jobs</h1><p className="mt-2 text-sm text-amber-900">Jobs need the new database tables: apply migrations 20261101120000_add_takeoff_quotes and 20261102120000_add_takeoff_jobs.</p></main>;
  const [jobs, sent] = await Promise.all([listJobs(db()), listSentQuotes(db()).catch(() => [])]);
  const links = (id: string) => (
    <span className="flex flex-wrap justify-end gap-2 text-xs">
      <a href={`/my-quotes/${id}/quotation.pdf`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold hover:bg-white"><FileText className="h-3.5 w-3.5" />Quote sent</a>
      <a href={`/dashboard/client-view/${id}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold hover:bg-white"><Eye className="h-3.5 w-3.5" />Client portal</a>
    </span>);
  return (
    <main className="space-y-5 p-6">
      <div><h1 className="text-2xl font-black">Jobs</h1><p className="text-sm text-neutral-600">Accepted quotes. Open a job for progress, photos, client requests, payments, team and orders.</p></div>
      {!jobs.length && <p className="rounded-xl border bg-white p-6 text-sm text-neutral-600">No accepted quotes yet. When a client accepts a quote in their portal it appears here.</p>}
      <div className="overflow-x-auto rounded-xl border bg-white">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-left text-xs text-neutral-500"><tr><th className="px-4 py-2">Job</th><th>Status</th><th>Start</th><th className="text-right">Contract</th><th className="text-right">Received</th><th className="px-4 text-right">Needs you</th><th className="px-4 text-right">See</th></tr></thead>
          <tbody>{jobs.map(j => (
            <tr key={j.quoteId} className="border-t hover:bg-amber-50">
              <td className="px-4 py-3"><Link href={`/dashboard/jobs/${j.quoteId}`} className="font-semibold hover:underline">{j.clientName}</Link><span className="block text-xs text-neutral-500">{j.reference} · {j.siteAddress}</span></td>
              <td><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone[j.status]}`}>{label[j.status]}</span></td>
              <td>{j.startDate ?? "—"}</td>
              <td className="text-right">{gbp(j.gross)}</td>
              <td className="text-right">{gbp(j.received)}{j.reported > 0 && <span className="block text-xs text-amber-700">+{gbp(j.reported)} to confirm</span>}</td>
              <td className="px-4 text-right text-xs">{[j.unread && `${j.unread} new`, j.openActions && `${j.openActions} open requests`].filter(Boolean).join(" · ") || "—"}</td>
              <td className="px-4">{links(j.quoteId)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {sent.length > 0 && <section className="space-y-2">
        <div><h2 className="text-lg font-black">Quotes sent – waiting for the client</h2><p className="text-sm text-neutral-600">They become jobs when the client accepts. The price is the one the client has{sent.some(q => q.currentVersion > q.publishedVersion) ? "; “changed since” means there's a newer draft they haven't been sent" : ""}.</p></div>
        <div className="overflow-x-auto rounded-xl border bg-white">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-left text-xs text-neutral-500"><tr><th className="px-4 py-2">Client</th><th>Sent</th><th className="text-right">Price sent</th><th className="px-4 text-right">See</th></tr></thead>
            <tbody>{sent.map(q => (
              <tr key={q.id} className="border-t hover:bg-amber-50">
                <td className="px-4 py-3"><span className="font-semibold">{q.clientName || q.clientEmail}</span><span className="block text-xs text-neutral-500">{q.reference} · {q.siteAddress}</span></td>
                <td className="text-xs">{q.sentAt ? new Date(q.sentAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" }) : "—"}{q.viewed && <span className="block text-emerald-700">client has opened it</span>}{q.currentVersion > q.publishedVersion && <span className="block text-amber-700">changed since</span>}</td>
                <td className="text-right">{q.gross != null ? gbp(q.gross) : "—"}</td>
                <td className="px-4"><span className="flex flex-wrap justify-end gap-2 text-xs">{links(q.id)}<a href={`/dashboard/calculator?quote=${q.id}`} className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-semibold hover:bg-white"><Pencil className="h-3.5 w-3.5" />Open in calculator</a></span></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>}
    </main>
  );
}
