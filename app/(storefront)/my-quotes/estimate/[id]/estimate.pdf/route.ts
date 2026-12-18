import { getAuthSession } from "@/app/lib/auth/session.server";
import { estimateSchema } from "@/app/lib/takeoff/estimates";
import { renderEstimatePdf } from "@/app/lib/takeoff/estimate-pdf.server";
import { companyProfile } from "@/app/lib/takeoff/prices.server";
import { clientEstimate } from "../access.server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The budget estimate PDF for the signed-in client. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getAuthSession().getUser();
  if (!user?.email) return new Response("Please sign in.", { status: 401 });
  const got = await clientEstimate(id, user);
  if (!got) return new Response("Not found", { status: 404 });
  const { company } = await companyProfile();
  const pdf = await renderEstimatePdf(company, { ...estimateSchema.parse(got.e.data), reference: got.e.reference, sentAt: got.e.sentAt });
  return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="Budget estimate ${got.e.reference}.pdf"`, "Cache-Control": "private, no-store" } });
}
