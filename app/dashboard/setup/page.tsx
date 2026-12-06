import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, ChevronRight, Circle } from "lucide-react";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { setupChecklist } from "@/app/lib/setup/checklist.server";

export const metadata: Metadata = { title: "Getting started" };
export const dynamic = "force-dynamic";

/** Setup checklist: worked out from what is already saved, so it ticks itself as you go. */
export default async function SetupPage() {
  await requireCatalogueAdmin();
  const { steps, done, total } = await setupChecklist();
  const groups = [...new Set(steps.map(s => s.group))];
  const next = steps.find(s => !s.done);
  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6">
      <header>
        <h1 className="text-2xl font-black">Getting started</h1>
        <p className="text-sm text-neutral-600">Everything to set up before you send quotes. It ticks itself as you go.</p>
        <div className="mt-3 flex items-center gap-3"><div className="h-2.5 flex-1 rounded-full bg-neutral-200"><div className="h-2.5 rounded-full bg-emerald-600" style={{ width: `${Math.round(done / total * 100)}%` }} /></div><span className="text-sm font-bold">{done} of {total}</span></div>
        {next && <Link href={next.href} className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-neutral-950 px-4 py-2 text-sm font-bold text-white">Next: {next.title}<ChevronRight className="h-4 w-4" /></Link>}
      </header>
      {groups.map(g => <section key={g} className="rounded-2xl border bg-white p-4 shadow-sm">
        <h2 className="mb-2 text-xs font-bold uppercase tracking-wider text-neutral-500">{g}</h2>
        <ul className="divide-y">{steps.filter(s => s.group === g).map(s => <li key={s.key}><Link href={s.href} className="flex items-start gap-3 py-2.5 hover:bg-neutral-50">
          {s.done ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" /> : <Circle className="mt-0.5 h-5 w-5 shrink-0 text-neutral-300" />}
          <span className="flex-1"><span className={`block text-sm font-semibold ${s.done ? "text-neutral-500" : ""}`}>{s.title}{s.detail && <span className="ml-2 text-xs font-normal text-neutral-500">{s.detail}</span>}</span><span className="block text-xs text-neutral-500">{s.why}</span></span>
          <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-neutral-400" /></Link></li>)}</ul>
      </section>)}
    </main>
  );
}
