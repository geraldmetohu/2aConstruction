"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/app/lib/db";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { defaultRateBook } from "@/app/lib/takeoff/ratebook";
import { mergeRateSet, prismaDb, storageReady, StoreError } from "@/app/lib/takeoff/store";

const price = z.number().finite().min(0).max(1_000_000);
const schema = z.object({
  materials: z.record(z.object({ price }).strict()).default({}),
  labour: z.record(z.object({ price, perDay: z.number().finite().positive().max(10000).optional(), daysPerUnit: z.number().finite().min(0).max(100).optional(), difficulty: z.number().finite().min(1).max(5).optional(),
    gang: z.array(z.object({ trade: z.string().max(40), n: z.number().int().min(1).max(20) }).strict()).min(1).max(8).optional() }).strict()).default({}),
  trades: z.record(z.object({ dayRate: z.number().finite().min(0).max(5000) }).strict()).default({}),
}).strict();

/** Save a new version of the company rates (the Rates page saves on its own as you edit). Only values that differ from
 *  the defaults are stored. */
export async function saveRates(expectedVersion: number, raw: unknown, reason = "") {
  try {
    const actor = await requireCatalogueAdmin();
    const db = prismaDb(prisma);
    if (!(await storageReady(db))) throw new StoreError("Saving rates needs the new database tables (migration 20261101120000_add_takeoff_quotes).");
    const data = schema.parse(raw);
    for (const k of Object.keys(data.materials)) if (!defaultRateBook.materials[k]) delete data.materials[k];
    for (const k of Object.keys(data.labour)) if (!defaultRateBook.labour[k]) delete data.labour[k];
    for (const v of Object.values(data.labour) as { gang?: { trade: string; n: number }[] }[]) if (v.gang) { v.gang = v.gang.filter(g => g.trade in defaultRateBook.trades); if (!v.gang.length) delete v.gang; }
    for (const k of Object.keys(data.trades)) if (!(k in defaultRateBook.trades)) delete data.trades[k];
    // Keep everything else saved in the same versioned set (company details, saved jobs); only the prices are replaced –
    // on top of the newest version, so the company page or another tab saving meanwhile is never lost or blocked.
    void expectedVersion;
    const r = await mergeRateSet(db, data, reason.trim().slice(0, 500) || "Edited on the Rates page", actor);
    revalidatePath("/dashboard/rates"); revalidatePath("/dashboard/calculator");
    return { ok: true as const, version: r.version };
  } catch (e) {
    return { ok: false as const, message: e instanceof StoreError ? e.message : e instanceof z.ZodError ? e.issues.map(i => i.message).join("; ") : "Could not save the rates." };
  }
}
