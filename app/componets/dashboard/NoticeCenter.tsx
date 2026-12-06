"use client";
// In-app notices for the office (e.g. "Supplier prices updated – 100%"): a bell in the header with a count, and a
// pop-up when a new one arrives. With desktop alerts turned on, the computer shows a system notification too.
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Bell, BellRing, X } from "lucide-react";
import { dismissNotices, noticesNow } from "@/app/dashboard/notice-actions";

type Notice = { id: string; kind: string; title: string; body: string; href: string; createdAt: string };

export function NoticeCenter() {
  const [list, setList] = useState<Notice[]>([]);
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState<Notice | null>(null);
  const [perm, setPerm] = useState<string>("default");
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (typeof Notification !== "undefined") setPerm(Notification.permission);
    let stop = false, timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const n = await noticesNow().catch(() => [] as Notice[]);
      if (stop) return;
      const fresh = seen.current ? n.filter(x => !seen.current!.has(x.id)) : [];
      seen.current = new Set(n.map(x => x.id));
      setList(n);
      if (fresh.length) {
        setToast(fresh[0]);
        if (typeof Notification !== "undefined" && Notification.permission === "granted") for (const f of fresh) try { new Notification(f.title, { body: f.body, tag: f.id }); } catch { /* not supported here */ }
      }
      timer = setTimeout(poll, document.visibilityState === "visible" ? 30000 : 120000);
    };
    poll();
    return () => { stop = true; clearTimeout(timer); };
  }, []);
  const dismiss = async (ids: string[]) => { setList(l => l.filter(x => !ids.includes(x.id))); if (toast && ids.includes(toast.id)) setToast(null); await dismissNotices(ids); };
  const askDesktop = async () => { if (typeof Notification !== "undefined") setPerm(await Notification.requestPermission()); };
  return (
    <div className="relative print:hidden">
      <button type="button" aria-label={`Notifications${list.length ? ` (${list.length} new)` : ""}`} onClick={() => setOpen(o => !o)} className="relative rounded-full p-2 hover:bg-neutral-100">
        {list.length ? <BellRing className="h-5 w-5 text-amber-600" /> : <Bell className="h-5 w-5 text-neutral-500" />}
        {list.length > 0 && <span className="absolute -right-0.5 -top-0.5 rounded-full bg-red-500 px-1.5 text-[10px] font-bold text-white">{list.length}</span>}
      </button>
      {open && <div className="absolute right-0 z-50 mt-2 w-80 rounded-2xl border bg-white p-3 shadow-xl">
        <div className="mb-2 flex items-center justify-between"><p className="text-sm font-bold">Notifications</p>{list.length > 0 && <button onClick={() => dismiss(list.map(x => x.id))} className="text-xs font-semibold text-neutral-500 hover:text-neutral-900">Mark all read</button>}</div>
        {list.length ? <ul className="space-y-2">{list.map(n => <li key={n.id} className="rounded-xl bg-neutral-50 p-2.5 text-sm">
          <div className="flex items-start gap-2"><div className="min-w-0 flex-1">{n.href ? <Link href={n.href} onClick={() => { setOpen(false); dismiss([n.id]); }} className="font-semibold hover:underline">{n.title}</Link> : <p className="font-semibold">{n.title}</p>}
            {n.body && <p className="mt-0.5 text-xs text-neutral-600">{n.body}</p>}<p className="mt-0.5 text-[11px] text-neutral-400">{new Date(n.createdAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</p></div>
            <button aria-label="Dismiss" onClick={() => dismiss([n.id])} className="text-neutral-400 hover:text-neutral-800"><X className="h-3.5 w-3.5" /></button></div></li>)}</ul>
          : <p className="text-sm text-neutral-500">Nothing new.</p>}
        {perm === "default" && <button onClick={askDesktop} className="mt-3 w-full rounded-full border px-3 py-1.5 text-xs font-semibold">Also show them as computer notifications</button>}
      </div>}
      {toast && <div role="status" className="fixed bottom-4 right-4 z-[100] w-80 rounded-2xl border border-emerald-200 bg-white p-3 shadow-2xl">
        <div className="flex items-start gap-2"><BellRing className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /><div className="min-w-0 flex-1">
          <p className="text-sm font-bold">{toast.title}</p>{toast.body && <p className="mt-0.5 text-xs text-neutral-600">{toast.body}</p>}
          {toast.href && <Link href={toast.href} onClick={() => dismiss([toast.id])} className="mt-1 inline-block text-xs font-semibold text-amber-700 underline">Open</Link>}</div>
          <button aria-label="Close" onClick={() => setToast(null)} className="text-neutral-400 hover:text-neutral-800"><X className="h-4 w-4" /></button></div>
      </div>}
    </div>
  );
}
