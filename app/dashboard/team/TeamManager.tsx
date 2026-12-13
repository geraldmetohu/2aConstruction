"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowUpDown, BadgeCheck, Copy, KeyRound, Link as LinkIcon, Mail, Pencil, Phone, Plus, ShieldAlert, Star, UserPlus, X } from "lucide-react";
import type { PayOwed } from "@/app/lib/takeoff/jobs";
import { checkInLinkAction, rateWorkerAction, saveWorkerAction } from "../jobs/actions";
import { ConfirmDelete } from "@/app/componets/dashboard/ConfirmDelete";
import { deleteWorkerAction } from "../delete-actions";
import { BRAND } from "@/app/lib/brand";
import { approveTraderAction, inviteTraderAction, joinLinkAction, saveTraderDetailsAction, traderDetailsAction } from "./actions";
import { ProfileForm } from "@/app/(storefront)/trade/profile/ProfileForm";
import { splitTrades } from "@/app/lib/takeoff/trader";
import { CARD_KINDS, type TraderProfile } from "@/app/lib/takeoff/trader";

type W = { id: string; name: string; kind: "EMPLOYEE" | "SUBCONTRACTOR"; trade: string; phone: string; email: string; payBasis: "DAY" | "JOB"; dayRate: number | null; notes: string; active: boolean; hasLink: boolean;
  rating: number | null; ratings: number; jobs: (PayOwed & { job: string; active: boolean })[]; owed: number; paid: number; days: number; activeJobs: number;
  app: { linked: boolean; invited: boolean; joined: boolean; profile: boolean; company: string; trades: string; insurance: string | null; insuranceWarning: "EXPIRED" | "SOON" | null } | null };
const gbp = (x: number) => `£${x.toLocaleString("en-GB", { maximumFractionDigits: 2 })}`;
const input = "mt-1 w-full rounded-lg border border-neutral-300 px-2.5 py-1.5 text-sm";
const blank = { name: "", kind: "EMPLOYEE" as W["kind"], trade: "", phone: "", email: "", payBasis: "DAY" as W["payBasis"], dayRate: "", notes: "", active: true };
const TRADES = ["General builder", "Labourer", "Groundworker", "Bricklayer", "Carpenter", "Roofer", "Plasterer", "Electrician", "Plumber", "Gas engineer", "Tiler", "Decorator", "Kitchen fitter", "Scaffolder", "Steel fabricator", "Other"];

