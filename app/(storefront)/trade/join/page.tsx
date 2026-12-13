import type { Metadata } from "next";
import { HardHat } from "lucide-react";
import { db, jobsAvailable } from "@/app/lib/takeoff/jobs.server";
import { checkJoinCode, traderReady } from "@/app/lib/takeoff/trader-store";
import { BRAND } from "@/app/lib/brand";
import { JoinForm } from "./JoinForm";

export const metadata: Metadata = { title: "Join the team", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function JoinPage({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const code = ((await searchParams).code ?? "").slice(0, 64);
  const ok = (await jobsAvailable()) && (await traderReady(db()).catch(() => false)) && (await checkJoinCode(db(), code).catch(() => false));
  return (
    <main className="mx-auto max-w-lg px-5 py-10">
      <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[#071a33] text-[#f5b400]"><HardHat className="h-6 w-6" /></span>
      <h1 className="mt-4 text-2xl font-semibold tracking-[-0.02em] text-[#071a33]">Join the {BRAND} team</h1>
      {ok ? <>
        <p className="mt-2 text-neutral-600">Add your details. You'll get an email to choose a password; once the office approves you, you'll see your jobs – what to do and when, drawings, materials and site check-in.</p>
        <JoinForm code={code} />
      </> : <p className="mt-3 rounded-xl bg-amber-50 p-4 text-amber-900">This join link isn't valid any more. Ask the office for a new one.</p>}
    </main>
  );
}
