"use server";
import { z } from "zod";
import { db, jobsAvailable } from "@/app/lib/takeoff/jobs.server";
import { checkJoinCode, createJoiner, traderReady } from "@/app/lib/takeoff/trader-store";
import { accountByEmail, authReady, createAccount, createToken, failures, recentTokens, recordAttempt } from "@/app/lib/auth/store";
import { normEmail, validEmail } from "@/app/lib/auth/password";
import { clientIp } from "@/app/lib/auth/session.server";
import { sendInvite, sendResetEmail } from "@/app/lib/auth/emails.server";

const schema = z.object({
  code: z.string().min(16).max(64),
  name: z.string().trim().min(2, "Your full name.").max(120),
  email: z.string().transform(normEmail).refine(validEmail, "Enter a valid email."),
  phone: z.string().trim().min(7, "A mobile number we can call you on.").max(30),
  trades: z.array(z.string().trim().min(2).max(40)).min(1, "Pick at least one trade.").max(8),
  company: z.string().trim().max(120).default(""),
});
const DONE = { ok: true as const, message: "Thanks – check your email for a link to choose your password. The office will approve you, then your jobs show here." };

/** Sign up from the office's join link: a TRADE account plus a subcontractor record (not active until approved), and
 *  an email to choose a password. Same answer whether or not the email already has an account. */
export async function joinAction(raw: unknown): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  try {
    const d = db();
    if (!(await jobsAvailable()) || !(await traderReady(d)) || !(await authReady(d))) return { ok: false, message: "Joining isn't open yet – please contact the office." };
    const p = schema.parse(raw);
    const ip = await clientIp();
    if (await failures(d, [`join:ip:${ip}`], 60) >= 10) return { ok: false, message: "Too many tries – please wait an hour or call the office." };
    await recordAttempt(d, [`join:ip:${ip}`], false); // counts per IP; never "succeeds" so the limit holds
    if (!(await checkJoinCode(d, p.code))) return { ok: false, message: "This join link has been switched off. Ask the office for a new one." };
    if (await recentTokens(d, p.email) >= 5) return DONE;
    const existing = await accountByEmail(d, p.email);
    if (existing && existing.role !== "TRADE" && existing.role !== "STAFF") return DONE; // a client/admin email is never turned into a trade account
    const a = existing ?? await createAccount(d, { email: p.email, name: p.name, phone: p.phone, role: "TRADE" });
    if (!a) return DONE;
    await createJoiner(d, { name: p.name, email: p.email, phone: p.phone, trades: p.trades, company: p.company }, a.id);
    if (a.passwordHash) await sendResetEmail(p.email, await createToken(d, "RESET", p.email, a.id));
    else await sendInvite(p.email, await createToken(d, "INVITE", p.email, a.id), "Trade", p.name);
    return DONE;
  } catch (e) {
    if (e instanceof z.ZodError) return { ok: false, message: e.issues.map(i => i.message).join(" ") };
    console.error("[trade join]", e);
    return { ok: false, message: "Something went wrong – please try again or call the office." };
  }
}
