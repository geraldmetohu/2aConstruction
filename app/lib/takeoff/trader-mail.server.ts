import "server-only";
// Emails to traders: "you're booked on a job" and insurance/card expiry reminders. Never prices or money.
import { BRAND } from "@/app/lib/brand";
import { db } from "./jobs.server";
import { getWorker } from "./jobs-store";
import { crewSite } from "./crew.server";
import { brandEmail, mailConfigured, sendMail, siteUrl } from "./mail.server";
import { bookingSummary, expiringItems, expiryReminders, splitTrades, tradeKeysFor } from "./trader";
import { getProfile, markReminders, reminderCandidates, remindersReady, traderById, traderReady } from "./trader-store";
import { traderCrypt, traderCryptReady } from "./trader.server";

const ukDay = (d: string | null) => d ? new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "";

/** Tell someone they've been booked on a job: the site, their stages and dates, the site manager, and where to look. */
export async function notifyBooked(quoteId: string, workerId: string): Promise<{ sent: boolean; reason?: string }> {
  if (!mailConfigured()) return { sent: false, reason: "Email is not set up." };
  const d = db(), w = await getWorker(d, workerId);
  if (!w?.email) return { sent: false, reason: "No email address saved for this person." };
  const t = (await traderReady(d).catch(() => false)) ? await traderById(d, workerId) : null;
  const site = await crewSite(quoteId, w);
  if (!site) return { sent: false, reason: "The job could not be read." };
  const b = bookingSummary(site.steps, tradeKeysFor(splitTrades(t?.trades || w.trade)));
  const when = b.start ? `${ukDay(b.start)}${b.end && b.end !== b.start ? ` to ${ukDay(b.end)}` : ""}` : "dates to be confirmed";
  const stages = b.stages.slice(0, 12).map(s => `• ${s.label}${s.start ? ` – ${ukDay(s.start)}${s.end && s.end !== s.start ? ` to ${ukDay(s.end)}` : ""}` : ""}`);
  const signedIn = !!t?.accountId && t.active, base = siteUrl();
  const m = brandEmail({
    heading: `You're booked on ${site.name}`,
    paragraphs: [
      `Hi ${w.name.split(" ")[0]}, the office has booked you on the job at ${site.name} (${site.reference}): ${when}.`,
      ...(stages.length ? [`${b.own ? "Your part" : "The stages"}:`, ...stages] : []),
      ...(site.manager.name ? [`Site manager: ${site.manager.name}${site.manager.phone ? `, ${site.manager.phone}` : ""}.`] : []),
      signedIn ? "Sign in to see the drawings, what to do each day, materials and deliveries, and to check in on site." : "Use your personal check-in link from the office to check in on site and see the day's work.",
    ],
    ...(signedIn && base ? { button: { label: "Open the job", url: `${base}/trade/jobs/${quoteId}` } } : {}),
    footnote: "Dates can move – the app always shows the latest.",
  });
  const r = await sendMail({ from: "projects", to: w.email, subject: `${BRAND} – booked on ${site.name}`, ...m });
  return r.sent ? { sent: true } : { sent: false, reason: r.reason };
}

/** Daily: remind traders (and the office) 30 days and 7 days before insurance or a card runs out, and once when it has. */
export async function sendExpiryReminders(today = new Date().toISOString().slice(0, 10)) {
  const d = db();
  if (!mailConfigured() || !(await traderReady(d).catch(() => false)) || !(await remindersReady(d).catch(() => false))) return { traders: 0, office: 0 };
  const admins = (process.env.ADMIN_EMAILS ?? "").split(/[,;\s]+/).filter(Boolean);
  const base = siteUrl(), office: string[] = [];
  let traders = 0;
  for (const w of await reminderCandidates(d)) {
    const p = traderCryptReady() ? await getProfile(d, w.id, traderCrypt).catch(() => null) : null;
    const due = expiryReminders(expiringItems(p, w.insuranceExpiry), today, w.remindersSent.split("\n"));
    if (!due.length) continue;
    const lines = due.map(x => `• ${x.label}: ${x.stage === "EXPIRED" ? `expired on ${ukDay(x.expiry)}` : `runs out on ${ukDay(x.expiry)} (${x.daysLeft} day${x.daysLeft === 1 ? "" : "s"})`}`);
    office.push(`${w.name}\n${lines.join("\n")}`);
    if (w.email) {
      const m = brandEmail({
        heading: due.some(x => x.stage === "EXPIRED") ? "Something has expired" : "Something runs out soon",
        paragraphs: [`Hi ${w.name.split(" ")[0]},`, ...lines, w.accountId ? "Please upload the new certificate or card in your details when you have it." : "Please send the new certificate or card to the office when you have it."],
        ...(w.accountId && base ? { button: { label: "Update my details", url: `${base}/trade/profile` } } : {}),
      });
      const r = await sendMail({ from: "office", to: w.email, subject: `${BRAND} – insurance / card reminder`, ...m });
      if (r.sent) traders++;
    }
    await markReminders(d, w.id, w.remindersSent, due.map(x => x.tag));
  }
  if (office.length && admins.length) {
    await sendMail({ from: "office", to: admins, subject: `${BRAND} – team insurance / cards running out (${office.length})`, text: `These need new certificates or cards:\n\n${office.join("\n\n")}\n\n${base ? `${base}/dashboard/team` : ""}` });
  }
  return { traders, office: office.length };
}
