"use client";
import { useEffect, useState } from "react";
import { PenLine, Type, Upload } from "lucide-react";
import { SignaturePad } from "@/app/componets/SignaturePad";

export type SignatureMethod = "DRAWN" | "TYPED" | "UPLOADED";
const INK = "#0b1f3a";

/** A typed name drawn in a handwriting style, as a PNG (dark-blue ink, transparent background). */
function typedSignature(name: string): string {
  const c = document.createElement("canvas"); c.width = 600; c.height = 200;
  const g = c.getContext("2d"); if (!g) return "";
  let size = 72;
  const font = (s: number) => `italic ${s}px "Segoe Script", "Brush Script MT", "Snell Roundhand", "Apple Chancery", "Lucida Handwriting", cursive`;
  g.font = font(size);
  while (g.measureText(name).width > 560 && size > 24) { size -= 4; g.font = font(size); }
  g.fillStyle = INK; g.textBaseline = "middle"; g.textAlign = "center";
  g.fillText(name, 300, 105);
  return c.toDataURL("image/png");
}

/** An uploaded photo or scan of a signature: fitted into 600 × 200, the paper made transparent, the ink kept dark. */
async function uploadedSignature(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
    const c = document.createElement("canvas"); c.width = 600; c.height = 200;
    const g = c.getContext("2d"); if (!g) return "";
    const k = Math.min(600 / img.width, 200 / img.height);
    const w = img.width * k, h = img.height * k;
    g.drawImage(img, (600 - w) / 2, (200 - h) / 2, w, h);
    const d = g.getImageData(0, 0, 600, 200), p = d.data;
    let ink = 0;
    for (let i = 0; i < p.length; i += 4) {
      const light = (p[i] + p[i + 1] + p[i + 2]) / 3;
      if (p[i + 3] < 20 || light > 170) { p[i + 3] = 0; continue; }
      p[i] = 11; p[i + 1] = 31; p[i + 2] = 58; p[i + 3] = Math.min(255, Math.round((200 - light) * 1.6)); ink++;
    }
    g.putImageData(d, 0, 0);
    return ink > 300 ? c.toDataURL("image/png") : "";
  } finally { URL.revokeObjectURL(url); }
}

/**
 * Sign three ways: draw with a finger or mouse, type your name and surname (shown in handwriting), or upload a photo of
 * your signature. Calls onChange with a PNG data URL ("" until there is a signature) and how it was made.
 */
export function SignatureChooser({ name, onChange, dark = false }: { name: string; onChange: (png: string, method: SignatureMethod) => void; dark?: boolean }) {
  const [method, setMethod] = useState<SignatureMethod>("DRAWN");
  const [upload, setUpload] = useState(""), [uploadMsg, setUploadMsg] = useState("");
  const typed = method === "TYPED" && name.trim().split(/\s+/).length >= 2 ? name.trim() : "";
  useEffect(() => {
    if (method === "TYPED") onChange(typed ? typedSignature(typed) : "", "TYPED");
    if (method === "UPLOADED") onChange(upload, "UPLOADED");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [method, typed, upload]);
  const tab = (m: SignatureMethod, label: string, Icon: typeof PenLine) => (
    <button type="button" onClick={() => { setMethod(m); if (m === "DRAWN") onChange("", "DRAWN"); }}
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold ${method === m ? "bg-[#f5b400] text-[#071a33]" : dark ? "bg-white/10 text-white/80 hover:bg-white/20" : "bg-neutral-100 text-neutral-700"}`}>
      <Icon className="h-3.5 w-3.5" />{label}</button>
  );
  const box = dark ? "border-white/20 bg-white" : "border-neutral-300 bg-white";
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-2">{tab("DRAWN", "Draw", PenLine)}{tab("TYPED", "Type my name", Type)}{tab("UPLOADED", "Upload", Upload)}</div>
      {method === "DRAWN" && <SignaturePad dark={dark} onChange={png => onChange(png, "DRAWN")} label="Sign here with your finger or mouse" />}
      {method === "TYPED" && (
        <div className={`grid h-32 place-items-center rounded-xl border ${box}`}>
          {typed ? <span className="px-4 text-center text-4xl italic text-[#0b1f3a]" style={{ fontFamily: '"Segoe Script", "Brush Script MT", "Snell Roundhand", "Apple Chancery", "Lucida Handwriting", cursive' }}>{typed}</span>
            : <span className="px-4 text-center text-sm text-neutral-500">Type your first name and surname above – your signature appears here.</span>}
        </div>
      )}
      {method === "UPLOADED" && (
        <div className={`rounded-xl border p-3 ${box}`}>
          {upload ? <img src={upload} alt="Your signature" className="mx-auto h-24 object-contain" /> : <p className="text-center text-sm text-neutral-500">A clear photo or scan of your signature on white paper (JPG or PNG).</p>}
          <label className="mt-2 flex cursor-pointer justify-center"><span className="rounded-full bg-[#071a33] px-4 py-1.5 text-xs font-semibold text-white">{upload ? "Choose another" : "Choose a file"}</span>
            <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={async e => {
              const f = e.target.files?.[0]; e.target.value = "";
              if (!f) return;
              if (f.size > 8_000_000) { setUploadMsg("That file is too large – please use one under 8 MB."); return; }
              const png = await uploadedSignature(f).catch(() => "");
              setUpload(png); setUploadMsg(png ? "" : "We couldn't find a signature in that picture – try a clearer photo on white paper.");
            }} /></label>
          {uploadMsg && <p className="mt-1 text-center text-xs text-red-600">{uploadMsg}</p>}
        </div>
      )}
    </div>
  );
}
