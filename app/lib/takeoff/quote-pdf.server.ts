import "server-only";
import { drawPdfLogo } from "@/app/lib/quotes/pdf-logo.server";
import PDFDocument from "pdfkit";
import path from "node:path";
import { DEPOSIT_DUE_DAYS, longDate, type QuoteDocs } from "./documents";
import { siteUrl } from "./mail.server";

/**
 * The quotation as a PDF (attached to the "your quotation is ready" email). Same content as the
 * Quotation page of the document pack, in the format chosen for the client. The full pack
 * (contract, guarantee, health & safety) stays in the client area.
 */
export async function renderQuotationPdf(d: QuoteDocs): Promise<Buffer> {
  const doc = new PDFDocument({ size: "A4", margins: { top: 50, bottom: 55, left: 48, right: 48 }, bufferPages: true, info: { Title: `Quotation ${d.reference}`, Author: d.company.registeredName || d.company.name } });
  doc.registerFont("Body", path.join(process.cwd(), "app/lib/quotes/fonts/LiberationSans-Regular.ttf"));
  doc.registerFont("Bold", path.join(process.cwd(), "app/lib/quotes/fonts/LiberationSans-Bold.ttf"));
  const out: Buffer[] = [];
  const done = new Promise<Buffer>((res, rej) => { doc.on("data", c => out.push(c)); doc.on("end", () => res(Buffer.concat(out))); doc.on("error", rej); });

  const W = 499, L = 48, ink = "#171717", grey = "#666666", gold = "#c99400";
  const gbp = (x: number) => `£${x.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const room = (h: number) => { if (doc.y + h > doc.page.height - 60) doc.addPage(); };
  const text = (t: string, o: { bold?: boolean; size?: number; color?: string; gap?: number; width?: number; x?: number } = {}) => {
    doc.font(o.bold ? "Bold" : "Body").fontSize(o.size ?? 10).fillColor(o.color ?? ink).text(t, o.x ?? L, doc.y, { width: o.width ?? W, lineGap: 2 });
    doc.moveDown(o.gap ?? 0.3);
  };
  const heading = (t: string) => { room(60); doc.moveDown(0.6); text(t, { bold: true, size: 13 }); doc.moveTo(L, doc.y - 2).lineTo(L + W, doc.y - 2).lineWidth(0.5).strokeColor("#d4d4d4").stroke(); doc.moveDown(0.3); };
  /** Two columns: left text and a right-aligned amount on the same line. */
  const line = (left: string, right: string, o: { bold?: boolean; size?: number; indent?: number } = {}) => {
    room(18);
    const y = doc.y, size = o.size ?? 10, ind = o.indent ?? 0;
    doc.font(o.bold ? "Bold" : "Body").fontSize(size).fillColor(ink);
    doc.text(right, L + W - 110, y, { width: 110, align: "right" });
    const yr = doc.y;
    doc.text(left, L + ind, y, { width: W - 120 - ind, lineGap: 1.5 });
    doc.y = Math.max(doc.y, yr); doc.moveDown(0.2);
  };

  // Header
  const c = d.company;
  // The logo (or the name in text when there is none) top left, company details top right.
  if (!drawPdfLogo(doc, L, 44, 170)) doc.font("Bold").fontSize(18).fillColor(ink).text(c.name, L, 50, { width: 260 });
  doc.font("Body").fontSize(8.5).fillColor(grey).text([c.registeredName, c.address, [c.phone, c.email].filter(Boolean).join(" · "), c.website].filter(Boolean).join("\n"), L + 260, 50, { width: W - 260, align: "right" });
  doc.y = Math.max(doc.y, 95);
  doc.moveTo(L, doc.y).lineTo(L + W, doc.y).lineWidth(2).strokeColor("#f5b400").stroke(); doc.moveDown(0.8);
  text("QUOTATION", { bold: true, size: 9, color: gold, gap: 0.1 });
  text(d.title, { bold: true, size: 18, gap: 0.2 });
  text(`Reference ${d.reference}${d.version > 1 ? ` v${d.version}` : ""} · ${longDate(d.issueDate)} · valid until ${longDate(d.validUntil)}`, { size: 9, color: grey, gap: 0.8 });
  text(`Prepared for: ${d.client.name || "—"}${d.client.address ? `, ${d.client.address.replace(/\n/g, ", ")}` : ""}`, { size: 9.5, gap: 0.1 });
  text(`Site: ${d.client.siteAddress.replace(/\n/g, ", ") || "—"}`, { size: 9.5, gap: 0.8 });

  // Letter & description
  text(d.letter.greeting, { gap: 0.4 });
  for (const p of d.letter.paragraphs) text(p, { gap: 0.5 });
  heading("Description of the works");
  for (const p of d.description) text(p, { gap: 0.4 });

  // Scope & price
  const Lay = d.layout;
  if (Lay) {
    heading(`Scope of works & price${Lay.format === "ITEMISED" ? " – itemised" : ""}`);
    let n = 0;
    for (const g of Lay.groups) {
      room(50);
      doc.save().rect(L, doc.y - 2, W, 18).fill("#f1f1f1").restore();
      line(g.title, gbp(g.net), { bold: true });
      if (g.text) text(g.text, { size: 8.5, color: grey, gap: 0.3 });
      for (const r of g.rows) {
        n++;
        const tags = [r.provisional && "provisional sum", r.vatPercent !== undefined && `${r.vatPercent}% VAT`].filter(Boolean).join(", ");
        line(`${n}. ${r.title}${tags ? ` (${tags})` : ""}`, gbp(r.net), { bold: true, size: 9.5 });
        if (r.explain) text(r.explain, { size: 8.5, color: grey, x: L + 14, width: W - 134, gap: 0.1 });
        text(r.text, { size: 9, x: L + 14, width: W - 134, gap: 0.2 });
        if (r.items?.length) {
          for (const i of r.items) {
            // No quantities or rates for the client: what is included, and the amount when itemised.
            if (Lay.format === "ITEMISED") line(`${i.description}${i.byClient ? " (supplied by you)" : ""}`, i.byClient ? "—" : gbp(i.net ?? 0), { size: 8, indent: 24 });
            else line(`${i.description}${i.byClient ? " (supplied by you)" : ""}`, "", { size: 8, indent: 24 });
          }
        }
        doc.moveDown(0.3);
      }
    }
  } else {
    heading("Price");
    for (const a of d.price.areas) line(a.area, gbp(a.net));
  }
  // Totals
  room(90); doc.moveDown(0.3);
  doc.moveTo(L, doc.y).lineTo(L + W, doc.y).lineWidth(1).strokeColor(ink).stroke(); doc.moveDown(0.3);
  if (d.price.discount) { line("Subtotal", gbp(d.price.discount.netBeforeDiscount)); line(`Less: ${d.price.discount.label}`, `−${gbp(d.price.discount.amount)}`); }
  line("Total (ex VAT)", gbp(d.price.net), { bold: true });
  const vb = d.price.vatBreakdown && d.price.vatBreakdown.length > 1 ? d.price.vatBreakdown : null;
  if (vb) for (const v of vb) line(`VAT at ${v.percent}% on ${gbp(v.net)}`, gbp(v.vat)); else line("VAT", gbp(d.price.vat));
  line("Total including VAT", gbp(d.price.gross), { bold: true, size: 12 });
  if (Lay?.options.length) {
    heading("Optional extras");
    for (const o of Lay.options) line(o.title, o.chosen ? "Added – included above" : o.price != null ? `${gbp(o.price)} + VAT${o.gross != null ? ` (${gbp(o.gross)} inc VAT)` : ""}` : "Price on request", { size: 9.5 });
  }
  if (Lay?.notes) { heading("Notes & provisional sums"); text(Lay.notes, { size: 9.5 }); }

  // Programme & payments
  heading("Programme");
  text(`${d.start ? `${d.startProvisional ? "Provisional start" : "Start"} ${longDate(d.start)}, completion around ${longDate(d.finish!)}${d.startProvisional ? " (provisional – we agree the final dates with you, and they can be changed)" : ""} – ` : ""}about ${d.workingDays} working days (≈ ${d.weeks} weeks), ${d.workingHours && /saturday/i.test(d.workingHours) ? "Monday to Saturday" : "Monday to Friday"} excluding Sundays and bank holidays.`, { size: 9.5 });
  text("The work is done in the order set out in the scope. Once you accept, your client portal shows the live programme stage by stage.", { size: 9, color: grey });
  if (d.holdPoints?.length) { text("Ordering, inspections and sign-offs the programme waits on:", { size: 9 }); for (const h of d.holdPoints) text(`• ${h}`, { size: 8.5 }); }
  heading("Payment schedule");
  for (const p of d.payments) line(`${p.n}. ${p.label} – ${p.when}${p.date ? ` (due ${longDate(p.date)})` : ""}`, gbp(p.amount), { size: 9 });
  text(`After you accept and we confirm your start date, we send the deposit invoice, payable within ${DEPOSIT_DUE_DAYS} days; every other invoice is payable within ${d.paymentDays} days, by bank transfer.`, { size: 8.5, color: grey });
  if (c.accountNumber) {
    room(70); doc.moveDown(0.3);
    text("Payment details", { bold: true, size: 9.5, gap: 0.1 });
    for (const [k, v] of [["Account name", c.accountName || c.registeredName || c.name], ...(c.bankName ? [["Bank", c.bankName]] : []), ["Sort code", c.sortCode], ["Account number", c.accountNumber], ["Payment reference", d.reference]] as [string, string][]) line(k, v, { size: 8.5 });
    text("We will never change our bank details by email – if in doubt, phone us before paying.", { size: 8, color: grey });
  }
  if (d.supplies.length) {
    heading("Items you supply");
    for (const s of d.supplies) line(`${s.area}: ${s.item}${s.spec ? ` – ${s.spec}` : ""} (needed ${s.neededBy})`, `${s.quantity} ${s.unit}`, { size: 8.5 });
  }
  if (d.toFinish?.length || d.byOthers?.length) {
    heading("To finish the job – what you provide (not in our price)");
    for (const f of d.toFinish ?? []) line(`${f.area}: ${f.item}${f.note ? ` – ${f.note}` : ""}`, `${f.quantity} ${f.unit === "m2" ? "m²" : f.unit}`, { size: 8.5 });
    for (const a of [...new Set((d.byOthers ?? []).map(b => b.area))]) text(`• Work by you or others (${a}): ${(d.byOthers ?? []).filter(b => b.area === a).map(b => b.work.toLowerCase()).join(", ")}`, { size: 8.5 });
  }
  heading("Not included");
  for (const x of d.exclusions) text(`• ${x}`, { size: 8.5, gap: 0.1 });
  if (d.assumptions.length) { heading("Assumptions"); for (const x of d.assumptions) text(`• ${x}`, { size: 8.5, gap: 0.1 }); }
  heading("Acceptance");
  text(`This quotation is valid until ${longDate(d.validUntil)} and is subject to our contract terms and ${d.guarantee.years}-year warranty, in your client area. You can accept online in your client area or sign below.`, { size: 9.5, gap: 2 });
  const sig = d.signer?.signatureUrl ? await signatureImage(d.signer.signatureUrl) : null;
  const clientSig = d.clientSigned?.signatureUrl?.startsWith("data:image/png;base64,") ? Buffer.from(d.clientSigned.signatureUrl.split(",")[1], "base64") : null;
  room(sig || clientSig ? 80 : 40);
  if (sig || clientSig) {
    doc.moveDown(2.6);
    const top = doc.y - 40;
    if (sig) try { doc.image(sig, L, top, { fit: [200, 38], valign: "bottom" }); } catch { /* unreadable image – leave the line blank */ }
    if (clientSig) try { doc.image(clientSig, L + 279, top, { fit: [200, 38], valign: "bottom" }); } catch { /* leave blank */ }
  }
  const y = doc.y;
  doc.moveTo(L, y).lineTo(L + 220, y).moveTo(L + 279, y).lineTo(L + W, y).lineWidth(0.5).strokeColor(ink).stroke();
  const signedBy = d.signer ? `${d.signer.name}${d.signer.role ? `, ${d.signer.role}` : ""} · ${longDate(d.issueDate)}` : "";
  doc.font("Body").fontSize(8).fillColor(grey).text(`Signed for ${c.registeredName || c.name}${signedBy ? `\n${signedBy}` : ""}`, L, y + 4, { width: 220 }).text(d.clientSigned ? `Signed online by ${d.clientSigned.name} · ${longDate(d.clientSigned.date)}` : "Client signature, name & date", L + 279, y + 4, { width: 220 });

  // Footer
  const count = doc.bufferedPageRange().count;
  for (let i = 0; i < count; i++) {
    doc.switchToPage(i); const b = doc.page.margins.bottom; doc.page.margins.bottom = 0;
    doc.font("Body").fontSize(7.5).fillColor(grey).text(`${c.registeredName || c.name}${c.companyNo ? ` · Company no. ${c.companyNo}` : ""}${c.vatNo ? ` · VAT ${c.vatNo}` : ""} · ${d.reference} · Page ${i + 1} of ${count}`, L, doc.page.height - 32, { width: W, align: "center", lineBreak: false });
    doc.page.margins.bottom = b;
  }
  doc.end();
  return done;
}

/** The signatory's uploaded signature (PNG or JPEG) for the PDF; null if it can't be fetched quickly. */
async function signatureImage(url: string): Promise<Buffer | null> {
  try {
    const abs = url.startsWith("/") ? `${siteUrl()}${url}` : url;
    if (!/^https:\/\//.test(abs)) return null;
    const r = await fetch(abs, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    const b = Buffer.from(await r.arrayBuffer());
    if (b.length > 3_000_000) return null;
    const png = b[0] === 0x89 && b[1] === 0x50, jpg = b[0] === 0xff && b[1] === 0xd8;
    return png || jpg ? b : null;
  } catch { return null; }
}