export function TeamManager({ workers, email, joinOn = false, accounts = true }: { workers: W[]; email: boolean; joinOn?: boolean; accounts?: boolean }) {
  const router = useRouter();
  const [sort, setSort] = useState<"rating" | "price" | "name" | "owed">("rating");
  const [kind, setKind] = useState<"ALL" | W["kind"]>("ALL");
  const [trade, setTrade] = useState("");
  const [form, setForm] = useState<(typeof blank & { id?: string }) | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [link, setLink] = useState<{ id: string; url: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [join, setJoin] = useState<string | null>(null);
  const [details, setDetails] = useState<{ w: W; profile: TraderProfile | null; email: string } | null>(null);
  const waiting = workers.filter(w => w.app?.joined && !w.active);
  const joinLink = async (op: "NEW" | "STOP") => { setBusy(true); const r = await joinLinkAction(op); setBusy(false);
    if (r.ok) { setJoin(op === "NEW" ? r.url : null); setMsg({ ok: true, text: op === "NEW" ? "New join link made – the old one no longer works." : "Join link switched off." }); router.refresh(); } else setMsg({ ok: false, text: r.message }); };
  const list = useMemo(() => workers.filter(w => (kind === "ALL" || w.kind === kind) && (!trade || w.trade === trade)).sort((a, b) =>
    sort === "rating" ? (b.rating ?? 0) - (a.rating ?? 0) : sort === "price" ? (a.dayRate ?? 1e9) - (b.dayRate ?? 1e9) : sort === "owed" ? b.owed - a.owed : a.name.localeCompare(b.name)), [workers, sort, kind, trade]);
  const trades = [...new Set(workers.map(w => w.trade).filter(Boolean))].sort();
  const save = async () => {
    if (!form) return; setBusy(true);
    const r = await saveWorkerAction({ ...form, dayRate: Number(form.dayRate) > 0 ? Number(form.dayRate) : null });
    setBusy(false); setMsg(r.ok ? { ok: true, text: "Saved." } : { ok: false, text: r.message }); if (r.ok) { setForm(null); router.refresh(); }
  };
  return (
    <div className="space-y-5 p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-black">Workers & subcontractors</h1><p className="text-sm text-neutral-600">Tap to call, WhatsApp or email. Sort by rating or price to choose who to use next. Each person gets a personal check-in link for site.</p></div>
        <button onClick={() => setForm({ ...blank })} className="inline-flex items-center gap-2 rounded-full bg-neutral-950 px-4 py-2 text-sm font-bold text-white"><Plus className="h-4 w-4" />Add person</button>
      </div>
      {msg && <p className={`rounded-lg px-4 py-2 text-sm ${msg.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-800"}`}>{msg.text}</p>}
      {accounts ? (
        <section className="rounded-xl border bg-white p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><p className="flex items-center gap-2 font-bold"><UserPlus className="h-4 w-4" />Trader sign-in</p>
              <p className="text-neutral-600">Invite someone below (Invite to app), or send the join link: they sign up, add their details, and you approve them. Signed-in traders see only their own jobs – what to do and when, drawings, materials, check-in, snags and photos. No prices or money.</p></div>
            <div className="flex flex-wrap gap-2">
              <button disabled={busy} onClick={() => joinLink("NEW")} className="inline-flex items-center gap-1 rounded-full border px-3 py-1.5 font-semibold"><LinkIcon className="h-4 w-4" />{joinOn ? "New join link" : "Make a join link"}</button>
              {joinOn && <button disabled={busy} onClick={() => joinLink("STOP")} className="rounded-full border px-3 py-1.5">Switch the join link off</button>}
            </div>
          </div>
          {join && <div className="mt-2 flex items-center gap-2 rounded-lg bg-amber-50 p-2 text-xs"><code className="min-w-0 flex-1 truncate">{join}</code><button onClick={() => navigator.clipboard.writeText(join)} className="inline-flex items-center gap-1 font-semibold"><Copy className="h-3.5 w-3.5" />Copy</button>
            <a className="font-semibold text-emerald-700" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`Join the ${BRAND} team app – sign up and add your details: ${join}`)}`}>WhatsApp</a></div>}
          {joinOn && !join && <p className="mt-1 text-xs text-neutral-500">A join link is on. For safety it is only shown once – make a new one to copy it again.</p>}
          {waiting.length > 0 && <div className="mt-3 rounded-lg bg-amber-50 p-3"><p className="font-semibold text-amber-900">{waiting.length} waiting for you to approve</p>
            <ul className="mt-1 space-y-1">{waiting.map(w => <li key={w.id} className="flex flex-wrap items-center gap-2">{w.name} · {w.app?.trades || w.trade}{w.app?.company ? ` · ${w.app.company}` : ""}
              <button disabled={busy} onClick={async () => { setBusy(true); const r = await approveTraderAction(w.id, true); setBusy(false); setMsg(r.ok ? { ok: true, text: `${w.name} approved – they can now see the jobs you book them on.` } : { ok: false, text: r.message }); router.refresh(); }} className="rounded-full bg-emerald-600 px-3 py-1 text-xs font-bold text-white">Approve</button></li>)}</ul></div>}
        </section>
      ) : <p className="rounded-lg bg-amber-50 px-4 py-2 text-sm text-amber-900">Trader sign-in needs the database update 20261213200000_trader_accounts (npx prisma migrate deploy).</p>}
      {form && (
        <section id="worker-form" className="scroll-mt-20 rounded-xl border-2 border-amber-400 bg-white p-4">
          <div className="flex items-center justify-between"><h2 className="font-bold">{form.id ? `Edit ${form.name}` : "New person"}</h2><button onClick={() => setForm(null)}><X className="h-4 w-4" /></button></div>
          <div className="mt-2 grid gap-3 sm:grid-cols-3">
            <label className="text-xs font-semibold">Name<input className={input} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
            <label className="text-xs font-semibold">Type<select className={input} value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value as W["kind"], payBasis: e.target.value === "SUBCONTRACTOR" ? "JOB" : "DAY" })}><option value="EMPLOYEE">Worker (our team)</option><option value="SUBCONTRACTOR">Subcontractor</option></select></label>
            <label className="text-xs font-semibold">Trade<input list="trades" className={input} value={form.trade} onChange={e => setForm({ ...form, trade: e.target.value })} /><datalist id="trades">{TRADES.map(t => <option key={t} value={t} />)}</datalist></label>
            <label className="text-xs font-semibold">Phone<input className={input} inputMode="tel" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></label>
            <label className="text-xs font-semibold">Email<input className={input} inputMode="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} /></label>
            <label className="text-xs font-semibold">Usually paid<select className={input} value={form.payBasis} onChange={e => setForm({ ...form, payBasis: e.target.value as W["payBasis"] })}><option value="DAY">By the day</option><option value="JOB">Price per job</option></select></label>
            <label className="text-xs font-semibold">Day rate £<input className={input} inputMode="decimal" value={form.dayRate} onChange={e => setForm({ ...form, dayRate: e.target.value })} /></label>
            <label className="text-xs font-semibold sm:col-span-2">Notes (CSCS, insurance, availability…)<input className={input} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value })} /></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.active} onChange={e => setForm({ ...form, active: e.target.checked })} />Active</label>
          </div>
          <button disabled={busy} onClick={save} className="mt-3 rounded-full bg-neutral-950 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">Save</button>
        </section>
      )}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <ArrowUpDown className="h-4 w-4 text-neutral-500" />
        {([["rating", "Best rated"], ["price", "Cheapest day rate"], ["owed", "Most owed"], ["name", "Name"]] as const).map(([k, l]) => <button key={k} onClick={() => setSort(k)} className={`rounded-full border px-3 py-1 ${sort === k ? "bg-neutral-950 text-white" : "bg-white"}`}>{l}</button>)}
        <select className="rounded-full border px-3 py-1" value={kind} onChange={e => setKind(e.target.value as typeof kind)}><option value="ALL">Everyone</option><option value="EMPLOYEE">Workers</option><option value="SUBCONTRACTOR">Subcontractors</option></select>
        <select className="rounded-full border px-3 py-1" value={trade} onChange={e => setTrade(e.target.value)}><option value="">All trades</option>{trades.map(t => <option key={t}>{t}</option>)}</select>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{list.map(w => <Card key={w.id} w={w} email={email} link={link?.id === w.id ? link.url : undefined} busy={busy}
        edit={() => { setTimeout(() => document.getElementById("worker-form")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); setForm({ id: w.id, name: w.name, kind: w.kind, trade: w.trade, phone: w.phone, email: w.email, payBasis: w.payBasis, dayRate: w.dayRate ? String(w.dayRate) : "", notes: w.notes, active: w.active }); }}
        makeLink={async (send) => { setBusy(true); const r = await checkInLinkAction(w.id, send); setBusy(false); if (r.ok) { setLink({ id: w.id, url: r.url }); setMsg({ ok: true, text: r.emailed ? `Link emailed to ${w.email}.` : r.emailNote ? `New link made. ${r.emailNote}` : "New link made – copy and send it (the old link no longer works)." }); router.refresh(); } else setMsg({ ok: false, text: r.message }); }}
        rate={async (score) => { const r = await rateWorkerAction(w.id, score, "", null); if (r.ok) router.refresh(); }}
        invite={accounts ? async (send) => { setBusy(true); const r = await inviteTraderAction(w.id, send); setBusy(false);
          if (r.ok) { setLink({ id: w.id, url: r.url }); setMsg({ ok: true, text: r.emailed ? `Invitation emailed to ${w.email} – the link below works for 7 days.` : r.note ? `Account ready, but the email wasn't sent (${r.note}). Send them the link below.` : "Account ready – send them the link below to choose their password." }); router.refresh(); }
          else setMsg({ ok: false, text: r.message }); } : undefined}
        showDetails={accounts ? async () => { setBusy(true); const r = await traderDetailsAction(w.id); setBusy(false); if (r.ok) setDetails({ w, profile: r.profile, email: r.email }); else setMsg({ ok: false, text: r.message }); } : undefined} />)}</div>
      {details && <Details d={details} close={() => setDetails(null)} />}
      {!list.length && <p className="text-sm text-neutral-500">Nobody here yet.</p>}
    </div>
  );
}

