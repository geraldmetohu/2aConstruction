import type { Metadata } from "next";
import Link from "next/link";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { db, jobsAvailable } from "@/app/lib/takeoff/jobs.server";
import { listJobs } from "@/app/lib/takeoff/jobs-store";
import { listMaterialRequests, listPurchaseOrders, siteAppReady } from "@/app/lib/takeoff/site-store";

export const metadata: Metadata = { title: "Purchase orders" };
export const dynamic = "force-dynamic";

const ukDay = (iso: string | Date | null) => iso ? new Date(typeof iso === "string" && iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" }) : "";
const tone: Record<string, string> = { OPEN: "bg-amber-100 text-amber-900", DRAFT: "bg-neutral-100 text-neutral-700", ORDERED: "bg-sky-100 text-sky-800", SENT: "bg-sky-100 text-sky-800", DELIVERED: "bg-emerald-100 text-emerald-800", CANCELLED: "bg-neutral-100 text-neutral-500" };

/** Every purchase order and every open request from site, across all jobs. Made and sent from each job's Orders tab. */
export default async function PurchaseOrdersPage() {
  await requireCatalogueAdmin();
  const d = db();
  if (!(await jobsAvailable()) || !(await siteAppReady(d))) return <main className="p-6 text-sm text-amber-900">Purchase orders need the database update <code>20261207120000_site_app</code> (npx prisma migrate deploy).</main>;
  const [jobs, pos, requests] = await Promise.all([listJobs(d), listPurchaseOrders(d), listMaterialRequests(d, { open: true })]);
  const job = (id: string) => jobs.find(j => j.quoteId === id);
  return (
    <main className="space-y-6 p-6">
      <header><h1 className="text-2xl font-black">Purchase orders</h1><p className="text-sm text-neutral-600">Make and send them from each job&apos;s <b>Orders</b> tab. Items on an order move to ordered, then delivered, in the job&apos;s materials.</p></header>
      <section className="rounded-2xl border bg-white p-4 shadow-sm">
        <h2 className="mb-2 font-bold">Waiting on the office: requests from site ({requests.filter(r => r.status === "OPEN").length})</h2>
        {!requests.length ? <p className="text-sm text-neutral-500">Nothing waiting.</p> :
          <ul className="divide-y text-sm">{requests.map(r => <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
            <span className={`rounded px-1.5 text-xs font-semibold ${tone[r.status]}`}>{r.status === "OPEN" ? "asked" : r.status.toLowerCase()}</span>
            <span className="flex-1"><b>{r.quantity} {r.unit} {r.item}</b> <span className="text-neutral-500">– {r.requestedBy}, {ukDay(r.createdAt)}{r.neededBy ? ` · needed by ${ukDay(r.neededBy)}` : ""}</span></span>
            <Link href={`/dashboard/jobs/${r.quoteId}?tab=orders`} className="text-xs font-semibold text-amber-700">{job(r.quoteId)?.reference ?? "Job"} · {job(r.quoteId)?.siteAddress} →</Link></li>)}</ul>}
      </section>
      <section className="rounded-2xl border bg-white p-4 shadow-sm">
        <h2 className="mb-2 font-bold">All purchase orders ({pos.length})</h2>
        <div className="overflow-x-auto"><table className="w-full text-sm [&_td]:py-1.5 [&_td]:pr-3 [&_th]:pr-3"><thead className="text-left text-xs text-neutral-500"><tr><th>Number</th><th>Job</th><th>Supplier</th><th>Items</th><th>Needed</th><th>Status</th><th>Sent</th><th>Delivered</th></tr></thead>
          <tbody>{pos.map(o => <tr key={o.id} className="border-t">
            <td><Link href={`/dashboard/purchase-orders/${o.id}`} className="font-bold text-amber-700">{o.number}</Link></td>
            <td><Link href={`/dashboard/jobs/${o.quoteId}?tab=orders`} className="underline">{job(o.quoteId)?.reference ?? "—"}</Link></td>
            <td>{o.supplier}</td><td>{o.lines.length}</td><td>{ukDay(o.neededBy)}</td>
            <td><span className={`rounded px-1.5 text-xs font-semibold ${tone[o.status]}`}>{o.status.toLowerCase()}</span></td><td>{ukDay(o.sentAt)}</td><td>{ukDay(o.deliveredAt)}</td></tr>)}</tbody></table></div>
        {!pos.length && <p className="text-sm text-neutral-500">None yet.</p>}
      </section>
    </main>
  );
}
