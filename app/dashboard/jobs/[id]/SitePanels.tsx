"use client";
// Office side of the site app, inside a job: requests from site, purchase orders to suppliers, inductions signed.
import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { CheckCircle2, FileSignature, Mail, Package, Phone, Plus, Printer, Truck, X } from "lucide-react";
import type { PlanMaterial } from "@/app/lib/takeoff/work-plan";
import type { PoLine } from "@/app/lib/takeoff/site-store";
import { createPoAction, sendPoAction, setPoStatusAction, setRequestStatusAction } from "../site-actions";

export interface SiteView {
  on: boolean;
  suppliers: { name: string; email: string }[];
  inductions: { workerId: string; name: string; signedName: string; signedAt: string; current: boolean }[];
  requests: { id: string; item: string; quantity: number; unit: string; neededBy: string | null; note: string; status: "OPEN" | "ORDERED" | "DELIVERED" | "CANCELLED"; poId: string | null; requestedBy: string; createdAt: string }[];
  pos: { id: string; number: string; supplier: string; supplierEmail: string; deliverTo: string; neededBy: string | null; note: string; lines: PoLine[]; status: "DRAFT" | "SENT" | "DELIVERED" | "CANCELLED"; sentAt: string | null; deliveredAt: string | null; createdAt: string }[];
}
type Act = (fn: () => Promise<{ ok: boolean; message?: string }>, done?: string) => Promise<boolean>;

const input = "w-full rounded-lg border border-neutral-300 px-2.5 py-1.5 text-sm";
const btn = "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold disabled:opacity-40";
const ukDay = (iso?: string | null) => iso ? new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: iso.length === 10 ? "UTC" : "Europe/London" }) : "";
const tone: Record<string, string> = { OPEN: "bg-amber-100 text-amber-900", DRAFT: "bg-neutral-100 text-neutral-700", ORDERED: "bg-sky-100 text-sky-800", SENT: "bg-sky-100 text-sky-800", DELIVERED: "bg-emerald-100 text-emerald-800", CANCELLED: "bg-neutral-100 text-neutral-500 line-through" };
const Need = () => <p className="text-sm text-amber-800">Needs the database update <code>20261207120000_site_app</code> (npx prisma migrate deploy).</p>;

