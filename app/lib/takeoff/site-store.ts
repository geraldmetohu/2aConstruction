// Site app storage (migration 20261207120000_site_app): site inductions (RAMS signed before checking in), material
// requests from site, and purchase orders to suppliers. Plain parameterised SQL like jobs-store.ts; nothing is ever
// deleted – a cancelled request or order keeps its row with status CANCELLED.
import { addEvent } from "./jobs-store";
import { addNotice } from "./price-run";
import { StoreError, type Db, type Sql } from "./store";

export async function siteAppReady(db: Sql): Promise<boolean> {
  try {
    const [r] = await db.query<{ ok: boolean }>(`SELECT to_regclass('"TakeoffSiteInduction"') IS NOT NULL AND to_regclass('"TakeoffMaterialRequest"') IS NOT NULL AND to_regclass('"TakeoffPurchaseOrder"') IS NOT NULL AS ok`);
    return !!r?.ok;
  } catch { return false; }
}
const need = async (db: Sql) => { if (!(await siteAppReady(db))) throw new StoreError("This needs the database update 20261207120000_site_app (npx prisma migrate deploy)."); };
const notice = (db: Sql, n: { kind: string; title: string; body?: string; href?: string }) => addNotice(db, n).catch(() => undefined);

// ---------------------------------------------------------------- Site induction (RAMS)
export interface InductionRow { id: string; quoteId: string; workerId: string; ramsHash: string; signedName: string; signedAt: Date }
const IND = `"id"::text AS "id", "quoteId"::text AS "quoteId", "workerId"::text AS "workerId", "ramsHash", "signedName", "signedAt"`;

