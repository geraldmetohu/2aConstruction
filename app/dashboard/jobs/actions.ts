"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { variationDetail } from "@/app/lib/takeoff/variations";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { db, jobsAvailable, loadJob, sendInvoice } from "@/app/lib/takeoff/jobs.server";
import { addSnag, issueInvoice, listSnags, portalReady, setManager, setSnagStatus } from "@/app/lib/takeoff/portal-store";
import { addDaysIso, invoiceAmounts, invoiceNumber, londonDay } from "@/app/lib/takeoff/jobs";
import { dueDaysFor } from "@/app/lib/takeoff/documents";
import {
  addAction, addEvent, addExpense, addPhotos, assignWorker, listAssignments, checkIn, rateWorker, recordPayment, reviewPayment, saveClientInfo, saveWorker,
  setActionStatus, setOrder, setStage, setSupply, setWorkerToken, updateJob, updatePhoto, voidExpense, getWorker, getJob, listStages, setTaskTick,
} from "@/app/lib/takeoff/jobs-store";
import { StoreError } from "@/app/lib/takeoff/store";
import { notifyClient } from "@/app/lib/takeoff/notify.server";
import { hashCrewToken, newCrewToken } from "@/app/lib/takeoff/crew-token.server";
import { sendMail, siteUrl } from "@/app/lib/takeoff/mail.server";
import { addDocuments, updateDocument, reorderDocuments } from "@/app/lib/takeoff/job-documents";
import { addExtra, removeExtra } from "@/app/lib/takeoff/extras-store";
import { addExtraMaterial, materialsReady, removeExtraMaterial, setMaterials, updateExtraMaterial } from "@/app/lib/takeoff/materials";
import { removeProfessional, saveProfessional } from "@/app/lib/takeoff/professionals";
import { docLabel, setDefaultSharedDocs, setDocsShared } from "@/app/lib/takeoff/doc-share";
import { calculateTakeoff } from "@/app/lib/takeoff/engine";
import { takeoffInputSchema } from "@/app/lib/takeoff/schema";
import { resolveTakeoffPrices } from "@/app/lib/takeoff/prices.server";
import { smallJobById } from "@/app/lib/takeoff/small-jobs";
import { roleForTrade, upsertContact } from "@/app/lib/contacts/auto-contact";
import { BRAND } from "@/app/lib/brand";
import { emailTeamMessage, notifyBooked, notifyRemoved } from "@/app/lib/takeoff/trader-mail.server";
import { postOfficeMessage } from "@/app/lib/takeoff/team-messages";

type Result<T = object> = ({ ok: true } & T) | { ok: false; message: string };
const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");
const money = z.number().finite().positive().max(10_000_000);
const fail = (e: unknown): { ok: false; message: string } => ({ ok: false, message: e instanceof StoreError ? e.message : e instanceof z.ZodError ? e.issues.map(i => i.message).join("; ") : e instanceof Error && /permission/.test(e.message) ? e.message : "Something went wrong. Please try again." });

async function run<T extends object>(quoteId: string | null, fn: (actor: string) => Promise<T | void>): Promise<Result<T>> {
  try {
    const actor = await requireCatalogueAdmin();
    if (!(await jobsAvailable())) throw new StoreError("Jobs need the new database tables (migration 20261102120000_add_takeoff_jobs).");
    const r = await fn(actor);
    if (quoteId) { revalidatePath(`/dashboard/jobs/${quoteId}`); revalidatePath(`/my-quotes/${quoteId}`); }
    revalidatePath("/dashboard/jobs"); revalidatePath("/dashboard"); revalidatePath("/dashboard/team");
    return { ok: true, ...(r ?? {}) } as Result<T>;
  } catch (e) { return fail(e); }
}

