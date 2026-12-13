"use server";
// Trader & subcontractor accounts, from the Team page: invite someone to their own sign-in, the open join link,
// approving people who joined, and reading a trader's details (decrypted only here, for the office).
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { db, jobsAvailable } from "@/app/lib/takeoff/jobs.server";
import { getWorker } from "@/app/lib/takeoff/jobs-store";
import { StoreError } from "@/app/lib/takeoff/store";
import { siteUrl } from "@/app/lib/takeoff/mail.server";
import { accountByEmail, authReady, createAccount, createToken, recentTokens } from "@/app/lib/auth/store";
import { normEmail, validEmail } from "@/app/lib/auth/password";
import { sendInvite } from "@/app/lib/auth/emails.server";
import { getProfile, saveProfile, linkAccount, newJoinCode, setTraderActive, stopJoinLink, traderById, traderReady } from "@/app/lib/takeoff/trader-store";
import { traderCrypt, traderCryptReady } from "@/app/lib/takeoff/trader.server";
import type { TraderProfile } from "@/app/lib/takeoff/trader";

type Result<T = object> = ({ ok: true } & T) | { ok: false; message: string };
const uuid = z.string().uuid();

async function run<T extends object>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    await requireCatalogueAdmin();
    if (!(await jobsAvailable())) throw new StoreError("Workers need the database tables (migration 20261102120000_add_takeoff_jobs).");
    if (!(await traderReady(db()))) throw new StoreError("Trader accounts need the database update 20261213200000_trader_accounts – run it, then try again.");
    if (!(await authReady(db()))) throw new StoreError("Sign-in accounts aren't set up on this database yet.");
    const r = await fn();
    revalidatePath("/dashboard/team");
    return { ok: true, ...r } as Result<T>;
  } catch (e) {
    console.error("[team]", e);
    return { ok: false, message: e instanceof StoreError ? e.message : e instanceof z.ZodError ? e.issues.map(i => i.message).join("; ") : e instanceof Error ? e.message : "Could not save." };
  }
}

/** Give a worker their own sign-in: an account for their email, linked to them, and an invite to choose a password.
 *  `send` emails it; the link comes back either way so it can go by WhatsApp. */
export async function inviteTraderAction(workerId: string, send: boolean) {
  return run<{ url: string; emailed: boolean; note?: string }>(async () => {
    const d = db(), w = await getWorker(d, uuid.parse(workerId));
    if (!w) throw new StoreError("Worker not found.");
    const email = normEmail(w.email ?? "");
    if (!validEmail(email)) throw new StoreError("Add their email address first (Edit), then invite them.");
    let a = await accountByEmail(d, email);
    if (a && (a.role === "ADMIN" || a.role === "CLIENT")) throw new StoreError(`${email} is already used by a ${a.role === "CLIENT" ? "client" : "admin"} account – use another email for their trade account.`);
    if (!a) a = await createAccount(d, { email, name: w.name, phone: w.phone, role: "TRADE", trade: null });
    await linkAccount(d, w.id, a.id);
    if (await recentTokens(d, email) >= 5) throw new StoreError("Several emails went to this address in the last hour – wait a little.");
    const token = await createToken(d, "INVITE", email, a.id);
    const url = `${siteUrl()}/verify-email?token=${encodeURIComponent(token)}`;
    let emailed = false, note: string | undefined;
    if (send) { const r = await sendInvite(email, token, "Trade", w.name); emailed = r.sent; if (!r.sent) note = r.reason; }
    return { url, emailed, note };
  });
}

/** The open join link: anyone with it can sign up as a subcontractor; the office approves them before they see jobs. */
export async function joinLinkAction(op: "NEW" | "STOP") {
  return run<{ url: string }>(async () => {
    if (op === "STOP") { await stopJoinLink(db()); return { url: "" }; }
    const code = await newJoinCode(db());
    return { url: `${siteUrl()}/trade/join?code=${code}` };
  });
}

export async function approveTraderAction(workerId: string, active: boolean) {
  return run(async () => { await setTraderActive(db(), uuid.parse(workerId), !!active); return {}; });
}

/** A trader's details for the office (bank, tax and insurance decrypted only for this view). */
export async function traderDetailsAction(workerId: string) {
  return run<{ profile: TraderProfile | null; joinedVia: string; email: string }>(async () => {
    const id = uuid.parse(workerId), t = await traderById(db(), id);
    if (!t) throw new StoreError("Worker not found.");
    return { profile: await getProfile(db(), id, traderCrypt), joinedVia: t.joinedVia, email: t.email };
  });
}

/** The office fills in (or corrects) someone's details for them – same encrypted record the trader sees and edits. */
export async function saveTraderDetailsAction(workerId: string, raw: unknown) {
  return run(async () => {
    if (!traderCryptReady()) throw new StoreError("Details can't be stored securely – no data key is set (COMPANY_DATA_KEY).");
    await saveProfile(db(), uuid.parse(workerId), raw, traderCrypt);
    revalidatePath("/trade"); revalidatePath("/trade/profile");
    return {};
  });
}
