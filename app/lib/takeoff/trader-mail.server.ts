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
  // Remember what they were told, so the daily email can tell them if their dates change.
  if (r.sent) await d.query(`UPDATE "TakeoffJobAssignment" SET "notifiedPlan" = $3 WHERE "quoteId" = $1::uuid AND "workerId" = $2::uuid RETURNING "id"`, [quoteId, workerId, planSignature(b)]).catch(() => undefined);
  return r.sent ? { sent: true } : { sent: false, reason: r.reason };
}

/** A short fingerprint of someone's booking (dates and stages) – when it changes, they're told. */
const planSignature = (b: ReturnType<typeof bookingSummary>) => JSON.stringify({ s: b.start, e: b.end, st: b.stages.map(x => [x.label, x.start ?? "", x.end ?? ""]) });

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

/** The link a person uses for a job: their trader account page, if they have one. */
async function jobLink(workerId: string, quoteId: string) {
  const d = db(), base = siteUrl();
  const t = (await traderReady(d).catch(() => false)) ? await traderById(d, workerId) : null;
  return { signedIn: !!t?.accountId && !!t?.active, url: base && t?.accountId && t.active ? `${base}/trade/jobs/${quoteId}` : "" };
}

/** Tell someone they've been taken off a job, so nobody turns up who isn't expected. */
export async function notifyRemoved(quoteId: string, workerId: string): Promise<{ sent: boolean; reason?: string }> {
  if (!mailConfigured()) return { sent: false, reason: "Email is not set up." };
  const d = db(), w = await getWorker(d, workerId);
  if (!w?.email) return { sent: false, reason: "No email address saved for this person." };
  const site = await crewSite(quoteId, w).catch(() => null);
  const name = site?.name ?? "the job";
  const m = brandEmail({
    heading: `Change of plan: ${name}`,
    paragraphs: [`Hi ${w.name.split(" ")[0]}, the office has taken you off the job at ${name}${site ? ` (${site.reference})` : ""}. Please don't go to site for this job unless the office books you again.`,
      "Any questions, reply to this email or call the office."],
  });
  const r = await sendMail({ from: "projects", to: w.email, subject: `${BRAND} – no longer booked on ${name}`, ...m });
  return r.sent ? { sent: true } : { sent: false, reason: r.reason };
}

/** A message from the office to one or more people on a job. Returns how many were emailed and who has no email. */
export async function emailTeamMessage(quoteId: string, workerIds: string[], text: string) {
  const d = db(), missing: string[] = [];
  let sent = 0;
  if (!mailConfigured()) return { sent, missing };
  for (const id of [...new Set(workerIds)]) {
    const w = await getWorker(d, id);
    if (!w) continue;
    if (!w.email) { missing.push(w.name); continue; }
    const site = await crewSite(quoteId, w).catch(() => null);
    const link = await jobLink(id, quoteId);
    const m = brandEmail({
      heading: `Message from the office – ${site?.name ?? "your job"}`,
      paragraphs: [`Hi ${w.name.split(" ")[0]},`, `“${text}”`, link.signedIn ? "Reply in the app (the Office tab on the job) so it's kept with the job." : "Reply in your check-in link (the Office tab) or just reply to this email."],
      ...(link.url ? { button: { label: "Open the job", url: link.url } } : {}),
    });
    const r = await sendMail({ from: "projects", to: w.email, subject: `${BRAND} – message about ${site?.name ?? "your job"}`, ...m });
    if (r.sent) sent++;
  }
  return { sent, missing };
}

/**
 * Daily, early morning, to everyone booked who has an email:
 *  • when their dates or stages on a job have changed since we last told them – what's changed;
 *  • when they're due on a job today – where, what to do, access notes and who to call.
 * Needs migration 20261220120000_team_updates (the columns remember what each person was last told).
 */
