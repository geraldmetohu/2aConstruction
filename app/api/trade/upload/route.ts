import { NextResponse } from "next/server";
import { UTApi, UTFile } from "uploadthing/server";
import { traderForSession } from "@/app/lib/takeoff/trader.server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** A signed-in trader uploads an insurance certificate, card or ID. The link goes into their encrypted details
 *  (saved when they press Save); the file name is random so it can't be guessed. */
export async function POST(req: Request) {
  try {
    const s = await traderForSession();
    if (!s) return NextResponse.json({ ok: false, message: "Please sign in again." }, { status: 401 });
    const file = (await req.formData()).get("file");
    if (!(file instanceof Blob) || !file.size) return NextResponse.json({ ok: false, message: "No file." }, { status: 400 });
    if (file.size > 8_000_000 || !/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(file.type)) return NextResponse.json({ ok: false, message: "PDF or photo only, up to 8 MB." }, { status: 400 });
    const ext = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const name = `trader-${crypto.randomUUID()}.${ext}`;
    const up = await new UTApi().uploadFiles(new UTFile([await file.arrayBuffer()], name, { type: file.type }));
    const url = up.data ? ((up.data as { ufsUrl?: string; url?: string }).ufsUrl ?? (up.data as { url?: string }).url) : undefined;
    if (!url) return NextResponse.json({ ok: false, message: "Upload failed – try again." }, { status: 502 });
    return NextResponse.json({ ok: true, url });
  } catch (e) {
    console.error("[trader upload]", e);
    return NextResponse.json({ ok: false, message: "Upload failed – try again." }, { status: 500 });
  }
}
