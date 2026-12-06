// Everyone we deal with ends up in Contacts on their own: clients on quotes and site visits, trades and workers on the
// team, people who send a website enquiry or fill in the estimator. The same person (same email, or same phone and
// name) is updated, never added twice, and nothing they already have is overwritten or removed – only empty
// fields are filled in and a dated note is added to the description.
// Never throws: saving a contact must not stop the quote, enquiry or worker being saved.
import type { Sql } from "@/app/lib/takeoff/store";

/** The Contact table's role values (Prisma enum "Role"). */
export type ContactRole = "client" | "painter" | "groundwork" | "scaffolding" | "roofer" | "carpetner" | "plaster" | "plasterboard"
  | "electric" | "plumbing" | "gas" | "bricklayer" | "labour" | "materials" | "skip" | "architect" | "other";

/** Our trade codes (team, rate book) → the Contact role. */
export function roleForTrade(trade: string): ContactRole {
  const t = trade.toUpperCase();
  if (/DECORAT|PAINT/.test(t)) return "painter";
  if (/GROUND|LANDSCAP/.test(t)) return "groundwork";
  if (/SCAFF/.test(t)) return "scaffolding";
  if (/ROOF/.test(t)) return "roofer";
  if (/CARPENT|JOINER|KITCHEN/.test(t)) return "carpetner";
  if (/PLASTER|RENDER/.test(t)) return "plaster";
  if (/DRYLIN|BOARD/.test(t)) return "plasterboard";
  if (/ELECTRIC/.test(t)) return "electric";
  if (/PLUMB/.test(t)) return "plumbing";
  if (/GAS/.test(t)) return "gas";
  if (/BRICK/.test(t)) return "bricklayer";
  if (/LABOUR|BUILDER|CLEAN/.test(t)) return "labour";
  if (/ARCHITECT/.test(t)) return "architect";
  return "other";
}

export interface AutoContact { name: string; email?: string; phone?: string; address?: string; role: ContactRole; /** Why they are in Contacts, e.g. "Client – quote Q-1042". */ note: string }

const clean = (s: string | undefined, max: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const today = () => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" }).format(new Date());

export async function upsertContact(db: Sql, c: AutoContact): Promise<string | null> {
  try {
    const name = clean(c.name, 300), email = clean(c.email, 300).toLowerCase(), phone = clean(c.phone, 60), address = clean(c.address, 500);
    if (!name && !email && !phone) return null;
    const [has] = await db.query<{ ok: boolean }>(`SELECT to_regclass('"Contact"') IS NOT NULL AS ok`);
    if (!has?.ok) return null;
    const note = `${clean(c.note, 400)} (${today()})`;
    let id: string | null = null;
    // The id column may be text or uuid depending on how the table was first made, so compare as text.
    if (email) id = (await db.query<{ id: string }>(`SELECT "id"::text AS id FROM "Contact" WHERE lower("email") = $1 LIMIT 1`, [email]))[0]?.id ?? null;
    if (!id && phone && name) id = (await db.query<{ id: string }>(`SELECT "id"::text AS id FROM "Contact" WHERE regexp_replace("phone", '\\D', '', 'g') = regexp_replace($1, '\\D', '', 'g') AND lower("name") = lower($2) LIMIT 1`, [phone, name]))[0]?.id ?? null;
    if (id) {
      // Fill in what is missing; add the note once (the same note twice on one day is skipped).
      await db.query(`UPDATE "Contact" SET
          "name" = CASE WHEN "name" = '' THEN $2 ELSE "name" END,
          "email" = CASE WHEN "email" = '' THEN $3 ELSE "email" END,
          "phone" = CASE WHEN "phone" = '' THEN $4 ELSE "phone" END,
          "address" = CASE WHEN "address" = '' THEN $5 ELSE "address" END,
          "description" = CASE WHEN position($6 in "description") > 0 THEN "description" WHEN "description" = '' THEN $6 ELSE left("description" || E'\\n' || $6, 4000) END
        WHERE "id"::text = $1`, [id, name, email, phone, address, note]);
      return id;
    }
    const [row] = await db.query<{ id: string }>(`INSERT INTO "Contact" ("id", "name", "email", "phone", "role", "description", "address", "price")
      VALUES (gen_random_uuid(), $1, $2, $3, $4::"Role", $5, $6, '') RETURNING "id"::text AS id`, [name || email || phone, email, phone, c.role, note, address]);
    return row?.id ?? null;
  } catch (e) {
    console.error("[contacts] auto-save failed", e);
    return null;
  }
}