export async function updateJobAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    const p = z.object({ status: z.enum(["PLANNED", "IN_PROGRESS", "ON_HOLD", "COMPLETED"]).optional(), startDate: day.nullable().optional() }).parse(raw);
    const id = uuid.parse(quoteId), before = await getJob(db(), id);
    await updateJob(db(), id, p, actor);
    if (p.startDate && p.startDate !== before.startDate) await notifyClient(db(), id, { kind: "START_DATE", date: p.startDate, changed: !!before.startDate });
    // The first confirmed start date raises (and emails) the deposit invoice straight away.
    if (p.startDate && !before.startDate) await loadJob(id).catch(e => console.error("[jobs] deposit invoice", e));
    if (p.status && p.status !== before.status) {
      if (p.status === "IN_PROGRESS" && before.status === "PLANNED") await notifyClient(db(), id, { kind: "STARTED" });
      if (p.status === "ON_HOLD") await notifyClient(db(), id, { kind: "ON_HOLD" });
      if (p.status === "COMPLETED") { const job = await loadJob(id).catch(() => null); await notifyClient(db(), id, { kind: "COMPLETED", guaranteeYears: job?.docs.guarantee.years }); }
    }
  });
}

export async function setStageAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    const p = z.object({ stage: z.string().min(1).max(200), label: z.string().max(200), status: z.enum(["NOT_STARTED", "IN_PROGRESS", "DONE"]), percent: z.number().int().min(0).max(100), note: z.string().trim().max(500) }).parse(raw);
    const id = uuid.parse(quoteId);
    const was = (await listStages(db(), id)).find(s => s.stage === p.stage)?.status;
    await setStage(db(), id, p.stage, p, actor, p.label);
    if (p.status === "DONE" && was !== "DONE") await notifyClient(db(), id, { kind: "STAGE_DONE", label: p.label || p.stage, note: p.note });
  });
}

export async function addPhotosAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    const files = z.array(z.object({ url: z.string().url().max(1000), caption: z.string().max(200).optional(), stage: z.string().max(200).optional() })).min(1).max(40).parse(raw);
    await addPhotos(db(), uuid.parse(quoteId), files, actor);
  });
}

export async function updatePhotoAction(quoteId: string, id: string, raw: unknown) {
  return run(quoteId, async actor => {
    const p = z.object({ caption: z.string().trim().max(200).optional(), stage: z.string().max(200).optional(), visibleToClient: z.boolean().optional(), favourite: z.boolean().optional(), hidden: z.boolean().optional() }).parse(raw);
    const r = await updatePhoto(db(), uuid.parse(id), p, actor);
    // Sharing photos: one email per job per day at most (photos are usually shared a few at a time).
    if (p.visibleToClient === true) {
      const [c] = await db().query<{ n: number }>(`SELECT count(*)::int AS "n" FROM "TakeoffJobEvent" WHERE "quoteId" = $1::uuid AND "kind" = 'PHOTO' AND "createdAt" >= date_trunc('day', now() AT TIME ZONE 'Europe/London') AT TIME ZONE 'Europe/London'`, [r.quoteId]);
      if (c?.n === 1) await notifyClient(db(), r.quoteId, { kind: "PHOTOS", count: 1 });
    }
  });
}

export async function postMessageAction(quoteId: string, text: string, internal: boolean) {
  return run(quoteId, async actor => {
    const t = z.string().trim().min(1, "Write a message").max(4000).parse(text);
    await addEvent(db(), uuid.parse(quoteId), internal ? "NOTE" : "MESSAGE", t, "ADMIN", actor, !internal);
    if (!internal) await notifyClient(db(), uuid.parse(quoteId), { kind: "MESSAGE", text: t });
  });
}

