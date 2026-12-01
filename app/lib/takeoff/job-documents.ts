// Uploaded documents for a job. Separate from the documents the system writes itself (quotation, contract, H&S pack).
import { StoreError, type Db, type Sql } from "./store";
import { addEvent } from "./jobs-store";

import { docCategoryLabel, type DocCategory } from "./doc-categories";
export { DOC_CATEGORIES, CLIENT_DOC_CATEGORIES, docCategoryLabel, type DocCategory } from "./doc-categories";

export interface JobDocument {
  id: string; quoteId: string; category: DocCategory; title: string; fileName: string; url: string; mimeType: string; sizeBytes: number;
  note: string; visibleToClient: boolean; uploadedBy: string; createdAt: Date; updatedAt: Date;
  /** Office order: pinned first, then the order set by hand, then newest first. */
  pinned: boolean; sortOrder: number;
  /** Who uploaded it: the office or the client (the client always sees their own). */
  uploadedByKind: "ADMIN" | "CLIENT";
}

const BASE = `"id"::text AS "id", "quoteId"::text AS "quoteId", "category", "title", "fileName", "url", "mimeType", "sizeBytes", "note", "visibleToClient", "uploadedBy", "createdAt", "updatedAt"`;
const COLS = (order: boolean) => order ? `${BASE}, "pinned", "sortOrder", "uploadedByKind"` : `${BASE}, false AS "pinned", 0 AS "sortOrder", 'ADMIN' AS "uploadedByKind"`;

/** True once the ordering / client-upload columns exist (migration 20261201120000_document_order). */
export async function documentOrderReady(db: Sql): Promise<boolean> {
  try {
    const [r] = await db.query<{ ok: boolean }>(`SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'TakeoffJobDocument' AND column_name = 'uploadedByKind') AS ok`);
    return !!r?.ok;
  } catch { return false; }
}

export async function documentsReady(db: Sql): Promise<boolean> {
  try { const [r] = await db.query<{ ok: boolean }>(`SELECT to_regclass('"TakeoffJobDocument"') IS NOT NULL AS ok`); return !!r?.ok; } catch { return false; }
}

/**
 * Documents of one project: pinned first, then the office's own order, then newest first.
 * The client sees what the office shared plus everything they uploaded themselves.
 */
export async function listDocuments(db: Sql, quoteId: string, clientOnly = false): Promise<JobDocument[]> {
  if (!(await documentsReady(db))) return [];
  const order = await documentOrderReady(db);
  const client = order ? `AND ("visibleToClient" OR "uploadedByKind" = 'CLIENT')` : `AND "visibleToClient"`;
  return db.query<JobDocument>(`SELECT ${COLS(order)} FROM "TakeoffJobDocument" WHERE "quoteId" = $1::uuid AND NOT "hidden" ${clientOnly ? client : ""}
    ORDER BY ${order ? `"pinned" DESC, "sortOrder", ` : ""}"createdAt" DESC, "id"`, [quoteId]);
}

