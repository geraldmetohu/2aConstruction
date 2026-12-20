"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/app/lib/db";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { calculateTakeoff, customerTakeoff, type CustomerTakeoff } from "@/app/lib/takeoff/engine";
import { companyProfile, resolveTakeoffPrices } from "@/app/lib/takeoff/prices.server";
import { lockedBooks, pricesLocked } from "@/app/lib/takeoff/locked-prices";
import { checkConfirmed, stepsNeeded, type ChangeConfirmation } from "@/app/lib/takeoff/change-guard";
import { buildDocuments } from "@/app/lib/takeoff/documents";
import { resolveSigner } from "@/app/lib/takeoff/company";
import { getSignerId, setSigner, signerReady } from "@/app/lib/takeoff/signer-store";
import { renderQuotationPdf } from "@/app/lib/takeoff/quote-pdf.server";
import { customItemSchema, takeoffInputSchema } from "@/app/lib/takeoff/schema";
import { createQuote, getQuote, getQuoteRow, latestRateSet, prismaDb, saveRateSet, saveVersion, sendQuote, storageReady, StoreError } from "@/app/lib/takeoff/store";
import { emailQuoteSent, emailQuoteUpdated } from "@/app/lib/takeoff/quote-mail.server";
import { notifyOffice } from "@/app/lib/takeoff/notify.server";
import { passwordInviteFor, rememberClient } from "@/app/lib/takeoff/client-record";
import { upsertContact } from "@/app/lib/contacts/auto-contact";
import { CLIENT_DOCS, docLabel, docShareReady, setDocsShared } from "@/app/lib/takeoff/doc-share";

const clientSchema = z.object({
  clientName: z.string().trim().min(1, "Enter the client's name").max(200),
  // A draft can be saved without the email (added before sending – they log in with it to see the quote).
  clientEmail: z.union([z.literal(""), z.string().trim().email("Enter a valid client email – they log in with it to see the quote").max(200)]).default(""),
  siteAddress: z.string().trim().max(1000).default(""),
});
const message = (e: unknown) => e instanceof StoreError ? e.message : e instanceof z.ZodError ? e.issues.map(i => i.message).join("; ") : "Could not save. Nothing was changed.";

async function ready() {
  const db = prismaDb(prisma);
  if (!(await storageReady(db))) throw new StoreError("Saving needs the new database tables. Apply migration 20261101120000_add_takeoff_quotes first.");
  return db;
}

/** Save as a new quote or a new version. After a quote is sent, saving also notifies the client in their portal. */
export async function saveTakeoffQuote(args: { quoteId?: string; expectedVersion?: number; client: unknown; input: unknown; reason: string; emailClient?: boolean; reprice?: boolean; confirm?: ChangeConfirmation | null }) {
  try {
    const actor = await requireCatalogueAdmin();
    const db = await ready();
    const client = clientSchema.parse(args.client);
    const input = takeoffInputSchema.parse(args.input);
    const reason = z.string().trim().min(3, "Say briefly what changed").max(500).parse(args.reason);
    // Prices are resolved and the quote recalculated on the server; browser totals are never trusted.
    const today = await resolveTakeoffPrices();
    // A quote that has been sent keeps the prices it was sent with, unless the office chose "Re-price at today's rates".
    let { rates, prices } = today;
    if (args.quoteId && !args.reprice) {
      const q = await getQuote(prismaDb(prisma), z.string().uuid().parse(args.quoteId));
      const lock = q?.latest && pricesLocked(q.quote) ? lockedBooks(q.latest, today.rates) : null;
      if (lock) ({ rates, prices } = lock);
    }
    const result = calculateTakeoff(input, prices, rates);
    const payload = { input, result, customer: customerTakeoff(result, input), rates, prices };
    if (args.quoteId) {
      z.string().uuid().parse(args.quoteId);
      const before = await getQuoteRow(db, args.quoteId);
      // Sent quotes need two confirmations and accepted quotes three (checked again here, not only in the browser).
      if (before) { try { checkConfirmed(before, args.confirm, "save a new version of"); } catch (e) { throw new StoreError((e as Error).message); } }
      const r = await saveVersion(db, args.quoteId, z.number().int().positive().parse(args.expectedVersion), client, payload, reason, actor, { allowAccepted: before?.status === "ACCEPTED" });
      await upsertContact(db, { name: client.clientName, email: client.clientEmail, phone: input.terms.clientPhone, address: input.terms.clientAddress || client.siteAddress, role: "client", note: `Client – quote ${r.reference}` });
      // A sent quote whose client email was corrected: the new address has never had the quote, so it gets the full
      // quote email again (PDF and "set my password" link), not just a note that it changed.
      const newEmail = before && r.notified && before.clientEmail.trim().toLowerCase() !== client.clientEmail.trim().toLowerCase();
      if (newEmail) await sendFullQuoteEmail(db, args.quoteId, r.reference, client.clientName, client.clientEmail);
      // "Save without emailing": the client still sees the new version in their portal, but gets no email about it.
      else if (r.notified && args.emailClient !== false) await emailQuoteUpdated({ quoteId: args.quoteId, reference: r.reference, clientName: client.clientName, clientEmail: client.clientEmail, reason });
      revalidatePath("/dashboard/saved-quotes");
      return { ok: true as const, id: args.quoteId, version: r.version, notified: r.notified };
    }
    const r = await createQuote(db, client, payload, actor);
    await upsertContact(db, { name: client.clientName, email: client.clientEmail, phone: input.terms.clientPhone, address: input.terms.clientAddress || client.siteAddress, role: "client", note: `Client – quote ${r.reference}` });
    revalidatePath("/dashboard/saved-quotes");
    return { ok: true as const, id: r.id, version: r.version, reference: r.reference, notified: false };
  } catch (e) { return { ok: false as const, message: message(e) }; }
}

