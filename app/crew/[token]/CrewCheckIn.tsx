"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ChevronDown, Circle, ClipboardCheck, FileSignature, ListTodo, LogIn, LogOut, MapPin, MessageSquare, NotebookPen, Package, Phone, ShieldAlert } from "lucide-react";
import { crewCheckIn, crewDiary, crewMessage, crewRequest, crewSignInduction, crewSnag, crewSnagDone, crewTick } from "../actions";
import { PhotoQueue } from "./PhotoQueue";
import { InstallHint } from "./InstallHint";
import type { CrewSite } from "@/app/lib/takeoff/crew.server";
import { BRAND } from "@/app/lib/brand";

type Res = { ok: true } | { ok: false; message: string };
const field = "w-full rounded-lg bg-white/10 px-3 py-2 text-sm placeholder:text-neutral-500";
const ukDay = (iso?: string | null) => iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }) : "";

/** `embedded`: inside a signed-in trader's job page (no page header, install hint or link warning). */
export function CrewCheckIn({ token, name, sites, embedded = false }: { token: string; name: string; sites: CrewSite[]; embedded?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const act = async (key: string, fn: () => Promise<Res>, okText: string) => {
    setBusy(key); setMsg(null);
    const r = await fn().catch(() => ({ ok: false as const, message: "No signal – try again." }));
    setBusy(null);
    setMsg(r.ok ? { ok: true, text: okText } : { ok: false, text: r.message });
    if (r.ok) router.refresh();
    return r.ok;
  };
  return (
    <main className={embedded ? "rounded-2xl bg-neutral-950 p-4 text-white" : "mx-auto min-h-screen max-w-md bg-neutral-950 p-5 text-white"}>
      {!embedded && <>
      <p className="text-xs font-bold uppercase tracking-widest text-amber-400">{BRAND}</p>
      <h1 className="mt-1 text-2xl font-black">Hi {name.split(" ")[0]}</h1>
      <p className="text-sm text-neutral-400">{new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</p>
      </>}
      {msg && <p role="status" className={`sticky top-2 z-10 mt-4 rounded-xl px-4 py-3 text-sm ${msg.ok ? "bg-emerald-600" : "bg-red-600"}`}>{msg.text}</p>}
      <div className={embedded ? "space-y-5" : "mt-5 space-y-5"}>
        {sites.map(s => <Site key={s.quoteId} s={s} token={token} busy={busy} act={act} />)}
        {!sites.length && <p className="rounded-2xl bg-white/10 p-4 text-sm">You are not booked on a site right now. Call the office if this is wrong.</p>}
      </div>
      <PhotoQueue token={token} sites={sites.map(s => ({ quoteId: s.quoteId, name: s.name, stages: s.steps.map(x => ({ stage: x.stage, label: x.label })), current: s.steps[s.current]?.stage ?? "" }))} />
      {!embedded && <InstallHint />}
      <p className="mt-6 text-xs text-neutral-500">Your location is saved with each check-in to confirm you are on site.{embedded ? "" : " Keep this link private."}</p>
    </main>
  );
}

type Act = (key: string, fn: () => Promise<Res>, okText: string) => Promise<boolean>;
type Tab = "work" | "snags" | "materials" | "office" | "diary";

function Site({ s, token, busy, act }: { s: CrewSite; token: string; busy: string | null; act: Act }) {
  const [tab, setTab] = useState<Tab>("work");
  const [position, setPosition] = useState(false);
  const geo = () => new Promise<{ lat?: number; lng?: number; accuracy?: number }>(resolve => {
    if (!navigator.geolocation) return resolve({});
    setPosition(true);
    navigator.geolocation.getCurrentPosition(p => { setPosition(false); resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }); }, () => { setPosition(false); resolve({}); }, { timeout: 8000, maximumAge: 60000 });
  });
  const go = async (kind: "IN" | "OUT") => act(s.quoteId + kind, async () => crewCheckIn(token, s.quoteId, kind, await geo()), kind === "IN" ? `Checked in at ${s.name}. Have a safe day.` : `Checked out from ${s.name}. Thanks!`);
  const openSnags = s.snags.filter(x => x.status === "OPEN").length, openReq = s.requests.filter(r => r.status === "OPEN" || r.status === "ORDERED").length;
  // New from the office: messages since this person last wrote.
  const lastMine = [...s.messages].reverse().find(m => m.from === "WORKER")?.at ?? "";
  const fromOffice = s.messages.filter(m => m.from === "OFFICE" && m.at > lastMine).length;
  const tabs: [Tab, string, typeof ListTodo, number][] = [["work", "Work", ListTodo, 0], ["snags", "Snags", ClipboardCheck, openSnags], ["materials", "Need", Package, openReq], ["office", "Office", MessageSquare, fromOffice], ["diary", "Diary", NotebookPen, 0]];
  return (
    <section className="rounded-2xl bg-white/10 p-4">
      <p className="flex items-center gap-2 font-bold"><MapPin className="h-4 w-4 shrink-0 text-amber-400" />{s.name}</p>
      <p className="text-xs text-neutral-400">{s.reference}{s.times.length ? ` · today: ${s.times.join(", ")}` : ""}</p>
      {s.manager.name && <a href={s.manager.phone ? `tel:${s.manager.phone.replace(/\s/g, "")}` : undefined} className="mt-1 inline-flex items-center gap-1.5 text-xs text-amber-300"><Phone className="h-3.5 w-3.5" />Site manager: {s.manager.name}{s.manager.phone ? ` · ${s.manager.phone}` : ""}</a>}

      {!s.signed && <Induction s={s} token={token} busy={busy} act={act} />}

      <div className="mt-3 grid grid-cols-2 gap-3">
        <button disabled={!!busy || s.inside || !s.signed} onClick={() => go("IN")} className="flex flex-col items-center gap-1 rounded-xl bg-emerald-500 py-4 text-lg font-black text-neutral-950 disabled:opacity-30"><LogIn className="h-6 w-6" />{busy === s.quoteId + "IN" ? (position ? "Finding you…" : "…") : "Check in"}</button>
        <button disabled={!!busy || !s.inside} onClick={() => go("OUT")} className="flex flex-col items-center gap-1 rounded-xl bg-amber-400 py-4 text-lg font-black text-neutral-950 disabled:opacity-30"><LogOut className="h-6 w-6" />{busy === s.quoteId + "OUT" ? "…" : "Check out"}</button>
      </div>

      {s.signed && (s.steps.length > 0 || s.snags.length > 0 || s.rams.sections.length > 0) && <>
        <div className="mt-4 grid grid-cols-5 gap-1 rounded-xl bg-black/30 p-1 text-xs font-bold">
          {tabs.map(([k, l, Icon, n]) => <button key={k} onClick={() => setTab(k)} className={`relative flex flex-col items-center gap-0.5 rounded-lg py-2 ${tab === k ? "bg-white text-neutral-950" : "text-neutral-300"}`}><Icon className="h-4 w-4" />{l}{n > 0 && <span className="absolute right-1 top-1 rounded-full bg-amber-400 px-1.5 text-[10px] text-neutral-950">{n}</span>}</button>)}
        </div>
        {tab === "work" && <Work s={s} token={token} busy={busy} act={act} />}
        {tab === "snags" && <Snags s={s} token={token} busy={busy} act={act} />}
        {tab === "materials" && <Need s={s} token={token} busy={busy} act={act} />}
        {tab === "office" && <Office s={s} token={token} busy={busy} act={act} />}
        {tab === "diary" && <Diary s={s} token={token} busy={busy} act={act} />}
      </>}
    </section>
  );
}