export async function addClientActionAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    const p = z.object({ kind: z.enum(["QUESTION", "DECISION", "ORDER", "DOCUMENT", "ACCESS", "VARIATION", "OTHER"]), title: z.string().trim().min(3).max(200), detail: z.string().trim().max(2000), dueDate: day.nullable(),
      price: z.number().finite().min(0).max(1_000_000).optional(), vatPercent: z.number().finite().min(0).max(100).optional() }).parse(raw);
    if (p.kind === "VARIATION") {
      if (p.price === undefined) throw new StoreError("A variation needs a price.");
      const detail = variationDetail(p.price, p.vatPercent ?? 20, p.detail);
      await addAction(db(), uuid.parse(quoteId), { kind: p.kind, title: p.title, detail, dueDate: p.dueDate }, actor);
      await notifyClient(db(), uuid.parse(quoteId), { kind: "REQUEST", title: p.title, detail, dueDate: p.dueDate, variation: true });
      return;
    }
    await addAction(db(), uuid.parse(quoteId), { kind: p.kind, title: p.title, detail: p.detail, dueDate: p.dueDate }, actor);
    await notifyClient(db(), uuid.parse(quoteId), { kind: "REQUEST", title: p.title, detail: p.detail, dueDate: p.dueDate, variation: false });
  });
}

export async function setClientActionStatusAction(quoteId: string, id: string, status: "OPEN" | "DONE" | "CANCELLED") {
  return run(quoteId, async actor => { await setActionStatus(db(), uuid.parse(quoteId), uuid.parse(id), z.enum(["OPEN", "DONE", "CANCELLED"]).parse(status), actor); });
}

export async function setSupplyAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    const p = z.object({ itemKey: z.string().min(1).max(300), label: z.string().max(300), status: z.enum(["TO_ORDER", "ORDERED", "DELIVERED"]), note: z.string().trim().max(500) }).parse(raw);
    await setSupply(db(), uuid.parse(quoteId), p.itemKey, p.status, p.note, actor, "ADMIN", p.label);
  });
}

export async function setOrderAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    const p = z.object({ stage: z.string().min(1).max(200), status: z.enum(["ORDERED", "DELIVERED"]), supplier: z.string().trim().max(120), note: z.string().trim().max(500) }).parse(raw);
    await setOrder(db(), uuid.parse(quoteId), p.stage, p, actor);
  });
}

export async function recordPaymentAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    const p = z.object({ scheduleNo: z.number().int().min(1).max(20).nullable(), amount: money, method: z.enum(["BANK_TRANSFER", "CARD", "CASH", "CHEQUE"]), reference: z.string().trim().max(80), paidOn: day, note: z.string().trim().max(500) }).parse(raw);
    await recordPayment(db(), uuid.parse(quoteId), p, actor, "ADMIN");
    await notifyClient(db(), uuid.parse(quoteId), { kind: "PAYMENT_CONFIRMED", amount: p.amount, paidOn: p.paidOn });
  });
}

export async function reviewPaymentAction(quoteId: string, id: string, status: "CONFIRMED" | "REJECTED") {
  return run(quoteId, async actor => {
    const st = z.enum(["CONFIRMED", "REJECTED"]).parse(status);
    const p = await reviewPayment(db(), uuid.parse(id), st, actor);
    await notifyClient(db(), p.quoteId, { kind: st === "CONFIRMED" ? "PAYMENT_CONFIRMED" : "PAYMENT_NOT_FOUND", amount: p.amount, paidOn: p.paidOn });
  });
}

export async function addExpenseAction(raw: unknown) {
  const p = z.object({ quoteId: uuid.nullable(), workerId: uuid.nullable(), category: z.enum(["MATERIALS", "PLANT", "SKIPS", "LABOUR", "SUBCONTRACTOR", "FEES", "OVERHEAD", "OTHER"]), description: z.string().trim().max(300), supplier: z.string().trim().max(120), amount: money, spentOn: day }).safeParse(raw);
  if (!p.success) return fail(p.error);
  return run(p.data.quoteId, async actor => { await addExpense(db(), p.data, actor); });
}

export async function voidExpenseAction(quoteId: string | null, id: string) {
  return run(quoteId, async () => { await voidExpense(db(), uuid.parse(id)); });
}

