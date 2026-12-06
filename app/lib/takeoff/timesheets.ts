// Timesheets from site check-ins: hours and days per worker per week, what that costs at their day rate, and per
// job the labour days worked against the labour days priced on the quote. Days are counted exactly as pay is
// (jobs.ts daysWorked: 6 hours or more is a day, less is half a day, a missing check-out counts as a day).
// Pure logic.
import { daysWorked, londonDay } from "./jobs";
import type { CheckInRow } from "./jobs-store";
import type { TakeoffLine } from "./types";

type Punch = Pick<CheckInRow, "workerId" | "quoteId" | "kind" | "at">;
export interface SheetRow { date: string; quoteId: string; in?: string; out?: string; hours?: number; value: number; missingOut: boolean; cost: number | null }
export interface WorkerWeek { workerId: string; rows: SheetRow[]; hours: number; days: number; cost: number; unpriced: number; missingOut: number }
/** Day rate for a worker on a job (the job's agreed rate, else the worker's); null when they are paid a price for the job. */
export type RateFor = (workerId: string, quoteId: string) => number | null;

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Monday of the week a date is in (YYYY-MM-DD). */
export function weekStart(iso: string) {
  const d = new Date(`${iso}T12:00:00Z`), wd = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - wd);
  return d.toISOString().slice(0, 10);
}
export function addDays(iso: string, n: number) { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

/** One week (Monday to Sunday), one block per worker, one row per job per day. */
export function weekSheet(checkIns: Punch[], monday: string, rateFor: RateFor): WorkerWeek[] {
  const end = addDays(monday, 7);
  const inWeek = checkIns.filter(c => { const d = londonDay(new Date(c.at)); return d >= monday && d < end; });
  const groups = new Map<string, Punch[]>();
  for (const c of inWeek) groups.set(`${c.workerId}|${c.quoteId}`, [...(groups.get(`${c.workerId}|${c.quoteId}`) ?? []), c]);
  const byWorker = new Map<string, SheetRow[]>();
  for (const [k, list] of groups) {
    const [workerId, quoteId] = k.split("|");
    const rate = rateFor(workerId, quoteId);
    for (const d of daysWorked(list.map(c => ({ ...c, at: new Date(c.at) })) as CheckInRow[]))
      byWorker.set(workerId, [...(byWorker.get(workerId) ?? []), { date: d.date, quoteId, in: d.in, out: d.out, hours: d.hours, value: d.value, missingOut: d.missingOut, cost: rate == null ? null : r2(d.value * rate) }]);
  }
  return [...byWorker].map(([workerId, rows]) => {
    rows.sort((a, b) => a.date.localeCompare(b.date) || (a.in ?? "").localeCompare(b.in ?? ""));
    return { workerId, rows, hours: r2(rows.reduce((s, r) => s + (r.hours ?? 0), 0)), days: rows.reduce((s, r) => s + r.value, 0),
      cost: r2(rows.reduce((s, r) => s + (r.cost ?? 0), 0)), unpriced: rows.filter(r => r.cost == null).length, missingOut: rows.filter(r => r.missingOut).length };
  }).sort((a, b) => b.days - a.days);
}

/** Person-days of labour on the quote: each labour line's days × the people in its gang. */
export function pricedLabourDays(lines: Pick<TakeoffLine, "kind" | "excluded" | "days" | "gang">[]) {
  return r2(lines.filter(l => l.kind === "LABOUR" && !l.excluded).reduce((s, l) => s + (l.days ?? 0) * Math.max(1, (l.gang ?? []).reduce((n, g) => n + (g.n ?? 1), 0)), 0));
}
/** Person-days worked on a job so far, counted as pay is. */
export function workedDays(checkIns: Punch[], quoteId: string) {
  const by = new Map<string, Punch[]>();
  for (const c of checkIns.filter(x => x.quoteId === quoteId)) by.set(c.workerId, [...(by.get(c.workerId) ?? []), c]);
  return [...by.values()].reduce((s, list) => s + daysWorked(list.map(c => ({ ...c, at: new Date(c.at) })) as CheckInRow[]).reduce((n, d) => n + d.value, 0), 0);
}