/** The quote email with its PDF and a password invite (or sign-in link), plus the office copy. */
async function sendFullQuoteEmail(db: Awaited<ReturnType<typeof ready>>, id: string, reference: string, clientName: string, clientEmail: string) {
  try { await rememberClient(db, id); } catch { /* the login can be made later */ }
  const pdf = await quotationPdf(db, id);
  const invite = await passwordInviteFor(db, clientEmail).catch(() => null);
  const mail = await emailQuoteSent({ quoteId: id, reference, clientName, clientEmail, pdf, invite });
  await notifyOffice(db, id, { kind: "QUOTE_SENT", emailed: mail.sent, pdf });
  return mail;
}

export async function sendTakeoffQuote(quoteId: string, docKinds?: string[]) {
  try {
    const actor = await requireCatalogueAdmin();
    const db = await ready();
    const id = z.string().uuid().parse(quoteId);
    // The documents picked in the send box: shared (and marked as sent) now; every other one held back until the
    // office shares it – after signing the client sees only what the office lets them see.
    const picked = docKinds ? [...new Set(["quote", ...z.array(z.string()).parse(docKinds)])].filter(k => CLIENT_DOCS.some(([x]) => x === k)) : null;
    const row = await getQuoteRow(db, id);
    if (row && !row.clientEmail.trim()) return { ok: false as const, message: "Add the client's email and save before sending – they log in with it to see the quote." };
    const r = await sendQuote(db, id, actor);
    if (picked && !r.already && await docShareReady(db)) {
      await setDocsShared(db, id, picked, true, actor, true);
      await setDocsShared(db, id, CLIENT_DOCS.map(([k]) => k).filter(k => !picked.includes(k)), false, actor);
    }
    try { await rememberClient(db, id); } catch { /* the quote is sent either way; the login can be made later */ }
    const pdf = r.already ? null : await quotationPdf(db, id);
    // A client without a password gets a "choose your password" link that opens the quote – easy sign-in from then on.
    const invite = r.already ? null : await passwordInviteFor(db, r.clientEmail).catch(() => null);
    const mail = r.already ? { sent: false } : await emailQuoteSent({ quoteId: id, reference: r.reference, clientName: r.clientName, clientEmail: r.clientEmail, pdf, invite, docs: picked ? picked.filter(k => k !== "quote").map(docLabel) : undefined });
    if (!r.already) await notifyOffice(db, id, { kind: "QUOTE_SENT", emailed: mail.sent, pdf }); // office copy with the PDF
    revalidatePath("/dashboard/saved-quotes");
    return { ok: true as const, version: r.version, emailed: mail.sent };
  } catch (e) { return { ok: false as const, message: message(e) }; }
}


