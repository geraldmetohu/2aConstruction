"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/app/lib/db";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { prismaDb, renameReference, StoreError } from "@/app/lib/takeoff/store";

/** Change a quote's reference, e.g. to Q000101. */
export async function renameQuoteAction(quoteId: string, reference: string) {
  try {
    const actor = await requireCatalogueAdmin();
    const r = await renameReference(prismaDb(prisma), z.string().uuid().parse(quoteId), String(reference ?? ""), actor);
    revalidatePath("/dashboard/saved-quotes"); revalidatePath("/dashboard/jobs"); revalidatePath(`/dashboard/jobs/${quoteId}`);
    return { ok: true as const, reference: r.reference };
  } catch (e) { return { ok: false as const, message: e instanceof StoreError ? e.message : "Could not change the reference." }; }
}