function Induction({ s, token, busy, act }: { s: CrewSite; token: string; busy: string | null; act: Act }) {
  const [read, setRead] = useState(false);
  const [signed, setSigned] = useState("");
  return (
    <div className="mt-3 rounded-xl border border-amber-400/60 bg-amber-400/10 p-3">
      <p className="flex items-center gap-2 text-sm font-black text-amber-300"><ShieldAlert className="h-4 w-4" />Sign the site induction before you check in</p>
      <p className="mt-1 text-xs text-neutral-300">Read this site&apos;s risks and rules. It takes two minutes. If it changes, you&apos;ll be asked to sign again.</p>
      <div className="mt-3 max-h-80 space-y-3 overflow-y-auto rounded-lg bg-black/30 p-3 text-xs leading-relaxed">
        <p className="font-bold">{s.rams.title}</p>
        {s.rams.sections.map(sec => <div key={sec.heading}><p className="font-bold text-amber-200">{sec.heading}</p><ul className="ml-4 list-disc space-y-0.5 text-neutral-200">{sec.items.map((x, i) => <li key={i}>{x}</li>)}</ul></div>)}
      </div>
      <label className="mt-3 flex items-start gap-2 text-xs"><input type="checkbox" checked={read} onChange={e => setRead(e.target.checked)} className="mt-0.5 h-4 w-4 accent-amber-400" />I have read and understood it, and I agree to the declaration.</label>
      <input value={signed} onChange={e => setSigned(e.target.value)} placeholder="Type your full name to sign" autoComplete="name" className={`${field} mt-2`} />
      <button disabled={!!busy || !read || signed.trim().length < 3} onClick={() => act(s.quoteId + "sign", () => crewSignInduction(token, s.quoteId, signed), "Induction signed – you can check in now.")}
        className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 py-3 font-black text-neutral-950 disabled:opacity-40"><FileSignature className="h-5 w-5" />{busy === s.quoteId + "sign" ? "Signing…" : "Sign induction"}</button>
    </div>
  );
}

