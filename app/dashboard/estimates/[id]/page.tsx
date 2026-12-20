import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { prisma } from "@/app/lib/db";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { listQuotes, prismaDb } from "@/app/lib/takeoff/store";
import { estimatesReady, getEstimate, listCaseJobs } from "@/app/lib/takeoff/estimate-store";
import { ESTIMATE_TYPES, estimateSchema } from "@/app/lib/takeoff/estimates";
import { companyProfile } from "@/app/lib/takeoff/prices.server";
import { EstimateEditor } from "./EstimateEditor";

export const metadata: Metadata = { title: "Budget estimate" };
export const dynamic = "force-dynamic";

export default async function EstimatePage({ params }: { params: Promise<{ id: string }> }) {
  await requireCatalogueAdmin();
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const db = prismaDb(prisma);
  if (!(await estimatesReady(db))) notFound();
  const e = await getEstimate(db, id);
  if (!e) notFound();
  const [cases, quotes, { company }] = await Promise.all([listCaseJobs(db), listQuotes(db, 300), companyProfile()]);
  const email = e.clientEmail.toLowerCase();
  // Full quotes that could follow this estimate: the same client's first, then the rest.
  const linkable = quotes.map(q => ({ id: q.id, label: `${q.reference} – ${q.clientName}${q.siteAddress ? ` – ${q.siteAddress.split("\n")[0]}` : ""}`, same: !!email && q.clientEmail.toLowerCase() === email }))
    .sort((a, b) => Number(b.same) - Number(a.same));
  return (
    <div className="mx-auto max-w-[1600px] space-y-4 p-4 sm:p-6">
      <Link href="/dashboard/estimates" className="text-sm text-neutral-600 underline">← Budget estimates</Link>
      <EstimateEditor id={e.id} reference={e.reference} status={e.status} sentAt={e.sentAt ? new Date(e.sentAt).toISOString() : null} viewedAt={e.viewedAt ? new Date(e.viewedAt).toISOString() : null}
        requestedAt={e.requestedAt ? new Date(e.requestedAt).toISOString() : null} linkedQuoteId={e.linkedQuoteId} initial={estimateSchema.parse(e.data)} types={ESTIMATE_TYPES}
        cases={cases.map(c => ({ ...c, acceptedAt: c.acceptedAt ? new Date(c.acceptedAt).toISOString() : null }))} quotes={linkable} company={{ name: company.name, phone: company.phone, email: company.email, website: company.website }} />
    </div>
  );
}
