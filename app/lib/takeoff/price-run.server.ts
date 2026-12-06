import "server-only";
// Drives a background price run: one step now (after the response is sent), then the next step is started by
// calling our own /api/takeoff/prices/run with the cron secret, so the run keeps going with no page open.
// Without a cron secret the weekly cron and any open Supplier prices page carry it on instead.
import { after } from "next/server";
import { prisma } from "@/app/lib/db";
import { prismaDb } from "./store";
import { refreshSupplierPrices } from "./supplier.server";
import { siteUrl } from "./mail.server";
import { stepRun } from "./price-run";

export const runSecret = () => [process.env.TAKEOFF_CRON_SECRET, process.env.CRON_SECRET].find(s => !!s && s.length >= 16);

/** One step of the run, then hand over to a fresh request if there is more to do. */
export async function driveRun(id: string, budgetMs = 200_000) {
  const db = prismaDb(prisma);
  const { run, busy } = await stepRun(db, id, (d, limit, hours, retry, tried) => refreshSupplierPrices(d, limit, fetch, hours, 4, retry, tried), budgetMs);
  if (busy || run?.status !== "RUNNING") return run;
  const secret = runSecret(), base = siteUrl() || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "");
  if (secret && base) {
    // Don't wait for the next step: it runs in its own request (and its own time limit).
    await fetch(`${base}/api/takeoff/prices/run`, { method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify({ id }), signal: AbortSignal.timeout(5000) })
      .catch(() => { /* the request carries on server-side even when we stop waiting */ });
  }
  return run;
}

/** Start the next step after the current response is sent. */
export function driveRunLater(id: string, budgetMs?: number) {
  after(() => driveRun(id, budgetMs).catch(e => console.error("[prices] run step failed", e)));
}
