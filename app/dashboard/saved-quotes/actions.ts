"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/app/lib/db";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { getQuoteRow, prismaDb, renameReference, StoreError } from "@/app/lib/takeoff/store";
import { checkConfirmed, type ChangeConfirmation } from "@/app/lib/takeoff/change-guard";

/** Change a quote's reference, e.g. to Q000101. */
export async function renameQuoteAction(quoteId: string, reference: string, confirm?: ChangeConfirmation | null) {
  try {
    const actor = await requireCatalogueAdmin();
    const db = prismaDb(prisma), id = z.string().uuid().parse(quoteId);
    const q = await getQuoteRow(db, id);
    if (q) { try { checkConfirmed(q, confirm, "change the number of"); } catch (e) { throw new StoreError((e as Error).message); } }
    const r = await renameReference(db, id, String(reference ?? ""), actor);
    revalidatePath("/dashboard/saved-quotes"); revalidatePath("/dashboard/jobs"); revalidatePath(`/dashboard/jobs/${quoteId}`);
    return { ok: true as const, reference: r.reference };
  } catch (e) { return { ok: false as const, message: e instanceof StoreError ? e.message : "Could not change the reference." }; }
}