function Work({ s, token, busy, act }: { s: CrewSite; token: string; busy: string | null; act: Act }) {
  const [open, setOpen] = useState<number>(s.current);
  if (!s.steps.length) return <p className="mt-3 text-sm text-neutral-400">No work plan for this site yet – the office will add it.</p>;
  return (
    <div className="mt-3 space-y-2">
      <p className="text-xs text-neutral-400">Tick each job when it&apos;s finished – the office and the client see the stage move on.</p>
      {s.steps.map((st, i) => {
        const shown = open === i;
        return (
          <div key={st.stage} className={`rounded-xl ${i === s.current ? "bg-white/15" : "bg-white/5"}`}>
            <button onClick={() => setOpen(shown ? -1 : i)} className="flex w-full items-center gap-2 p-3 text-left">
              <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-black ${st.status === "DONE" ? "bg-emerald-500 text-neutral-950" : st.status === "IN_PROGRESS" ? "bg-amber-400 text-neutral-950" : "bg-white/20"}`}>{st.n}</span>
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-bold">{st.label}</span>
                <span className="block text-[11px] text-neutral-400">{st.start ? `${ukDay(st.start)} – ${ukDay(st.end)} · ` : ""}{st.done.length}/{st.tasks.length} done · {st.percent}%</span></span>
              <ChevronDown className={`h-4 w-4 shrink-0 transition ${shown ? "rotate-180" : ""}`} />
            </button>
            {shown && <div className="space-y-1 px-3 pb-3">
              <div className="h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full bg-emerald-400" style={{ width: `${st.percent}%` }} /></div>
              {st.before.map((b, k) => <p key={k} className="rounded-lg bg-amber-400/15 px-2 py-1.5 text-[11px] text-amber-200">⚠ {b}</p>)}
              {st.tasks.map(t => {
                const isDone = st.done.includes(t), key = `${s.quoteId}|${st.stage}|${t}`;
                return <button key={t} disabled={!!busy} onClick={() => act(key, () => crewTick(token, s.quoteId, st.stage, t, !isDone), isDone ? "Re-opened." : "Ticked off – nice one.")}
                  className="flex w-full items-start gap-2 rounded-lg px-1 py-2 text-left text-sm active:bg-white/10 disabled:opacity-60">
                  {isDone ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" /> : <Circle className="mt-0.5 h-5 w-5 shrink-0 text-neutral-500" />}
                  <span className={isDone ? "text-neutral-400 line-through" : ""}>{busy === key ? "…" : t}</span>
                </button>;
              })}
              {!st.tasks.length && <p className="text-xs text-neutral-400">Nothing to tick on this stage.</p>}
            </div>}
          </div>
        );
      })}
    </div>
  );
}

function Snags({ s, token, busy, act }: { s: CrewSite; token: string; busy: string | null; act: Act }) {
  const [title, setTitle] = useState(""), [where, setWhere] = useState("");
  return (
    <div className="mt-3 space-y-2">
      {s.snags.map(x => <button key={x.id} disabled={!!busy} onClick={() => act(x.id, () => crewSnagDone(token, s.quoteId, x.id, x.status === "OPEN"), x.status === "OPEN" ? "Snag marked done." : "Snag re-opened.")}
        className="flex w-full items-start gap-2 rounded-lg bg-white/5 p-2 text-left text-sm disabled:opacity-60">
        {x.status === "DONE" ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" /> : <Circle className="mt-0.5 h-5 w-5 shrink-0 text-neutral-500" />}
        <span className={x.status === "DONE" ? "text-neutral-400 line-through" : ""}>{x.title}{x.location && <span className="block text-[11px] text-neutral-400">{x.location}</span>}</span>
      </button>)}
      {!s.snags.length && <p className="text-sm text-neutral-400">No open snags. 👍</p>}
      <div className="rounded-xl bg-black/30 p-3">
        <p className="text-xs font-bold">Spotted something to fix?</p>
        <input value={title} onChange={e => setTitle(e.target.value)} maxLength={200} placeholder="e.g. Crack in ceiling by the window" className={`${field} mt-2`} />
        <input value={where} onChange={e => setWhere(e.target.value)} maxLength={120} placeholder="Where (room)" className={`${field} mt-2`} />
        <button disabled={!!busy || title.trim().length < 3} onClick={async () => (await act("snag", () => crewSnag(token, s.quoteId, { title, location: where }), "Snag added for the office.")) && (setTitle(""), setWhere(""))}
          className="mt-2 w-full rounded-xl bg-white py-2.5 text-sm font-black text-neutral-950 disabled:opacity-40">Add snag</button>
      </div>
    </div>
  );
}

function Need({ s, token, busy, act }: { s: CrewSite; token: string; busy: string | null; act: Act }) {
  const [r, setR] = useState({ item: "", quantity: "", unit: "", neededBy: "", note: "" });
  const label: Record<string, string> = { OPEN: "Asked", ORDERED: "Ordered", DELIVERED: "Delivered", CANCELLED: "Cancelled" };
  return (
    <div className="mt-3 space-y-2">
      <div className="rounded-xl bg-black/30 p-3">
        <p className="text-xs font-bold">Need materials? The office gets it straight away.</p>
        <input value={r.item} onChange={e => setR({ ...r, item: e.target.value })} maxLength={200} placeholder="What (e.g. 12.5mm plasterboard)" className={`${field} mt-2`} />
        <div className="mt-2 grid grid-cols-2 gap-2">
          <input value={r.quantity} onChange={e => setR({ ...r, quantity: e.target.value })} inputMode="decimal" placeholder="How many" className={field} />
          <input value={r.unit} onChange={e => setR({ ...r, unit: e.target.value })} maxLength={20} placeholder="Unit (sheets, bags…)" className={field} />
        </div>
        <label className="mt-2 block text-[11px] text-neutral-400">Needed by<input type="date" value={r.neededBy} onChange={e => setR({ ...r, neededBy: e.target.value })} className={`${field} mt-1`} /></label>
        <input value={r.note} onChange={e => setR({ ...r, note: e.target.value })} maxLength={500} placeholder="Note (optional)" className={`${field} mt-2`} />
        <button disabled={!!busy || r.item.trim().length < 2 || !(Number(r.quantity) > 0)} onClick={async () => (await act("need", () => crewRequest(token, s.quoteId, { item: r.item, quantity: Number(r.quantity), unit: r.unit, neededBy: r.neededBy || null, note: r.note }), "Sent to the office.")) && setR({ item: "", quantity: "", unit: "", neededBy: "", note: "" })}
          className="mt-2 w-full rounded-xl bg-white py-2.5 text-sm font-black text-neutral-950 disabled:opacity-40">Ask the office</button>
      </div>
      {s.requests.map(x => <p key={x.id} className="flex items-center justify-between gap-2 rounded-lg bg-white/5 px-3 py-2 text-sm"><span>{x.quantity} {x.unit} {x.item}{x.neededBy && <span className="block text-[11px] text-neutral-400">by {ukDay(x.neededBy)}</span>}</span>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${x.status === "DELIVERED" ? "bg-emerald-500 text-neutral-950" : x.status === "ORDERED" ? "bg-sky-400 text-neutral-950" : "bg-white/20"}`}>{label[x.status] ?? x.status}</span></p>)}
    </div>
  );
}

/** Messages with the office about this job – both ways, never seen by the client. Urgent ones reach the office at once. */
function Office({ s, token, busy, act }: { s: CrewSite; token: string; busy: string | null; act: Act }) {
  const [text, setText] = useState("");
  const [urgent, setUrgent] = useState(false);
  const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
  return (
    <div className="mt-3 space-y-2">
      <p className="text-xs text-neutral-400">Questions and updates for the office. The client doesn&apos;t see these. For anything dangerous, call the site manager.</p>
      <div className="max-h-80 space-y-2 overflow-y-auto">
        {s.messages.map(m => <div key={m.id} className={`rounded-xl px-3 py-2 text-sm ${m.from === "WORKER" ? "ml-6 bg-amber-400/90 text-neutral-950" : "mr-6 bg-white/10"}`}>
          <span className={`block text-[11px] ${m.from === "WORKER" ? "text-neutral-800" : "text-neutral-400"}`}>{m.from === "WORKER" ? "You" : `Office${m.to ? "" : " → everyone on this job"}`} · {when(m.at)}{m.urgent ? " · URGENT" : ""}</span>
          <span className="whitespace-pre-wrap">{m.text}</span></div>)}
        {!s.messages.length && <p className="text-sm text-neutral-400">No messages yet.</p>}
      </div>
      <textarea value={text} onChange={e => setText(e.target.value)} rows={3} maxLength={2000} placeholder="e.g. Steel delivery not here yet – can you chase? / Found rot in two joists, photos sent." className={field} />
      <label className="flex items-center gap-2 text-xs text-neutral-300"><input type="checkbox" checked={urgent} onChange={e => setUrgent(e.target.checked)} />Urgent – the office is emailed straight away</label>
      <button disabled={!!busy || text.trim().length < 2} onClick={async () => { if ((await act("msg", () => crewMessage(token, s.quoteId, text, urgent), "Sent to the office."))) { setText(""); setUrgent(false); } }}
        className="w-full rounded-xl bg-white py-2.5 text-sm font-black text-neutral-950 disabled:opacity-40">Send to the office</button>
    </div>
  );
}

function Diary({ s, token, busy, act }: { s: CrewSite; token: string; busy: string | null; act: Act }) {
  const [text, setText] = useState("");
  return (
    <div className="mt-3 space-y-2">
      <p className="text-xs text-neutral-400">Short notes for the office: what got done, deliveries, visitors, problems, weather stops. Not shown to the client.</p>
      <textarea value={text} onChange={e => setText(e.target.value)} rows={4} maxLength={2000} placeholder="Today: first-fix electrics in kitchen done. Plasterboard delivered 10am. Building Control visit Thursday." className={field} />
      <button disabled={!!busy || text.trim().length < 3} onClick={async () => (await act("diary", () => crewDiary(token, s.quoteId, text), "Diary note saved.")) && setText("")}
        className="w-full rounded-xl bg-white py-2.5 text-sm font-black text-neutral-950 disabled:opacity-40">Save note</button>
      {s.diary.map(x => <p key={x.id} className="whitespace-pre-wrap rounded-lg bg-white/5 px-3 py-2 text-sm"><span className="block text-[11px] text-neutral-400">{new Date(x.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })}</span>{x.message}</p>)}
    </div>
  );
}