export async function assignWorkerAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    const p = z.object({ workerId: uuid, trade: z.string().trim().max(80), payBasis: z.enum(["DAY", "JOB"]), dayRate: money.nullable(), agreedPrice: money.nullable(), active: z.boolean() }).parse(raw);
    const id = uuid.parse(quoteId);
    const was = (await listAssignments(db(), { workerId: p.workerId, activeOnly: true })).some(a => a.quoteId === id);
    await assignWorker(db(), id, p.workerId, p, actor);
    // Taken off the job: tell them, so nobody turns up who isn't expected.
    if (!p.active && was) {
      const r = await notifyRemoved(id, p.workerId).catch(e => { console.error("[removed email]", e); return { sent: false, reason: "Email failed." }; });
      return { emailed: r.sent, emailNote: r.sent ? undefined : r.reason };
    }
    // Newly booked: tell them (site, their stages and dates, where to look). Never blocks the booking.
    if (p.active && !was) {
      const r = await notifyBooked(id, p.workerId).catch(e => { console.error("[booked email]", e); return { sent: false, reason: "Email failed." }; });
      return { emailed: r.sent, emailNote: r.sent ? undefined : r.reason };
    }
  });
}

export async function adminCheckInAction(quoteId: string, raw: unknown) {
  return run(quoteId, async () => {
    const p = z.object({ workerId: uuid, kind: z.enum(["IN", "OUT"]), at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/), note: z.string().trim().max(200) }).parse(raw);
    // The time is entered in London time; store it with the right offset.
    const local = new Date(`${p.at}:00Z`);
    const offset = new Date(local.toLocaleString("en-US", { timeZone: "Europe/London" })).getTime() - new Date(local.toLocaleString("en-US", { timeZone: "UTC" })).getTime();
    await checkIn(db(), p.workerId, uuid.parse(quoteId), p.kind, {}, "ADMIN", p.note || "Entered by office", new Date(local.getTime() - offset).toISOString());
  });
}

export async function rateWorkerAction(workerId: string, score: number, note: string, quoteId: string | null) {
  return run(quoteId, async actor => { await rateWorker(db(), uuid.parse(workerId), score, z.string().trim().max(300).parse(note), quoteId ? uuid.parse(quoteId) : null, actor); });
}

export async function saveClientInfoAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    const p = z.object({ contacts: z.array(z.object({ name: z.string().trim().max(80), role: z.string().trim().max(60), phone: z.string().trim().max(40), email: z.string().trim().max(120) })).max(10), accessNotes: z.string().trim().max(2000) }).parse(raw);
    await saveClientInfo(db(), uuid.parse(quoteId), p, actor, "ADMIN");
  });
}

// ---------------------------------------------------------------- Team

const workerSchema = z.object({
  id: uuid.optional(), name: z.string().trim().min(2, "Enter the name").max(100), kind: z.enum(["EMPLOYEE", "SUBCONTRACTOR"]), trade: z.string().trim().max(80),
  phone: z.string().trim().max(40), email: z.union([z.literal(""), z.string().trim().email("Check the email")]), payBasis: z.enum(["DAY", "JOB"]), dayRate: money.nullable(), notes: z.string().trim().max(1000), active: z.boolean(),
});
export async function saveWorkerAction(raw: unknown) {
  return run<{ id: string }>(null, async () => {
    const w = workerSchema.parse(raw), r = await saveWorker(db(), w);
    await upsertContact(db(), { name: w.name, email: w.email, phone: w.phone, role: roleForTrade(w.trade), note: `${w.kind === "EMPLOYEE" ? "Worker" : "Subcontractor"}${w.trade ? ` – ${w.trade.toLowerCase().replace(/_/g, " ")}` : ""} on the team` });
    return r;
  });
}

