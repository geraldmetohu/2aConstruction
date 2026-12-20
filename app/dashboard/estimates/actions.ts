"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/app/lib/db";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { getAuthSession } from "@/app/lib/auth/session.server";
import { prismaDb, StoreError } from "@/app/lib/takeoff/store";
import { stageLabel } from "@/app/lib/takeoff/documents";
import { caseDetails, createEstimate, estimatesReady, getEstimate, linkEstimateQuote, markEstimateSent, updateEstimate, withdrawEstimate } from "@/app/lib/takeoff/estimate-store";
import { defaultSections, estimateSchema, typeLabel } from "@/app/lib/takeoff/estimates";
import { defaultAssumptions, defaultExclusions, defaultIntro } from "@/app/lib/takeoff/estimate-wording";
import { renderEstimatePdf } from "@/app/lib/takeoff/estimate-pdf.server";
import { companyProfile } from "@/app/lib/takeoff/prices.server";
import { brandEmail, mailConfigured, sendMail, siteUrl } from "@/app/lib/takeoff/mail.server";

type Result = { ok: true; message?: string; id?: string } | { ok: false; error: string };
const db = () => prismaDb(prisma);
const uuid = z.string().uuid();
const fail = (e: unknown): Result => ({ ok: false, error: e instanceof z.ZodError ? e.issues[0]?.message ?? "Check the details." : e instanceof StoreError ? e.message : (console.error("[estimates]", e), "Something went wrong – nothing was sent.") });

async function actor() { await requireCatalogueAdmin(); const u = await getAuthSession().getUser(); return u?.email ?? "office"; }
async function ready() { if (!(await estimatesReady(db()))) throw new StoreError("Run the database update first (npx prisma migrate deploy)."); }

/** A new estimate: client details and the kind of work; the explanations are filled in for that kind of work. */
export async function createEstimateAction(raw: unknown): Promise<Result> {
  try {
    const who = await actor(); await ready();
    const base = estimateSchema.parse(raw);
    const first = base.clientName.trim().split(/\s+/)[0] ?? "";
    const row = await createEstimate(db(), { ...base,
      sections: base.sections.length ? base.sections : defaultSections(base.projectType, base.conservation),
      intro: base.intro || defaultIntro(base.projectType, first),
      assumptions: base.assumptions || defaultAssumptions(base.projectType),
      exclusions: base.exclusions || defaultExclusions(base.projectType) }, who);
    revalidatePath("/dashboard/estimates");
    return { ok: true, id: row.id };
  } catch (e) { return fail(e); }
}

export async function saveEstimateAction(id: string, raw: unknown): Promise<Result> {
  try { await actor(); uuid.parse(id); await ready(); await updateEstimate(db(), id, raw); revalidatePath(`/dashboard/estimates/${id}`); revalidatePath("/dashboard/estimates"); return { ok: true, message: "Saved." }; }
  catch (e) { return fail(e); }
}

/** A previous job's figures, scope and photos, to copy into the estimate (nothing is saved until Save). */
export async function loadCaseAction(quoteId: string) {
  try { await actor(); uuid.parse(quoteId); return { ok: true as const, data: await caseDetails(db(), quoteId, stageLabel) }; }
  catch (e) { const r = fail(e); return r.ok ? { ok: false as const, error: "Failed" } : r; }
}

export async function defaultSectionsAction(type: string, conservation = false) { await actor(); return defaultSections(type, conservation); }

/** Sends the estimate – only when the office presses Send: emails the PDF with a link to the client area. */
export async function sendEstimateAction(id: string, raw: unknown): Promise<Result> {
  try {
    await actor(); uuid.parse(id); await ready();
    const e = await updateEstimate(db(), id, raw);
    if (!e.clientEmail) return { ok: false, error: "Add the client's email first." };
    if (!e.lines.length) return { ok: false, error: "Add the cost lines first (copy them from a case study)." };
    if (!mailConfigured()) return { ok: false, error: "Email isn't set up, so nothing was sent." };
    const row = await getEstimate(db(), id);
    if (!row) return { ok: false, error: "Estimate not found." };
    const { company } = await companyProfile();
    const pdf = await renderEstimatePdf(company, { ...e, reference: row.reference, sentAt: new Date() });
    const url = `${siteUrl() || "https://2aconstruction.co.uk"}/my-quotes/estimate/${id}`;
    const first = e.clientName.trim().split(/\s+/)[0] || "there";
    const mail = brandEmail({
      heading: `Your ${typeLabel(e.projectType).toLowerCase()} budget estimate`,
      paragraphs: [`Hi ${first},`, "Thanks for talking to us about your project. As there are no drawings yet, we've put together a budget estimate based on a similar project we've built – what each stage cost, what happened on site, and the approvals (Building Control, party wall and planning) explained.",
        "It's attached as a PDF, and you can see it any time in your client area. When you have drawings, we'll send you a fixed quote."],
      button: { label: "View your estimate", url },
      footnote: `Reference ${row.reference}. This is a budget estimate, not a fixed quote.`,
    });
    const sent = await sendMail({ to: e.clientEmail, from: "quotes", subject: `Budget estimate ${row.reference} – ${typeLabel(e.projectType)}`, text: mail.text, html: mail.html,
      attachments: [{ filename: `Budget estimate ${row.reference}.pdf`, content: pdf, contentType: "application/pdf" }] });
    if (!sent.sent) return { ok: false, error: `Not sent: ${sent.reason}` };
    await markEstimateSent(db(), id);
    revalidatePath(`/dashboard/estimates/${id}`); revalidatePath("/dashboard/estimates");
    return { ok: true, message: `Sent to ${e.clientEmail}.` };
  } catch (e) { return fail(e); }
}

/** The full quote that follows the estimate (or none). The client then sees which one we're going with. */
export async function linkQuoteAction(id: string, quoteId: string | null): Promise<Result> {
  try { await actor(); uuid.parse(id); if (quoteId) uuid.parse(quoteId); await linkEstimateQuote(db(), id, quoteId); revalidatePath(`/dashboard/estimates/${id}`); return { ok: true, message: quoteId ? "Linked to the full quote." : "Unlinked." }; }
  catch (e) { return fail(e); }
}

/** Withdraw: the client no longer sees it. Kept on record, never deleted. */
export async function withdrawEstimateAction(id: string): Promise<Result> {
  try { await actor(); uuid.parse(id); await withdrawEstimate(db(), id); revalidatePath(`/dashboard/estimates/${id}`); revalidatePath("/dashboard/estimates"); return { ok: true, message: "Withdrawn – kept on record." }; }
  catch (e) { return fail(e); }
}
