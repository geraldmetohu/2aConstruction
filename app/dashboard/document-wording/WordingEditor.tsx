"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { EyeOff, Plus, RotateCcw, Save, Trash2 } from "lucide-react";
import { saveDocWording } from "./actions";

type Section = { title: string; items: string[] };
type EditSet = { sections?: Record<string, { hide?: boolean; items?: string[] }>; extra?: { title: string; items: string[] }[] };
const join = (items: string[]) => items.join("\n\n");
const split = (text: string) => text.split(/\n\s*\n/).map(s => s.replace(/\s*\n\s*/g, " ").trim()).filter(Boolean);

/** Edit each section of one document for one type of project: change its points (one per paragraph), hide it, or add new sections. */
export function WordingEditor({ types, docs, type, doc, defaults, current, placeholders }: {
  types: [string, string][]; docs: string[][]; type: string; doc: string; defaults: Section[]; current: EditSet | null; placeholders: [string, string][];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState("");
  const [rows, setRows] = useState(() => defaults.map(s => {
    const e = current?.sections?.[s.title];
    return { title: s.title, hide: !!e?.hide, text: join(e?.items ?? s.items), original: join(s.items) };
  }));
  const [extra, setExtra] = useState(() => (current?.extra ?? []).map(x => ({ title: x.title, text: join(x.items) })));
  const changed = useMemo(() => rows.filter(r => r.hide || r.text.trim() !== r.original.trim()).length + extra.length, [rows, extra]);
  const go = (t: string, d: string) => router.push(`/dashboard/document-wording?type=${encodeURIComponent(t)}&doc=${encodeURIComponent(d)}`);

  function save() {
    setMsg("");
    const sections: NonNullable<EditSet["sections"]> = {};
    for (const r of rows) {
      if (r.hide) sections[r.title] = { hide: true };
      else if (r.text.trim() !== r.original.trim()) sections[r.title] = { items: split(r.text) };
    }
    const set = { sections, extra: extra.filter(x => x.title.trim() && split(x.text).length).map(x => ({ title: x.title.trim(), items: split(x.text) })) };
    start(async () => { const r = await saveDocWording(type, doc, set); setMsg(r.ok ? "Saved – quotes use this wording from now on." : r.error); if (r.ok) router.refresh(); });
  }

  const field = "w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 rounded-2xl border bg-white p-4">
        <label className="text-xs font-semibold text-neutral-700">Type of project
          <select className={`${field} mt-1`} value={type} onChange={e => go(e.target.value, doc)}>{types.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="text-xs font-semibold text-neutral-700">Document
          <select className={`${field} mt-1`} value={doc} onChange={e => go(type, e.target.value)}>{docs.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <p className="basis-full text-xs text-neutral-500">One point per paragraph (leave a blank line between points). Placeholders filled in for each quote: {placeholders.map(([k, l]) => <span key={k} className="mr-2 whitespace-nowrap"><code className="rounded bg-neutral-100 px-1">{k}</code> {l.toLowerCase()}</span>)}</p>
      </div>
      {rows.map((r, i) => (
        <section key={r.title} className={`rounded-2xl border bg-white p-4 ${r.hide ? "opacity-60" : ""}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-[#071a33]">{i + 1}. {r.title}{r.text.trim() !== r.original.trim() && !r.hide ? <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">changed</span> : null}</h2>
            <div className="flex gap-2 text-xs">
              <label className="flex items-center gap-1"><input type="checkbox" checked={r.hide} onChange={e => setRows(x => x.map((y, j) => j === i ? { ...y, hide: e.target.checked } : y))} /><EyeOff className="h-3.5 w-3.5" />Leave out</label>
              <button type="button" onClick={() => setRows(x => x.map((y, j) => j === i ? { ...y, hide: false, text: y.original } : y))} className="flex items-center gap-1 text-neutral-600 hover:text-neutral-900"><RotateCcw className="h-3.5 w-3.5" />Standard wording</button>
            </div>
          </div>
          {!r.hide && <textarea className={`${field} mt-2 min-h-32`} rows={Math.min(24, r.text.split("\n").length + 3)} value={r.text} onChange={e => setRows(x => x.map((y, j) => j === i ? { ...y, text: e.target.value } : y))} />}
        </section>
      ))}
      {extra.map((x, i) => (
        <section key={i} className="rounded-2xl border border-amber-300 bg-amber-50/40 p-4">
          <div className="flex items-center gap-2">
            <input className={field} placeholder="Title of the new section" value={x.title} onChange={e => setExtra(a => a.map((y, j) => j === i ? { ...y, title: e.target.value } : y))} />
            <button type="button" onClick={() => setExtra(a => a.filter((_, j) => j !== i))} className="rounded-lg border p-2 text-neutral-600" aria-label="Remove this section"><Trash2 className="h-4 w-4" /></button>
          </div>
          <textarea className={`${field} mt-2 min-h-24`} placeholder="One point per paragraph" value={x.text} onChange={e => setExtra(a => a.map((y, j) => j === i ? { ...y, text: e.target.value } : y))} />
        </section>
      ))}
      <div className="sticky bottom-0 flex flex-wrap items-center gap-3 rounded-2xl border bg-white p-3 shadow">
        <button type="button" onClick={() => setExtra(a => [...a, { title: "", text: "" }])} className="flex items-center gap-1 rounded-full border px-3 py-1.5 text-sm"><Plus className="h-4 w-4" />Add a section</button>
        <button type="button" disabled={pending} onClick={save} className="flex items-center gap-1 rounded-full bg-[#071a33] px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-60"><Save className="h-4 w-4" />{pending ? "Saving…" : "Save wording"}</button>
        <span className="text-xs text-neutral-500">{changed ? `${changed} change${changed === 1 ? "" : "s"} from the standard wording` : "Standard wording"}</span>
        {msg && <span className="text-sm text-neutral-700">{msg}</span>}
      </div>
    </div>
  );
}
