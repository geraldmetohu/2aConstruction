import { timingSafeEqual } from "node:crypto";
import { prisma } from "@/app/lib/db";
import { companyRates } from "@/app/lib/takeoff/prices.server";
import { priceSourceOf } from "@/app/lib/takeoff/price-sources";
import { prismaDb, storageReady } from "@/app/lib/takeoff/store";
import { monthlyPriceRun } from "@/app/lib/takeoff/supplier.server";
import { priceRunsReady, startRun } from "@/app/lib/takeoff/price-run";
import { driveRun } from "@/app/lib/takeoff/price-run.server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const ok = (header: string, secret?: string) => {
  if (!secret || secret.length < 16) return false;
  const expected = Buffer.from(`Bearer ${secret}`), actual = Buffer.from(header);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};

/**
 * Weekly supplier price update – run by Vercel Cron every Monday at 04:00 (and Tuesday & Wednesday to finish anything left or failed), see vercel.json.
 * Authorization: Bearer <CRON_SECRET> (set automatically by Vercel Cron) or Bearer <TAKEOFF_CRON_SECRET>.
 * Re-checks every linked product not checked for 6 days, then looks for unlinked materials on Selco, Builder Depot,
 * JJ Roofing, Toolstation, Screwfix, Wickes, Travis Perkins and Topps Tiles (suggestions you confirm on the Supplier prices page).
 */
async function handle(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  if (!ok(header, process.env.CRON_SECRET) && !ok(header, process.env.TAKEOFF_CRON_SECRET)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const db = prismaDb(prisma);
  if (!(await storageReady(db))) return Response.json({ error: "Storage not set up" }, { status: 503 });
  // Monday: every linked product is read in a background run that carries itself on and posts a notice at 100%.
  // Tuesday and Wednesday (below) try again anything that failed and look for products for unlinked materials.
  if (new Date().getUTCDay() === 1 && (await priceRunsReady(db))) {
    const { run } = await startRun(db, "Weekly update");
    const r = await driveRun(run.id, 240_000);
    return Response.json({ run: r?.id, status: r?.status, done: r?.done, total: r?.total, updated: r?.updated });
  }
  const { rates } = await companyRates();
  const materials = Object.entries(rates.materials).filter(([key, m]) => (m.kind === "MATERIAL" || m.kind === "SUPPORTING") && priceSourceOf(key) === "PRODUCT").map(([key, m]) => ({ key, name: m.name, unit: m.unit }));
  // Monday reads everything not read for 6 days; Tuesday and Wednesday finish those and try again any that failed (a busy merchant).
  const r = await monthlyPriceRun(db, materials, { budgetMs: 250_000, retry: [2, 3].includes(new Date().getUTCDay()) });
  return Response.json({ checked: r.checked, updated: r.updated, failed: r.failed.slice(0, 50), found: r.found.length, notFound: r.notFound.slice(0, 30), remaining: r.remaining }, { status: r.failed.length ? 207 : 200 });
}
export const GET = handle;
export const POST = handle;