/** The quotation PDF for the email; null if it can't be built (the email still goes, with the link). */
async function quotationPdf(db: Awaited<ReturnType<typeof ready>>, quoteId: string) {
  try {
    const q = await getQuote(db, quoteId);
    if (!q?.latest) return null;
    const input = takeoffInputSchema.parse(q.latest.input);
    const { company } = await companyProfile();
    const signer = resolveSigner(company, await getSignerId(db, quoteId));
    const docs = buildDocuments({ customer: q.latest.customer as CustomerTakeoff, input, company, client: { name: q.quote.clientName, email: q.quote.clientEmail, siteAddress: q.quote.siteAddress }, signer,
      reference: q.quote.reference, version: q.quote.currentVersion, issueDate: new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date()) });
    return await renderQuotationPdf(docs);
  } catch (e) { console.error("[quote-pdf]", e); return null; }
}

/** Your own saved jobs (custom items you reuse), kept with the company rate settings. */
export async function saveJobToLibrary(raw: unknown, remove?: string) {
  try {
    const actor = await requireCatalogueAdmin();
    const db = await ready();
    const latest = await latestRateSet(db);
    const overrides = ((latest?.overrides ?? {}) as Record<string, unknown>);
    const list = z.array(customItemSchema).catch([]).parse(overrides.savedJobs ?? []);
    let next = list;
    if (remove) next = list.filter(j => j.id !== remove);
    else {
      const job = customItemSchema.parse(raw);
      const id = `j${Date.now().toString(36)}`;
      next = [...list.filter(j => j.title.toLowerCase() !== job.title.toLowerCase()), { ...job, id, area: "" }].slice(-200);
    }
    await saveRateSet(db, latest?.version ?? 0, { ...overrides, savedJobs: next }, remove ? "Saved job removed" : "Job saved to the library", actor);
    revalidatePath("/dashboard/calculator");
    return { ok: true as const, jobs: next };
  } catch (e) { return { ok: false as const, message: message(e) }; }
}

/** Choose who signs the documents of one or more quotes ("" = the company default). */
export async function setQuoteSignerAction(quoteIds: string[], signatoryId: string, confirm?: ChangeConfirmation | null) {
  try {
    const actor = await requireCatalogueAdmin();
    const db = prismaDb(prisma);
    if (!(await signerReady(db))) throw new StoreError("Signing needs the database update 20261117140000_quote_signer.");
    const ids = z.array(z.string().uuid()).min(1, "Pick at least one quote").max(500).parse(quoteIds);
    const { company } = await companyProfile();
    const id = z.string().max(40).parse(signatoryId);
    if (id && !company.signatories.some(s => s.id === id)) throw new StoreError("That signatory isn't on the Company page any more.");
    // Sent / accepted quotes in the list: confirmed twice / three times (one quote: its reference typed; several: CONFIRM).
    const rows = (await Promise.all(ids.map(q => getQuoteRow(db, q)))).filter(Boolean) as { status: string; reference: string }[];
    const prot = rows.filter(r => stepsNeeded(r.status) > 0);
    if (prot.length) {
      const top = prot.some(r => r.status === "ACCEPTED") ? "ACCEPTED" : "SENT";
      try { checkConfirmed({ status: top, reference: prot.length === 1 ? prot[0].reference : "CONFIRM" }, confirm, "change who signs"); } catch (e) { throw new StoreError((e as Error).message); }
    }
    const n = await setSigner(db, ids, id, actor);
    revalidatePath("/dashboard/saved-quotes"); revalidatePath("/dashboard/calculator"); for (const q of ids) { revalidatePath(`/dashboard/jobs/${q}`); revalidatePath(`/my-quotes/${q}`); }
    const who = id ? company.signatories.find(s => s.id === id)!.name : "the company default";
    return { ok: true as const, message: `${n} quote${n === 1 ? "" : "s"} now signed by ${who}.` };
  } catch (e) {
    return { ok: false as const, message: e instanceof StoreError ? e.message : e instanceof z.ZodError ? e.issues.map(i => i.message).join("; ") : "Could not set who signs." };
  }
}
