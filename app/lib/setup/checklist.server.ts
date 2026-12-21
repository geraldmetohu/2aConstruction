import "server-only";
// "Getting started": what a firm still has to set up before it sends its first quote, worked out from the data
// itself (nothing to tick by hand). Used by the setup page and the banner on the dashboard home.
import { prisma } from "@/app/lib/db";
import { prismaDb, storageReady, type Sql } from "@/app/lib/takeoff/store";
import { companyProfile } from "@/app/lib/takeoff/prices.server";
import type { CompanyProfile } from "@/app/lib/takeoff/company";
import { encryptionReady, usingOwnKey } from "@/app/lib/takeoff/company-crypto";
import { mailConfigured } from "@/app/lib/takeoff/mail.server";
import { jobsReady, tasksReady } from "@/app/lib/takeoff/jobs-store";
import { portalReady } from "@/app/lib/takeoff/portal-store";
import { materialsReady } from "@/app/lib/takeoff/materials";
import { priceRunsReady } from "@/app/lib/takeoff/price-run";
import { siteAppReady } from "@/app/lib/takeoff/site-store";

export interface SetupStep { key: string; group: "Company" | "Prices" | "Team" | "First quote" | "Running it"; title: string; why: string; href: string; done: boolean; detail?: string }

const count = async (db: Sql, sql: string) => { try { const [r] = await db.query<{ n: number }>(sql); return r?.n ?? 0; } catch { return 0; } };