/** New personal check-in link (the old one stops working). Emails it when email is set up and asked for. */
export async function checkInLinkAction(workerId: string, email: boolean) {
  return run<{ url: string; emailed: boolean; emailNote?: string }>(null, async () => {
    const id = uuid.parse(workerId);
    const w = await getWorker(db(), id);
    if (!w) throw new StoreError("Worker not found.");
    const token = newCrewToken();
    await setWorkerToken(db(), id, hashCrewToken(token));
    const url = `${siteUrl()}/crew/${token}`;
    let emailed = false, emailNote: string | undefined;
    if (email) {
      if (!w.email) emailNote = "No email address saved for this person.";
      else {
        const r = await sendMail({ to: w.email, subject: `Your ${BRAND} check-in link`, text: `Hi ${w.name},\n\nUse this link every day to check in when you arrive on site and check out when you leave:\n${url}\n\nKeep it to yourself – it is personal to you.\n\nThanks` });
        emailed = r.sent; if (!r.sent) emailNote = r.reason;
      }
    }
    return { url, emailed, emailNote };
  });
}

// ---------------------------------------------------------------- Documents

const docCategory = z.enum(["PLANS", "STRUCTURAL", "PLANNING", "BUILDING_CONTROL", "CONTRACT", "HEALTH_SAFETY", "CERTIFICATE", "WARRANTY", "INVOICE", "SURVEY", "PARTY_WALL", "OTHER"]);

export async function addDocumentsAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    const p = z.object({
      category: docCategory, visibleToClient: z.boolean(),
      files: z.array(z.object({ url: z.string().url().max(1000), fileName: z.string().max(300), mimeType: z.string().max(120), sizeBytes: z.number().int().min(0) })).min(1).max(20),
    }).parse(raw);
    await addDocuments(db(), uuid.parse(quoteId), p.files.map(f => ({ ...f, category: p.category, visibleToClient: p.visibleToClient })), actor);
    if (p.visibleToClient) await notifyClient(db(), uuid.parse(quoteId), { kind: "DOCUMENTS", titles: p.files.map(f => f.fileName.replace(/\.[a-z0-9]{1,5}$/i, "")) });
  });
}

export async function updateDocumentAction(quoteId: string, id: string, raw: unknown) {
  return run(quoteId, async actor => {
    const p = z.object({ title: z.string().trim().min(1).max(200).optional(), category: docCategory.optional(), note: z.string().trim().max(1000).optional(), visibleToClient: z.boolean().optional(), hidden: z.boolean().optional(), pinned: z.boolean().optional() }).parse(raw);
    await updateDocument(db(), uuid.parse(quoteId), uuid.parse(id), p, actor);
  });
}

/** The office's order for documents (the ids in the order to show them). */
export async function reorderDocumentsAction(quoteId: string, ids: unknown) {
  return run(quoteId, async () => {
    await reorderDocuments(db(), uuid.parse(quoteId), z.array(uuid).min(1).max(500).parse(ids));
  });
}

// ---------------------------------------------------------------- Client portal: project manager, invoices, snags

async function portal() { if (!(await portalReady(db()))) throw new StoreError("Run the client-portal migration first (20261112120000_client_portal)."); }

export async function setManagerAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    await portal();
    const p = z.object({ name: z.string().trim().max(80), phone: z.string().trim().max(40), email: z.string().trim().max(120).refine(e => !e || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e), "Enter a valid email") }).parse(raw);
    const id = uuid.parse(quoteId), before = (await loadJob(id))?.portal;
    await setManager(db(), id, p, actor);
    if (p.name && (p.name !== before?.managerName || p.phone !== before?.managerPhone)) await notifyClient(db(), id, { kind: "MANAGER", ...p });
  });
}

