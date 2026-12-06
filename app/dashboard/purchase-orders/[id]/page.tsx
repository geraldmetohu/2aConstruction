import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { db } from "@/app/lib/takeoff/jobs.server";
import { getPurchaseOrder } from "@/app/lib/takeoff/site-store";
import { getQuoteRow } from "@/app/lib/takeoff/store";
import { companyProfile } from "@/app/lib/takeoff/prices.server";
import { poHtml } from "@/app/lib/takeoff/purchase-orders";
import { PrintButton } from "./PrintButton";

export const metadata: Metadata = { title: "Purchase order" };
export const dynamic = "force-dynamic";

/** Printable purchase order (the same content the supplier gets by email). */
export default async function PurchaseOrderPage({ params }: { params: Promise<{ id: string }> }) {
  await requireCatalogueAdmin();
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const po = await getPurchaseOrder(db(), id);
  if (!po) notFound();
  const [{ company }, quote] = await Promise.all([companyProfile(), getQuoteRow(db(), po.quoteId)]);
  const html = poHtml({ number: po.number, supplier: po.supplier, deliverTo: po.deliverTo, neededBy: po.neededBy, note: po.note, lines: po.lines, jobReference: quote?.reference ?? "" }, company);
  return (
    <main className="mx-auto max-w-3xl bg-white p-8">
      <div className="mb-6 flex items-center justify-between print:hidden">
        <p className="text-sm text-neutral-500">Status: <b>{po.status.toLowerCase()}</b>{po.supplierEmail ? ` · ${po.supplierEmail}` : ""}</p>
        <PrintButton />
      </div>
      {company.logoUrl && /^(https:\/\/|\/)[^\s"'<>]+$/.test(company.logoUrl) && <img src={company.logoUrl} alt="" className="mb-4 h-12 w-auto" />}
      <div dangerouslySetInnerHTML={{ __html: html }} />
    </main>
  );
}
