// Which of a quote's documents the client can see in their portal, and when each one was sent to them.
// The quotation itself is always visible (the client needs it to accept). Everything else follows the job's own
// choice, or – until the office chooses on a job – the default on the Emails & notifications page (which starts as
// "everything meant for the client", so existing quotes look exactly as before). Migration 20261129120000_portal_extras.
import type { Sql } from "./store";
import { getSetting, setSetting } from "../settings/app-settings";

import { ALWAYS_SHARED, BEFORE_SIGNING, CLIENT_DOCS } from "./doc-kinds";
export { ALWAYS_SHARED, BEFORE_SIGNING, CLIENT_DOCS, docLabel } from "./doc-kinds";
const KINDS = new Set(CLIENT_DOCS.map(([k]) => k));

export interface DocShare { kind: string; label: string; shared: boolean; explicit: boolean; sharedAt: Date | null; sentAt: Date | null }

export async function docShareReady(db: Sql) {
  try { const [r] = await db.query<{ ok: boolean }>(`SELECT to_regclass('"TakeoffDocumentShare"') IS NOT NULL AS ok`); return !!r?.ok; } catch { return false; }
}

/** The documents shared with a new quote until the office chooses otherwise on the job. */
export async function defaultSharedDocs(db: Sql): Promise<string[]> {
  const raw = await getSetting(db, "clientDocsDefault").catch(() => null);
  let v: unknown = null; try { v = raw ? JSON.parse(raw) : null; } catch { v = null; }
  return Array.isArray(v) ? [...new Set([...ALWAYS_SHARED, ...v.filter((k): k is string => typeof k === "string" && KINDS.has(k))])] : CLIENT_DOCS.map(([k]) => k);
}
export async function setDefaultSharedDocs(db: Sql, kinds: string[]) {
  await setSetting(db, "clientDocsDefault", JSON.stringify([...new Set([...ALWAYS_SHARED, ...kinds.filter(k => KINDS.has(k))])]));
}

/** Each client document for one quote: shared or not, and when it was shared / emailed. */
export async function docShares(db: Sql, quoteId: string): Promise<DocShare[]> {
  const defaults = await defaultSharedDocs(db);
  const rows = (await docShareReady(db))
    ? await db.query<{ kind: string; shared: boolean; sharedAt: Date | null; sentAt: Date | null }>(`SELECT "kind", "shared", "sharedAt", "sentAt" FROM "TakeoffDocumentShare" WHERE "quoteId" = $1::uuid`, [quoteId])
    : [];
  return CLIENT_DOCS.map(([kind, label]) => {
    const r = rows.find(x => x.kind === kind);
    const shared = ALWAYS_SHARED.includes(kind) || (r ? r.shared : defaults.includes(kind));
    return { kind, label, shared, explicit: !!r, sharedAt: r?.sharedAt ?? null, sentAt: r?.sentAt ?? null };
  });
}
export const sharedKinds = async (db: Sql, quoteId: string) => (await docShares(db, quoteId)).filter(d => d.shared).map(d => d.kind);
/** Before the client signs: the documents picked when the quote was sent, or the quotation, contract and cancellation form. */
export async function beforeSigningKinds(db: Sql, quoteId: string): Promise<string[]> {
  const all = await docShares(db, quoteId);
  return all.some(d => d.explicit) ? all.filter(d => d.shared).map(d => d.kind) : BEFORE_SIGNING;
}

/** Share or hold back documents on one quote. `sent` = the client was emailed about them now. */
export async function setDocsShared(db: Sql, quoteId: string, kinds: string[], shared: boolean, actor: string, sent = false) {
  if (!(await docShareReady(db))) throw new Error("This needs the database update 20261129120000_portal_extras (npx prisma migrate deploy).");
  const list = [...new Set(kinds)].filter(k => KINDS.has(k) && !(ALWAYS_SHARED.includes(k) && !shared));
  for (const kind of list) {
    await db.query(`INSERT INTO "TakeoffDocumentShare" ("quoteId", "kind", "shared", "sharedAt", "sentAt", "updatedBy") VALUES ($1::uuid, $2, $3, CASE WHEN $3 THEN now() END, CASE WHEN $4 THEN now() END, $5)
      ON CONFLICT ("quoteId", "kind") DO UPDATE SET "shared" = EXCLUDED."shared",
        "sharedAt" = CASE WHEN EXCLUDED."shared" AND NOT "TakeoffDocumentShare"."shared" THEN now() WHEN EXCLUDED."shared" THEN COALESCE("TakeoffDocumentShare"."sharedAt", now()) ELSE "TakeoffDocumentShare"."sharedAt" END,
        "sentAt" = CASE WHEN $4 THEN now() ELSE "TakeoffDocumentShare"."sentAt" END, "updatedBy" = EXCLUDED."updatedBy", "updatedAt" = now()`, [quoteId, kind, shared, sent && shared, actor]);
  }
  return list;
}
