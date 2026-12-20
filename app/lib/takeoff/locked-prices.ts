// A quote that has been sent keeps the prices it was sent with. Opening or changing it later uses the rate book and
// price table saved with its latest version – not today's rates – unless the office chooses to re-price it. Any rate
// added to the app since (a new job or material) falls back to today's rate, so newer calculator options still work.
import type { PriceTable, RateBook } from "./types";

export interface LockedBooks { rates: RateBook; prices: PriceTable }

/** Has this quote ever been sent (so its prices are locked)? */
export const pricesLocked = (q: { publishedVersion: number | null; status: string }) => q.publishedVersion != null || q.status !== "DRAFT";

/** The saved books, with anything that didn't exist when they were saved filled in from today's rate book. */
export function lockedBooks(saved: { rates: unknown; prices: unknown }, today: RateBook): LockedBooks | null {
  const r = saved.rates as Partial<RateBook> | null;
  if (!r || typeof r !== "object" || !r.materials || !r.labour) return null;
  return {
    rates: { materials: { ...today.materials, ...r.materials }, labour: { ...today.labour, ...r.labour }, trades: { ...today.trades, ...(r.trades ?? {}) } } as RateBook,
    prices: ((saved.prices && typeof saved.prices === "object") ? saved.prices : {}) as PriceTable,
  };
}
