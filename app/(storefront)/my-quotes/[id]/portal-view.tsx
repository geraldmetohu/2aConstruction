import "server-only";
import { prisma } from "@/app/lib/db";
import { roomFields } from "@/app/lib/takeoff/modules/rooms";
import { workPackages } from "@/app/lib/takeoff/modules/index";
import type { CustomerTakeoff } from "@/app/lib/takeoff/engine";
import { takeoffInputSchema } from "@/app/lib/takeoff/schema";
import { getClientQuote, markSeen, prismaDb, storageReady } from "@/app/lib/takeoff/store";
import { ClientQuote, type ChoiceField } from "../ClientQuote";
import { ClientProject } from "../ClientProject";
import { firstName } from "../PortalParts";
import { docCategoryLabel, listDocuments } from "@/app/lib/takeoff/job-documents";
import { ClientDocuments, type ClientDocumentView } from "@/app/componets/takeoff/ClientDocuments";
import { jobsAvailable, loadJob } from "@/app/lib/takeoff/jobs.server";
import { getWorker, listAssignments, listCheckIns, unreadSince } from "@/app/lib/takeoff/jobs-store";
import { londonDay } from "@/app/lib/takeoff/jobs";
import { getReview, reviewsReady } from "@/app/lib/reviews/reviews";


import { listProfessionals } from "@/app/lib/takeoff/professionals";
import { buildDocuments, DEPOSIT_DUE_DAYS, INVOICE_DUE_DAYS } from "@/app/lib/takeoff/documents";
import { companyProfile } from "@/app/lib/takeoff/prices.server";

/** What the client sees for a quote event: never the office note typed when an update was saved. */
const clientMessage = (kind: string, message: string) => (kind === "UPDATED_AFTER_SEND" ? "Your quote was updated – please look at the latest version." : message);

/**
 * The client's quote / project page, exactly as the client sees it. Used by the client's own page and by the office's
 * "View as client" (adminPreview: nothing can be changed, and nothing is marked as read for the client).
 */