/** Raise a stage invoice now (normally they are raised automatically when the stage is done). */
export async function issueInvoiceAction(quoteId: string, scheduleNo: number) {
  return run(quoteId, async actor => {
    await portal();
    const id = uuid.parse(quoteId);
    const job = await loadJob(id);
    if (!job || job.quote.status !== "ACCEPTED") throw new StoreError("Invoices are raised once the quote is accepted.");
    const row = job.schedule.find(r => r.n === scheduleNo);
    if (!row) throw new StoreError("Payment not found.");
    if (job.invoices.some(i => i.scheduleNo === scheduleNo)) throw new StoreError("That invoice has already been issued.");
    const today = londonDay(new Date());
    const inv = await issueInvoice(db(), id, { scheduleNo, number: invoiceNumber(job.quote.reference, scheduleNo), label: row.label, description: row.when, issuedOn: today, dueOn: addDaysIso(today, dueDaysFor(row.kind)),
      ...invoiceAmounts(row, { net: job.docs.price.net, gross: job.docs.price.gross }) }, actor, "ADMIN");
    if (inv) await sendInvoice(id, job.quote, job.docs, job.schedule, [...job.invoices, inv], inv, job.money.received);
  });
}

/** Email an invoice again (client with the PDF, office copy) – e.g. one raised before email was set up. */
export async function resendInvoiceAction(quoteId: string, number: string) {
  return run(quoteId, async () => {
    await portal();
    const id = uuid.parse(quoteId);
    const job = await loadJob(id);
    const inv = job?.invoices.find(i => i.number === number);
    if (!job || !inv) throw new StoreError("Invoice not found.");
    const r = await sendInvoice(id, job.quote, job.docs, job.schedule, job.invoices, inv, job.money.received);
    if (!r.sent) throw new StoreError(`The email didn't go: ${"reason" in r && r.reason ? r.reason : "check the mail settings"}.`);
  });
}

export async function addSnagAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    await portal();
    const p = z.object({ title: z.string().trim().min(3, "Describe the snag").max(200), detail: z.string().trim().max(2000), location: z.string().trim().max(120), photoUrl: z.string().trim().max(500) }).parse(raw);
    await addSnag(db(), uuid.parse(quoteId), p, actor, "ADMIN");
  });
}

export async function setSnagAction(quoteId: string, snagId: string, done: boolean) {
  return run(quoteId, async actor => {
    const id = uuid.parse(quoteId), was = (await listSnags(db(), id)).find(s => s.id === snagId);
    const s = await setSnagStatus(db(), id, uuid.parse(snagId), done ? "DONE" : "OPEN", actor, "ADMIN");
    if (done && was?.status !== "DONE") await notifyClient(db(), id, { kind: "SNAG_FIXED", title: s.title });
  });
}

// ---------------------------------------------------------------- Free extras (not on the quote, not charged)

export async function addExtraAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    const amount = z.number().finite().min(0).max(1_000_000);
    const p = z.object({
      doneOn: day, title: z.string().trim().min(3, "Say what was done").max(200), detail: z.string().trim().max(2000), stage: z.string().trim().max(200),
      hours: z.number().finite().min(0).max(2000), cost: amount, value: amount, reason: z.string().trim().max(80),
    }).parse(raw);
    await addExtra(db(), uuid.parse(quoteId), p, actor);
  });
}

export async function removeExtraAction(quoteId: string, extraId: string, typed: string) {
  const r = await run(quoteId, async () => {
    if (typed.trim() !== "DELETE") throw new StoreError("Type DELETE to confirm.");
    await removeExtra(db(), uuid.parse(quoteId), uuid.parse(extraId));
  });
  return r.ok ? { ok: true, message: "Free extra removed." } : r;
}

// ---------------------------------------------------------------- Materials (item by item, plus extras)

const matStatus = z.enum(["NEEDED", "ORDERED", "DELIVERED", "NOT_NEEDED"]);
const matItem = z.object({ itemKey: z.string().min(1).max(600), stage: z.string().max(200), description: z.string().min(1).max(400), quantity: z.number().finite().min(0).max(1e7), unit: z.string().max(40) });
async function needMaterials() { if (!(await materialsReady(db()))) throw new StoreError("Materials need the database update 20261118130000_admin_tools (run npx prisma migrate deploy)."); }

