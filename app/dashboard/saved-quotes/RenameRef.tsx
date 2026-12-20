"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { renameQuoteAction } from "./actions";
import { confirmChange } from "@/app/componets/dashboard/confirm-change";

/** Change a quote's number (e.g. Q000101) in place. */
export function RenameRef({ id, reference, status = "DRAFT", clientName = "" }: { id: string; reference: string; status?: string; clientName?: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false), [v, setV] = useState(reference), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  if (!open) return <button type="button" title="Change the quote number" onClick={() => setOpen(true)} className="ml-1 text-neutral-400 hover:text-neutral-800"><Pencil className="inline h-3 w-3" /></button>;
  const save = async () => {
    // Sent quotes: two confirmations; accepted: three (the last is typing the current reference).
    const c = confirmChange({ status, reference, clientName }, `change its number to ${v}`);
    if (!c) return;
    setBusy(true); const r = await renameQuoteAction(id, v, c); setBusy(false); if (r.ok) { setOpen(false); setErr(""); router.refresh(); } else setErr(r.message); };
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1">
      <input autoFocus value={v} onChange={e => setV(e.target.value.toUpperCase())} onKeyDown={e => { if (e.key === "Enter") save(); if (e.key === "Escape") setOpen(false); }} className="w-28 rounded border px-1.5 py-0.5 text-xs" />
      <button disabled={busy} onClick={save} className="rounded bg-neutral-950 px-2 py-0.5 text-xs font-bold text-white">Save</button>
      <button onClick={() => setOpen(false)} className="text-xs text-neutral-500">Cancel</button>
      {err && <span className="w-full text-[11px] text-red-700">{err}</span>}
    </span>
  );
}
