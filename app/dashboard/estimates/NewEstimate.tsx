"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { createEstimateAction } from "./actions";

const input = "w-full rounded-lg border px-3 py-2 text-sm";
export function NewEstimate({ types }: { types: [string, string][] }) {
  const router = useRouter();
  const [f, setF] = useState({ clientName: "", clientEmail: "", clientPhone: "", siteAddress: "", projectType: "LOFT", brief: "", conservation: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k: Exclude<keyof typeof f, "conservation">) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  async function create() {
    setBusy(true); setErr("");
    const r = await createEstimateAction(f);
    setBusy(false);
    if (r.ok && r.id) router.push(`/dashboard/estimates/${r.id}`); else if (!r.ok) setErr(r.error);
  }
  return (
    <details className="rounded-xl border bg-white p-4" open>
      <summary className="cursor-pointer font-semibold text-[#071a33]">New budget estimate</summary>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-sm">Client name<input className={input} value={f.clientName} onChange={set("clientName")} /></label>
        <label className="text-sm">Email<input className={input} type="email" value={f.clientEmail} onChange={set("clientEmail")} /></label>
        <label className="text-sm">Phone<input className={input} value={f.clientPhone} onChange={set("clientPhone")} /></label>
        <label className="text-sm">Kind of work<select className={input} value={f.projectType} onChange={set("projectType")}>{types.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={f.conservation} onChange={e => setF({ ...f, conservation: e.target.checked })} />In a conservation area</label>
        <label className="text-sm sm:col-span-2">Property address<textarea className={input} rows={2} value={f.siteAddress} onChange={set("siteAddress")} /></label>
        <label className="text-sm sm:col-span-2">What they want to do<textarea className={input} rows={3} value={f.brief} onChange={set("brief")} placeholder="e.g. Rear dormer loft conversion with a bedroom and shower room, no drawings yet." /></label>
      </div>
      {err ? <p className="mt-2 text-sm text-red-700">{err}</p> : null}
      <button disabled={busy} onClick={create} className="mt-3 rounded-lg bg-[#071a33] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Creating…" : "Create and pick a case study"}</button>
    </details>
  );
}
