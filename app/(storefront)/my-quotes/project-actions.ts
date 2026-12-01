"use server";
import { revalidatePath } from "next/cache";
import { getAuthSession } from "@/app/lib/auth/session.server";
import { z } from "zod";
import { db, jobsAvailable } from "@/app/lib/takeoff/jobs.server";
import { addEvent, answerAction, recordPayment, saveClientInfo, setSupply } from "@/app/lib/takeoff/jobs-store";
import { getQuote, StoreError } from "@/app/lib/takeoff/store";
import { addSnag, listSnags, portalReady, setSnagStatus } from "@/app/lib/takeoff/portal-store";
import { notifyOffice } from "@/app/lib/takeoff/notify.server";
import { getJob, listActions } from "@/app/lib/takeoff/jobs-store";
import { reviewsReady, saveReview } from "@/app/lib/reviews/reviews";
import { proRoleLabel, removeProfessional, saveProfessional } from "@/app/lib/takeoff/professionals";
import { addDocuments, CLIENT_DOC_CATEGORIES, docCategoryLabel, type DocCategory } from "@/app/lib/takeoff/job-documents";

const fail = (e: unknown) => ({ ok: false as const, message: e instanceof StoreError ? e.message : e instanceof z.ZodError ? e.issues.map(i => i.message).join("; ") : "Something went wrong. Please try again or call us." });

/** Only the client the quote was sent to, and only once it is live. */
async function asClient(quoteId: string, acceptedOnly = true) {
  const user = await getAuthSession().getUser();
  if (!user?.email) throw new StoreError("Please log in again.");
  if (!(await jobsAvailable())) throw new StoreError("This is not available yet.");
  const q = await getQuote(db(), z.string().uuid().parse(quoteId));
  if (!q || q.quote.clientEmail !== user.email.trim().toLowerCase()) throw new StoreError("Project not found.");
  if (acceptedOnly ? q.quote.status !== "ACCEPTED" : q.quote.status === "DRAFT") throw new StoreError("This is available once the quote is accepted.");
  return user.email.trim().toLowerCase();
}
const done = (quoteId: string) => { revalidatePath(`/my-quotes/${quoteId}`); revalidatePath(`/dashboard/jobs/${quoteId}`); revalidatePath("/dashboard"); return { ok: true as const }; };

export async function clientMessage(quoteId: string, text: string, note: boolean) {
  try {
    const email = await asClient(quoteId, false);
    const t = z.string().trim().min(1, "Write something").max(4000).parse(text);
    await addEvent(db(), quoteId, note ? "CLIENT_NOTE" : "CLIENT_MESSAGE", t, "CLIENT", email, true);
    await notifyOffice(db(), quoteId, { kind: "MESSAGE", text: t, note });
    return done(quoteId);
  } catch (e) { return fail(e); }
}

export async function clientAnswer(quoteId: string, actionId: string, response: string) {
  try {
    const email = await asClient(quoteId);
    const id = z.string().uuid().parse(actionId), r = z.string().trim().min(1, "Write your answer").max(2000).parse(response);
    await answerAction(db(), quoteId, id, r, email);
    const a = (await listActions(db(), quoteId)).find(x => x.id === id);
    if (a) await notifyOffice(db(), quoteId, { kind: "ANSWER", title: a.title, response: r, variation: a.kind === "VARIATION" });
    return done(quoteId);
  } catch (e) { return fail(e); }
}

export async function clientSupply(quoteId: string, raw: unknown) {
  try {
    const email = await asClient(quoteId);
    const p = z.object({ itemKey: z.string().min(1).max(300), label: z.string().max(300), status: z.enum(["TO_ORDER", "ORDERED", "DELIVERED"]), note: z.string().trim().max(300) }).parse(raw);
    await setSupply(db(), quoteId, p.itemKey, p.status, p.note, email, "CLIENT", p.label);
    if (p.status !== "TO_ORDER") await notifyOffice(db(), quoteId, { kind: "SUPPLY", label: p.label || p.itemKey, status: p.status });
    return done(quoteId);
  } catch (e) { return fail(e); }
}

export async function clientReportPayment(quoteId: string, raw: unknown) {
  try {
    const email = await asClient(quoteId);
    const p = z.object({ scheduleNo: z.number().int().min(1).max(20).nullable(), amount: z.number().positive().max(10_000_000), paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), reference: z.string().trim().max(80) }).parse(raw);
    await recordPayment(db(), quoteId, { ...p, method: "BANK_TRANSFER", note: "" }, email, "CLIENT");
    await notifyOffice(db(), quoteId, { kind: "PAYMENT_REPORTED", amount: p.amount, paidOn: p.paidOn, reference: p.reference });
    return done(quoteId);
  } catch (e) { return fail(e); }
}

export async function clientSaveInfo(quoteId: string, raw: unknown) {
  try {
    const email = await asClient(quoteId, false);
    const p = z.object({ contacts: z.array(z.object({ name: z.string().trim().max(80), role: z.string().trim().max(60), phone: z.string().trim().max(40), email: z.string().trim().max(120) })).max(10), accessNotes: z.string().trim().max(2000) }).parse(raw);
    await saveClientInfo(db(), quoteId, p, email, "CLIENT");
    return done(quoteId);
  } catch (e) { return fail(e); }
}

