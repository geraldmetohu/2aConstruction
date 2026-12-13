import { NextResponse } from "next/server";
import { UTApi, UTFile } from "uploadthing/server";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The office uploads a trader's insurance certificate, card or ID while filling in their details. Random file name;
 *  the link is kept in the trader's encrypted details when the form is saved. */
export async function POST(req: Request) {
  try {
    try { await requireCatalogueAdmin(); } catch { return NextResponse.json({ ok: false, message: "Please sign in again." }, { status: 401 }); }
    const file = (await req.formData()).get("file");
    if (!(file instanceof Blob) || !file.size) return NextResponse.json({ ok: false, message: "No file." }, { status: 400 });
    if (file.size > 8_000_000 || !/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(file.type)) return NextResponse.json({ ok: false, message: "PDF or photo only, up to 8 MB." }, { status: 400 });
    const ext = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const up = await new UTApi().uploadFiles(new UTFile([await file.arrayBuffer()], `trader-${crypto.randomUUID()}.${ext}`, { type: file.type }));
    const url = up.data ? ((up.data as { ufsUrl?: string; url?: string }).ufsUrl ?? (up.data as { url?: string }).url) : undefined;
    if (!url) return NextResponse.json({ ok: false, message: "Upload failed – try again." }, { status: 502 });
    return NextResponse.json({ ok: true, url });
  } catch (e) {
    console.error("[team upload]", e);
    return NextResponse.json({ ok: false, message: "Upload failed – try again." }, { status: 500 });
  }
}
