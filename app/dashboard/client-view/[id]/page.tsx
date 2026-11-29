import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Eye } from "lucide-react";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { prisma } from "@/app/lib/db";
import { getQuoteRow, prismaDb } from "@/app/lib/takeoff/store";
import { clientPortalView } from "@/app/(storefront)/my-quotes/[id]/portal-view";

export const metadata: Metadata = { title: "View as client", robots: { index: false } };
export const dynamic = "force-dynamic";

/** The office sees the client's portal exactly as the client does. Read only: buttons do nothing, nothing is marked as read. */
export default async function ClientViewPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  await requireCatalogueAdmin();
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);
  if (!z.string().uuid().safeParse(id).success) notFound();
  const q = await getQuoteRow(prismaDb(prisma), id);
  if (!q) notFound();
  const view = q.status === "DRAFT" ? null : await clientPortalView({ id, email: q.clientEmail, tab, adminPreview: true });
  return (
    <div className="bg-[#f6f4ef]">
      <div className="sticky top-0 z-[60] flex flex-wrap items-center gap-x-4 gap-y-1 bg-amber-400 px-4 py-2 text-sm font-semibold text-neutral-950 print:hidden">
        <span className="inline-flex items-center gap-2"><Eye className="h-4 w-4" />Viewing as {q.clientName || q.clientEmail} – exactly what the client sees. Read only.</span>
        <span className="ml-auto flex gap-3">
          {q.status === "ACCEPTED" && <Link href={`/dashboard/jobs/${id}`} className="underline">Back to the job</Link>}
          <Link href={`/dashboard/calculator?quote=${id}`} className="underline">Open the quote</Link>
          <a href={`/my-quotes/${id}/documents`} target="_blank" rel="noreferrer" className="underline">Their documents</a>
        </span>
      </div>
      {view ?? <p className="m-6 rounded-xl bg-white p-6 text-sm text-neutral-600">The client can't see anything yet – this quote hasn't been sent. Send it from the calculator and their page appears here.</p>}
    </div>
  );
}
