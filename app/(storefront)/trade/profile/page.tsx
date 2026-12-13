import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, Lock } from "lucide-react";
import { currentUser } from "@/app/lib/auth/session.server";
import { db, jobsAvailable } from "@/app/lib/takeoff/jobs.server";
import { getProfile, traderReady } from "@/app/lib/takeoff/trader-store";
import { traderCrypt, traderForSession } from "@/app/lib/takeoff/trader.server";
import { splitTrades } from "@/app/lib/takeoff/trader";
import { ProfileForm } from "./ProfileForm";

export const metadata: Metadata = { title: "Your details", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function TraderProfilePage() {
  const user = await currentUser();
  if (!user) redirect("/login?next=/trade/profile");
  const s = (await jobsAvailable()) && (await traderReady(db()).catch(() => false)) ? await traderForSession() : null;
  if (!s) redirect("/trade");
  const t = s.trader;
  const saved = await getProfile(db(), t.id, traderCrypt);
  const start = saved ?? { name: t.name, phone: t.phone, trades: splitTrades(t.trades || t.trade), company: t.company };
  return (
    <main className="mx-auto max-w-2xl px-5 py-8 sm:px-8">
      <Link href="/trade" className="inline-flex items-center gap-1 text-sm font-semibold text-neutral-600"><ArrowLeft className="h-4 w-4" />Your jobs</Link>
      <h1 className="mt-3 text-2xl font-semibold tracking-[-0.02em] text-[#071a33]">Your details</h1>
      <p className="mt-1 flex items-center gap-1 text-sm text-neutral-600"><Lock className="h-4 w-4" />Stored encrypted. Only the office can see them.</p>
      <ProfileForm email={t.email || user.email || ""} initial={start} />
    </main>
  );
}
