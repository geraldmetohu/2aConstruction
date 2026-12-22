// Budget estimates in the database (TakeoffEstimate), and the previous jobs offered as case studies. Pure SQL.
import { StoreError, type Sql } from "./store";
import { caseArea, estimateRef, estimateSchema, estimateTotals, linesFromCase, scrubCaseText, type EstimateInput } from "./estimates";

export interface EstimateRow {
  id: string; reference: string; status: "DRAFT" | "SENT" | "WITHDRAWN"; clientName: string; clientEmail: string; siteAddress: string; projectType: string;
  data: EstimateInput; gross: number; caseQuoteId: string | null; linkedQuoteId: string | null;
  sentAt: Date | null; viewedAt: Date | null; requestedAt: Date | null; withdrawnAt: Date | null; createdBy: string; createdAt: Date; updatedAt: Date;
}
const COLS = `"id"::text AS "id", "reference", "status", "clientName", "clientEmail", "siteAddress", "projectType", "data", "gross"::float8 AS "gross",
  "caseQuoteId"::text AS "caseQuoteId", "linkedQuoteId"::text AS "linkedQuoteId", "sentAt", "viewedAt", "requestedAt", "withdrawnAt", "createdBy", "createdAt", "updatedAt"`;

export async function estimatesReady(db: Sql) {
  const [r] = await db.query<{ ok: boolean }>(`SELECT to_regclass('"TakeoffEstimate"') IS NOT NULL AS "ok"`);
  return !!r?.ok;
}

export async function createEstimate(db: Sql, raw: unknown, actor: string) {
  const e = estimateSchema.parse(raw), t = estimateTotals(e);
  const [n] = await db.query<{ n: string }>(`SELECT nextval('"TakeoffEstimate_ref_seq"')::text AS "n"`);
  const [row] = await db.query<{ id: string; reference: string }>(
    `INSERT INTO "TakeoffEstimate" ("reference", "clientName", "clientEmail", "siteAddress", "projectType", "data", "gross", "caseQuoteId", "createdBy")
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8::uuid, $9) RETURNING "id"::text AS "id", "reference"`,
    [estimateRef(Number(n.n)), e.clientName, e.clientEmail, e.siteAddress, e.projectType, JSON.stringify(e), t.gross, e.caseStudy.quoteId, actor]);
  return row;
}

export async function updateEstimate(db: Sql, id: string, raw: unknown) {
  const e = estimateSchema.parse(raw), t = estimateTotals(e);
  const rows = await db.query<{ id: string }>(
    `UPDATE "TakeoffEstimate" SET "clientName" = $2, "clientEmail" = $3, "siteAddress" = $4, "projectType" = $5, "data" = $6::jsonb, "gross" = $7, "caseQuoteId" = $8::uuid, "updatedAt" = now()
     WHERE "id" = $1::uuid AND "status" <> 'WITHDRAWN' RETURNING "id"::text AS "id"`,
    [id, e.clientName, e.clientEmail, e.siteAddress, e.projectType, JSON.stringify(e), t.gross, e.caseStudy.quoteId]);
  if (!rows.length) throw new StoreError("That estimate can't be changed (withdrawn or not found).");
  return e;
}

export async function getEstimate(db: Sql, id: string) {
  const [r] = await db.query<EstimateRow>(`SELECT ${COLS} FROM "TakeoffEstimate" WHERE "id" = $1::uuid`, [id]);
  return r ?? null;
}
export async function listEstimates(db: Sql) {
  return db.query<EstimateRow>(`SELECT ${COLS} FROM "TakeoffEstimate" ORDER BY "updatedAt" DESC LIMIT 500`);
}
/** What a client sees: estimates sent to their email and not withdrawn. */
export async function listClientEstimates(db: Sql, email: string) {
  return db.query<EstimateRow>(`SELECT ${COLS} FROM "TakeoffEstimate" WHERE lower("clientEmail") = lower($1) AND "status" = 'SENT' ORDER BY "sentAt" DESC`, [email]);
}

export async function markEstimateSent(db: Sql, id: string) {
  const rows = await db.query<{ id: string }>(`UPDATE "TakeoffEstimate" SET "status" = 'SENT', "sentAt" = now(), "updatedAt" = now() WHERE "id" = $1::uuid AND "status" <> 'WITHDRAWN' RETURNING "id"::text AS "id"`, [id]);
  if (!rows.length) throw new StoreError("That estimate can't be sent.");
}
export async function markEstimateViewed(db: Sql, id: string) {
  await db.query(`UPDATE "TakeoffEstimate" SET "viewedAt" = coalesce("viewedAt", now()) WHERE "id" = $1::uuid RETURNING "id"`, [id]);
}
export async function markEstimateRequested(db: Sql, id: string) {
  await db.query(`UPDATE "TakeoffEstimate" SET "requestedAt" = coalesce("requestedAt", now()) WHERE "id" = $1::uuid RETURNING "id"`, [id]);
}
/** Link (or unlink) the full quote that follows the estimate – the client then sees which one we're going with. */
export async function linkEstimateQuote(db: Sql, id: string, quoteId: string | null) {
  await db.query(`UPDATE "TakeoffEstimate" SET "linkedQuoteId" = $2::uuid, "updatedAt" = now() WHERE "id" = $1::uuid RETURNING "id"`, [id, quoteId]);
}
/** Withdraw: the client no longer sees it. Kept, never deleted. */
export async function withdrawEstimate(db: Sql, id: string) {
  await db.query(`UPDATE "TakeoffEstimate" SET "status" = 'WITHDRAWN', "withdrawnAt" = now(), "updatedAt" = now() WHERE "id" = $1::uuid RETURNING "id"`, [id]);
}

