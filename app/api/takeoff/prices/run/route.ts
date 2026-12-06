import { timingSafeEqual } from "node:crypto";
import { prisma } from "@/app/lib/db";
import { prismaDb } from "@/app/lib/takeoff/store";
import { latestRun, priceRunsReady } from "@/app/lib/takeoff/price-run";
import { driveRunLater, runSecret } from "@/app/lib/takeoff/price-run.server";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const ok = (header: string) => {
  const secret = runSecret(); if (!secret) return false;
  const expected = Buffer.from(`Bearer ${secret}`), actual = Buffer.from(header);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};

/** Next step of a background supplier price run (called by the run itself). Authorization: Bearer <cron secret>. */
export async function POST(request: Request) {
  if (!ok(request.headers.get("authorization") ?? "")) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const db = prismaDb(prisma);
  if (!(await priceRunsReady(db))) return Response.json({ error: "Needs migration 20261206120000_price_runs_notices" }, { status: 503 });
  const body = await request.json().catch(() => ({})) as { id?: string };
  const run = await latestRun(db);
  if (!run || run.status !== "RUNNING" || (body.id && body.id !== run.id)) return Response.json({ running: false });
  driveRunLater(run.id, 240_000);
  return Response.json({ running: true, id: run.id });
}
