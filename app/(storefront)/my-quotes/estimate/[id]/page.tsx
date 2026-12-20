import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { FileDown } from "lucide-react";
import { getAuthSession } from "@/app/lib/auth/session.server";
import { markEstimateViewed } from "@/app/lib/takeoff/estimate-store";
import { estimateSchema } from "@/app/lib/takeoff/estimates";
import { HelpCard } from "../../PortalParts";
import { clientEstimate } from "./access.server";
import { RequestQuote } from "./RequestQuote";
import { EstimateDocument } from "@/app/componets/takeoff/EstimateDocument";
import { companyProfile } from "@/app/lib/takeoff/prices.server";

export const metadata: Metadata = { title: "Your budget estimate", robots: { index: false } };
export const dynamic = "force-dynamic";


/** A budget estimate in the client area – its own layout (a range and a case study), so it's never mistaken for a quote. */
export default async function ClientEstimatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getAuthSession().getUser();
  if (!user?.email) redirect("/my-quotes");
  const got = await clientEstimate(id, user);
  if (!got) return notFound();
  const { e: row, db, preview } = got;
  if (!preview) await markEstimateViewed(db, id);
  const e = estimateSchema.parse(row.data);
  const { company } = await companyProfile();
  return (
    <main className="bg-[#f7f5ef] pb-16">
      {preview ? <p className="bg-amber-100 px-4 py-2 text-center text-sm text-amber-900">Preview – this is what {row.clientName} sees.</p> : null}
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 pt-6 sm:px-8">
        <Link href="/my-quotes" className="text-sm text-neutral-600 underline">← Your client area</Link>
        <a href={`/my-quotes/estimate/${id}/estimate.pdf`} target="_blank" className="inline-flex items-center gap-1.5 rounded-xl bg-[#071a33] px-4 py-2 text-sm font-semibold text-white"><FileDown className="h-4 w-4" />Download PDF</a>
      </div>
      <div className="mx-auto grid max-w-6xl gap-6 px-4 pt-8 sm:px-8 lg:grid-cols-[1fr_300px]">
        <div className="space-y-6">
          {row.linkedQuoteId ? <div className="rounded-2xl border-2 border-[#f5b400] bg-white p-5">
            <p className="font-semibold text-[#071a33]">Your full quote is ready</p>
            <p className="mt-1 text-sm text-neutral-600">We&apos;ve now priced your actual project. The full quote replaces this estimate.</p>
            <Link href={`/my-quotes/${row.linkedQuoteId}`} className="mt-3 inline-block rounded-xl bg-[#071a33] px-4 py-2 text-sm font-semibold text-white">Open your full quote</Link>
          </div> : null}
          <EstimateDocument e={e} reference={row.reference} issued={row.sentAt ? new Date(row.sentAt).toISOString() : null}
            company={{ name: company.name, phone: company.phone, email: company.email, website: company.website }} />
        </div>
        <aside className="space-y-4 self-start lg:sticky lg:top-6">
          {!row.linkedQuoteId ? <div className="rounded-2xl border border-[#071a33]/10 bg-white p-5">
            <p className="font-semibold text-[#071a33]">Ready for a fixed price?</p>
            <p className="mb-3 mt-1 text-sm text-neutral-600">We&apos;ll visit, measure and send you a full, itemised quote.</p>
            <RequestQuote id={id} done={!!row.requestedAt} />
          </div> : null}
          <HelpCard reference={row.reference} />
        </aside>
      </div>
    </main>
  );
}