export async function clientPortalView({ id, email, tab, givenName, adminPreview = false }: { id: string; email: string; tab?: string; givenName?: string | null; adminPreview?: boolean }) {
  const db = prismaDb(prisma);
  if (!(await storageReady(db))) return null;
  const q = await getClientQuote(db, id, email);
  if (!q?.version) return null;
  const jobsOn = q.quote.status === "ACCEPTED" && (await jobsAvailable());
  const unread = jobsOn ? await unreadSince(db, id, "CLIENT") : 0;
  if (!adminPreview) await markSeen(db, id, "CLIENT");
  const customer = q.version.customer as CustomerTakeoff;
  const input = takeoffInputSchema.parse(q.version.input);
  // Only the client-choice fields (options and labels) go to the browser – no prices or formulas.
  const choiceFields: ChoiceField[] = customer.clientChoices.map(c => {
    const f = (c.scope === "room" ? roomFields : workPackages.find(p => p.id === c.id)?.fields ?? []).find(x => x.key === c.key);
    return { scope: c.scope, id: c.id, area: c.area, key: c.key, label: c.label, value: c.value, type: f?.type === "text" ? "text" : "select", options: c.options };
  });
  const greetingName = firstName(givenName ?? undefined) || firstName(q.quote.clientName);
  // The payment schedule exactly as in the PDF quotation (same documents builder, same version and issue date).
  const payments = await (async () => {
    try {
      const { company } = await companyProfile();
      const issued = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(q.version!.createdAt));
      const d = buildDocuments({ customer, input, company, client: { name: q.quote.clientName, email: q.quote.clientEmail, siteAddress: q.quote.siteAddress },
        reference: q.quote.reference, version: q.version!.version, issueDate: issued });
      return { rows: d.payments.map(p => ({ n: p.n, label: p.label, when: p.when, percent: p.percent, amount: p.amount })), depositDays: DEPOSIT_DUE_DAYS, invoiceDays: INVOICE_DUE_DAYS };
    } catch (e) { console.error("[portal] payment schedule", e); return undefined; }
  })();
  const quoteProps = {
    payments,
    id, reference: q.quote.reference, status: q.quote.status, version: q.version.version, customer,
    property: input.property, siteAddress: q.quote.siteAddress, clientName: q.quote.clientName,
    choiceFields, acceptedName: q.quote.acceptedName, acceptedAt: q.quote.acceptedAt ? new Date(q.quote.acceptedAt).toISOString() : null,
    // The note typed when saving is for the office only: the client just sees that the quote was updated.
    notices: q.unseen.map(u => ({ message: clientMessage(u.kind, u.message), at: new Date(u.createdAt).toISOString() })),
    history: q.updates.map(u => ({ kind: u.kind, message: clientMessage(u.kind, u.message), at: new Date(u.createdAt).toISOString() })),
  };
  // Plans & documents: what we shared plus what the client uploaded (before and after accepting).
  const docView = (d: Awaited<ReturnType<typeof listDocuments>>[number]): ClientDocumentView => ({ id: d.id, title: d.title, category: d.category, categoryLabel: docCategoryLabel(d.category), url: d.url, fileName: d.fileName,
    sizeBytes: d.sizeBytes, createdAt: new Date(d.createdAt).toISOString(), mine: d.uploadedByKind === "CLIENT", pinned: d.pinned });
  if (!jobsOn) {
    const docs = q.quote.status === "DRAFT" ? [] : await listDocuments(db, id, true).catch(() => []);
    return <ClientQuote {...quoteProps} greetingName={greetingName} adminPreview={adminPreview}
      plans={q.quote.status === "DRAFT" ? undefined : <ClientDocuments quoteId={id} documents={docs.map(docView)} adminPreview={adminPreview} />} />;
  }
  const quoteView = <ClientQuote {...quoteProps} greetingName={greetingName} adminPreview={adminPreview} />;

  // Accepted: the client's project panel. Only client-safe data goes to the browser (no costs, margins or internal notes).
  const job = await loadJob(id, { forClient: true });
  if (!job) return quoteView;
  const [reviewOn, review, professionals, crew] = await Promise.all([reviewsReady(db), getReview(db, id), listProfessionals(db, id).catch(() => []), clientCrew(db, id).catch(() => [])]);
  const c = job.company;
  return <ClientProject initialTab={tab} greetingName={greetingName} adminPreview={adminPreview} quoteView={<ClientQuote {...quoteProps} embedded adminPreview={adminPreview} />} v={{
    quoteId: id, reference: q.quote.reference, title: job.docs.title, siteAddress: q.quote.siteAddress, status: job.job.status, startDate: job.docs.start ?? null, finish: job.docs.finish ?? null,
    progress: { stages: job.progress.stages, percent: job.progress.percent },
    extType: input.packages?.extension?.enabled ? String(input.packages.extension.values?.extType ?? "REAR") : null,
    events: job.events.map(e => ({ id: e.id, kind: e.kind, message: e.message, actorKind: e.actorKind, createdAt: new Date(e.createdAt).toISOString() })),
    photos: job.photos.map(p => ({ id: p.id, url: p.url, caption: p.caption, stage: p.stage, createdAt: new Date(p.createdAt).toISOString() })),
    documents: job.documents.map(docView),
    actions: job.actions.map(a => ({ id: a.id, kind: a.kind, title: a.title, detail: a.detail, dueDate: a.dueDate, status: a.status, response: a.response })),
    supplies: job.supplies, money: job.money,
    payments: job.payments.map(p => ({ id: p.id, amount: p.amount, paidOn: p.paidOn, status: p.status, reference: p.reference })),
    bank: { accountName: c.accountName || c.registeredName, sortCode: c.sortCode, accountNumber: c.accountNumber, bankName: c.bankName },
    office: { phone: c.phone, email: c.email, siteManager: c.siteManager, siteManagerPhone: c.siteManagerPhone },
    contacts: job.job.clientContacts, accessNotes: job.job.accessNotes, unread,
    portalOn: job.portalOn, requestedStart: job.portal.requestedStart,
    manager: { name: job.portal.managerName, phone: job.portal.managerPhone, email: job.portal.managerEmail }, crew,
    invoices: job.invoices.map(i => { const r = job.money.rows.find(x => x.n === i.scheduleNo); return { number: i.number, label: i.label, scheduleNo: i.scheduleNo, issuedOn: i.issuedOn, dueOn: i.dueOn, gross: i.gross, balance: r ? r.balance : i.gross }; }),
    reviewOn, review: review ? { rating: review.rating, title: review.title, body: review.body, displayName: review.displayName, area: review.area, allowPublish: review.allowPublish, status: review.status, reply: review.reply } : null,
    professionals: professionals.map(p => ({ id: p.id, role: p.role, company: p.company, name: p.name, phone: p.phone, email: p.email, reference: p.reference, notes: p.notes })),
    contractGross: job.docs.price.gross,
    snags: job.snags.map(s => ({ id: s.id, title: s.title, detail: s.detail, location: s.location, photoUrl: s.photoUrl, status: s.status, raisedByKind: s.raisedByKind, doneByKind: s.doneByKind, doneAt: s.doneAt ? new Date(s.doneAt).toISOString() : null, createdAt: new Date(s.createdAt).toISOString() })),
  }} />;
}

/**
 * Who's working on the client's home: first name and trade of everyone booked, and who is on site right now.
 * No phone numbers or surnames – the client talks to the office and project manager, not to each trade.
 */
async function clientCrew(db: Parameters<typeof listAssignments>[0], quoteId: string) {
  const [booked, checks] = await Promise.all([listAssignments(db, { quoteId, activeOnly: true }), listCheckIns(db, { quoteId, sinceDays: 1 })]);
  const today = londonDay(new Date());
  const out: { name: string; trade: string; onSite: boolean }[] = [];
  for (const a of booked) {
    const w = await getWorker(db, a.workerId);
    if (!w || !w.active) continue;
    const mine = checks.filter(c => c.workerId === a.workerId && londonDay(c.at) === today);
    out.push({ name: w.name.trim().split(/\s+/)[0], trade: a.trade || w.trade || "", onSite: mine[mine.length - 1]?.kind === "IN" });
  }
  return out.sort((x, y) => Number(y.onSite) - Number(x.onSite));
}
