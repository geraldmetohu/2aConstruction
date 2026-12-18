import "server-only";
import PDFDocument from "pdfkit";
import path from "node:path";
import { drawPdfLogo } from "@/app/lib/quotes/pdf-logo.server";
import type { CompanyProfile } from "./company";
import { estimateTotals, typeLabel, type EstimateInput } from "./estimates";

/** Photos for the case study: fetched once (https only, images only, up to 2.5 MB each), the rest skipped quietly. */
async function photoBuffers(urls: string[]) {
  const out: Buffer[] = [];
  for (const u of urls.slice(0, 6)) {
    try {
      if (!u.startsWith("https://")) continue;
      const r = await fetch(u, { signal: AbortSignal.timeout(8000) });
      const type = r.headers.get("content-type") ?? "";
      if (!r.ok || !/image\/(jpeg|png)/.test(type)) continue;
      const b = Buffer.from(await r.arrayBuffer());
      if (b.length < 2_500_000) out.push(b);
    } catch { /* skip */ }
  }
  return out;
}

/**
 * A budget estimate as a PDF: clearly an estimate (a range, not a fixed price), the stage-by-stage figures, the case
 * study it's based on with its photos, and the approvals explained.
 */
export async function renderEstimatePdf(company: CompanyProfile, e: EstimateInput & { reference: string; sentAt?: Date | null }): Promise<Buffer> {
  const c = company, t = estimateTotals(e);
  const doc = new PDFDocument({ size: "A4", margins: { top: 50, bottom: 55, left: 48, right: 48 }, info: { Title: `Budget estimate ${e.reference}`, Author: c.registeredName || c.name } });
  doc.registerFont("Body", path.join(process.cwd(), "app/lib/quotes/fonts/LiberationSans-Regular.ttf"));
  doc.registerFont("Bold", path.join(process.cwd(), "app/lib/quotes/fonts/LiberationSans-Bold.ttf"));
  const out: Buffer[] = [];
  const done = new Promise<Buffer>((res, rej) => { doc.on("data", (b: Buffer) => out.push(b)); doc.on("end", () => res(Buffer.concat(out))); doc.on("error", rej); });
  const W = 499, L = 48, ink = "#071a33", grey = "#666666", gold = "#b07f00", rule = "#d4d4d4";
  const gbp = (x: number, p = 2) => `£${x.toLocaleString("en-GB", { minimumFractionDigits: p, maximumFractionDigits: p })}`;
  const room = (h: number) => { if (doc.y + h > doc.page.height - 70) doc.addPage(); };
  const text = (s: string, o: { bold?: boolean; size?: number; color?: string; gap?: number; width?: number; x?: number; align?: "left" | "right" } = {}) => {
    doc.font(o.bold ? "Bold" : "Body").fontSize(o.size ?? 10).fillColor(o.color ?? ink).text(s, o.x ?? L, doc.y, { width: o.width ?? W, lineGap: 2, align: o.align });
    doc.moveDown(o.gap ?? 0.3);
  };
  const hr = (w = 0.5, color = rule) => { doc.moveTo(L, doc.y).lineTo(L + W, doc.y).lineWidth(w).strokeColor(color).stroke(); };
  const heading = (s: string) => { room(60); doc.moveDown(0.8); text(s, { bold: true, size: 12, gap: 0.15 }); hr(1.2, ink); doc.moveDown(0.4); };
  const row = (left: string, right: string, note = "", o: { bold?: boolean } = {}) => {
    room(note ? 40 : 22);
    const y = doc.y;
    doc.font(o.bold ? "Bold" : "Body").fontSize(10).fillColor(ink).text(right, L + W - 110, y, { width: 110, align: "right" });
    doc.text(left, L, y, { width: W - 120, lineGap: 1.5 });
    if (note) doc.font("Body").fontSize(8.5).fillColor(grey).text(note, L, doc.y, { width: W - 120, lineGap: 1 });
    doc.moveDown(0.35);
  };

  // Letterhead
  if (!drawPdfLogo(doc, L, 44, 170)) doc.font("Bold").fontSize(18).fillColor(ink).text(c.name, L, 50, { width: 250 });
  doc.font("Body").fontSize(8.5).fillColor(grey).text([c.registeredName, c.address, [c.phone, c.email].filter(Boolean).join(" · "), c.website].filter(Boolean).join("\n"), L + 250, 50, { width: W - 250, align: "right" });
  doc.y = Math.max(doc.y, 98);
  doc.rect(L, doc.y, W * 0.75, 3).fill(ink); doc.rect(L + W * 0.75, doc.y, W * 0.25, 3).fill("#f5b400");
  doc.y += 18;

  text("BUDGET ESTIMATE – NOT A FIXED QUOTE", { bold: true, size: 9, color: gold, gap: 0.1 });
  text(`${typeLabel(e.projectType)} for ${e.clientName}`, { bold: true, size: 17, gap: 0.15 });
  if (e.siteAddress) text(`Property: ${e.siteAddress.replace(/\n/g, ", ")}`, { size: 9, color: grey });
  const issued = e.sentAt ?? new Date(), until = new Date(issued.getTime() + e.validDays * 86_400_000);
  const d = (x: Date) => x.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" });
  text(`Reference ${e.reference} · ${d(issued)} · valid until ${d(until)}`, { size: 9, color: grey, gap: 0.6 });

  // The range, big
  room(80);
  const boxY = doc.y;
  doc.roundedRect(L, boxY, W, 64, 6).fill("#f7f4ea");
  doc.font("Body").fontSize(9).fillColor(grey).text("Likely cost of a project like yours (inc. VAT)", L + 14, boxY + 10, { width: W - 28 });
  doc.font("Bold").fontSize(20).fillColor(ink).text(`${gbp(t.low, 0)} – ${gbp(t.high, 0)}`, L + 14, boxY + 24, { width: W - 28 });
  doc.font("Body").fontSize(8.5).fillColor(grey).text(`Based on ${gbp(t.net)} + VAT ${gbp(t.vat)} = ${gbp(t.gross)} for the case study below, ± ${e.rangePct}%.`, L + 14, boxY + 49, { width: W - 28 });
  doc.y = boxY + 76;

  if (e.intro) text(e.intro, { gap: 0.5 });
  if (e.brief) { heading("What you'd like to do"); text(e.brief); }

  heading("How the cost breaks down");
  for (const l of e.lines) row(l.label, gbp(l.net), l.note);
  hr(); doc.moveDown(0.3);
  row("Total (ex VAT)", gbp(t.net), "", { bold: true }); row(`VAT ${e.vatRate}%`, gbp(t.vat)); row("Total inc. VAT", gbp(t.gross), "", { bold: true });

  const cs = e.caseStudy;
  if (cs.summary || cs.photos.length) {
    heading(`Case study${cs.title ? `: ${cs.title}` : ""}`);
    const meta = [cs.area && `Area: ${cs.area}`, cs.weeks ? `About ${Math.round(cs.weeks)} weeks on site` : ""].filter(Boolean).join(" · ");
    if (meta) text(meta, { size: 9, color: grey });
    if (cs.summary) text(cs.summary, { gap: 0.5 });
    const imgs = await photoBuffers(cs.photos.map(p => p.url));
    const pw = (W - 12) / 2, ph = pw * 0.68;
    for (let i = 0; i < imgs.length; i += 2) {
      room(ph + 30);
      const y = doc.y;
      for (let j = 0; j < 2 && i + j < imgs.length; j++) {
        try { doc.image(imgs[i + j], L + j * (pw + 12), y, { fit: [pw, ph], align: "center", valign: "center" }); } catch { /* unreadable image */ }
        const cap = cs.photos[i + j]?.caption; if (cap) doc.font("Body").fontSize(8).fillColor(grey).text(cap, L + j * (pw + 12), y + ph + 3, { width: pw });
      }
      doc.y = y + ph + 20;
    }
  }

  for (const s of e.sections.filter(x => x.show && x.body)) { heading(s.title); text(s.body); }
  if (e.assumptions) { heading("What this estimate assumes"); text(e.assumptions); }
  if (e.exclusions) { heading("Not included"); text(e.exclusions); }

  room(60); doc.moveDown(1);
  text("This estimate is a guide to help you plan, based on a similar project. It is not an offer or a contract. Your fixed price comes in a full quote once there are drawings and engineer's calculations.", { size: 8.5, color: grey });
  doc.end();
  return done;
}