export async function listInductions(db: Sql, f: { quoteId?: string; workerId?: string } = {}): Promise<InductionRow[]> {
  if (!(await siteAppReady(db))) return [];
  const where: string[] = [], p: unknown[] = [];
  if (f.quoteId) { p.push(f.quoteId); where.push(`"quoteId" = $${p.length}::uuid`); }
  if (f.workerId) { p.push(f.workerId); where.push(`"workerId" = $${p.length}::uuid`); }
  return db.query<InductionRow>(`SELECT ${IND} FROM "TakeoffSiteInduction" ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY "signedAt"`, p);
}
/** Signed for this exact version of the site's RAMS (a changed RAMS has to be signed again). */
export async function hasSigned(db: Sql, quoteId: string, workerId: string, ramsHash: string) {
  if (!(await siteAppReady(db))) return true; // before the update, check-in works as it always did
  const [r] = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM "TakeoffSiteInduction" WHERE "quoteId" = $1::uuid AND "workerId" = $2::uuid AND "ramsHash" = $3`, [quoteId, workerId, ramsHash]);
  return (r?.n ?? 0) > 0;
}
export async function signInduction(db: Db, quoteId: string, workerId: string, workerName: string, ramsHash: string, signedName: string) {
  await need(db);
  const name = signedName.trim().replace(/\s+/g, " ");
  if (name.length < 3) throw new StoreError("Type your full name to sign.");
  return db.transaction(async tx => {
    await tx.query(`INSERT INTO "TakeoffSiteInduction" ("quoteId", "workerId", "ramsHash", "signedName") VALUES ($1::uuid, $2::uuid, $3, $4) ON CONFLICT ("quoteId", "workerId", "ramsHash") DO NOTHING`,
      [quoteId, workerId, ramsHash, name.slice(0, 120)]);
    await addEvent(tx, quoteId, "INDUCTION", `${workerName} read and signed the site induction & RAMS (signed “${name}”).`, "WORKER", `crew:${workerName}`, false);
  });
}

// ---------------------------------------------------------------- Material requests from site
export type RequestStatus = "OPEN" | "ORDERED" | "DELIVERED" | "CANCELLED";
export interface MaterialRequestRow { id: string; quoteId: string; workerId: string | null; item: string; quantity: number; unit: string; neededBy: string | null; note: string; status: RequestStatus; poId: string | null; requestedBy: string; createdAt: Date; updatedAt: Date }
const REQ = `"id"::text AS "id", "quoteId"::text AS "quoteId", "workerId"::text AS "workerId", "item", "quantity"::float8 AS "quantity", "unit", to_char("neededBy", 'YYYY-MM-DD') AS "neededBy", "note", "status", "poId"::text AS "poId", "requestedBy", "createdAt", "updatedAt"`;

export async function addMaterialRequest(db: Db, quoteId: string, r: { item: string; quantity: number; unit: string; neededBy: string | null; note: string }, by: { workerId: string | null; name: string; kind: "WORKER" | "ADMIN" }, reference = "") {
  await need(db);
  const item = r.item.trim();
  if (item.length < 2) throw new StoreError("Say what you need.");
  if (!(r.quantity > 0)) throw new StoreError("Enter how many you need.");
  const row = await db.transaction(async tx => {
    const [row] = await tx.query<MaterialRequestRow>(`INSERT INTO "TakeoffMaterialRequest" ("quoteId", "workerId", "item", "quantity", "unit", "neededBy", "note", "requestedBy")
      VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::date, $7, $8) RETURNING ${REQ}`,
      [quoteId, by.workerId, item.slice(0, 200), r.quantity, r.unit.trim().slice(0, 20), r.neededBy, r.note.trim().slice(0, 500), by.name.slice(0, 120)]);
    await addEvent(tx, quoteId, "REQUEST", `${by.name} asked for ${row.quantity} ${row.unit} ${row.item}${row.neededBy ? ` by ${row.neededBy}` : ""}.`, by.kind, by.kind === "WORKER" ? `crew:${by.name}` : by.name, false);
    return row;
  });
  // The office notice goes after the request is saved, so a problem with notices never loses the request.
  if (by.kind === "WORKER") await notice(db, { kind: "MATERIAL_REQUEST", title: `${by.name} needs ${row.quantity} ${row.unit} ${row.item}`.replace(/\s+/g, " "), body: `${reference ? `${reference}: ` : ""}${row.neededBy ? `needed by ${row.neededBy}. ` : ""}${row.note}`, href: `/dashboard/jobs/${quoteId}?tab=orders` });
  return row;
}
export async function listMaterialRequests(db: Sql, f: { quoteId?: string; open?: boolean } = {}): Promise<MaterialRequestRow[]> {
  if (!(await siteAppReady(db))) return [];
  const where: string[] = [], p: unknown[] = [];
  if (f.quoteId) { p.push(f.quoteId); where.push(`"quoteId" = $${p.length}::uuid`); }
  if (f.open) where.push(`"status" IN ('OPEN', 'ORDERED')`);
  return db.query<MaterialRequestRow>(`SELECT ${REQ} FROM "TakeoffMaterialRequest" ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ("status" IN ('DELIVERED', 'CANCELLED')), "createdAt" DESC LIMIT 300`, p);
}
export async function setMaterialRequestStatus(db: Sql, quoteId: string, id: string, status: RequestStatus, actor: string, poId?: string) {
  await need(db);
  const rows = await db.query(`UPDATE "TakeoffMaterialRequest" SET "status" = $3, "poId" = COALESCE($4::uuid, "poId"), "updatedAt" = now() WHERE "id" = $1::uuid AND "quoteId" = $2::uuid RETURNING "id"`, [id, quoteId, status, poId ?? null]);
  if (!rows.length) throw new StoreError("Request not found.");
  await addEvent(db, quoteId, "REQUEST", `Material request marked ${status.toLowerCase()}.`, "ADMIN", actor, false);
}

// ---------------------------------------------------------------- Purchase orders
export type PoStatus = "DRAFT" | "SENT" | "DELIVERED" | "CANCELLED";
export interface PoLine { description: string; quantity: number; unit: string; price?: number | null; itemKey?: string; stage?: string; requestId?: string }
export interface PurchaseOrderRow { id: string; number: string; quoteId: string; supplier: string; supplierEmail: string; deliverTo: string; neededBy: string | null; lines: PoLine[]; note: string; status: PoStatus; total: number; sentAt: Date | null; deliveredAt: Date | null; createdBy: string; createdAt: Date }
const PO = `"id"::text AS "id", "number", "quoteId"::text AS "quoteId", "supplier", "supplierEmail", "deliverTo", to_char("neededBy", 'YYYY-MM-DD') AS "neededBy", "lines", "note", "status", "total"::float8 AS "total", "sentAt", "deliveredAt", "createdBy", "createdAt"`;

export const formatPoNumber = (n: number) => `PO${String(n).padStart(6, "0")}`;
/** PO000100, PO000101… one after the highest so far. */
export async function nextPoNumber(db: Sql) {
  const [r] = await db.query<{ n: number | null }>(`SELECT max(substring("number" from 3)::int) AS n FROM "TakeoffPurchaseOrder" WHERE "number" ~ '^PO[0-9]+$'`);
  return formatPoNumber(Math.max(100, (r?.n ?? 99) + 1));
}
const poTotal = (lines: PoLine[]) => Math.round(lines.reduce((s, l) => s + (l.price ?? 0) * l.quantity, 0) * 100) / 100;

export async function createPurchaseOrder(db: Db, quoteId: string, po: { supplier: string; supplierEmail: string; deliverTo: string; neededBy: string | null; note: string; lines: PoLine[] }, actor: string) {
  await need(db);
  if (po.supplier.trim().length < 2) throw new StoreError("Enter the supplier.");
  const lines = po.lines.filter(l => l.description.trim() && l.quantity > 0);
  if (!lines.length) throw new StoreError("Add at least one item.");
  return db.transaction(async tx => {
    await tx.query(`SELECT 1 AS "ok" FROM pg_advisory_xact_lock(724003)`);
    const number = await nextPoNumber(tx);
    const [row] = await tx.query<PurchaseOrderRow>(`INSERT INTO "TakeoffPurchaseOrder" ("number", "quoteId", "supplier", "supplierEmail", "deliverTo", "neededBy", "lines", "note", "total", "createdBy")
      VALUES ($1, $2::uuid, $3, $4, $5, $6::date, $7::jsonb, $8, $9, $10) RETURNING ${PO}`,
      [number, quoteId, po.supplier.trim().slice(0, 120), po.supplierEmail.trim().slice(0, 200), po.deliverTo.trim().slice(0, 300), po.neededBy, JSON.stringify(lines), po.note.trim().slice(0, 1000), poTotal(lines), actor]);
    for (const l of lines) if (l.requestId) await tx.query(`UPDATE "TakeoffMaterialRequest" SET "poId" = $2::uuid, "updatedAt" = now() WHERE "id" = $1::uuid AND "quoteId" = $3::uuid`, [l.requestId, row.id, quoteId]);
    await addEvent(tx, quoteId, "ORDER", `Purchase order ${number} drafted for ${row.supplier} (${lines.length} item${lines.length === 1 ? "" : "s"}).`, "ADMIN", actor, false);
    return row;
  });
}
export async function listPurchaseOrders(db: Sql, quoteId?: string): Promise<PurchaseOrderRow[]> {
  if (!(await siteAppReady(db))) return [];
  return db.query<PurchaseOrderRow>(`SELECT ${PO} FROM "TakeoffPurchaseOrder" ${quoteId ? `WHERE "quoteId" = $1::uuid` : ""} ORDER BY "createdAt" DESC LIMIT 500`, quoteId ? [quoteId] : []);
}
export async function getPurchaseOrder(db: Sql, id: string): Promise<PurchaseOrderRow | null> {
  if (!(await siteAppReady(db))) return null;
  const [r] = await db.query<PurchaseOrderRow>(`SELECT ${PO} FROM "TakeoffPurchaseOrder" WHERE "id" = $1::uuid`, [id]);
  return r ?? null;
}
/** SENT stamps sentAt, DELIVERED stamps deliveredAt; requests on the order move with it. */
export async function setPurchaseOrderStatus(db: Db, quoteId: string, id: string, status: PoStatus, actor: string) {
  await need(db);
  return db.transaction(async tx => {
    const [po] = await tx.query<PurchaseOrderRow>(`SELECT ${PO} FROM "TakeoffPurchaseOrder" WHERE "id" = $1::uuid AND "quoteId" = $2::uuid FOR UPDATE`, [id, quoteId]);
    if (!po) throw new StoreError("Purchase order not found.");
    await tx.query(`UPDATE "TakeoffPurchaseOrder" SET "status" = $2, "sentAt" = CASE WHEN $2 = 'SENT' THEN COALESCE("sentAt", now()) ELSE "sentAt" END,
      "deliveredAt" = CASE WHEN $2 = 'DELIVERED' THEN now() ELSE "deliveredAt" END, "updatedAt" = now() WHERE "id" = $1::uuid`, [id, status]);
    const reqStatus = status === "SENT" ? "ORDERED" : status === "DELIVERED" ? "DELIVERED" : status === "CANCELLED" ? "OPEN" : null;
    if (reqStatus) await tx.query(`UPDATE "TakeoffMaterialRequest" SET "status" = $2, "updatedAt" = now() WHERE "poId" = $1::uuid AND "status" <> 'CANCELLED'`, [id, reqStatus]);
    await addEvent(tx, quoteId, "ORDER", `Purchase order ${po.number} (${po.supplier}) ${status === "SENT" ? "sent" : status.toLowerCase()}.`, "ADMIN", actor, false);
    return { ...po, status };
  });
}

/** Suppliers in Contacts (role "materials") with an email, for the purchase order "to" field. */
export async function supplierContacts(db: Sql): Promise<{ name: string; email: string }[]> {
  try {
    return await db.query<{ name: string; email: string }>(`SELECT DISTINCT ON (lower("email")) "name", "email" FROM "Contact" WHERE "role"::text = 'materials' AND "email" <> '' ORDER BY lower("email"), "createdAt" DESC NULLS LAST LIMIT 200`);
  } catch { return []; }
}
