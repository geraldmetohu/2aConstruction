import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { companyOverview, db, jobsAvailable, loadJob } from "@/app/lib/takeoff/jobs.server";
import { listJobs } from "@/app/lib/takeoff/jobs-store";
import { remindPaymentToday } from "@/app/lib/takeoff/jobs";
import { mailConfigured, sendMail, siteUrl } from "@/app/lib/takeoff/mail.server";
import { sendOfficeDigest } from "@/app/lib/takeoff/office-digest.server";
import { getNotifications } from "@/app/lib/settings/app-settings";
import { sendReviewRequests } from "@/app/lib/reviews/reviews.server";
import { BRAND } from "@/app/lib/brand";
import { sendExpiryReminders, sendTeamDaily } from "@/app/lib/takeoff/trader-mail.server";

export const dynamic = "force-dynamic";

/** Vercel Cron sends Bearer <CRON_SECRET>; TAKEOFF_CRON_SECRET still works for other schedulers. */
function authorised(req: Request) {
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  return [process.env.CRON_SECRET, process.env.TAKEOFF_CRON_SECRET].some(secret =>
    !!secret && secret.length >= 24 && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret)));
}

/**
 * Daily automation (call once each morning, e.g. 06:30): emails the office a digest (orders for the next days,
 * payments due / overdue, client answers and messages, team owed) and reminds clients about items they must
 * order and payments due within 3 days. Without email set up it just returns the digest.
 */
async function run(req: Request) {
  if (!authorised(req)) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  if (!(await jobsAvailable())) return NextResponse.json({ ok: false, reason: "Jobs tables not set up" });
  // Anything still waiting from the client portal goes out first (the hourly schedule normally sends it).
  const notify = await getNotifications(db());
  const portal = notify.portalDigest ? await sendOfficeDigest(db()).catch(e => { console.error("[daily] office digest", e); return { sent: 0 }; }) : { sent: 0 };
  // The overview also raises invoices that have fallen due, so it always runs – only the emails are optional.
  const o = await companyOverview();
  const base = siteUrl();
  const lines = o.todos.map(t => `• ${t.text}${base ? `\n  ${base}${t.href}` : ""}`);
  const digest = `Good morning,\n\n${lines.length ? `Today (${o.today}) these need you:\n\n${lines.join("\n")}` : "Nothing urgent today."}\n\nMoney: ${Math.round(o.finance.outstanding)} to collect, ${Math.round(o.finance.overdue)} overdue, team owed ${Math.round(o.finance.owedToTeam)}.\n`;
  const sent: string[] = [];
  const admins = (process.env.ADMIN_EMAILS ?? "").split(/[,;\s]+/).filter(Boolean);
  if (notify.morningList && mailConfigured() && admins.length) { const r = await sendMail({ from: "office", to: admins, subject: `${BRAND} – today's list (${o.todos.length})`, text: digest }); if (r.sent) sent.push("office digest"); }

  // Client reminders: items to order within 5 days, payments due within 3 days (off until switched on).
  if (notify.clientReminders && mailConfigured()) {
    for (const j of (await listJobs(db())).filter(x => x.status !== "COMPLETED")) {
      const job = await loadJob(j.quoteId, { forClient: true });
      if (!job) continue;
      const items = job.supplies.filter(s => s.status === "TO_ORDER" && s.daysLeft !== undefined && s.daysLeft <= 5 && s.daysLeft >= -2);
      // Payments: 3 days before, on the day, then the day after, a week after and weekly while unpaid.
      const pays = job.money.rows.filter(r => r.balance > 0 && r.date && (r.state === "DUE" || r.state === "OVERDUE" || r.state === "PART_PAID") && remindPaymentToday(r.date, o.today));
      if (!items.length && !pays.length) continue;
      const text = `Hello ${j.clientName.split(" ")[0]},\n\nA quick reminder about your project at ${j.siteAddress}:\n\n${items.map(s => `• Please order: ${s.item} – ${s.quantity} ${s.unit}${s.spec ? ` (${s.spec})` : ""}, needed by ${s.neededBy}`).join("\n")}${items.length && pays.length ? "\n" : ""}${pays.map(r => `• ${r.label}: £${r.balance.toFixed(2)} ${r.state === "OVERDUE" ? "was due" : "is due"} on ${r.date}`).join("\n")}\n\nYou can see everything and let us know in your project panel${base ? `: ${base}/my-quotes/${j.quoteId}` : "."}\n\nThank you,\n${BRAND}`;
      const r = await sendMail({ from: "projects", to: j.clientEmail, subject: `Your project ${j.reference} – reminder`, text });
      if (r.sent) sent.push(`client ${j.reference}`);
    }
  }
  // Reviews: a week after handover, ask the client (once).
  const reviews = notify.reviewRequests ? await sendReviewRequests(db()).catch(e => { console.error("[daily] reviews", e); return 0; }) : 0;
  // Team: insurance and cards running out (30 days, 7 days, expired – each once).
  const expiry = await sendExpiryReminders(o.today).catch(e => { console.error("[daily] expiry reminders", e); return { traders: 0, office: 0 }; });
  // Team: "your dates have changed" and "today on site" (each person, each job).
  const team = await sendTeamDaily(o.today).catch(e => { console.error("[daily] team", e); return { changed: 0, today: 0 }; });
  return NextResponse.json({ ok: true, notifications: notify, reviewRequests: reviews, expiryReminders: expiry, team, portalDigest: portal.sent, todos: o.todos.length, orders: o.orders.length, emailed: sent, email: mailConfigured() });
}
export const GET = run;
export const POST = run;