export async function addDocuments(db: Db, quoteId: string, docs: { url: string; fileName: string; mimeType: string; sizeBytes: number; category: DocCategory; title?: string; visibleToClient?: boolean }[], actor: string, actorKind: "ADMIN" | "CLIENT" = "ADMIN") {
  if (!(await documentsReady(db))) throw new StoreError("Documents need the new database table (migration 20261104120000_add_job_documents).");
  const order = await documentOrderReady(db);
  if (actorKind === "CLIENT" && !order) throw new StoreError("Uploading isn't available yet – please email your plans to us.");
  return db.transaction(async tx => {
    for (const d of docs) {
      if (!/^https:\/\/[^\s]+$/.test(d.url)) throw new StoreError("Documents must be uploaded files (https links).");
      const title = (d.title?.trim() || d.fileName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "Document").slice(0, 200);
      // A client's own upload is always visible to them; the office decides what else they see.
      const visible = actorKind === "CLIENT" ? true : !!d.visibleToClient;
      const values = [quoteId, d.category, title, d.fileName.slice(0, 300), d.url, d.mimeType.slice(0, 120), Math.max(0, Math.min(2_000_000_000, Math.round(d.sizeBytes))), visible, actor];
      if (order) await tx.query(`INSERT INTO "TakeoffJobDocument" ("quoteId", "category", "title", "fileName", "url", "mimeType", "sizeBytes", "visibleToClient", "uploadedBy", "uploadedByKind")
        VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::int, $8::boolean, $9, $10) RETURNING "id"`, [...values, actorKind]);
      else await tx.query(`INSERT INTO "TakeoffJobDocument" ("quoteId", "category", "title", "fileName", "url", "mimeType", "sizeBytes", "visibleToClient", "uploadedBy")
        VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::int, $8::boolean, $9) RETURNING "id"`, values);
    }
    const what = `${docs.length} document${docs.length === 1 ? "" : "s"} (${docCategoryLabel(docs[0]?.category ?? "OTHER")})`;
    if (actorKind === "CLIENT") { await addEvent(tx, quoteId, "DOCUMENT", `You uploaded ${what}.`, "CLIENT", actor, true); return; }
    const shared = docs.filter(d => d.visibleToClient).length;
    await addEvent(tx, quoteId, "DOCUMENT", `${what} added.`, "ADMIN", actor, false);
    if (shared) await addEvent(tx, quoteId, "DOCUMENT", `${shared} new document${shared === 1 ? "" : "s"} shared with you.`, "ADMIN", actor, true);
  });
}

/**
 * The office's order for a project's documents: the ids in the order to show them (usually one type of document).
 * Ids not given keep their place after these.
 */
export async function reorderDocuments(db: Db, quoteId: string, ids: string[]) {
  if (!(await documentOrderReady(db))) throw new StoreError("Sorting documents needs migration 20261201120000_document_order.");
  return db.transaction(async tx => {
    const found = await tx.query<{ id: string }>(`SELECT "id"::text AS "id" FROM "TakeoffJobDocument" WHERE "quoteId" = $1::uuid AND "id" = ANY($2::uuid[])`, [quoteId, ids]);
    if (found.length !== new Set(ids).size) throw new StoreError("Some of those documents were not found – refresh the page.");
    for (const [i, id] of ids.entries()) await tx.query(`UPDATE "TakeoffJobDocument" SET "sortOrder" = $3::int, "updatedAt" = now() WHERE "id" = $1::uuid AND "quoteId" = $2::uuid RETURNING "id"`, [id, quoteId, i + 1]);
  });
}

export async function updateDocument(db: Db, quoteId: string, id: string, patch: { title?: string; category?: DocCategory; note?: string; visibleToClient?: boolean; hidden?: boolean; pinned?: boolean }, actor: string) {
  const order = await documentOrderReady(db);
  if (patch.pinned !== undefined && !order) throw new StoreError("Pinning documents needs migration 20261201120000_document_order.");
  return db.transaction(async tx => {
    const [cur] = await tx.query<JobDocument & { hidden: boolean }>(`SELECT ${COLS(order)}, "hidden" FROM "TakeoffJobDocument" WHERE "id" = $1::uuid AND "quoteId" = $2::uuid`, [id, quoteId]);
    if (!cur) throw new StoreError("Document not found.");
    const n = { title: (patch.title ?? cur.title).trim().slice(0, 200) || cur.title, category: patch.category ?? cur.category, note: (patch.note ?? cur.note).slice(0, 1000), visibleToClient: patch.visibleToClient ?? cur.visibleToClient, hidden: patch.hidden ?? cur.hidden };
    await tx.query(`UPDATE "TakeoffJobDocument" SET "title" = $2, "category" = $3, "note" = $4, "visibleToClient" = $5::boolean, "hidden" = $6::boolean, "updatedAt" = now() WHERE "id" = $1::uuid RETURNING "id"`,
      [id, n.title, n.category, n.note, n.visibleToClient && !n.hidden, n.hidden]);
    if (patch.pinned !== undefined) await tx.query(`UPDATE "TakeoffJobDocument" SET "pinned" = $2::boolean WHERE "id" = $1::uuid RETURNING "id"`, [id, patch.pinned]);
    if (n.visibleToClient && !cur.visibleToClient && !n.hidden) await addEvent(tx, quoteId, "DOCUMENT", `Document shared with you: ${n.title}.`, "ADMIN", actor, true);
  });
}
