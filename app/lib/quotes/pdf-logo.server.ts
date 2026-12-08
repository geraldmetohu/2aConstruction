import fs from "node:fs";
import path from "node:path";
import { IS_2A } from "@/app/lib/brand";

// The company logo for PDFs (quote, invoice and the other documents): the colour logo with dark lettering, for white
// paper. It sits next to the fonts so it is bundled with every route that makes PDFs. Another firm running a copy of
// the app gets its name in text instead.
let cached: Buffer | null | undefined;
export function pdfLogo(): Buffer | null {
  if (cached !== undefined) return cached;
  try { cached = IS_2A ? fs.readFileSync(path.join(process.cwd(), "app/lib/quotes/fonts/logo-print.png")) : null; } catch { cached = null; }
  return cached;
}

/** Draw the logo at (x, y), `width` wide; returns the height used, or 0 when there is no logo. 783 × 250 px. */
export function drawPdfLogo(doc: PDFKit.PDFDocument, x: number, y: number, width: number): number {
  const img = pdfLogo();
  if (!img) return 0;
  doc.image(img, x, y, { width });
  return width * 250 / 783;
}