/** Tick a job of a stage as done (or untick it); the stage's percentage – and the client's progress – follow. */
export async function setTaskAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    const p = z.object({ stage: z.string().min(1).max(300), task: z.string().min(1).max(600), done: z.boolean() }).parse(raw);
    await setTaskTick(db(), uuid.parse(quoteId), p.stage, p.task, p.done, actor);
  });
}

/** Confirm one item or a whole stage: bought, delivered, not needed (or back to needed); supplier, cost and note too. */
export async function setMaterialsAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    await needMaterials();
    const p = z.object({
      items: z.array(matItem).min(1).max(500),
      patch: z.object({ status: matStatus.optional(), supplier: z.string().trim().max(120).optional(), cost: z.number().finite().min(0).max(1e7).nullable().optional(), note: z.string().trim().max(500).optional() }),
    }).parse(raw);
    await setMaterials(db(), uuid.parse(quoteId), p.items, p.patch, actor);
  });
}

export async function addExtraMaterialAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    await needMaterials();
    const p = z.object({ stage: z.string().max(200), description: z.string().trim().min(2, "Say what the material is").max(400), quantity: z.number().finite().min(0).max(1e7), unit: z.string().trim().max(40),
      status: matStatus, supplier: z.string().trim().max(120), cost: z.number().finite().min(0).max(1e7).nullable(), note: z.string().trim().max(500) }).parse(raw);
    await addExtraMaterial(db(), uuid.parse(quoteId), p, actor);
  });
}

export async function updateExtraMaterialAction(quoteId: string, itemKey: string, raw: unknown) {
  return run(quoteId, async actor => {
    await needMaterials();
    const p = z.object({ stage: z.string().max(200), description: z.string().trim().min(2).max(400), quantity: z.number().finite().min(0).max(1e7), unit: z.string().trim().max(40) }).parse(raw);
    if (!(await updateExtraMaterial(db(), uuid.parse(quoteId), z.string().startsWith("extra:").parse(itemKey), p, actor))) throw new StoreError("That extra material was not found.");
  });
}

export async function removeExtraMaterialAction(quoteId: string, itemKey: string, typed: string) {
  const r = await run(quoteId, async () => {
    if (typed.trim() !== "DELETE") throw new StoreError("Type DELETE to confirm.");
    if (!(await removeExtraMaterial(db(), uuid.parse(quoteId), z.string().startsWith("extra:").parse(itemKey)))) throw new StoreError("That extra material was not found.");
  });
  return r.ok ? { ok: true as const, message: "Extra material removed." } : r;
}

// ---------------------------------------------------------------- The client's professionals

export async function saveProfessionalAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    const r = await saveProfessional(db(), uuid.parse(quoteId), raw, "ADMIN");
    await addEvent(db(), quoteId, "CONTACTS", "Project contact saved (architect / engineer / building control …).", "ADMIN", actor, false);
    return { id: r.id };
  });
}
export async function removeProfessionalAction(quoteId: string, id: string) {
  return run(quoteId, async () => { await removeProfessional(db(), uuid.parse(quoteId), uuid.parse(id)); });
}

// ---------------------------------------------------------------- Documents the client can see

/** Share (or hold back) documents. With `email`, the client is told by email that new documents are in their portal. */
export async function shareDocumentsAction(quoteId: string, kinds: string[], shared: boolean, email: boolean) {
  return run(quoteId, async actor => {
    const id = uuid.parse(quoteId);
    const list = await setDocsShared(db(), id, z.array(z.string().max(40)).max(40).parse(kinds), shared, actor, shared && email);
    if (!list.length) throw new StoreError("Pick at least one document.");
    const titles = list.map(docLabel);
    await addEvent(db(), id, "DOCUMENTS", shared ? `Shared with you: ${titles.join(", ")}.` : `Documents held back: ${titles.join(", ")}.`, "ADMIN", actor, shared);
    if (shared && email) await notifyClient(db(), id, { kind: "DOCUMENTS", titles });
    revalidatePath(`/my-quotes/${id}/documents`);
  });
}