// ---------------------------------------------------------------- Case studies (previous jobs)
export interface CaseJob { id: string; reference: string; siteAddress: string; area: string; acceptedAt: Date | null; gross: number | null; packages: string[]; weeks: number | null; photos: number }

/** Accepted jobs to pick from, newest first, with what they were (packages), price, length and photo count. */
export async function listCaseJobs(db: Sql): Promise<CaseJob[]> {
  const rows = await db.query<{ id: string; reference: string; siteAddress: string; acceptedAt: Date | null; gross: number | null; input: { packages?: Record<string, { enabled?: boolean }> } | null; weeks: number | null; photos: number }>(`
    SELECT q."id"::text AS "id", q."reference", q."siteAddress", q."acceptedAt", (v."result" -> 'totals' ->> 'gross')::float8 AS "gross", v."input",
      (v."result" -> 'programme' ->> 'weeks')::float8 AS "weeks",
      (SELECT count(*)::int FROM "TakeoffJobPhoto" p WHERE p."quoteId" = q."id" AND NOT p."hidden") AS "photos"
    FROM "TakeoffQuote" q JOIN "TakeoffQuoteVersion" v ON v."quoteId" = q."id" AND v."version" = q."publishedVersion"
    WHERE q."status" = 'ACCEPTED' ORDER BY q."acceptedAt" DESC NULLS LAST LIMIT 300`).catch(async () =>
    // Without the photos table (older database), the same list without photo counts.
    (await db.query<{ id: string; reference: string; siteAddress: string; acceptedAt: Date | null; gross: number | null; input: { packages?: Record<string, { enabled?: boolean }> } | null; weeks: number | null }>(`
      SELECT q."id"::text AS "id", q."reference", q."siteAddress", q."acceptedAt", (v."result" -> 'totals' ->> 'gross')::float8 AS "gross", v."input", (v."result" -> 'programme' ->> 'weeks')::float8 AS "weeks"
      FROM "TakeoffQuote" q JOIN "TakeoffQuoteVersion" v ON v."quoteId" = q."id" AND v."version" = q."publishedVersion" WHERE q."status" = 'ACCEPTED' ORDER BY q."acceptedAt" DESC NULLS LAST LIMIT 300`)).map(r => ({ ...r, photos: 0 })));
  return rows.map(r => ({ id: r.id, reference: r.reference, siteAddress: r.siteAddress, area: caseArea(r.siteAddress), acceptedAt: r.acceptedAt, gross: r.gross, weeks: r.weeks,
    packages: Object.entries(r.input?.packages ?? {}).filter(([, p]) => p?.enabled).map(([k]) => k), photos: r.photos }));
}

/** A previous job as a case study: its stage prices (client-safe), length, scope summary and photos to choose from. */
export async function caseDetails(db: Sql, quoteId: string, label: (stage: string, pkg?: string) => string) {
  const [v] = await db.query<{ reference: string; siteAddress: string; clientName: string | null; customer: unknown; weeks: number | null; scope: string[] | null }>(`
    SELECT q."reference", q."siteAddress", q."clientName", v."customer", (v."result" -> 'programme' ->> 'weeks')::float8 AS "weeks", v."customer" -> 'scope' AS "scope"
    FROM "TakeoffQuote" q JOIN "TakeoffQuoteVersion" v ON v."quoteId" = q."id" AND v."version" = q."publishedVersion" WHERE q."id" = $1::uuid AND q."status" = 'ACCEPTED'`, [quoteId]);
  if (!v) throw new StoreError("That job isn't available as a case study.");
  const photos = await db.query<{ url: string; caption: string; stage: string; favourite: boolean }>(
    `SELECT "url", "caption", "stage", "favourite" FROM "TakeoffJobPhoto" WHERE "quoteId" = $1::uuid AND NOT "hidden" ORDER BY "favourite" DESC, "createdAt" LIMIT 120`, [quoteId]).catch(() => []);
  const who = v.clientName ?? "";
  return { reference: v.reference, area: caseArea(v.siteAddress), weeks: v.weeks, lines: linesFromCase(v.customer, label, who),
    scope: (Array.isArray(v.scope) ? v.scope : []).slice(0, 8).map(x => scrubCaseText(String(x), who)), photos };
}
