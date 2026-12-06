// Supplier prices updated in the background: "Update prices now" (or the weekly cron) starts a run; each step reads
// linked products 50 at a time until its time is up, records progress, and the next step carries on – started by the
// step itself, by the cron, or by any open Supplier prices page – so nobody has to keep a page open. Two retry
// passes re-read anything a busy merchant didn't answer. At 100% the office gets an in-app notice.
// Only one step works at a time (a lease on the run row).
import type { Db, Sql } from "./store";
import { countLinksDue } from "./store";

export interface PriceRun {
  id: string; startedAt: string; finishedAt: string | null; status: "RUNNING" | "DONE" | "STOPPED"; pass: number;
  total: number; done: number; checked: number; updated: number; failed: number; requestedBy: string; lastStepAt: string | null;
}
export const RETRY_PASSES = 2;
const COLS = `"id"::text AS "id", "startedAt", "finishedAt", "status", "pass", "total", "done", "checked", "updated", "failed", "requestedBy", "lastStepAt"`;
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : d == null ? null : String(d));
const shape = (r: Record<string, unknown>): PriceRun => ({ ...(r as unknown as PriceRun), startedAt: iso(r.startedAt)!, finishedAt: iso(r.finishedAt), lastStepAt: iso(r.lastStepAt) });

export async function priceRunsReady(db: Sql) {
  try {
    const [r] = await db.query<{ ok: boolean }>(`SELECT to_regclass('"TakeoffPriceRun"') IS NOT NULL AND to_regclass('"AdminNotice"') IS NOT NULL AS ok`);
    return !!r?.ok;
  } catch { return false; }
}

/** The run in progress, or the latest one. */
export async function latestRun(db: Sql): Promise<PriceRun | null> {
  const [r] = await db.query<Record<string, unknown>>(`SELECT ${COLS} FROM "TakeoffPriceRun" ORDER BY ("status" = 'RUNNING') DESC, "startedAt" DESC LIMIT 1`);
  return r ? shape(r) : null;
}

/** Start a run, or return the one already going (a run not stepped for 30 minutes is treated as stopped). */
export async function startRun(db: Sql, by: string): Promise<{ run: PriceRun; started: boolean }> {
  await db.query(`UPDATE "TakeoffPriceRun" SET "status" = 'STOPPED', "finishedAt" = now() WHERE "status" = 'RUNNING' AND coalesce("lastStepAt", "startedAt") < now() - interval '30 minutes'`);
  const cur = await latestRun(db);
  if (cur?.status === "RUNNING") return { run: cur, started: false };
  const total = await countLinksDue(db, 0, false);
  const [r] = await db.query<Record<string, unknown>>(`INSERT INTO "TakeoffPriceRun" ("total", "requestedBy") VALUES ($1, $2) RETURNING ${COLS}`, [total, by.slice(0, 200)]);
  return { run: shape(r), started: true };
}

/** Reads up to `limit` links: not read since `hours` ago, or on a retry pass with no good price since then and not tried since `triedHours` ago. */
type Refresh = (db: Db, limit: number, hours: number, retry: boolean, triedHours?: number) => Promise<{ checked: number; ok: number }>;

/**
 * Work on the run for up to `budgetMs`. Returns the run afterwards (or `busy` when another step holds it).
 * `refresh` reads up to `limit` links not read (or, on a retry pass, not read well) in the last `hours`.
 */