/** The documents a new quote shares with the client until the office changes them on the job. */
export async function setDefaultDocumentsAction(kinds: string[]) {
  try {
    await requireCatalogueAdmin();
    await setDefaultSharedDocs(db(), z.array(z.string().max(40)).max(40).parse(kinds));
    revalidatePath("/dashboard/notifications");
    return { ok: true as const };
  } catch (e) { return fail(e); }
}

/**
 * Price a job from the job library for a variation on a running job: your rates, this job's margins and day rates,
 * no new site set-up (the job is already on site). Returns the client price ex VAT and what it is made of.
 */
export async function priceLibraryJobAction(quoteId: string, raw: unknown): Promise<Result<{ net: number; byUnit: number; byDay: number; days: number; summary: string }>> {
  try {
    await requireCatalogueAdmin();
    const p = z.object({ job: z.string().trim().min(1).max(60), values: z.record(z.unknown()).default({}) }).parse(raw);
    const def = smallJobById.get(p.job);
    if (!def) throw new StoreError("That job is not in the job library.");
    const job = await loadJob(uuid.parse(quoteId));
    if (!job?.admin) throw new StoreError("Job not found.");
    const { rates, prices } = await resolveTakeoffPrices();
    const src = job.input;
    const input = takeoffInputSchema.parse({
      property: src.property, commercial: { ...src.commercial, discountPercent: 0, discountAmount: 0 }, tradeRates: src.tradeRates ?? {}, terms: src.terms,
      packages: {}, rooms: [], customItems: [], smallJobs: [{ id: "variation", job: p.job, values: p.values }],
      // Already on site: no new protection, welfare, scaffold, fees, overheads or handover for a variation.
      prelims: { scaffold: false, scaffoldMode: "NO", autoSkips: false, skips: 0, welfare: false, siteProtection: false, buildingControl: false, structuralEngineer: false, partyWallNeighbours: 0,
        finalClean: false, healthSafety: false, consumerUnit: false, electricalCertificate: false, outsideTaps: 0, overheads: false, permits: false, asbestosSurvey: "NO", batSurvey: false, planning: "NONE" },
    });
    const r = calculateTakeoff(input, prices, rates);
    // The same job priced both ways, so the office can pick: labour by the unit, or by the trades' day rates.
    const priced = (basis: "UNIT" | "DAY") => calculateTakeoff({ ...input, smallJobs: input.smallJobs.map(j => ({ ...j, basis })) }, prices, rates).totals.net;
    const work = r.lines.filter(l => !l.excluded && l.total > 0 && l.kind !== "PRELIM" && l.kind !== "HEALTH_SAFETY");
    const summary = work.filter(l => l.kind === "LABOUR").map(l => l.description).filter((x, i, a) => a.indexOf(x) === i).slice(0, 6).join("; ");
    return { ok: true, net: r.totals.net, byUnit: priced("UNIT"), byDay: priced("DAY"), days: r.programme.workingDays, summary };
  } catch (e) { return fail(e); }
}

/** A message to the trades on a job (everyone booked, or one person): saved on the job and emailed to them. */
export async function sendTeamMessageAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    const p = z.object({ to: uuid.nullable(), text: z.string().trim().min(2, "Write the message.").max(2000) }).parse(raw);
    const id = uuid.parse(quoteId);
    const booked = (await listAssignments(db(), { quoteId: id, activeOnly: true })).map(a => a.workerId);
    if (p.to && !booked.includes(p.to)) throw new StoreError("That person isn't booked on this job any more.");
    if (!booked.length) throw new StoreError("Nobody is booked on this job yet.");
    await postOfficeMessage(db(), id, p.to, p.text, actor);
    const r = await emailTeamMessage(id, p.to ? [p.to] : booked, p.text).catch(e => { console.error("[team email]", e); return { sent: 0, missing: [] as string[] }; });
    return { emailed: r.sent > 0, emailNote: r.missing.length ? `Not emailed (no email saved): ${r.missing.join(", ")} – they'll see it in the app.` : undefined };
  });
}
