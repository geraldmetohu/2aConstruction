import "server-only";
import { z } from "zod";
import { prisma } from "@/app/lib/db";
import { isCatalogueAdmin } from "@/app/lib/catalogue/validation";
import { prismaDb } from "@/app/lib/takeoff/store";
import { estimatesReady, getEstimate } from "@/app/lib/takeoff/estimate-store";

/**
 * The estimate a signed-in client may see: sent to their email and not withdrawn. An admin may open any sent
 * estimate to see it as the client does (preview only – nothing is marked as seen or requested).
 */
export async function clientEstimate(id: string, user: { id?: string | null; email?: string | null } | null) {
  if (!user?.email || !z.string().uuid().safeParse(id).success) return null;
  const db = prismaDb(prisma);
  if (!(await estimatesReady(db))) return null;
  const e = await getEstimate(db, id);
  if (!e || e.status !== "SENT") return null;
  const own = e.clientEmail.toLowerCase() === user.email.trim().toLowerCase();
  const admin = !own && isCatalogueAdmin(user, process.env.ADMIN_EMAILS);
  if (!own && !admin) return null;
  return { e, db, preview: admin };
}