export async function setupChecklist(): Promise<{ steps: SetupStep[]; done: number; total: number }> {
  const db = prismaDb(prisma);
  const ready = await storageReady(db).catch(() => false);
  const c: CompanyProfile | null = await companyProfile().then(r => r.company).catch(() => null);
  const [quotes, sent, rateSets, links, workers, linked, jobs, tasks, portal, mats, runs, site] = await Promise.all([
    count(db, `SELECT count(*)::int AS n FROM "TakeoffQuote"`), count(db, `SELECT count(*)::int AS n FROM "TakeoffQuote" WHERE "status" <> 'DRAFT'`),
    count(db, `SELECT count(*)::int AS n FROM "TakeoffRateSet"`), count(db, `SELECT count(*)::int AS n FROM "TakeoffSupplierLink"`),
    count(db, `SELECT count(*)::int AS n FROM "TakeoffWorker" WHERE "active"`), count(db, `SELECT count(*)::int AS n FROM "TakeoffWorker" WHERE "active" AND "tokenHash" IS NOT NULL`),
    jobsReady(db).catch(() => false), tasksReady(db), portalReady(db).catch(() => false), materialsReady(db), priceRunsReady(db).catch(() => false), siteAppReady(db),
  ]);
  // The newest updates: budget estimates (17 Dec), trade accounts (13 Dec) and team updates (20 Dec).
  const latest = await count(db, `SELECT ((SELECT count(*) FROM information_schema.tables WHERE table_name = 'TakeoffEstimate')
    + (SELECT count(*) FROM information_schema.columns WHERE table_name = 'TakeoffWorker' AND column_name = 'accountId')
    + (SELECT count(*) FROM information_schema.columns WHERE table_name = 'TakeoffJobAssignment' AND column_name IN ('notifiedPlan', 'notifiedDay')))::int AS n`) === 4;
  const has = (...v: (string | undefined)[]) => v.every(x => !!x && x.trim().length > 0);
  const signed = (c?.signatories ?? []).filter(s => s.signatureUrl).length;
  const admins = (process.env.ADMIN_EMAILS ?? "").split(",").map(x => x.trim()).filter(Boolean).length;
  const steps: SetupStep[] = [
    { key: "db", group: "Running it", title: "Database up to date", why: "Every feature needs its tables. Run npx prisma migrate deploy after each update.", href: "/dashboard/setup", done: ready && jobs && tasks && portal && mats && runs && site && latest, detail: latest ? undefined : "The latest update isn't in the database yet – run npx prisma migrate deploy",
      detail: [!ready && "quotes", !jobs && "jobs", !portal && "client portal", !mats && "materials", !(tasks && runs) && "work plan & price runs", !site && "site app (20261207120000_site_app)"].filter(Boolean).join(", ") || undefined },
    { key: "company", group: "Company", title: "Company name, address, phone and email", why: "Printed on every quote, contract and invoice.", href: "/dashboard/company", done: !!c && has(c.name, c.address, c.phone, c.email) },
    { key: "logo", group: "Company", title: "Your logo", why: "Shown on quotes, invoices and purchase orders.", href: "/dashboard/company", done: !!c && has(c.logoUrl) },
    { key: "bank", group: "Company", title: "Bank details for invoices", why: "So clients can pay each stage. Stored encrypted.", href: "/dashboard/company", done: !!c && has(c.accountName, c.sortCode, c.accountNumber) },
    { key: "insurance", group: "Company", title: "Insurance", why: "Insurer, policy number and public liability cover go on the contract.", href: "/dashboard/company", done: !!c && has(c.insurer, c.policyNo, c.publicLiability) },
    { key: "signatures", group: "Company", title: "Who signs, with a signature", why: "Quotes and contracts are signed by the person you pick.", href: "/dashboard/company", done: signed > 0 },
    { key: "safety", group: "Company", title: "Site manager, health & safety lead, first aider", why: "Printed on the RAMS your team signs before checking in.", href: "/dashboard/company", done: !!c && has(c.siteManager, c.firstAider) },
    { key: "encrypt", group: "Company", title: "Your own encryption key", why: "Set COMPANY_DATA_KEY in the hosting settings so bank and company numbers are locked with a key only you hold.", href: "/dashboard/company", done: encryptionReady() && usingOwnKey() },
    { key: "rates", group: "Prices", title: "Check your labour and material rates", why: "Every quote is priced from them – change anything that isn't what you charge.", href: "/dashboard/rates", done: rateSets > 0 },
    { key: "suppliers", group: "Prices", title: "Link materials to your merchants", why: "Live supplier prices keep quotes up to date every week.", href: "/dashboard/supplier-prices", done: links >= 20, detail: links ? `${links} linked` : undefined },
    { key: "team", group: "Team", title: "Add your workers and subcontractors", why: "To book them on jobs, track days and pay.", href: "/dashboard/team", done: workers > 0, detail: workers ? `${workers} active` : undefined },
    { key: "links", group: "Team", title: "Send each person their phone link", why: "They sign the site induction, check in, tick work off, send photos and ask for materials.", href: "/dashboard/team", done: linked > 0 && linked >= Math.min(workers, 1), detail: workers ? `${linked} of ${workers} have a link` : undefined },
    { key: "email", group: "Running it", title: "Email sending", why: "Quotes, invoices, reminders and purchase orders go by email (RESEND_API_KEY and MAIL_FROM).", href: "/dashboard/notifications", done: mailConfigured() },
    { key: "admins", group: "Running it", title: "Who can use the office side", why: "ADMIN_EMAILS in the hosting settings – everyone in the office who signs in to the dashboard.", href: "/dashboard/accounts", done: admins > 0, detail: admins ? `${admins} admin${admins === 1 ? "" : "s"}` : undefined },
    { key: "cron", group: "Running it", title: "Daily automation", why: "CRON_SECRET makes the morning list, invoices, client reminders and weekly price updates run on their own.", href: "/dashboard/notifications", done: !!(process.env.CRON_SECRET || process.env.TAKEOFF_CRON_SECRET) },
    { key: "quote", group: "First quote", title: "Price your first job", why: "Room by room in the quote calculator, or from the job library.", href: "/dashboard/calculator", done: quotes > 0 },
    { key: "sent", group: "First quote", title: "Send your first quote", why: "The client gets a link to view, choose options, accept and sign.", href: "/dashboard/saved-quotes", done: sent > 0 },
  ];
  return { steps, done: steps.filter(s => s.done).length, total: steps.length };
}