export async function sendTeamDaily(today = new Date().toISOString().slice(0, 10)) {
  const d = db(), out = { changed: 0, today: 0 };
  if (!mailConfigured()) return out;
  const ready = await d.query<{ ok: boolean }>(`SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'TakeoffJobAssignment' AND column_name = 'notifiedPlan') AS "ok"`).then(r => !!r[0]?.ok).catch(() => false);
  if (!ready) return out;
  const rows = await d.query<{ id: string; quoteId: string; workerId: string; notifiedPlan: string; notifiedDay: string | null }>(
    `SELECT a."id"::text AS "id", a."quoteId"::text AS "quoteId", a."workerId"::text AS "workerId", a."notifiedPlan", to_char(a."notifiedDay", 'YYYY-MM-DD') AS "notifiedDay"
     FROM "TakeoffJobAssignment" a JOIN "TakeoffJob" j ON j."quoteId" = a."quoteId" WHERE a."active" AND j."status" IN ('PLANNED', 'IN_PROGRESS')`);
  for (const a of rows) {
    try {
      const w = await getWorker(d, a.workerId);
      if (!w?.email || !w.active) continue;
      const t = (await traderReady(d).catch(() => false)) ? await traderById(d, a.workerId) : null;
      const site = await crewSite(a.quoteId, w);
      if (!site) continue;
      const b = bookingSummary(site.steps, tradeKeysFor(splitTrades(t?.trades || w.trade)));
      const plan = planSignature(b);
      const link = await jobLink(a.workerId, a.quoteId);
      const first = w.name.split(" ")[0];
      // Dates changed since the booking email (the first run only records what they were told).
      if (a.notifiedPlan && a.notifiedPlan !== plan) {
        const when = b.start ? `${ukDay(b.start)}${b.end && b.end !== b.start ? ` to ${ukDay(b.end)}` : ""}` : "dates to be confirmed";
        const m = brandEmail({
          heading: `Your dates have changed – ${site.name}`,
          paragraphs: [`Hi ${first}, the plan for ${site.name} (${site.reference}) has changed. You're now booked ${when}.`,
            ...b.stages.slice(0, 12).map(s => `• ${s.label}${s.start ? ` – ${ukDay(s.start)}${s.end && s.end !== s.start ? ` to ${ukDay(s.end)}` : ""}` : ""}`),
            "If these dates don't work for you, tell the office today."],
          ...(link.url ? { button: { label: "Open the job", url: link.url } } : {}),
        });
        if ((await sendMail({ from: "projects", to: w.email, subject: `${BRAND} – dates changed: ${site.name}`, ...m })).sent) out.changed++;
      }
      // Due on site today (once a day).
      const todays = site.steps.filter(s => s.status !== "DONE" && s.start && s.start <= today && (!s.end || s.end >= today) && (!b.own || b.stages.some(x => x.label === s.label)));
      let day = a.notifiedDay;
      if (todays.length && a.notifiedDay !== today) {
        const m = brandEmail({
          heading: `Today: ${site.name}`,
          paragraphs: [`Morning ${first} – you're due at ${site.name} (${site.reference}) today.`,
            ...todays.slice(0, 6).flatMap(s => [`${s.label}:`, ...s.tasks.filter(k => !s.done.includes(k)).slice(0, 8).map(k => `• ${k}`)]),
            ...(site.manager.name ? [`Site manager: ${site.manager.name}${site.manager.phone ? `, ${site.manager.phone}` : ""}.`] : []),
            site.signed ? "Remember to check in when you arrive." : "Please read and sign the site induction before you start, then check in."],
          ...(link.url ? { button: { label: "Open the job", url: link.url } } : {}),
        });
        if ((await sendMail({ from: "projects", to: w.email, subject: `${BRAND} – today at ${site.name}`, ...m })).sent) { out.today++; day = today; }
      }
      await d.query(`UPDATE "TakeoffJobAssignment" SET "notifiedPlan" = $2, "notifiedDay" = $3::date WHERE "id" = $1::uuid RETURNING "id"`, [a.id, plan, day]);
    } catch (e) { console.error("[team daily]", a.quoteId, e); }
  }
  return out;
}