function Card({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  return <section className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm"><div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold">{title}</h2>{right}</div>{children}</section>;
}

export function SiteRequests({ quoteId, site, act, busy, addToPo }: { quoteId: string; site: SiteView; act: Act; busy: boolean; addToPo: (ids: string[]) => void }) {
  const open = site.requests.filter(r => r.status === "OPEN" || r.status === "ORDERED");
  const [picked, setPicked] = useState<string[]>([]);
  return (
    <Card title={`Requests from site${open.length ? ` (${open.length})` : ""}`} right={picked.length > 0 && <button onClick={() => { addToPo(picked); setPicked([]); }} className={`${btn} bg-neutral-950 text-white`}><Plus className="h-3.5 w-3.5" />Add {picked.length} to a purchase order</button>}>
      {!site.on ? <Need /> : !site.requests.length ? <p className="text-sm text-neutral-500">Nothing asked for yet. The team asks from the “Need” tab on their phone link.</p> :
        <ul className="divide-y text-sm">{site.requests.slice(0, 40).map(r => (
          <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
            {r.status === "OPEN" && !r.poId && <input type="checkbox" className="h-4 w-4 accent-amber-600" checked={picked.includes(r.id)} onChange={() => setPicked(p => p.includes(r.id) ? p.filter(x => x !== r.id) : [...p, r.id])} aria-label={`Pick ${r.item}`} />}
            <span className="min-w-0 flex-1"><b>{r.quantity} {r.unit} {r.item}</b><span className="block text-xs text-neutral-500">{r.requestedBy} · {ukDay(r.createdAt)}{r.neededBy ? ` · needed by ${ukDay(r.neededBy)}` : ""}{r.note ? ` · ${r.note}` : ""}{r.poId ? ` · on ${site.pos.find(p => p.id === r.poId)?.number ?? "an order"}` : ""}</span></span>
            <span className={`rounded px-1.5 text-xs font-semibold ${tone[r.status]}`}>{r.status === "OPEN" ? "asked" : r.status.toLowerCase()}</span>
            {r.status === "OPEN" && <button disabled={busy} onClick={() => act(() => setRequestStatusAction(quoteId, r.id, "ORDERED"), "Marked ordered.")} className={`${btn} border`}><Package className="h-3.5 w-3.5" />Ordered</button>}
            {(r.status === "OPEN" || r.status === "ORDERED") && <button disabled={busy} onClick={() => act(() => setRequestStatusAction(quoteId, r.id, "DELIVERED"), "Marked delivered.")} className={`${btn} border`}><Truck className="h-3.5 w-3.5" />Delivered</button>}
            {r.status === "OPEN" && <button disabled={busy} onClick={() => act(() => setRequestStatusAction(quoteId, r.id, "CANCELLED"), "Cancelled (kept in the list).")} className={`${btn} text-neutral-500`}><X className="h-3.5 w-3.5" />Not needed</button>}
          </li>))}</ul>}
    </Card>
  );
}

type Draft = { supplier: string; supplierEmail: string; deliverTo: string; neededBy: string; note: string; lines: (PoLine & { key: string })[] };

export function PurchaseOrders({ quoteId, siteAddress, site, orderList, act, busy, draftFrom }: { quoteId: string; siteAddress: string; site: SiteView; orderList: PlanMaterial[]; act: Act; busy: boolean; draftFrom: string[] }) {
  const blank = (): Draft => ({ supplier: "", supplierEmail: "", deliverTo: siteAddress, neededBy: "", note: "", lines: [] });
  const [d, setD] = useState<Draft | null>(null);
  const [free, setFree] = useState({ description: "", quantity: "", unit: "" });
  const [shown, setShown] = useState<string | null>(null);
  // Requests picked in "Requests from site" start a new order with them on it.
  const [seen, setSeen] = useState("");
  const key = draftFrom.join(",");
  if (key && key !== seen) {
    setSeen(key);
    const reqs = site.requests.filter(r => draftFrom.includes(r.id));
    const base = d ?? blank();
    setD({ ...base, neededBy: base.neededBy || reqs.map(r => r.neededBy).filter(Boolean).sort()[0] || "", lines: [...base.lines, ...reqs.filter(r => !base.lines.some(l => l.requestId === r.id)).map(r => ({ key: `req:${r.id}`, description: r.item, quantity: r.quantity, unit: r.unit, requestId: r.id }))] });
  }
  const needed = useMemo(() => orderList.filter(m => m.status === "NEEDED"), [orderList]);
  const onOrder = new Set((d?.lines ?? []).map(l => l.itemKey).filter(Boolean));
  const toggle = (m: PlanMaterial) => {
    const cur = d ?? blank();
    setD(onOrder.has(m.key) ? { ...cur, lines: cur.lines.filter(l => l.itemKey !== m.key) }
      : { ...cur, neededBy: cur.neededBy || m.neededOn || "", lines: [...cur.lines, { key: m.key, description: m.description, quantity: m.quantity, unit: m.unit, itemKey: m.key, stage: m.stage }] });
  };
  const pickSupplier = (name: string) => { const s = site.suppliers.find(x => x.name === name); setD(cur => cur && ({ ...cur, supplier: name, supplierEmail: s?.email ?? cur.supplierEmail })); };
  const save = async () => {
    if (!d) return;
    const ok = await act(() => createPoAction(quoteId, { supplier: d.supplier, supplierEmail: d.supplierEmail, deliverTo: d.deliverTo, neededBy: d.neededBy || null, note: d.note,
      lines: d.lines.map(({ key: _k, ...l }) => l) }), "Purchase order saved as a draft – check it, then send it to the supplier.");
    if (ok) setD(null);
  };
  return (
    <Card title="Purchase orders" right={site.on && !d && <button onClick={() => setD(blank())} className={`${btn} bg-neutral-950 text-white`}><Plus className="h-3.5 w-3.5" />New purchase order</button>}>
      {!site.on ? <Need /> : <>
        {d && <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50/50 p-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs font-semibold">Supplier<input list="po-suppliers" className={input} value={d.supplier} onChange={e => pickSupplier(e.target.value)} placeholder="e.g. Selco Enfield" /></label>
            <datalist id="po-suppliers">{site.suppliers.map(s => <option key={s.email} value={s.name}>{s.email}</option>)}</datalist>
            <label className="text-xs font-semibold">Supplier email<input type="email" className={input} value={d.supplierEmail} onChange={e => setD({ ...d, supplierEmail: e.target.value })} placeholder="orders@…" /></label>
            <label className="text-xs font-semibold">Deliver to<input className={input} value={d.deliverTo} onChange={e => setD({ ...d, deliverTo: e.target.value })} /></label>
            <label className="text-xs font-semibold">Needed on site by<input type="date" className={input} value={d.neededBy} onChange={e => setD({ ...d, neededBy: e.target.value })} /></label>
            <label className="text-xs font-semibold sm:col-span-2">Note to the supplier<input className={input} value={d.note} onChange={e => setD({ ...d, note: e.target.value })} placeholder="e.g. Crane offload, narrow access – call 30 min before" /></label>
          </div>
          <p className="mt-3 text-xs font-semibold">On this order ({d.lines.length})</p>
          <ul className="mt-1 divide-y rounded-lg border bg-white text-sm">{d.lines.map((l, i) => <li key={l.key} className="flex items-center gap-2 px-2 py-1.5">
            <span className="min-w-0 flex-1 truncate">{l.description}</span>
            <input className="w-20 rounded border px-1.5 py-0.5 text-right text-sm" inputMode="decimal" value={l.quantity} onChange={e => setD({ ...d, lines: d.lines.map((x, k) => k === i ? { ...x, quantity: Number(e.target.value) || 0 } : x) })} aria-label="Quantity" />
            <span className="w-14 text-xs text-neutral-500">{l.unit}</span>
            <button onClick={() => setD({ ...d, lines: d.lines.filter((_, k) => k !== i) })} className="text-neutral-400 hover:text-red-600" aria-label="Take off the order"><X className="h-4 w-4" /></button></li>)}
            {!d.lines.length && <li className="px-2 py-2 text-xs text-neutral-500">Tick materials below, pick requests from site, or add an item.</li>}</ul>
          <div className="mt-2 grid grid-cols-6 gap-2">
            <input className={`${input} col-span-3`} placeholder="Add an item" value={free.description} onChange={e => setFree({ ...free, description: e.target.value })} />
            <input className={input} inputMode="decimal" placeholder="Qty" value={free.quantity} onChange={e => setFree({ ...free, quantity: e.target.value })} />
            <input className={input} placeholder="Unit" value={free.unit} onChange={e => setFree({ ...free, unit: e.target.value })} />
            <button disabled={free.description.trim().length < 2 || !(Number(free.quantity) > 0)} onClick={() => { setD({ ...d, lines: [...d.lines, { key: `free:${Date.now()}`, description: free.description.trim(), quantity: Number(free.quantity), unit: free.unit.trim() }] }); setFree({ description: "", quantity: "", unit: "" }); }} className={`${btn} justify-center border`}>Add</button>
          </div>
          <details className="mt-3" open={!d.lines.length}>
            <summary className="cursor-pointer text-xs font-semibold">Materials still to order, earliest order-by first ({needed.length})</summary>
            <ul className="mt-1 max-h-72 overflow-y-auto text-sm">{needed.map(m => <li key={m.key}><label className="flex items-center gap-2 py-1">
              <input type="checkbox" className="h-4 w-4 accent-amber-600" checked={onOrder.has(m.key)} onChange={() => toggle(m)} />
              <span className="min-w-0 flex-1">{m.description} <span className="text-neutral-500">– {m.quantity} {m.unit} · {m.stageLabel}</span></span>
              {m.orderBy && <span className={`shrink-0 text-xs ${m.daysLeft !== undefined && m.daysLeft < 0 ? "font-bold text-red-700" : "text-neutral-500"}`}>order by {ukDay(m.orderBy)}</span>}</label></li>)}</ul>
          </details>
          <div className="mt-3 flex flex-wrap gap-2">
            <button disabled={busy || d.supplier.trim().length < 2 || !d.lines.length} onClick={save} className={`${btn} bg-neutral-950 text-white`}>Save purchase order</button>
            <button onClick={() => setD(null)} className={`${btn} border`}>Cancel</button>
          </div>
        </div>}
        {!site.pos.length && !d && <p className="text-sm text-neutral-500">No purchase orders yet. Make one from the materials list or from requests from site, then email it to the supplier – the items move to “ordered”, and to “delivered” when you mark it delivered.</p>}
        <ul className="space-y-2">{site.pos.map(o => <li key={o.id} className="rounded-lg border p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => setShown(shown === o.id ? null : o.id)} className="font-bold underline-offset-2 hover:underline">{o.number}</button>
            <span>{o.supplier}</span>
            <span className={`rounded px-1.5 text-xs font-semibold ${tone[o.status]}`}>{o.status.toLowerCase()}</span>
            <span className="text-xs text-neutral-500">{o.lines.length} item{o.lines.length === 1 ? "" : "s"}{o.neededBy ? ` · needed ${ukDay(o.neededBy)}` : ""}{o.sentAt ? ` · sent ${ukDay(o.sentAt)}` : ""}{o.deliveredAt ? ` · delivered ${ukDay(o.deliveredAt)}` : ""}</span>
            <span className="ml-auto flex flex-wrap gap-1.5">
              <Link href={`/dashboard/purchase-orders/${o.id}`} target="_blank" className={`${btn} border`}><Printer className="h-3.5 w-3.5" />Print</Link>
              {o.status === "DRAFT" && <>
                <button disabled={busy || !o.supplierEmail} title={o.supplierEmail ? `Email to ${o.supplierEmail}` : "No supplier email"} onClick={() => act(() => sendPoAction(quoteId, o.id), `Sent to ${o.supplierEmail}. Items marked ordered.`)} className={`${btn} bg-neutral-950 text-white`}><Mail className="h-3.5 w-3.5" />Email to supplier</button>
                <button disabled={busy} onClick={() => act(() => setPoStatusAction(quoteId, o.id, "SENT"), "Marked as ordered.")} className={`${btn} border`}><Phone className="h-3.5 w-3.5" />Ordered by phone</button></>}
              {o.status === "SENT" && <button disabled={busy} onClick={() => act(() => setPoStatusAction(quoteId, o.id, "DELIVERED"), "Delivered – items marked delivered.")} className={`${btn} bg-emerald-700 text-white`}><Truck className="h-3.5 w-3.5" />Delivered</button>}
              {(o.status === "DRAFT" || o.status === "SENT") && <button disabled={busy} onClick={() => act(() => setPoStatusAction(quoteId, o.id, "CANCELLED"), "Cancelled (kept for the record).")} className={`${btn} text-neutral-500`}><X className="h-3.5 w-3.5" />Cancel</button>}
            </span>
          </div>
          {shown === o.id && <ul className="mt-2 grid gap-x-6 sm:grid-cols-2">{o.lines.map((l, i) => <li key={i} className="flex justify-between border-b py-0.5"><span>{l.description}</span><span className="pl-2 font-semibold">{l.quantity} {l.unit}</span></li>)}</ul>}
        </li>)}</ul>
      </>}
    </Card>
  );
}

export function InductionsCard({ site, team }: { site: SiteView; team: { id: string; name: string }[] }) {
  return (
    <Card title="Site induction & RAMS">
      {!site.on ? <Need /> : <>
        <p className="mb-2 text-xs text-neutral-500">Each person reads and signs this job&apos;s induction on their phone link before they can check in. If the RAMS change (new work, new risks), they sign again.</p>
        <ul className="divide-y text-sm">{team.map(t => {
          const mine = site.inductions.filter(x => x.workerId === t.id);
          const cur = mine.find(x => x.current), last = mine[mine.length - 1];
          return <li key={t.id} className="flex flex-wrap items-center gap-2 py-1.5"><span className="flex-1 font-semibold">{t.name}</span>
            {cur ? <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><CheckCircle2 className="h-4 w-4" />Signed “{cur.signedName}” {ukDay(cur.signedAt)}</span>
              : last ? <span className="inline-flex items-center gap-1 text-xs text-amber-700"><FileSignature className="h-4 w-4" />RAMS changed since {ukDay(last.signedAt)} – signs again at next check-in</span>
              : <span className="text-xs text-red-700">Not signed yet</span>}</li>;
        })}</ul>
        {!team.length && <p className="text-sm text-neutral-500">Assign the team first.</p>}
      </>}
    </Card>
  );
}
