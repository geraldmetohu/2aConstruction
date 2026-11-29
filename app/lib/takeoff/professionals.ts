// The client's professionals on a job – architect, structural engineer, building control, party wall surveyor …
// The client adds them in their portal (or the office does), and each one is also kept in our Contacts list so we
// can find them again on the next job. Migration 20261129120000_portal_extras. Nothing is deleted: removing one
// from a job only hides it there.
import { z } from "zod";
import { StoreError, type Db, type Sql } from "./store";

import { PRO_ROLES, proRoleLabel, type ProRole } from "./professional-roles";
export { PRO_ROLES, proRoleLabel, type ProRole };

export const professionalSchema = z.object({
  id: z.string().uuid().optional(),
  role: z.enum(PRO_ROLES.map(([k]) => k) as [ProRole, ...ProRole[]]),
  company: z.string().trim().max(160).default(""),
  name: z.string().trim().max(160).default(""),
  phone: z.string().trim().max(40).default(""),
  email: z.string().trim().max(200).default("").refine(s => !s || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s), "Check the email address"),
  /** Building control application number, party wall award reference, drawing numbers … */
  reference: z.string().trim().max(160).default(""),
  notes: z.string().trim().max(1000).default(""),
}).refine(p => p.company || p.name, "Add a name or a company");
export type ProfessionalInput = z.input<typeof professionalSchema>;
export interface Professional { id: string; quoteId: string; role: ProRole; company: string; name: string; phone: string; email: string; reference: string; notes: string; contactId: string | null; addedByKind: "CLIENT" | "ADMIN"; createdAt: Date; updatedAt: Date }

let ready: boolean | undefined;
export async function professionalsReady(db: Sql) {
  if (ready) return true;
  try { const [r] = await db.query<{ ok: boolean }>(`SELECT to_regclass('"TakeoffProfessional"') IS NOT NULL AS ok`); ready = !!r?.ok || undefined; return !!r?.ok; } catch { return false; }
}

export async function listProfessionals(db: Sql, quoteId: string): Promise<Professional[]> {
  if (!(await professionalsReady(db))) return [];
  return db.query<Professional>(`SELECT "id"::text AS "id", "quoteId"::text AS "quoteId", "role", "company", "name", "phone", "email", "reference", "notes", "contactId", "addedByKind", "createdAt", "updatedAt"
    FROM "TakeoffProfessional" WHERE "quoteId" = $1::uuid AND "removedAt" IS NULL ORDER BY "createdAt"`, [quoteId]);
}

/** Our Contacts list: the same person (by email, or by name + phone) is updated, not added twice. */
async function syncContact(tx: Sql, p: z.output<typeof professionalSchema>, siteAddress: string, existing: string | null): Promise<string | null> {
  const [hasContact] = await tx.query<{ ok: boolean }>(`SELECT to_regclass('"Contact"') IS NOT NULL AS ok`);
  if (!hasContact?.ok) return null;
  const name = [p.name, p.company].filter(Boolean).join(" – ").slice(0, 300);
  const description = `${proRoleLabel(p.role)}${p.reference ? ` · ref ${p.reference}` : ""} · from the client at ${siteAddress || "a job"}${p.notes ? ` · ${p.notes}` : ""}`.slice(0, 1000);
  const role = p.role === "ARCHITECT" ? "architect" : "other";
  let id = existing;
  // The Contact id column may be text or uuid depending on how the table was first made, so compare as text.
  if (!id && p.email) id = (await tx.query<{ id: string }>(`SELECT "id"::text AS id FROM "Contact" WHERE lower("email") = lower($1) LIMIT 1`, [p.email]))[0]?.id ?? null;
  if (!id && p.phone) id = (await tx.query<{ id: string }>(`SELECT "id"::text AS id FROM "Contact" WHERE regexp_replace("phone", '\\D', '', 'g') = regexp_replace($1, '\\D', '', 'g') AND lower("name") = lower($2) LIMIT 1`, [p.phone, name]))[0]?.id ?? null;
  if (id) {
    const r = await tx.query(`UPDATE "Contact" SET "name" = $2, "email" = CASE WHEN $3 = '' THEN "email" ELSE $3 END, "phone" = CASE WHEN $4 = '' THEN "phone" ELSE $4 END,
      "description" = $5 WHERE "id"::text = $1 RETURNING 1`, [id, name, p.email, p.phone, description]);
    if (r.length) return id;
  }
  const [row] = await tx.query<{ id: string }>(`INSERT INTO "Contact" ("id", "name", "email", "phone", "role", "description", "address", "price") VALUES (gen_random_uuid(), $1, $2, $3, $4::"Role", $5, '', '') RETURNING "id"::text AS id`,
    [name, p.email, p.phone, role, description]);
  return row.id;
}

/** Add or update one of the job's professionals (and the matching contact). */
export async function saveProfessional(db: Db, quoteId: string, raw: unknown, by: "CLIENT" | "ADMIN") {
  if (!(await professionalsReady(db))) throw new StoreError("This needs the database update 20261129120000_portal_extras (npx prisma migrate deploy).");
  const p = professionalSchema.parse(raw);
  return db.transaction(async tx => {
    const [q] = await tx.query<{ siteAddress: string }>(`SELECT "siteAddress" FROM "TakeoffQuote" WHERE "id" = $1::uuid`, [quoteId]);
    if (!q) throw new StoreError("That job was not found.");
    let current: { id: string; contactId: string | null } | undefined;
    if (p.id) {
      [current] = await tx.query<{ id: string; contactId: string | null }>(`SELECT "id"::text AS id, "contactId" FROM "TakeoffProfessional" WHERE "id" = $1::uuid AND "quoteId" = $2::uuid AND "removedAt" IS NULL FOR UPDATE`, [p.id, quoteId]);
      if (!current) throw new StoreError("That contact was not found on this job.");
    }
    const contactId = await syncContact(tx, p, q.siteAddress, current?.contactId ?? null);
    if (current) {
      await tx.query(`UPDATE "TakeoffProfessional" SET "role" = $2, "company" = $3, "name" = $4, "phone" = $5, "email" = $6, "reference" = $7, "notes" = $8, "contactId" = $9, "updatedAt" = now() WHERE "id" = $1::uuid`,
        [current.id, p.role, p.company, p.name, p.phone, p.email, p.reference, p.notes, contactId]);
      return { id: current.id, contactId };
    }
    const [n] = await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM "TakeoffProfessional" WHERE "quoteId" = $1::uuid AND "removedAt" IS NULL`, [quoteId]);
    if (n.n >= 20) throw new StoreError("A job can have up to 20 contacts.");
    const [row] = await tx.query<{ id: string }>(`INSERT INTO "TakeoffProfessional" ("quoteId", "role", "company", "name", "phone", "email", "reference", "notes", "contactId", "addedByKind")
      VALUES ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING "id"::text AS id`, [quoteId, p.role, p.company, p.name, p.phone, p.email, p.reference, p.notes, contactId, by]);
    return { id: row.id, contactId };
  });
}

/** Take one off the job (kept in the database and in our Contacts). */
export async function removeProfessional(db: Sql, quoteId: string, id: string) {
  if (!(await professionalsReady(db))) throw new StoreError("This needs the database update 20261129120000_portal_extras.");
  const r = await db.query(`UPDATE "TakeoffProfessional" SET "removedAt" = now(), "updatedAt" = now() WHERE "id" = $1::uuid AND "quoteId" = $2::uuid AND "removedAt" IS NULL RETURNING 1`, [id, quoteId]);
  if (!r.length) throw new StoreError("That contact was not found on this job.");
}
