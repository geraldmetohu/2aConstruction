import type { Metadata, Viewport } from "next";
import { db, jobsAvailable } from "@/app/lib/takeoff/jobs.server";
import { listAssignments, listCheckIns, listJobs, workerByToken } from "@/app/lib/takeoff/jobs-store";
import { hashCrewToken } from "@/app/lib/takeoff/crew-token.server";
import { londonDay } from "@/app/lib/takeoff/jobs";
import { CrewCheckIn } from "./CrewCheckIn";
import { crewSite, type CrewSite } from "@/app/lib/takeoff/crew.server";
import { BRAND_SHORT } from "@/app/lib/brand";

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  const ok = /^[\w-]{20,100}$/.test(token);
  return {
    title: "Site check-in", robots: { index: false, follow: false },
    ...(ok ? { manifest: `/crew/${token}/manifest.webmanifest` } : {}),
    appleWebApp: { capable: true, title: `${BRAND_SHORT} Site`, statusBarStyle: "black-translucent" },
  };
}
export const viewport: Viewport = { themeColor: "#071a33" };
export const dynamic = "force-dynamic";

export default async function CrewPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const bad = <main className="mx-auto max-w-md p-6 text-center"><h1 className="text-xl font-bold">Link not valid</h1><p className="mt-2 text-neutral-600">Ask the office for a new check-in link.</p></main>;
  if (!(await jobsAvailable()) || token.length < 20 || token.length > 100) return bad;
  const d = db();
  const w = await workerByToken(d, hashCrewToken(token));
  if (!w) return bad;
  const assignments = await listAssignments(d, { workerId: w.id, activeOnly: true });
  const jobs = await listJobs(d);
  const booked = assignments.map(a => jobs.find(x => x.quoteId === a.quoteId)).filter((j): j is NonNullable<typeof j> => !!j && j.status !== "COMPLETED");
  // Each site in full (induction, today's work, snags, requests, diary). A site that can't be read still gets check-in.
  const sites: CrewSite[] = await Promise.all(booked.map(async j => (await crewSite(j.quoteId, w).catch(e => { console.error("[crew] site", e); return null; })) ?? fallback(j, d, w.id)));
  return <CrewCheckIn token={token} name={w.name} sites={sites} />;
}

/** Just check-in (the old link) when a site's details can't be loaded. */
async function fallback(j: { quoteId: string; siteAddress: string; reference: string; status: string }, d: ReturnType<typeof db>, workerId: string): Promise<CrewSite> {
  const today = londonDay(new Date());
  const mine = (await listCheckIns(d, { workerId, quoteId: j.quoteId, sinceDays: 2 })).filter(c => londonDay(c.at) === today);
  return { quoteId: j.quoteId, name: j.siteAddress || j.reference, reference: j.reference, status: j.status, inside: mine[mine.length - 1]?.kind === "IN",
    times: mine.map(c => `${c.kind === "IN" ? "In" : "Out"} ${new Date(c.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })}`),
    rams: { title: "", sections: [], hash: "" }, signed: true, steps: [], current: 0, snags: [], requests: [], diary: [], messages: [], manager: { name: "", phone: "" } };
}
