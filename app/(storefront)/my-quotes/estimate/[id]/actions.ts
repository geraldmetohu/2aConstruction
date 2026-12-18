"use server";
import { getAuthSession } from "@/app/lib/auth/session.server";
import { markEstimateRequested } from "@/app/lib/takeoff/estimate-store";
import { typeLabel } from "@/app/lib/takeoff/estimates";
import { brandEmail, officeInbox, sendMail, siteUrl } from "@/app/lib/takeoff/mail.server";
import { clientEstimate } from "./access.server";

/** The client asks for a site visit and a full quote: noted on the estimate and the office is emailed. */
export async function requestFullQuoteAction(id: string, note: string): Promise<{ ok: boolean; text: string }> {
  const user = await getAuthSession().getUser();
  const got = await clientEstimate(id, user);
  if (!got) return { ok: false, text: "Please sign in again." };
  if (got.preview) return { ok: false, text: "Preview only – this is what the client sees. Only the client can do this here." };
  const e = got.e, msg = note.trim().slice(0, 1500);
  await markEstimateRequested(got.db, id);
  const mail = brandEmail({
    heading: `${e.clientName} would like a full quote (${e.reference})`,
    paragraphs: [`${e.clientName} asked for a site visit and a full quote after reading budget estimate ${e.reference} (${typeLabel(e.projectType)}).`, e.siteAddress ? `Property: ${e.siteAddress.replace(/\n/g, ", ")}` : "", msg ? `Their note: ${msg}` : "", `Email: ${e.clientEmail}${e.data.clientPhone ? ` · Phone: ${e.data.clientPhone}` : ""}`].filter(Boolean),
    button: { label: "Open the estimate", url: `${siteUrl() || "https://2aconstruction.co.uk"}/dashboard/estimates/${id}` },
  });
  const office = officeInbox();
  if (office.length) await sendMail({ to: office, from: "office", replyTo: e.clientEmail, subject: `Full quote wanted – ${e.reference} ${e.clientName}`, text: mail.text, html: mail.html });
  return { ok: true, text: "Thanks – we'll be in touch to arrange a visit." };
}
