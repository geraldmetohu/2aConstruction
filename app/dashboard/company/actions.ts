"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/app/lib/db";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { companySchema } from "@/app/lib/takeoff/company";
import { encryptionReady, sealCompany } from "@/app/lib/takeoff/company-crypto";
import { reportError } from "@/app/lib/errors/report.server";
import { mergeRateSet, prismaDb, storageReady, StoreError } from "@/app/lib/takeoff/store";

/** Save company details as a new version of the company settings (rates are kept as they are). */
export async function saveCompany(expectedVersion: number, raw: unknown) {
  try {
    const actor = await requireCatalogueAdmin();
    const db = prismaDb(prisma);
    if (!(await storageReady(db))) throw new StoreError("Saving needs the new database tables (migration 20261101120000_add_takeoff_quotes).");
    const company = companySchema.parse(raw);
    if (company.logoUrl && !/^(\/[\w./-]+|https:\/\/\S+)$/.test(company.logoUrl)) throw new StoreError("The logo must be a path like /2a_logo_dark.svg or an https link.");
    for (const x of company.signatories) if (x.signatureUrl && !/^(\/[\w./-]+|https:\/\/\S+)$/.test(x.signatureUrl)) throw new StoreError(`The signature for ${x.name} must be an uploaded image (https link).`);
    if (new Set(company.signatories.map(x => x.id)).size !== company.signatories.length) throw new StoreError("Two signatories have the same id.");
    if (company.defaultSignatory && !company.signatories.some(x => x.id === company.defaultSignatory)) company.defaultSignatory = "";
    // Saved on top of the newest settings (prices edited meanwhile on the Rates page are kept, no "reload" error).
    void expectedVersion;
    // Bank account, sort code, company / VAT / policy numbers and signature images are saved encrypted.
    if (!encryptionReady()) throw new StoreError("Set COMPANY_DATA_KEY (any long random text) in Vercel → Settings → Environment Variables, redeploy, then save again – company details are only saved encrypted.");
    const r = await mergeRateSet(db, { company: sealCompany(company) }, "Company details updated", actor);
    revalidatePath("/dashboard/company"); revalidatePath("/dashboard/calculator");
    return { ok: true as const, version: r.version };
  } catch (e) {
    if (!(e instanceof StoreError) && !(e instanceof z.ZodError)) await reportError({ source: "server", message: `Company settings save: ${e instanceof Error ? e.message : String(e)}`, stack: e instanceof Error ? e.stack : undefined, path: "/dashboard/company" });
    return { ok: false as const, message: e instanceof StoreError ? e.message : e instanceof z.ZodError ? e.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; ") || "Check the fields: one is too long." : "Could not save the company details – please try again; if it keeps happening, the error is on the Website errors page." };
  }
}

/**
 * Older saved versions of the settings still hold the company details in plain text. This encrypts them in place
 * (the same details, sealed) – nothing is removed. Shows how many versions it sealed.
 */
export async function sealOldCompanyVersions() {
  try {
    await requireCatalogueAdmin();
    const db = prismaDb(prisma);
    if (!(await storageReady(db))) throw new StoreError("Needs the takeoff tables.");
    if (!encryptionReady()) throw new StoreError("Set COMPANY_DATA_KEY in Vercel first.");
    const rows = await db.query<{ id: string; company: Record<string, unknown> }>(`SELECT "id"::text AS "id", "overrides" -> 'company' AS "company" FROM "TakeoffRateSet" WHERE "overrides" ? 'company'`);
    let sealed = 0;
    for (const r of rows) {
      const next = sealCompany(r.company as Parameters<typeof sealCompany>[0]);
      if (JSON.stringify(next) === JSON.stringify(r.company)) continue;
      await db.query(`UPDATE "TakeoffRateSet" SET "overrides" = jsonb_set("overrides", '{company}', $2::jsonb) WHERE "id"::text = $1`, [r.id, JSON.stringify(next)]);
      sealed++;
    }
    return { ok: true as const, sealed };
  } catch (e) {
    return { ok: false as const, message: e instanceof StoreError ? e.message : "Could not encrypt the older versions." };
  }
}

/** How many saved versions still hold company details unencrypted. */
export async function plainCompanyVersions(): Promise<number> {
  try {
    await requireCatalogueAdmin();
    const db = prismaDb(prisma);
    if (!(await storageReady(db))) return 0;
    const [r] = await db.query<{ n: number }>(`SELECT count(*)::int AS "n" FROM "TakeoffRateSet" WHERE "overrides" ? 'company'
      AND (coalesce("overrides" -> 'company' ->> 'accountNumber', '') NOT IN ('') AND coalesce("overrides" -> 'company' ->> 'accountNumber', '') NOT LIKE 'enc:v1:%'
        OR coalesce("overrides" -> 'company' ->> 'sortCode', '') NOT IN ('') AND coalesce("overrides" -> 'company' ->> 'sortCode', '') NOT LIKE 'enc:v1:%')`);
    return r?.n ?? 0;
  } catch { return 0; }
}
