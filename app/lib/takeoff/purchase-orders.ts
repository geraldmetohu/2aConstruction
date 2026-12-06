// Purchase order text for the supplier email and the printable page. Pure logic.
import type { CompanyProfile } from "./company";
import type { PoLine } from "./site-store";

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const qty = (n: number) => (Math.round(n * 100) / 100).toLocaleString("en-GB");
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Tue 12 Jan 2027" (written out so it reads the same on every server). */
const ukDate = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };

export interface PoForMail { number: string; supplier: string; deliverTo: string; neededBy: string | null; note: string; lines: PoLine[]; jobReference: string }
type Co = Pick<CompanyProfile, "name" | "registeredName" | "address" | "phone" | "email" | "siteManager" | "siteManagerPhone">;

export function poSubject(po: PoForMail, company: Co) { return `Purchase order ${po.number} – ${company.name}${po.neededBy ? ` – needed ${ukDate(po.neededBy)}` : ""}`; }

/** Plain text: what to send, where and when, and who to call on site. Prices are not sent (the supplier quotes their own). */
export function poText(po: PoForMail, company: Co) {
  const contact = company.siteManager ? `${company.siteManager}${company.siteManagerPhone ? ` (${company.siteManagerPhone})` : ""}` : company.phone;
  return [
    `Hello ${po.supplier},`, "",
    `Please supply and deliver the following – our order ${po.number} (job ${po.jobReference}).`, "",
    ...po.lines.map((l, i) => `${i + 1}. ${l.description} – ${qty(l.quantity)} ${l.unit}`), "",
    `Deliver to: ${po.deliverTo || "please call to arrange"}`,
    `Needed on site by: ${po.neededBy ? ukDate(po.neededBy) : "as soon as possible"}`,
    `Site contact: ${contact || "the office"}`,
    ...(po.note ? ["", `Notes: ${po.note}`] : []), "",
    "Please confirm availability, price and delivery date by replying to this email, and quote our order number on the delivery note and invoice.", "",
    "Thank you,", company.registeredName || company.name, [company.phone, company.email].filter(Boolean).join(" · "), company.address,
  ].filter(x => x !== undefined).join("\n");
}

export function poHtml(po: PoForMail, company: Co) {
  const contact = company.siteManager ? `${company.siteManager}${company.siteManagerPhone ? ` (${company.siteManagerPhone})` : ""}` : company.phone;
  const rows = po.lines.map((l, i) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #e5e5e5">${i + 1}</td><td style="padding:6px 8px;border-bottom:1px solid #e5e5e5">${esc(l.description)}</td><td style="padding:6px 8px;border-bottom:1px solid #e5e5e5;text-align:right;white-space:nowrap">${qty(l.quantity)} ${esc(l.unit)}</td></tr>`).join("");
  return `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111;max-width:640px">
<h2 style="margin:0 0 4px">Purchase order ${esc(po.number)}</h2><p style="margin:0 0 16px;color:#555">${esc(company.registeredName || company.name)} · job ${esc(po.jobReference)}</p>
<p>Hello ${esc(po.supplier)},</p><p>Please supply and deliver the following:</p>
<table style="border-collapse:collapse;width:100%"><thead><tr style="background:#f5f5f5"><th style="padding:6px 8px;text-align:left">#</th><th style="padding:6px 8px;text-align:left">Item</th><th style="padding:6px 8px;text-align:right">Quantity</th></tr></thead><tbody>${rows}</tbody></table>
<p style="margin-top:16px"><b>Deliver to:</b> ${esc(po.deliverTo || "please call to arrange")}<br><b>Needed on site by:</b> ${esc(po.neededBy ? ukDate(po.neededBy) : "as soon as possible")}<br><b>Site contact:</b> ${esc(contact || "the office")}</p>
${po.note ? `<p><b>Notes:</b> ${esc(po.note)}</p>` : ""}
<p>Please confirm availability, price and delivery date by replying to this email, and quote <b>${esc(po.number)}</b> on the delivery note and invoice.</p>
<p>Thank you,<br>${esc(company.registeredName || company.name)}<br>${esc([company.phone, company.email].filter(Boolean).join(" · "))}</p></div>`;
}