export async function stepRun(db: Db, id: string, refresh: Refresh, budgetMs = 200_000, now = () => Date.now()): Promise<{ run: PriceRun | null; busy: boolean }> {
  const leaseSec = Math.ceil(budgetMs / 1000) + 60;
  const got = await db.query<Record<string, unknown>>(`UPDATE "TakeoffPriceRun" SET "leaseUntil" = now() + ($2::int * interval '1 second'), "lastStepAt" = now()
    WHERE "id" = $1::uuid AND "status" = 'RUNNING' AND ("leaseUntil" IS NULL OR "leaseUntil" < now()) RETURNING ${COLS}`, [id, leaseSec]);
  if (!got.length) {
    const [r] = await db.query<Record<string, unknown>>(`SELECT ${COLS} FROM "TakeoffPriceRun" WHERE "id" = $1::uuid`, [id]);
    return { run: r ? shape(r) : null, busy: !!r && r.status === "RUNNING" };
  }
  const run = shape(got[0]);
  const [{ passLeft: left0, passStartedAt }] = await db.query<{ passLeft: number; passStartedAt: Date | string | null }>(`SELECT "passLeft", "passStartedAt" FROM "TakeoffPriceRun" WHERE "id" = $1::uuid`, [id]);
  let passStart = passStartedAt ? new Date(passStartedAt).getTime() : Date.now();
  const sincePass = () => Math.max(0, (Date.now() - passStart) / 3_600_000);
  const t0 = now(), since = () => Math.max(0, (Date.now() - new Date(run.startedAt).getTime()) / 3_600_000);
  let { pass, checked, updated, done } = run, passLeft = left0, finished = false;
  const save = () => db.query(`UPDATE "TakeoffPriceRun" SET "checked" = $2, "updated" = $3, "done" = $4, "pass" = $5, "passLeft" = $6, "lastStepAt" = now() WHERE "id" = $1::uuid`, [id, checked, updated, done, pass, passLeft]);
  while (now() - t0 < budgetMs) {
    if (pass === 0) {
      // Main pass: every linked product not read since the run started.
      const r = await refresh(db, 50, since(), false);
      checked += r.checked; updated += r.ok;
      const left = await countLinksDue(db, since(), false);
      done = Math.max(0, run.total - left);
      if (left > 0 && r.checked > 0) { await save(); continue; }
    } else if (passLeft > 0) {
      // Retry pass: the products with no good price since the start, each read once more.
      const r = await refresh(db, Math.min(50, passLeft), since(), true, sincePass());
      checked += r.checked; updated += r.ok; passLeft = r.checked ? passLeft - r.checked : 0;
      if (passLeft > 0) { await save(); continue; }
    }
    // This pass is finished: another retry pass if anything still has no good price, else done.
    const bad = await countLinksDue(db, since(), true);
    if (pass < RETRY_PASSES && bad > 0) {
      pass++; passLeft = bad; passStart = Date.now();
      await db.query(`UPDATE "TakeoffPriceRun" SET "passStartedAt" = now() WHERE "id" = $1::uuid`, [id]);
      await save(); continue;
    }
    finished = true; break;
  }
  if (!finished) await save();
  if (finished) {
    const failed = await countLinksDue(db, since(), true);
    const [r] = await db.query<Record<string, unknown>>(`UPDATE "TakeoffPriceRun" SET "status" = 'DONE', "finishedAt" = now(), "done" = "total", "failed" = $2, "pass" = $3, "leaseUntil" = NULL
      WHERE "id" = $1::uuid RETURNING ${COLS}`, [id, failed, pass]);
    const fin = shape(r);
    await addNotice(db, { kind: "PRICES", title: "Supplier prices updated – 100%", href: "/dashboard/supplier-prices",
      body: `${fin.updated} price${fin.updated === 1 ? "" : "s"} read from the merchants${failed ? `; ${failed} product${failed === 1 ? "" : "s"} could not be read – see Supplier prices` : " – every linked product"}.` });
    return { run: fin, busy: false };
  }
  const [r] = await db.query<Record<string, unknown>>(`UPDATE "TakeoffPriceRun" SET "leaseUntil" = NULL WHERE "id" = $1::uuid RETURNING ${COLS}`, [id]);
  return { run: shape(r), busy: false };
}

/** Percent done: the main pass is 90%, the retry passes the last 10%. */
export const runPercent = (r: PriceRun) => r.status !== "RUNNING" ? 100 : Math.min(99, Math.floor((r.total ? r.done / r.total : 1) * 90 + (r.pass / (RETRY_PASSES + 1)) * 10));

// ---------------------------------------------------------------- In-app notices
export interface Notice { id: string; kind: string; title: string; body: string; href: string; createdAt: string }
export async function addNotice(db: Sql, n: { kind: string; title: string; body?: string; href?: string }) {
  await db.query(`INSERT INTO "AdminNotice" ("kind", "title", "body", "href") VALUES ($1, $2, $3, $4)`, [n.kind, n.title.slice(0, 200), (n.body ?? "").slice(0, 1000), n.href ?? ""]);
}
export async function unreadNotices(db: Sql, limit = 10): Promise<Notice[]> {
  const rows = await db.query<Record<string, unknown>>(`SELECT "id"::text AS "id", "kind", "title", "body", "href", "createdAt" FROM "AdminNotice" WHERE "readAt" IS NULL ORDER BY "createdAt" DESC LIMIT $1`, [limit]);
  return rows.map(r => ({ ...(r as unknown as Notice), createdAt: iso(r.createdAt)! }));
}
export async function markNoticesRead(db: Sql, ids: string[]) {
  if (ids.length) await db.query(`UPDATE "AdminNotice" SET "readAt" = now() WHERE "id"::text = ANY($1::text[]) AND "readAt" IS NULL`, [ids]);
}
