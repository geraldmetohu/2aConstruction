import "server-only";
// What a worker sees for each site on their phone link: the site induction to sign, today's work to tick off,
// open snags, their material requests and today's diary. No prices or client money ever leave this file.
import { db, loadJob } from "./jobs.server";
import { listCheckIns, listEvents } from "./jobs-store";
import { hasSigned, listMaterialRequests } from "./site-store";
import { siteRams, type SiteRams } from "./site-rams";
import { workPlan } from "./work-plan";
import { londonDay } from "./jobs";
import { listDocuments } from "./job-documents";
import { TRADER_DOC_CATEGORIES } from "./trader";
import { listTeamMessages, type TeamMessage } from "./team-messages";

export interface CrewStep { n: number; stage: string; label: string; start?: string; end?: string; status: "DONE" | "IN_PROGRESS" | "NOT_STARTED"; percent: number; tasks: string[]; done: string[]; before: string[]; trades?: string[] }
/** More for a signed-in trader: what the work is, the drawings and the materials for their steps. Never prices. */
export interface TraderDetail {
  accessNotes: string; start: string | null; end: string | null;
  scope: { stage: string; label: string; text: string }[];
  drawings: { id: string; title: string; category: string; url: string; fileName: string }[];
  materials: { stage: string; label: string; neededBy: string | null; items: { description: string; quantity: number; unit: string; status: string; supplier: string; byClient: boolean }[] }[];
  clientSupplies: { item: string; neededBy: string | null; status: string }[];
}
export interface CrewSite {
  quoteId: string; name: string; reference: string; status: string; inside: boolean; times: string[];
  rams: SiteRams; signed: boolean;
  steps: CrewStep[]; current: number;
  snags: { id: string; title: string; location: string; status: "OPEN" | "DONE" }[];
  requests: { id: string; item: string; quantity: number; unit: string; neededBy: string | null; status: string; createdAt: string }[];
  diary: { id: string; message: string; at: string }[];
  /** This person's conversation with the office on this job (never seen by the client). */
  messages: TeamMessage[];
  manager: { name: string; phone: string };
}

/** Load one site for a worker (null when the job can't be read). */
export async function crewSite(quoteId: string, worker: { id: string; name: string }, now = new Date(), opts: { detail?: boolean } = {}): Promise<(CrewSite & { detail?: TraderDetail }) | null> {
  const job = await loadJob(quoteId);
  if (!job?.admin) return null;
  const d = db(), today = londonDay(now), a = job.admin;
  const plan = workPlan(a.result.lines, job.docs.programme, { today, materials: a.materials, ticks: a.ticks,
    stageStatus: Object.fromEntries(job.progress.stages.map(st => [st.stage, st.status])), stagePercent: Object.fromEntries(job.progress.stages.map(st => [st.stage, st.percent])) });
  const manager = { name: job.portal.managerName || job.company.siteManager, phone: job.portal.managerPhone || job.company.siteManagerPhone };
  const rams = siteRams(job.docs, { siteAddress: job.quote.siteAddress, reference: job.quote.reference, company: job.company, accessNotes: job.job.accessNotes, manager });
  const [signed, checkIns, requests, events] = await Promise.all([
    hasSigned(d, quoteId, worker.id, rams.hash), listCheckIns(d, { quoteId, workerId: worker.id, sinceDays: 2 }),
    listMaterialRequests(d, { quoteId }), listEvents(d, quoteId, false, 200),
  ]);
  const messages = await listTeamMessages(d, quoteId, worker.id).catch(() => [] as TeamMessage[]);
  const mine = checkIns.filter(c => londonDay(c.at) === today);
  const last = mine[mine.length - 1];
  const steps: CrewStep[] = plan.steps.map(s => ({ n: s.n, stage: s.stage, label: s.label, start: s.start, end: s.end, status: s.status, percent: s.percent, tasks: s.tasks, done: s.done, before: s.before, trades: s.trades.map(t => t.trade) }));
  // The stage to show first: the first one under way, else the first not finished.
  const current = Math.max(0, steps.findIndex(s => s.status === "IN_PROGRESS") >= 0 ? steps.findIndex(s => s.status === "IN_PROGRESS") : steps.findIndex(s => s.status !== "DONE"));
  const actor = `crew:${worker.name}`;
  let detail: TraderDetail | undefined;
  if (opts.detail) {
    const docs = await listDocuments(d, quoteId).catch(() => []);
    const label = new Map(steps.map(x => [x.stage, x.label]));
    detail = {
      accessNotes: job.job.accessNotes,
      start: steps.find(x => x.start)?.start ?? job.job.startDate ?? null, end: [...steps].reverse().find(x => x.end)?.end ?? null,
      scope: (job.customer.scopeItems ?? []).filter(x => label.has(x.stage)).map(x => ({ stage: x.stage, label: label.get(x.stage)!, text: x.text })),
      drawings: docs.filter(x => (TRADER_DOC_CATEGORIES as readonly string[]).includes(x.category)).map(x => ({ id: x.id, title: x.title, category: x.category, url: x.url, fileName: x.fileName })),
      materials: (a.materials ?? []).map(m => ({ stage: m.stage, label: m.label, neededBy: m.start ?? null,
        items: m.items.filter(i => i.status !== "NOT_NEEDED").map(i => ({ description: i.description, quantity: i.quantity, unit: i.unit, status: i.status, supplier: i.clientSupplied ? "" : i.supplier, byClient: i.clientSupplied })) }))
        .filter(m => m.items.length),
      clientSupplies: job.supplies.map(x => ({ item: `${x.item}${x.quantity ? ` – ${x.quantity} ${x.unit}` : ""}`, neededBy: x.neededBy ?? null, status: x.status })),
    };
  }
  return {
    detail,
    quoteId, name: job.quote.siteAddress || job.quote.reference, reference: job.quote.reference, status: job.job.status,
    inside: last?.kind === "IN",
    times: mine.map(c => `${c.kind === "IN" ? "In" : "Out"} ${new Date(c.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })}`),
    rams, signed, steps, current,
    snags: job.snags.filter(s => s.status === "OPEN" || (s.doneAt && londonDay(s.doneAt) === today)).map(s => ({ id: s.id, title: s.title, location: s.location, status: s.status })),
    requests: requests.filter(r => r.workerId === worker.id && (r.status === "OPEN" || r.status === "ORDERED" || londonDay(r.updatedAt) === today))
      .map(r => ({ id: r.id, item: r.item, quantity: r.quantity, unit: r.unit, neededBy: r.neededBy, status: r.status, createdAt: new Date(r.createdAt).toISOString() })),
    diary: events.filter(e => e.kind === "DIARY" && e.actor === actor && londonDay(e.createdAt) === today).map(e => ({ id: e.id, message: e.message, at: new Date(e.createdAt).toISOString() })),
    messages: messages.slice(-60),
    manager,
  };
}
