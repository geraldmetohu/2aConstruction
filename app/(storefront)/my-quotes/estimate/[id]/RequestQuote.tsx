"use client";
import { useState } from "react";
import { requestFullQuoteAction } from "./actions";

export function RequestQuote({ id, done }: { id: string; done: boolean }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(done ? { ok: true, text: "You've asked for a full quote – we'll be in touch to arrange a visit." } : null);
  if (msg?.ok) return <p className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-800">{msg.text}</p>;
  return (
    <div className="space-y-2">
      <textarea className="w-full rounded-xl border border-[#071a33]/15 p-3 text-sm" rows={3} value={note} onChange={x => setNote(x.target.value)} placeholder="Anything we should know? Best days for a visit, whether you have drawings yet…" />
      <button disabled={busy} onClick={async () => { setBusy(true); setMsg(await requestFullQuoteAction(id, note)); setBusy(false); }}
        className="w-full rounded-xl bg-[#f5b400] px-4 py-3 text-sm font-semibold text-[#071a33] disabled:opacity-50">{busy ? "Sending…" : "Ask for a site visit and a full quote"}</button>
      {msg && !msg.ok ? <p className="text-sm text-red-700">{msg.text}</p> : null}
    </div>
  );
}