const snagSchema = z.object({ title: z.string().trim().min(3, "Describe the snag").max(200), detail: z.string().trim().max(2000), location: z.string().trim().max(120), photoUrl: z.string().trim().max(500).refine(u => !u || /^https:\/\//.test(u), "Upload the photo again") });

/** Clients add snags once the work has started (or any time after acceptance). */
export async function clientAddSnag(quoteId: string, raw: unknown) {
  try {
    const email = await asClient(quoteId);
    if (!(await portalReady(db()))) throw new StoreError("The snagging list is not available yet.");
    const s = snagSchema.parse(raw);
    await addSnag(db(), quoteId, s, email, "CLIENT");
    await notifyOffice(db(), quoteId, { kind: "SNAG", title: s.title, location: s.location });
    return done(quoteId);
  } catch (e) { return fail(e); }
}

export async function clientSetSnag(quoteId: string, snagId: string, isDone: boolean) {
  try {
    const email = await asClient(quoteId);
    const id = z.string().uuid().parse(snagId), was = (await listSnags(db(), quoteId)).find(s => s.id === id);
    const s = await setSnagStatus(db(), quoteId, id, isDone ? "DONE" : "OPEN", email, "CLIENT");
    if (!isDone && was?.status === "DONE") await notifyOffice(db(), quoteId, { kind: "SNAG_REOPENED", title: s.title });
    return done(quoteId);
  } catch (e) { return fail(e); }
}

/** After handover: the client's review (shown on the website only once we approve it, and only if they allow it). */
export async function clientSaveReview(quoteId: string, raw: unknown) {
  try {
    await asClient(quoteId);
    if (!(await reviewsReady(db()))) throw new StoreError("Reviews are not available yet.");
    if ((await getJob(db(), quoteId)).status !== "COMPLETED") throw new StoreError("You can leave a review once the project is finished.");
    const p = z.object({
      rating: z.number().int().min(1, "Choose a star rating").max(5), title: z.string().trim().max(120), body: z.string().trim().min(10, "Write a few words about the work").max(3000),
      displayName: z.string().trim().min(2, "How should we show your name?").max(80), area: z.string().trim().max(60), allowPublish: z.boolean(),
    }).parse(raw);
    await saveReview(db(), quoteId, p);
    await notifyOffice(db(), quoteId, { kind: "REVIEW", rating: p.rating, body: p.body });
    revalidatePath("/dashboard/reviews");
    return done(quoteId);
  } catch (e) { return fail(e); }
}

/** The client's architect, structural engineer, building control … – saved on the job and in our Contacts. */
export async function clientSaveProfessional(quoteId: string, raw: unknown) {
  try {
    const email = await asClient(quoteId);
    const isNew = !(raw && typeof raw === "object" && "id" in raw && (raw as { id?: unknown }).id);
    await saveProfessional(db(), quoteId, raw, "CLIENT");
    const p = raw as { role?: string; name?: string; company?: string };
    const who = [p.name, p.company].filter(Boolean).join(", ");
    await addEvent(db(), quoteId, "CONTACTS", `${isNew ? "Client added" : "Client updated"} their ${proRoleLabel(String(p.role)).toLowerCase()}: ${who}.`, "CLIENT", email, false);
    if (isNew) await notifyOffice(db(), quoteId, { kind: "PROFESSIONAL", role: proRoleLabel(String(p.role)), name: who });
    return done(quoteId);
  } catch (e) { return fail(e); }
}

export async function clientRemoveProfessional(quoteId: string, id: string) {
  try {
    const email = await asClient(quoteId);
    await removeProfessional(db(), quoteId, z.string().uuid().parse(id));
    await addEvent(db(), quoteId, "CONTACTS", "Client removed a contact from the project.", "CLIENT", email, false);
    return done(quoteId);
  } catch (e) { return fail(e); }
}

/**
 * The client uploads plans, drawings or other files – before or after accepting (not on a draft).
 * They always see their own uploads; the office is told and files, pins or deletes them.
 */
export async function clientAddDocuments(quoteId: string, raw: unknown) {
  try {
    const email = await asClient(quoteId, false);
    const cats = CLIENT_DOC_CATEGORIES.map(([k]) => k) as [DocCategory, ...DocCategory[]];
    const p = z.object({
      category: z.enum(cats),
      files: z.array(z.object({ url: z.string().url().max(1000).refine(u => u.startsWith("https://"), "Upload the file first"), fileName: z.string().max(300), mimeType: z.string().max(120), sizeBytes: z.number().int().min(0) })).min(1).max(20),
    }).parse(raw);
    await addDocuments(db(), quoteId, p.files.map(f => ({ ...f, category: p.category })), email, "CLIENT");
    await notifyOffice(db(), quoteId, { kind: "DOCUMENTS", category: docCategoryLabel(p.category), titles: p.files.map(f => f.fileName) });
    return done(quoteId);
  } catch (e) { return fail(e); }
}
