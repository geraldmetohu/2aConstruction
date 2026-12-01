"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, Search, Upload } from "lucide-react";
import { UploadDropzone } from "@/app/lib/uploadthing";
import { CLIENT_DOC_CATEGORIES, DOC_CATEGORIES, type DocCategory } from "@/app/lib/takeoff/doc-categories";
import { clientAddDocuments } from "@/app/(storefront)/my-quotes/project-actions";

export interface ClientDocumentView {
  id: string; title: string; category: string; categoryLabel: string; url: string; fileName: string; sizeBytes: number; createdAt: string;
  /** Uploaded by the client themselves (shown as "Uploaded by you"). */
  mine?: boolean;
  pinned?: boolean;
}

const when = (d: string) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });
const size = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const ext = (name: string) => (name.split(".").pop() || "file").slice(0, 4);

/**
 * Plans & documents in the client's portal: everything we shared plus what they uploaded, grouped by type in the
 * office's order (pinned first). The client can upload plans and drawings; the office files, pins or deletes them.
 */
export function ClientDocuments({ quoteId, documents, canUpload = true, adminPreview = false }: { quoteId: string; documents: ClientDocumentView[]; canUpload?: boolean; adminPreview?: boolean }) {
  const router = useRouter();
  const [category, setCategory] = useState<DocCategory>("PLANS");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const shown = documents.filter(d => !q || `${d.title} ${d.fileName} ${d.categoryLabel}`.toLowerCase().includes(q.toLowerCase()));
  const groups = DOC_CATEGORIES.map(([k, label]) => ({ k, label, docs: shown.filter(d => d.category === k) })).filter(g => g.docs.length);
  return (
    <section className="rounded-3xl border border-[#071a33]/10 bg-white p-4 shadow-[0_18px_40px_-34px_rgba(7,26,51,.45)] sm:p-6">
      <h2 className="text-lg font-semibold text-[#071a33]">Plans &amp; documents</h2>
      <p className="text-xs text-neutral-500">Drawings, calculations, approvals and certificates for your project – the ones we&apos;ve shared and the ones you&apos;ve uploaded.</p>

      {canUpload && (
        <div className="mt-4 rounded-2xl bg-[#f7f4ec] p-3 sm:p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-[#071a33]"><Upload className="h-4 w-4" />Upload your plans or documents</p>
          {adminPreview ? <p className="mt-1 text-xs text-neutral-500">Preview: the client can upload here (PDF, drawings, photos – up to 10 at a time).</p> : <>
            <label className="mt-2 block text-xs font-semibold text-neutral-700">What are they?
              <select className="mt-1 block w-full max-w-xs rounded-lg border bg-white px-3 py-2 text-sm" value={category} onChange={e => setCategory(e.target.value as DocCategory)}>
                {CLIENT_DOC_CATEGORIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <UploadDropzone endpoint="clientDocumentUploader" config={{ mode: "auto" }}
              onClientUploadComplete={async (res: unknown[]) => {
                const files = (res as { ufsUrl?: string; url?: string; name?: string; size?: number; type?: string }[])
                  .map(x => ({ url: x.ufsUrl || x.url || "", fileName: x.name ?? "file", sizeBytes: x.size ?? 0, mimeType: x.type ?? "" })).filter(f => f.url);
                if (!files.length) return;
                setBusy(true); setMsg(null);
                const r = await clientAddDocuments(quoteId, { category, files });
                setBusy(false);
                setMsg(r.ok ? { ok: true, text: `Thank you – ${files.length === 1 ? "your file is" : `${files.length} files are`} uploaded and we've been told.` } : { ok: false, text: r.message });
                if (r.ok) router.refresh();
              }}
              onUploadError={(e: unknown) => setMsg({ ok: false, text: (e instanceof Error && e.message) || "Upload failed. Please try again." })}
              className="mt-3 rounded-xl border border-dashed border-[#071a33]/20 bg-white ut-button:rounded-full ut-button:bg-[#071a33] ut-button:text-white" />
            <p className="mt-1 text-[11px] text-neutral-500">PDF, CAD drawings, photos or other files – up to 10 at a time, 64 MB each.</p>
          </>}
          {busy && <p className="mt-2 text-sm text-neutral-600">Saving…</p>}
          {msg && <p className={`mt-2 text-sm ${msg.ok ? "text-emerald-700" : "text-red-700"}`}>{msg.text}</p>}
        </div>
      )}

      {documents.length > 4 && (
        <div className="relative mt-4 max-w-sm"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" />
          <input className="w-full rounded-lg border py-2 pl-9 pr-3 text-sm" placeholder="Search documents" value={q} onChange={e => setQ(e.target.value)} /></div>
      )}
      {groups.map(g => (
        <div key={g.k} className="mt-4">
          <h3 className="text-xs font-bold uppercase tracking-wide text-neutral-500">{g.label} ({g.docs.length})</h3>
          <ul className="mt-1 divide-y">{g.docs.map(d => <li key={d.id}><a href={d.url} target="_blank" rel="noreferrer" className="flex items-center gap-3 py-3 hover:bg-neutral-50">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-neutral-900 text-[10px] font-bold uppercase text-amber-400">{ext(d.fileName)}</span>
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{d.pinned ? "★ " : ""}{d.title}</span>
              <span className="block text-xs text-neutral-500">{d.mine ? "Uploaded by you" : "From us"} · {when(d.createdAt)}{d.sizeBytes ? ` · ${size(d.sizeBytes)}` : ""}</span></span>
            <span className="text-xs font-bold text-[#8a6500]">Open</span></a></li>)}</ul>
        </div>
      ))}
      {!documents.length && <p className="mt-4 flex items-center gap-2 text-sm text-neutral-500"><FileText className="h-4 w-4" />No documents yet.{canUpload ? " Upload your architect's plans or structural calculations here and we'll see them straight away." : ""}</p>}
      {documents.length > 0 && !groups.length && <p className="mt-4 text-sm text-neutral-500">Nothing matches “{q}”.</p>}
    </section>
  );
}
