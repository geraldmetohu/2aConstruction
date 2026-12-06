"use server";
import { prisma } from "@/app/lib/db";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { prismaDb } from "@/app/lib/takeoff/store";
import { markNoticesRead, priceRunsReady, unreadNotices } from "@/app/lib/takeoff/price-run";

/** Unread in-app notices for the office (price update finished …). Empty until the migration has run. */
export async function noticesNow() {
  try {
    await requireCatalogueAdmin();
    const db = prismaDb(prisma);
    if (!(await priceRunsReady(db))) return [];
    return await unreadNotices(db);
  } catch { return []; }
}

export async function dismissNotices(ids: string[]) {
  try {
    await requireCatalogueAdmin();
    const db = prismaDb(prisma);
    if (await priceRunsReady(db)) await markNoticesRead(db, ids.filter(id => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 50));
    return { ok: true as const };
  } catch { return { ok: false as const }; }
}
