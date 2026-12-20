"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, jobsAvailable } from "@/app/lib/takeoff/jobs.server";
import { addEvent, checkIn, setTaskTick } from "@/app/lib/takeoff/jobs-store";
import { StoreError } from "@/app/lib/takeoff/store";
import { sitePath, workerFromAuth } from "@/app/lib/takeoff/trader.server";
import { addSnag, setSnagStatus } from "@/app/lib/takeoff/portal-store";
import { addMaterialRequest, siteAppReady, signInduction } from "@/app/lib/takeoff/site-store";
import { crewSite } from "@/app/lib/takeoff/crew.server";
import { addNotice } from "@/app/lib/takeoff/price-run";
import { notifyOffice } from "@/app/lib/takeoff/notify.server";
import { postWorkerMessage } from "@/app/lib/takeoff/team-messages";

type R = { ok: true } | { ok: false; message: string };
const uuid = z.string().uuid();
const fail = (e: unknown): R => ({ ok: false, message: e instanceof StoreError ? e.message : e instanceof z.ZodError ? e.issues.map(i => i.message).join("; ") : "Could not save. Check your signal and try again." });

/** The worker behind a link or a signed-in trader account, and (when a site is given) that they are booked on it. */
async function who(token: string, quoteId?: string) {
  if (!(await jobsAvailable())) throw new StoreError("Not available yet.");
  return workerFromAuth(z.string().min(20).max(100).parse(token), quoteId);
}
const done = (token: string, quoteId?: string): R => { revalidatePath(sitePath(token, quoteId)); return { ok: true }; };

/** Workers check in / out with their personal link (no account needed). The site induction is signed first. */
export async function crewCheckIn(token: string, quoteId: string, kind: "IN" | "OUT", geo: { lat?: number; lng?: number; accuracy?: number }): Promise<R> {
  try {
    const id = uuid.parse(quoteId);
    const w = await who(token, id);
    if (kind === "IN" && (await siteAppReady(db()))) {
      const site = await crewSite(id, w).catch(() => null); // if the job can't be read, checking in still works
      if (site && !site.signed) throw new StoreError("Read and sign the site induction first (it's just above).");
    }
    const g = z.object({ lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(), accuracy: z.number().min(0).max(100000).optional() }).parse(geo ?? {});
    await checkIn(db(), w.id, id, z.enum(["IN", "OUT"]).parse(kind), g, "WORKER");
    return done(token, id);
  } catch (e) { return fail(e); }
}

export async function crewSignInduction(token: string, quoteId: string, signedName: string): Promise<R> {
  try {
    const id = uuid.parse(quoteId);
    const w = await who(token, id);
    const site = await crewSite(id, w);
    if (!site) throw new StoreError("Site not found.");
    await signInduction(db(), id, w.id, w.name, site.rams.hash, z.string().max(120).parse(signedName));
    return done(token, id);
  } catch (e) { return fail(e); }
}

/** Tick a job off (or untick it). Only work that is on this site's plan can be ticked. */
export async function crewTick(token: string, quoteId: string, stage: string, task: string, isDone: boolean): Promise<R> {
  try {
    const id = uuid.parse(quoteId);
    const w = await who(token, id);
    const site = await crewSite(id, w);
    if (!site?.steps.some(s => s.stage === stage && s.tasks.includes(task))) throw new StoreError("That job isn't on this site's plan any more – refresh the page.");
    await setTaskTick(db(), id, stage, task, !!isDone, `crew:${w.name}`);
    await addEvent(db(), id, "TASK", `${w.name} ${isDone ? "finished" : "re-opened"}: ${task}.`, "WORKER", `crew:${w.name}`, false);
    revalidatePath(`/dashboard/jobs/${id}`); revalidatePath(`/my-quotes/${id}`);
    return done(token, id);
  } catch (e) { return fail(e); }
}

export async function crewDiary(token: string, quoteId: string, text: string): Promise<R> {
  try {
    const id = uuid.parse(quoteId);
    const w = await who(token, id);
    const note = z.string().trim().min(3, "Write a few words.").max(2000).parse(text);
    await addEvent(db(), id, "DIARY", note, "WORKER", `crew:${w.name}`, false);
    revalidatePath(`/dashboard/jobs/${id}`);
    return done(token, id);
  } catch (e) { return fail(e); }
}

export async function crewSnag(token: string, quoteId: string, raw: unknown): Promise<R> {
  try {
    const id = uuid.parse(quoteId);
    const w = await who(token, id);
    const s = z.object({ title: z.string().trim().min(3, "Describe the snag.").max(200), location: z.string().trim().max(120).default("") }).parse(raw);
    await addSnag(db(), id, { title: s.title, detail: "", location: s.location, photoUrl: "" }, `crew:${w.name}`, "WORKER");
    await notifyOffice(db(), id, { kind: "TEAM", from: w.name, what: "SNAG", text: `${s.title}${s.location ? ` (${s.location})` : ""}` });
    revalidatePath(`/dashboard/jobs/${id}`);
    return done(token, id);
  } catch (e) { return fail(e); }
}
export async function crewSnagDone(token: string, quoteId: string, snagId: string, isDone: boolean): Promise<R> {
  try {
    const id = uuid.parse(quoteId);
    const w = await who(token, id);
    await setSnagStatus(db(), id, uuid.parse(snagId), isDone ? "DONE" : "OPEN", `crew:${w.name}`, "WORKER");
    revalidatePath(`/dashboard/jobs/${id}`); revalidatePath(`/my-quotes/${id}`);
    return done(token, id);
  } catch (e) { return fail(e); }
}

export async function crewRequest(token: string, quoteId: string, raw: unknown): Promise<R> {
  try {
    const id = uuid.parse(quoteId);
    const w = await who(token, id);
    const r = z.object({
      item: z.string().trim().min(2, "Say what you need.").max(200), quantity: z.number().finite().positive("Enter how many.").max(100000),
      unit: z.string().trim().max(20).default(""), neededBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null), note: z.string().trim().max(500).default(""),
    }).parse(raw);
    const site = await crewSite(id, w).catch(() => null);
    await addMaterialRequest(db(), id, r, { workerId: w.id, name: w.name, kind: "WORKER" }, site?.reference ?? "");
    await notifyOffice(db(), id, { kind: "TEAM", from: w.name, what: "MATERIAL", text: `${r.quantity} ${r.unit} ${r.item}${r.neededBy ? ` – needed by ${r.neededBy}` : ""}${r.note ? `. ${r.note}` : ""}` });
    revalidatePath(`/dashboard/jobs/${id}`);
    return done(token, id);
  } catch (e) {
    if (e instanceof StoreError && /20261207120000/.test(e.message)) await addNotice(db(), { kind: "MATERIAL_REQUEST", title: "A material request from site couldn't be saved", body: "Run the database update 20261207120000_site_app." }).catch(() => undefined);
    return fail(e);
  }
}

/** A message to the office from site. Urgent ones are emailed to the office straight away; the rest go in the digest. */
export async function crewMessage(token: string, quoteId: string, text: string, urgent: boolean): Promise<R> {
  try {
    const id = uuid.parse(quoteId);
    const w = await who(token, id);
    const msg = z.string().trim().min(2, "Write your message.").max(2000).parse(text);
    await postWorkerMessage(db(), id, w, msg, !!urgent);
    await notifyOffice(db(), id, { kind: "TEAM", from: w.name, what: "MESSAGE", text: msg, urgent: !!urgent });
    revalidatePath(`/dashboard/jobs/${id}`);
    return done(token, id);
  } catch (e) { return fail(e); }
}
