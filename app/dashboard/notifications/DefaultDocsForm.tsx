"use client";
import { useState } from "react";
import { setDefaultDocumentsAction } from "../jobs/actions";

/** The documents a client sees with a new quote, until the office shares more (or fewer) on the job. */
export function DefaultDocsForm({ docs, initial }: { docs: [string, string][]; initial: string[] }) {
  const [on, setOn] = useState<string[]>(initial);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div>
      <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">{docs.map(([k, l]) => <li key={k}><label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="h-4 w-4 accent-amber-600" disabled={k === "quote"} checked={k === "quote" || on.includes(k)} onChange={e => setOn(e.target.checked ? [...on, k] : on.filter(x => x !== k))} />{l}</label></li>)}</ul>
      <div className="mt-3 flex items-center gap-3">
        <button disabled={busy} onClick={async () => { setBusy(true); const r = await setDefaultDocumentsAction(on); setBusy(false); setMsg(r.ok ? "Saved." : r.message); }} className="rounded-full bg-neutral-950 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">Save</button>
        {msg && <span className="text-sm text-neutral-600">{msg}</span>}
      </div>
    </div>
  );
}
