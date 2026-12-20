import type { Metadata } from "next";
import { listTeamMessages } from "@/app/lib/takeoff/team-messages";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { db, jobsAvailable, loadJob } from "@/app/lib/takeoff/jobs.server";
import { markSeen } from "@/app/lib/takeoff/store";
import { JobWorkspace } from "./JobWorkspace";
import { documentOrderReady, documentsReady } from "@/app/lib/takeoff/job-documents";
import { extrasReady, listExtras } from "@/app/lib/takeoff/extras-store";
import { resolveTakeoffPrices } from "@/app/lib/takeoff/prices.server";
import { latestRateSet } from "@/app/lib/takeoff/store";
import { customItemSchema } from "@/app/lib/takeoff/schema";
import { priceList, savedJobsList } from "@/app/lib/takeoff/price-list";
import { workPlan } from "@/app/lib/takeoff/work-plan";
import { defaultRateBook } from "@/app/lib/takeoff/ratebook";
import type { RateBook } from "@/app/lib/takeoff/types";
import { listInductions, listMaterialRequests, listPurchaseOrders, siteAppReady, supplierContacts } from "@/app/lib/takeoff/site-store";
import { siteRams } from "@/app/lib/takeoff/site-rams";

export const metadata: Metadata = { title: "Job" };
export const dynamic = "force-dynamic";

