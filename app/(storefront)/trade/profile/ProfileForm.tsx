"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileUp, Plus, Trash2 } from "lucide-react";
import { CARD_KINDS, TRADER_TRADES, UPLOAD_KINDS, type TraderProfile } from "@/app/lib/takeoff/trader";
import { saveTraderProfileAction } from "./actions";

type P = Partial<TraderProfile>;
const input = "mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm";

/** Required: name, phone, trade (email is their sign-in). Everything else optional. No money is shown to them – bank
 *  details are only so the office can pay them. */
type Save = (p: unknown) => Promise<{ ok: true } | { ok: false; message: string }>;
/** `onSave` / `uploadUrl` let the office fill the same form in for someone (Team page). */
export function ProfileForm({ email, initial, onSave = saveTraderProfileAction, uploadUrl = "/api/trade/upload", office = false, onDone }: { email: string; initial: P; onSave?: Save; uploadUrl?: string; office?: boolean; onDone?: () => void }) {
  const router = useRouter();
  const [p, setP] = useState<P>({ cisStatus: "UNKNOWN", cards: [], uploads: [], ...initial });
  const [busy, setBusy] = useState(false);
  const [upKind, setUpKind] = useState<string>("INSURANCE");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = <K extends keyof TraderProfile>(k: K, v: TraderProfile[K]) => setP(x => ({ ...x, [k]: v }));
  const text = (k: keyof TraderProfile, label: string, o: { req?: boolean; type?: string; max?: number; hint?: string; mode?: "numeric" | "tel" } = {}) => (
    <label className="block text-sm font-medium text-neutral-800">{label}{o.req && <span className="text-red-600"> *</span>}
      <input className={input} type={o.type ?? "text"} inputMode={o.mode} maxLength={o.max ?? 120} required={o.req} value={(p[k] as string | undefined) ?? ""} onChange={e => set(k, e.target.value as never)} />
      {o.hint && <span className="text-xs font-normal text-neutral-500">{o.hint}</span>}
    </label>);
  const trades = p.trades ?? [];
  const upload = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true); setMsg(null);
    const fd = new FormData(); fd.append("file", f);
    const r = await fetch(uploadUrl, { method: "POST", body: fd }).then(x => x.json()).catch(() => ({ ok: false, message: "No signal – try again." }));
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: r.message });
    set("uploads", [...(p.uploads ?? []), { kind: upKind as TraderProfile["uploads"][number]["kind"], url: r.url, fileName: f.name.slice(0, 200), at: new Date().toISOString() }]);
    setMsg({ ok: true, text: "File added – press Save to keep it." });
  };
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    const r = await onSave(p);
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: office ? "Saved." : "Saved. Thanks!" } : { ok: false, text: r.message });
    if (r.ok) { router.refresh(); onDone?.(); }
  };

  return (
    <form onSubmit={save} className="mt-6 space-y-8">
      <Box title="About you">
        {text("name", "Full name", { req: true })}
        <label className="block text-sm font-medium text-neutral-800">{office ? "Email (change it with Edit on their card)" : "Email (your sign-in)"}<input className={`${input} bg-neutral-100`} value={email} readOnly /></label>
        {text("phone", "Mobile", { req: true, type: "tel", max: 30, mode: "tel" })}
        <div><p className="text-sm font-medium text-neutral-800">Your trades<span className="text-red-600"> *</span></p>
          <div className="mt-2 flex flex-wrap gap-2">{TRADER_TRADES.map(t => { const on = trades.includes(t); return (
            <button type="button" key={t} onClick={() => set("trades", on ? trades.filter(x => x !== t) : [...trades, t].slice(0, 8))} className={`rounded-full border px-3 py-1 text-sm ${on ? "border-[#071a33] bg-[#071a33] text-white" : "border-neutral-300"}`}>{t}</button>); })}</div></div>
        {text("company", "Company / trading name (optional)")}
        {text("address", "Address (optional)", { max: 300 })}
        <div className="grid gap-3 sm:grid-cols-2">{text("emergencyName", "Emergency contact (optional)")}{text("emergencyPhone", "Their phone", { type: "tel", max: 30, mode: "tel" })}</div>
      </Box>

      <Box title="Tax (optional)">
        <label className="block text-sm font-medium text-neutral-800">CIS
          <select className={input} value={p.cisStatus ?? "UNKNOWN"} onChange={e => set("cisStatus", e.target.value as TraderProfile["cisStatus"])}>
            <option value="UNKNOWN">Not sure / not set</option><option value="GROSS">Gross payment status</option><option value="NET20">Registered (20%)</option><option value="NET30">Not registered (30%)</option><option value="NONE">Not CIS (employee / not needed)</option>
          </select></label>
        <div className="grid gap-3 sm:grid-cols-3">{text("utr", "UTR", { max: 20, mode: "numeric", hint: "10 digits" })}{text("vatNumber", "VAT number", { max: 20 })}{text("companyNo", "Company number", { max: 20 })}</div>
      </Box>

      <Box title="Insurance & cards (optional)">
        <div className="grid gap-3 sm:grid-cols-2">{text("insurer", "Insurer")}{text("policyNo", "Policy number", { max: 60 })}{text("cover", "Public liability cover", { max: 40, hint: "e.g. £2m" })}{text("insuranceExpiry", "Expires", { type: "date", max: 10 })}</div>
        <div className="space-y-2">
          {(p.cards ?? []).map((c, i) => <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2 sm:grid-cols-[1fr_1fr_9rem_auto]">
            <select className={input} value={c.kind} onChange={e => set("cards", (p.cards ?? []).map((x, k) => k === i ? { ...x, kind: e.target.value } : x))}>{CARD_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <input className={input} placeholder="Card number" maxLength={60} value={c.number} onChange={e => set("cards", (p.cards ?? []).map((x, k) => k === i ? { ...x, number: e.target.value } : x))} />
            <input className={`${input} col-span-2 sm:col-span-1`} type="date" value={c.expiry} onChange={e => set("cards", (p.cards ?? []).map((x, k) => k === i ? { ...x, expiry: e.target.value } : x))} />
            <button type="button" aria-label="Remove card" onClick={() => set("cards", (p.cards ?? []).filter((_, k) => k !== i))} className="mt-1 text-neutral-500"><Trash2 className="h-4 w-4" /></button>
          </div>)}
          <button type="button" onClick={() => set("cards", [...(p.cards ?? []), { kind: "CSCS", number: "", expiry: "" }])} className="inline-flex items-center gap-1 text-sm font-semibold text-[#071a33]"><Plus className="h-4 w-4" />Add a card or ticket</button>
        </div>
        <div>
          <p className="text-sm font-medium text-neutral-800">Certificates & photos of cards</p>
          <ul className="mt-1 space-y-1 text-sm">{(p.uploads ?? []).map((u, i) => <li key={i} className="flex items-center gap-2"><a href={u.url} target="_blank" rel="noreferrer" className="text-blue-700 underline">{u.fileName || "File"}</a><span className="text-xs text-neutral-500">{UPLOAD_KINDS.find(([k]) => k === u.kind)?.[1]}</span>
            <button type="button" aria-label="Remove file" onClick={() => set("uploads", (p.uploads ?? []).filter((_, k) => k !== i))} className="text-neutral-500"><Trash2 className="h-4 w-4" /></button></li>)}</ul>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <select className="rounded-lg border border-neutral-300 px-2 py-1.5 text-sm" value={upKind} onChange={e => setUpKind(e.target.value)}>{UPLOAD_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <label className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-3 py-1.5 text-sm font-semibold ${busy ? "opacity-50" : ""}`}><FileUp className="h-4 w-4" />Upload PDF or photo
              <input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="hidden" disabled={busy} onChange={e => { upload(e.target.files?.[0]); e.target.value = ""; }} /></label>
          </div>
        </div>
      </Box>

      <Box title="Bank details (optional)" note={office ? "Only for paying them. Encrypted." : "Only so the office can pay you. Encrypted."}>
        <div className="grid gap-3 sm:grid-cols-2">{text("bankName", "Bank", { max: 80 })}{text("accountName", "Name on the account")}{text("sortCode", "Sort code", { max: 10, mode: "numeric", hint: "6 digits" })}{text("accountNumber", "Account number", { max: 12, mode: "numeric", hint: "8 digits" })}</div>
      </Box>

      {msg && <p role="status" className={`rounded-lg px-4 py-2 text-sm ${msg.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-800"}`}>{msg.text}</p>}
      <button disabled={busy} className="w-full rounded-xl bg-[#071a33] px-5 py-3 font-bold text-white disabled:opacity-50 sm:w-auto">{busy ? "Saving…" : office ? "Save details" : "Save my details"}</button>
    </form>
  );
}

function Box({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return <fieldset className="space-y-3 rounded-2xl border bg-white p-4"><legend className="px-1 text-base font-bold text-[#071a33]">{title}</legend>{note && <p className="-mt-1 text-xs text-neutral-500">{note}</p>}{children}</fieldset>;
}
