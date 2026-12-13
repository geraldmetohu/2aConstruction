"use client";
import { useState } from "react";
import { TRADER_TRADES } from "@/app/lib/takeoff/trader";
import { joinAction } from "./actions";

const input = "mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm";

export function JoinForm({ code }: { code: string }) {
  const [f, setF] = useState({ name: "", email: "", phone: "", company: "" });
  const [trades, setTrades] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (msg?.ok) return <p role="status" className="mt-6 rounded-xl bg-emerald-50 p-4 text-emerald-900">{msg.text}</p>;
  const field = (k: keyof typeof f, label: string, type = "text", req = true) => <label className="block text-sm font-medium text-neutral-800">{label}{req && <span className="text-red-600"> *</span>}
    <input className={input} type={type} required={req} maxLength={k === "phone" ? 30 : 120} autoComplete={k === "email" ? "email" : k === "phone" ? "tel" : k === "name" ? "name" : "organization"} value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} /></label>;
  return (
    <form className="mt-6 space-y-4" onSubmit={async e => { e.preventDefault(); setBusy(true); const r = await joinAction({ code, ...f, trades }); setBusy(false); setMsg({ ok: r.ok, text: r.message }); }}>
      {field("name", "Full name")}{field("email", "Email", "email")}{field("phone", "Mobile", "tel")}
      <div><p className="text-sm font-medium text-neutral-800">Your trades<span className="text-red-600"> *</span></p>
        <div className="mt-2 flex flex-wrap gap-2">{TRADER_TRADES.map(t => { const on = trades.includes(t); return <button type="button" key={t} onClick={() => setTrades(on ? trades.filter(x => x !== t) : [...trades, t].slice(0, 8))} className={`rounded-full border px-3 py-1 text-sm ${on ? "border-[#071a33] bg-[#071a33] text-white" : "border-neutral-300"}`}>{t}</button>; })}</div></div>
      {field("company", "Company / trading name (optional)", "text", false)}
      {msg && <p role="alert" className="rounded-lg bg-red-50 px-4 py-2 text-sm text-red-800">{msg.text}</p>}
      <button disabled={busy || !trades.length} className="w-full rounded-xl bg-[#071a33] px-5 py-3 font-bold text-white disabled:opacity-50">{busy ? "Sending…" : "Join"}</button>
      <p className="text-xs text-neutral-500">You can add insurance, cards and bank details after you sign in. Everything is stored encrypted.</p>
    </form>
  );
}