export default async function JobPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  await requireCatalogueAdmin();
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);
  if (!z.string().uuid().safeParse(id).success) notFound();
  if (!(await jobsAvailable())) return <main className="p-6 text-sm text-amber-900">Jobs need the new database tables (migration 20261102120000_add_takeoff_jobs).</main>;
  const job = await loadJob(id);
  if (!job?.admin) notFound();
  await markSeen(db(), id, "ADMIN");
  const a = job.admin;
  const [docsReady, docsOrderReady, extrasOn, extras, rates, savedJobs] = await Promise.all([documentsReady(db()), documentOrderReady(db()), extrasReady(db()), listExtras(db(), id).catch(() => []),
    resolveTakeoffPrices().then(r => r.rates).catch(() => null),
    latestRateSet(db()).then(r => z.array(customItemSchema).catch([]).parse((r?.overrides as { savedJobs?: unknown } | null)?.savedJobs ?? [])).catch(() => [])]);
  // For variations: anything from the price list or your saved jobs, priced with this job's margins.
  const variationList = [...savedJobsList(savedJobs), ...(rates ? priceList(rates) : [])];
  // Internal work plan: stage by stage, and every material by the date it has to be ordered.
  const tradeBook: RateBook["trades"] = rates?.trades ?? defaultRateBook.trades;
  const tradeNames = Object.fromEntries(Object.entries(tradeBook).map(([k, t]) => [k, t.name]));
  const plan = workPlan(a.result.lines, job.docs.programme, { today: job.today, tradeNames, holdPoints: a.result.holdPoints, materials: a.materials,
    stageStatus: Object.fromEntries(job.progress.stages.map(st => [st.stage, st.status])), ticks: a.ticks,
    stagePercent: Object.fromEntries(job.progress.stages.map(st => [st.stage, st.percent])) });
  // Site app: who signed the induction, requests from site, purchase orders.
  const d = db();
  const [siteOn, inductions, requests, pos, suppliers, teamMessages] = await Promise.all([siteAppReady(d), listInductions(d, { quoteId: id }), listMaterialRequests(d, { quoteId: id }), listPurchaseOrders(d, id), supplierContacts(d), listTeamMessages(d, id).catch(() => [])]);
  const rams = siteRams(job.docs, { siteAddress: job.quote.siteAddress, reference: job.quote.reference, company: job.company, accessNotes: job.job.accessNotes,
    manager: { name: job.portal.managerName || job.company.siteManager, phone: job.portal.managerPhone || job.company.siteManagerPhone } });
  return <JobWorkspace initialTab={tab} job={{
    plan,
    site: {
      on: siteOn, suppliers,
      inductions: inductions.map(x => ({ workerId: x.workerId, name: a.workers.find(w => w.id === x.workerId)?.name ?? "Former worker", signedName: x.signedName, signedAt: new Date(x.signedAt).toISOString(), current: x.ramsHash === rams.hash })),
      requests: requests.map(r => ({ id: r.id, item: r.item, quantity: r.quantity, unit: r.unit, neededBy: r.neededBy, note: r.note, status: r.status, poId: r.poId, requestedBy: r.requestedBy, createdAt: new Date(r.createdAt).toISOString() })),
      pos: pos.map(o => ({ id: o.id, number: o.number, supplier: o.supplier, supplierEmail: o.supplierEmail, deliverTo: o.deliverTo, neededBy: o.neededBy, note: o.note, lines: o.lines, status: o.status, sentAt: o.sentAt ? new Date(o.sentAt).toISOString() : null, deliveredAt: o.deliveredAt ? new Date(o.deliveredAt).toISOString() : null, createdAt: new Date(o.createdAt).toISOString() })),
    },
    quoteId: id, reference: job.quote.reference, status: job.quote.status, clientName: job.quote.clientName, clientEmail: job.quote.clientEmail, siteAddress: job.quote.siteAddress,
    jobStatus: job.job.status, startDate: job.job.startDate ?? job.input.terms.startDate ?? "", contacts: job.job.clientContacts, accessNotes: job.job.accessNotes, phone: job.input.terms.clientPhone,
    teamMessages, progress: job.progress, events: job.events.map(e => ({ ...e, createdAt: new Date(e.createdAt).toISOString() })),
    photos: job.photos.map(p => ({ id: p.id, url: p.url, caption: p.caption, stage: p.stage, visibleToClient: p.visibleToClient, favourite: p.favourite, createdAt: new Date(p.createdAt).toISOString() })),
    documents: job.documents.map(d => ({ id: d.id, category: d.category, title: d.title, fileName: d.fileName, url: d.url, mimeType: d.mimeType, sizeBytes: d.sizeBytes, note: d.note, visibleToClient: d.visibleToClient, createdAt: new Date(d.createdAt).toISOString(), pinned: d.pinned, fromClient: d.uploadedByKind === "CLIENT" })),
    docsReady, docsOrderReady,
    actions: job.actions.map(x => ({ ...x, createdAt: new Date(x.createdAt).toISOString(), respondedAt: x.respondedAt ? new Date(x.respondedAt).toISOString() : null })),
    supplies: job.supplies, money: job.money, variations: job.variations, payments: job.payments.map(p => ({ ...p, createdAt: new Date(p.createdAt).toISOString() })),
    finance: a.finance, expenses: a.expenses.map(e => ({ ...e, createdAt: new Date(e.createdAt).toISOString() })),
    team: a.team.map(t => ({ ...t, worker: { ...t.worker, createdAt: new Date(t.worker.createdAt).toISOString() } })),
    workers: a.workers.map(w => ({ id: w.id, name: w.name, trade: w.trade, kind: w.kind, payBasis: w.payBasis, dayRate: w.dayRate, phone: w.phone, email: w.email, rating: w.rating, active: w.active })),
    checkIns: a.checkIns.map(c => ({ ...c, at: new Date(c.at).toISOString() })),
    materials: a.materials, materialsOn: a.materialsOn,
    toOrder: a.toOrder, orders: a.orders.map(o => ({ ...o, updatedAt: new Date(o.updatedAt).toISOString() })),
    stageMaterials: job.docs.programme.filter(r => r.days > 0).map(r => ({
      stage: r.stage, label: r.label, start: r.start ?? null,
      items: a.result.lines.filter(l => l.stage === r.stage && (l.kind === "MATERIAL" || l.kind === "SUPPORTING") && !l.excluded && !l.clientSupplied).map(l => ({ description: l.description, quantity: l.quantity, unit: l.unit, cost: l.total })),
    })).filter(s => s.items.length),
    plannedMaterials: a.result.lines.filter(l => (l.kind === "MATERIAL" || l.kind === "SUPPORTING") && !l.excluded && !l.clientSupplied).reduce((s, l) => s + l.total, 0),
    plannedLabour: a.result.lines.filter(l => l.kind === "LABOUR" && !l.excluded).reduce((s, l) => s + l.total, 0),
    extrasOn, extras: extras.map(x => ({ ...x, createdAt: new Date(x.createdAt).toISOString() })),
    portalOn: job.portalOn, requestedStart: job.portal.requestedStart,
    manager: { name: job.portal.managerName, phone: job.portal.managerPhone, email: job.portal.managerEmail },
    invoices: job.invoices.map(i => { const r = job.money.rows.find(x => x.n === i.scheduleNo); return { number: i.number, label: i.label, scheduleNo: i.scheduleNo, issuedOn: i.issuedOn, dueOn: i.dueOn, gross: i.gross, balance: r ? r.balance : i.gross, emailed: !!i.emailedAt }; }),
    professionals: job.professionals.map(p => ({ id: p.id, role: p.role, company: p.company, name: p.name, phone: p.phone, email: p.email, reference: p.reference, notes: p.notes, contactId: p.contactId, addedByKind: p.addedByKind })),
    shares: job.shares.map(d => ({ kind: d.kind, label: d.label, shared: d.shared, explicit: d.explicit, sharedAt: d.sharedAt ? new Date(d.sharedAt).toISOString() : null, sentAt: d.sentAt ? new Date(d.sentAt).toISOString() : null })),
    priceList: variationList,
    margins: { wastePercent: job.input.commercial.wastePercent, contingencyPercent: job.input.commercial.contingencyPercent, markupPercent: job.input.commercial.markupPercent, vatPercent: job.input.commercial.vatPercent },
    snags: job.snags.map(s => ({ id: s.id, title: s.title, detail: s.detail, location: s.location, photoUrl: s.photoUrl, status: s.status, raisedByKind: s.raisedByKind, doneByKind: s.doneByKind, doneAt: s.doneAt ? new Date(s.doneAt).toISOString() : null, createdAt: new Date(s.createdAt).toISOString() })),
  }} />;
}
