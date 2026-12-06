"use server";
// Office side of the site app: material requests from site, purchase orders to suppliers.
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { db, jobsAvailable } from "@/app/lib/takeoff/jobs.server";
import { getQuoteRow, StoreError } from "@/app/lib/takeoff/store";
import { createPurchaseOrder, getPurchaseOrder, setMaterialRequestStatus, setPurchaseOrderStatus, type PurchaseOrderRow } from "@/app/lib/takeoff/site-store";
import { materialsReady, setMaterials } from "@/app/lib/takeoff/materials";
import { companyProfile } from "@/app/lib/takeoff/prices.server";
import { poHtml, poSubject, poText } from "@/app/lib/takeoff/purchase-orders";
import { mailConfigured, officeInbox, sendMail } from "@/app/lib/takeoff/mail.server";
import { upsertContact } from "@/app/lib/contacts/auto-contact";

type Result<T = object> = ({ ok: true } & T) | { ok: false; message: string };
const uuid = z.string().uuid();
const fail = (e: unknown): { ok: false; message: string } => ({ ok: false, message: e instanceof StoreError ? e.message : e instanceof z.ZodError ? e.issues.map(i => i.message).join("; ") : "Something went wrong. Please try again." });
async function run<T extends object>(quoteId: string, fn: (actor: string) => Promise<T | void>): Promise<Result<T>> {
  try {
    const actor = await requireCatalogueAdmin();
    if (!(await jobsAvailable())) throw new StoreError("Jobs need the new database tables.");
    const r = await fn(actor);
    revalidatePath(`/dashboard/jobs/${quoteId}`); revalidatePath("/dashboard/purchase-orders");
    return { ok: true, ...(r ?? {}) } as Result<T>;
  } catch (e) { return fail(e); }
}

const line = z.object({
  description: z.string().trim().min(1).max(300), quantity: z.number().finite().positive().max(1e6), unit: z.string().trim().max(20).default(""),
  price: z.number().finite().min(0).max(1e6).nullable().optional(), itemKey: z.string().max(700).optional(), stage: z.string().max(300).optional(), requestId: z.string().uuid().optional(),
});
const poInput = z.object({
  supplier: z.string().trim().min(2, "Enter the supplier.").max(120), supplierEmail: z.union([z.literal(""), z.string().trim().email("Check the supplier's email.")]).default(""),
  deliverTo: z.string().trim().max(300).default(""), neededBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null), note: z.string().trim().max(1000).default(""),
  lines: z.array(line).min(1, "Add at least one item.").max(200),
});

export async function createPoAction(quoteId: string, raw: unknown) {
  return run(quoteId, async actor => {
    const po = await createPurchaseOrder(db(), uuid.parse(quoteId), poInput.parse(raw), actor);
    return { id: po.id, number: po.number };
  });
}

/** Items on the quote that are on the order move to ordered / delivered in Materials (so progress moves too). */
async function markMaterials(quoteId: string, po: PurchaseOrderRow, status: "ORDERED" | "DELIVERED", actor: string) {
  if (!(await materialsReady(db()))) return;
  const items = po.lines.filter(l => l.itemKey && l.stage).map(l => ({ itemKey: l.itemKey!, stage: l.stage!, description: l.description, quantity: l.quantity, unit: l.unit }));
  if (items.length) await setMaterials(db(), quoteId, items, { status, supplier: po.supplier, note: `${po.number}` }, actor);
}

/** Email the order to the supplier (from the office address; replies come back to the office). */
export async function sendPoAction(quoteId: string, poId: string) {
  return run(quoteId, async actor => {
    const id = uuid.parse(quoteId);
    const po = await getPurchaseOrder(db(), uuid.parse(poId));
    if (!po || po.quoteId !== id) throw new StoreError("Purchase order not found.");
    if (!po.supplierEmail) throw new StoreError("Add the supplier's email first, or use “Ordered by phone”.");
    if (!mailConfigured()) throw new StoreError("Email isn't set up yet – use “Ordered by phone” or print it.");
    const [{ company }, quote] = await Promise.all([companyProfile(), getQuoteRow(db(), id)]);
    const view = { number: po.number, supplier: po.supplier, deliverTo: po.deliverTo, neededBy: po.neededBy, note: po.note, lines: po.lines, jobReference: quote?.reference ?? "" };
    const sent = await sendMail({ from: "office", to: po.supplierEmail, replyTo: officeInbox()[0], subject: poSubject(view, company), text: poText(view, company), html: poHtml(view, company) });
    if (!sent.sent) throw new StoreError(`The email didn't go: ${sent.reason}`);
    const done = await setPurchaseOrderStatus(db(), id, po.id, "SENT", actor);
    await markMaterials(id, done, "ORDERED", actor);
    await upsertContact(db(), { name: po.supplier, email: po.supplierEmail, role: "materials", note: `Supplier – purchase order ${po.number}` });
  });
}

export async function setPoStatusAction(quoteId: string, poId: string, status: "SENT" | "DELIVERED" | "CANCELLED") {
  return run(quoteId, async actor => {
    const id = uuid.parse(quoteId);
    const po = await setPurchaseOrderStatus(db(), id, uuid.parse(poId), z.enum(["SENT", "DELIVERED", "CANCELLED"]).parse(status), actor);
    if (status === "SENT") await markMaterials(id, po, "ORDERED", actor);
    if (status === "DELIVERED") await markMaterials(id, po, "DELIVERED", actor);
    if (po.supplierEmail && status !== "CANCELLED") await upsertContact(db(), { name: po.supplier, email: po.supplierEmail, role: "materials", note: `Supplier – purchase order ${po.number}` });
  });
}

export async function setRequestStatusAction(quoteId: string, requestId: string, status: "OPEN" | "ORDERED" | "DELIVERED" | "CANCELLED") {
  return run(quoteId, async actor => {
    await setMaterialRequestStatus(db(), uuid.parse(quoteId), uuid.parse(requestId), z.enum(["OPEN", "ORDERED", "DELIVERED", "CANCELLED"]).parse(status), actor);
  });
}