function Card({ w, email, link, busy, edit, makeLink, rate, invite, showDetails }: { w: W; email: boolean; link?: string; busy: boolean; edit: () => void; makeLink: (send: boolean) => void; rate: (s: number) => void;
  invite?: (send: boolean) => void; showDetails?: () => void }) {
  const tel = w.phone.replace(/\s/g, ""), wa = w.phone.replace(/\D/g, "").replace(/^0/, "44");
  return (
    <article className={`rounded-xl border bg-white p-4 ${w.active ? "" : "opacity-50"}`}>
      <div className="flex items-start justify-between gap-2">
        <div><p className="text-lg font-bold">{w.name}</p><p className="text-sm text-neutral-600">{w.app?.trades || w.trade || "—"} · {w.kind === "SUBCONTRACTOR" ? "Subcontractor" : "Worker"}{w.app?.company ? ` · ${w.app.company}` : ""}</p>
          {w.app && <p className="mt-1 flex flex-wrap gap-1 text-[11px]">
            {w.app.linked ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-800"><BadgeCheck className="h-3 w-3" />{w.app.joined && !w.active ? "Waiting for approval" : "Has app sign-in"}</span>
              : <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-neutral-600">No app sign-in yet</span>}
            {w.app.linked && !w.app.profile && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-800">Details not filled in</span>}
            {w.app.insuranceWarning && <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 font-semibold text-red-800"><ShieldAlert className="h-3 w-3" />Insurance {w.app.insuranceWarning === "EXPIRED" ? "expired" : "runs out soon"} ({w.app.insurance})</span>}
          </p>}</div>
        <div className="text-right"><p className="text-xl font-black">{w.rating ?? "–"}<span className="text-sm font-normal text-neutral-500">/10</span></p><p className="text-[11px] text-neutral-500">{w.ratings} rating{w.ratings === 1 ? "" : "s"}</p></div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 text-sm">
        {w.phone && <a href={`tel:${tel}`} className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-3 py-1.5 font-semibold text-white"><Phone className="h-4 w-4" />Call</a>}
        {w.phone && <a href={`https://wa.me/${wa}`} target="_blank" rel="noreferrer" className="rounded-full border px-3 py-1.5 font-semibold">WhatsApp</a>}
        {w.email && <a href={`mailto:${w.email}`} className="inline-flex items-center gap-1 rounded-full border px-3 py-1.5 font-semibold"><Mail className="h-4 w-4" />Email</a>}
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
        <div><dt className="text-neutral-500">Rate</dt><dd className="font-semibold">{w.payBasis === "DAY" ? (w.dayRate ? `${gbp(w.dayRate)}/day` : "—") : "per job"}</dd></div>
        <div><dt className="text-neutral-500">Days / paid</dt><dd className="font-semibold">{w.days} · {gbp(w.paid)}</dd></div>
        <div><dt className="text-neutral-500">Owed</dt><dd className={`font-semibold ${w.owed > 0 ? "text-amber-700" : ""}`}>{gbp(w.owed)}</dd></div>
      </dl>
      {w.jobs.length > 0 && <ul className="mt-2 space-y-0.5 text-xs text-neutral-600">{w.jobs.map((j, i) => <li key={i}>{j.active ? "●" : "○"} {j.job}: {j.days} days, owed {gbp(j.balance)}</li>)}</ul>}
      {w.notes && <p className="mt-2 text-xs text-neutral-500">{w.notes}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3 text-xs">
        <button onClick={edit} className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1"><Pencil className="h-3.5 w-3.5" />Edit</button>
        <ConfirmDelete small word="DELETE" title={`Delete ${w.name}?`} run={t => deleteWorkerAction(w.id, "DELETE", t)}
          what={[`${w.name} and their check-in link`, "Their job assignments, check-ins and ratings", "Expenses, job costs and finance entries recorded against them"]} />
        {invite && <button disabled={busy || !w.email} title={w.email ? "" : "Add their email first"} onClick={() => invite(email)} className="inline-flex items-center gap-1 rounded-full border border-emerald-600 px-2.5 py-1 font-semibold text-emerald-800"><KeyRound className="h-3.5 w-3.5" />{w.app?.linked ? "Re-send app invite" : "Invite to app"}</button>}
        {showDetails && w.app && <button disabled={busy} onClick={showDetails} className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1">Details</button>}
        <button disabled={busy} onClick={() => makeLink(false)} className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1"><LinkIcon className="h-3.5 w-3.5" />{w.hasLink ? "New check-in link" : "Check-in link"}</button>
        {email && w.email && <button disabled={busy} onClick={() => makeLink(true)} className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1"><Mail className="h-3.5 w-3.5" />Email link</button>}
        <span className="ml-auto flex items-center gap-1"><Star className="h-3.5 w-3.5 text-amber-500" /><select className="rounded border px-1 py-0.5" value="" onChange={e => rate(Number(e.target.value))}><option value="">Rate</option>{Array.from({ length: 10 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></span>
      </div>
      {link && <div className="mt-2 flex items-center gap-2 rounded-lg bg-amber-50 p-2 text-xs"><code className="min-w-0 flex-1 truncate">{link}</code><button onClick={() => navigator.clipboard.writeText(link)} className="inline-flex items-center gap-1 font-semibold"><Copy className="h-3.5 w-3.5" />Copy</button>
        {w.phone && <a className="font-semibold text-emerald-700" target="_blank" rel="noreferrer" href={`https://wa.me/${wa}?text=${encodeURIComponent(`Your ${BRAND} check-in link: ${link}`)}`}>Send by WhatsApp</a>}</div>}
    </article>
  );
}

/** A trader's details for the office – bank, tax and insurance shown only here. */
function Details({ d, close }: { d: { w: W; profile: TraderProfile | null; email: string }; close: () => void }) {
  const [editing, setEditing] = useState(false);
  const p = d.profile, row = (k: string, v?: string | null) => v ? <div className="grid grid-cols-[9rem_1fr] gap-2"><dt className="text-neutral-500">{k}</dt><dd className="font-medium">{v}</dd></div> : null;
  const card = (k: string) => CARD_KINDS.find(([x]) => x === k)?.[1] ?? k;
  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={close}>
      <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 text-sm" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between"><h2 className="text-lg font-bold">{d.w.name}</h2><button onClick={close} aria-label="Close"><X className="h-5 w-5" /></button></div>
        {editing ? <ProfileForm office email={d.email} uploadUrl="/api/team/upload" onSave={raw => saveTraderDetailsAction(d.w.id, raw)} onDone={close}
            initial={p ?? { name: d.w.name, phone: d.w.phone ?? "", trades: splitTrades(d.w.app?.trades || d.w.trade || ""), company: d.w.app?.company ?? "" }} />
        : !p ? <p className="mt-3 text-neutral-600">No details yet – they can add them after signing in, or you can fill them in now.</p> : <dl className="mt-3 space-y-1">
          {row("Email", d.email)}{row("Phone", p.phone)}{row("Trades", p.trades.join(", "))}{row("Company", p.company)}{row("Company no.", p.companyNo)}{row("Address", p.address)}
          {row("Emergency contact", [p.emergencyName, p.emergencyPhone].filter(Boolean).join(" · "))}
          {row("CIS", p.cisStatus === "UNKNOWN" ? "" : p.cisStatus)}{row("UTR", p.utr)}{row("VAT number", p.vatNumber)}
          {row("Insurance", [p.insurer, p.policyNo, p.cover, p.insuranceExpiry && `expires ${p.insuranceExpiry}`].filter(Boolean).join(" · "))}
          {p.cards.map((c, i) => <div key={i}>{row(card(c.kind), [c.number, c.expiry && `expires ${c.expiry}`].filter(Boolean).join(" · "))}</div>)}
          {row("Bank", [p.bankName, p.accountName, p.sortCode && `${p.sortCode.slice(0, 2)}-${p.sortCode.slice(2, 4)}-${p.sortCode.slice(4)}`, p.accountNumber].filter(Boolean).join(" · "))}
          {p.uploads.length > 0 && <div className="pt-2"><p className="text-neutral-500">Files</p><ul>{p.uploads.map((u, i) => <li key={i}><a className="text-blue-700 underline" href={u.url} target="_blank" rel="noreferrer">{u.fileName || u.kind}</a></li>)}</ul></div>}
        </dl>}
        {!editing && <button onClick={() => setEditing(true)} className="mt-4 inline-flex items-center gap-1 rounded-full border px-3 py-1.5 font-semibold"><Pencil className="h-4 w-4" />{p ? "Edit details" : "Fill in their details"}</button>}
        <p className="mt-3 text-xs text-neutral-500">Kept encrypted; shown here only to you{d.w.app?.linked ? " and them" : ""}.</p>
      </div>
    </div>
  );
}
