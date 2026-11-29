import "server-only";
import { isCatalogueAdmin } from "@/app/lib/catalogue/validation";
import type { Sql } from "@/app/lib/takeoff/store";

/**
 * Whose client area this request reads: the signed-in client's own, or – for an admin using "View as client" –
 * the quote's client. Admins never act as the client; this is only for reading pages and documents.
 */
export async function viewerEmail(db: Sql, quoteId: string, user: { id?: string | null; email?: string | null } | null): Promise<string | null> {
  if (!user?.email) return null;
  if (isCatalogueAdmin(user, process.env.ADMIN_EMAILS)) {
    const [q] = await db.query<{ clientEmail: string }>(`SELECT "clientEmail" FROM "TakeoffQuote" WHERE "id" = $1::uuid`, [quoteId]);
    if (q && q.clientEmail.toLowerCase() !== user.email.trim().toLowerCase()) return q.clientEmail;
  }
  return user.email;
}
