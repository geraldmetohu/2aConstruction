import { z } from "zod";
import { prisma } from "@/app/lib/db";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { prismaDb } from "@/app/lib/takeoff/store";
import { estimatesReady, getEstimate } from "@/app/lib/takeoff/estimate-store";
import { estimateSchema } from "@/app/lib/takeoff/estimates";
import { renderEstimatePdf } from "@/app/lib/takeoff/estimate-pdf.server";
import { companyProfile } from "@/app/lib/takeoff/prices.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The office's preview of the estimate PDF (last saved version). */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try { await requireCatalogueAdmin(); } catch { return new Response("Not allowed", { status: 403 }); }
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) return new Response("Not found", { status: 404 });
  const db = prismaDb(prisma);
  if (!(await estimatesReady(db))) return new Response("Not found", { status: 404 });
  const e = await getEstimate(db, id);
  if (!e) return new Response("Not found", { status: 404 });
  const { company } = await companyProfile();
  const pdf = await renderEstimatePdf(company, { ...estimateSchema.parse(e.data), reference: e.reference, sentAt: e.sentAt });
  return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="Budget estimate ${e.reference}.pdf"`, "Cache-Control": "private, no-store" } });
}
