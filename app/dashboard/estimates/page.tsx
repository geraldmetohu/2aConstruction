import type { Metadata } from "next";
import Link from "next/link";
import { prisma } from "@/app/lib/db";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { prismaDb } from "@/app/lib/takeoff/store";
import { estimatesReady, listEstimates } from "@/app/lib/takeoff/estimate-store";
import { ESTIMATE_TYPES, typeLabel } from "@/app/lib/takeoff/estimates";
import { NewEstimate } from "./NewEstimate";

export const metadata: Metadata = { title: "Budget estimates" };
export const dynamic = "force-dynamic";

const tone: Record<string, string> = { DRAFT: "bg-neutral-100 text-neutral-700", SENT: "bg-amber-100 text-amber-800", WITHDRAWN: "bg-neutral-200 text-neutral-500" };
const gbp = (x: number) => `£${Math.round(x).toLocaleString("en-GB")}`;

export default async function EstimatesPage() {
  await requireCatalogueAdmin();
  const db = prismaDb(prisma);
  const ready = await estimatesReady(db);
  const rows = ready ? await listEstimates(db) : [];
  return (
    <div className="mx-auto max-w-6xl space-y-6 p-4 sm:p-6">
      <div>
        <h1 className="text-2xl font-bold text-[#071a33]">Budget estimates</h1>
        <p className="mt-1 max-w-3xl text-sm text-neutral-600">For clients with no drawings yet: pick a similar job we&apos;ve built as a case study, copy its stage costs and edit them, choose its photos,
          and explain Building Control, party wall and planning. The client gets it in their client area (in its own layout), as a PDF and by email – only when you press Send.</p>
      </div>
      {!ready ? <p className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">Run the database update first: <code>npx prisma migrate deploy</code></p> : <>
        <NewEstimate types={ESTIMATE_TYPES} />
        <div className="overflow-x-auto rounded-xl border bg-white">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-left text-xs uppercase text-neutral-500"><tr><th className="p-3">Ref</th><th className="p-3">Client</th><th className="p-3">Work</th><th className="p-3 text-right">Inc. VAT</th><th className="p-3">Status</th><th className="p-3">Updated</th></tr></thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id} className="border-t hover:bg-neutral-50">
                  <td className="p-3 font-mono"><Link className="text-[#071a33] underline" href={`/dashboard/estimates/${r.id}`}>{r.reference}</Link></td>
                  <td className="p-3">{r.clientName}<div className="text-xs text-neutral-500">{r.siteAddress.split("\n")[0]}</div></td>
                  <td className="p-3">{typeLabel(r.projectType)}</td>
                  <td className="p-3 text-right">{r.gross ? gbp(r.gross) : "–"}</td>
                  <td className="p-3"><span className={`rounded-full px-2 py-0.5 text-xs ${tone[r.status] ?? ""}`}>{r.status === "SENT" ? (r.viewedAt ? "Sent · seen" : "Sent") : r.status === "DRAFT" ? "Draft" : "Withdrawn"}</span>
                    {r.requestedAt ? <span className="ml-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">Wants a full quote</span> : null}
                    {r.linkedQuoteId ? <span className="ml-1 rounded-full bg-sky-100 px-2 py-0.5 text-xs text-sky-800">Full quote linked</span> : null}</td>
                  <td className="p-3 text-xs text-neutral-500">{new Date(r.updatedAt).toLocaleDateString("en-GB")}</td>
                </tr>
              ))}
              {!rows.length ? <tr><td colSpan={6} className="p-6 text-center text-neutral-500">No estimates yet.</td></tr> : null}
            </tbody>
          </table>
        </div>
      </>}
    </div>
  );
}
