"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/app/lib/db";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { setSetting } from "@/app/lib/settings/app-settings";
import { prismaDb } from "@/app/lib/takeoff/store";
import { DOC_EDITS_KEY, loadDocEdits } from "@/app/lib/takeoff/prices.server";
import { EDITABLE_DOCS, type DocEdits } from "@/app/lib/takeoff/documents";

const item = z.string().trim().min(1).max(4000);
const setSchema = z.object({
  sections: z.record(z.string().max(200), z.object({ hide: z.boolean().optional(), items: z.array(item).max(60).optional() })).default({}),
  extra: z.array(z.object({ title: z.string().trim().max(200), items: z.array(item).max(60) })).max(20).default([]),
});

/** Save the office's wording for one document and one type of project. Earlier wording stays in the history of the setting row. */
export async function saveDocWording(type: string, doc: string, raw: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await requireCatalogueAdmin();
    const t = z.string().regex(/^[A-Za-z][\w-]{0,40}$/).parse(type);
    const d = z.enum(EDITABLE_DOCS.map(([k]) => k) as [string, ...string[]]).parse(doc) as keyof DocEdits[string];
    const set = setSchema.parse(raw);
    const all: DocEdits = (await loadDocEdits()) ?? {};
    const empty = !Object.keys(set.sections).length && !set.extra.length;
    all[t] = { ...(all[t] ?? {}) };
    if (empty) delete all[t][d]; else all[t][d] = set;
    await setSetting(prismaDb(prisma), DOC_EDITS_KEY, JSON.stringify(all));
    revalidatePath("/dashboard/document-wording");
    return { ok: true };
  } catch (e) {
    console.error("[document wording]", e);
    return { ok: false, error: e instanceof z.ZodError ? "Check the wording – a point is empty or too long." : "Could not save the wording." };
  }
}
