import "server-only";
// Who is on site: a trader signed in to their account, or a worker using their private check-in link.
import { currentUser } from "@/app/lib/auth/session.server";
import { decryptText, encryptText, encryptionReady } from "./company-crypto";
import { db } from "./jobs.server";
import { getWorker, listAssignments, workerByToken, type WorkerRow } from "./jobs-store";
import { hashCrewToken } from "./crew-token.server";
import { StoreError } from "./store";
import { TRADER_SESSION } from "./trader";
import { traderByAccount, type Crypt } from "./trader-store";

export const traderCrypt: Crypt = { encrypt: encryptText, decrypt: decryptText };
export const traderCryptReady = encryptionReady;

/** The signed-in trader's worker record (null when not signed in as a trade account or not linked). */
export async function traderForSession() {
  const u = await currentUser();
  if (!u || (u.role !== "TRADE" && u.role !== "STAFF")) return null;
  const t = await traderByAccount(db(), u.accountId);
  return t ? { user: u, trader: t } : null;
}

/** The worker behind a site action: their account (TRADER_SESSION) or their check-in link. Only active workers, and
 *  (when a site is given) only on a site they are booked on. */
export async function workerFromAuth(token: string, quoteId?: string) {
  let w: WorkerRow | null = null;
  if (token === TRADER_SESSION) {
    const s = await traderForSession();
    if (!s) throw new StoreError("Please sign in again.");
    if (!s.trader.active) throw new StoreError("The office hasn't approved your account yet.");
    w = await getWorker(db(), s.trader.id);
  } else {
    if (!/^[\w-]{20,100}$/.test(token)) throw new StoreError("This link is no longer valid. Ask the office for a new one.");
    w = await workerByToken(db(), hashCrewToken(token));
  }
  if (!w || !w.active) throw new StoreError(token === TRADER_SESSION ? "Your account is paused – contact the office." : "This link is no longer valid. Ask the office for a new one.");
  if (quoteId && !(await listAssignments(db(), { workerId: w.id, activeOnly: true })).some(a => a.quoteId === quoteId)) throw new StoreError("You're not booked on that site.");
  return w;
}
/** The page to refresh after a site action. */
export const sitePath = (token: string, quoteId?: string) => token === TRADER_SESSION ? (quoteId ? `/trade/jobs/${quoteId}` : "/trade") : `/crew/${token}`;
