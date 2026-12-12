"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { recordConsent } from "@/app/lib/marketing/contacts";
import { saveAcceptanceSignature, signatureDetailsReady, signaturesReady, validSignatureImage } from "@/app/lib/takeoff/acceptance-signature";
import { getAuthSession } from "@/app/lib/auth/session.server";
import { z } from "zod";
import { prisma } from "@/app/lib/db";
import { calculateTakeoff, customerTakeoff } from "@/app/lib/takeoff/engine";
import { roomFields } from "@/app/lib/takeoff/modules/rooms";
import { workPackages } from "@/app/lib/takeoff/modules/index";
import { takeoffInputSchema, type TakeoffInput } from "@/app/lib/takeoff/schema";
import { acceptQuote, getClientQuote, prismaDb, saveClientChoices, StoreError } from "@/app/lib/takeoff/store";
import { emailQuoteAccepted } from "@/app/lib/takeoff/quote-mail.server";
import { jobsReady } from "@/app/lib/takeoff/jobs-store";
import { portalReady, setRequestedStart } from "@/app/lib/takeoff/portal-store";
import type { PriceTable, RateBook } from "@/app/lib/takeoff/types";
import { defaultRateBook } from "@/app/lib/takeoff/ratebook";
import { BRAND } from "@/app/lib/brand";

const choiceSchema = z.array(z.object({ scope: z.enum(["room", "package", "extra"]), id: z.string().max(40), key: z.string().max(40), value: z.string().max(60) })).max(200);
const msg = (e: unknown) => e instanceof StoreError ? e.message : e instanceof z.ZodError ? "Please check your choices." : "Something went wrong. Please try again or contact us.";

async function clientEmail() {
  const user = await getAuthSession().getUser();
  if (!user?.email) throw new StoreError("Please log in with the email address the quote was sent to.");
  return user.email;
}

/** Apply only fields marked as client choices, with allowed values; everything else stays as quoted. */
function applyChoices(input: TakeoffInput, raw: unknown) {
  const choices = choiceSchema.parse(raw);
  const next: TakeoffInput = JSON.parse(JSON.stringify(input));
  const changes: string[] = [];
  for (const c of choices) {
    if (c.scope === "extra") {
      // Optional extras the company offered with a price: the client can add or remove them.
      const o = next.wording?.options?.[Number(c.id)];
      if (!o || o.price === null || c.key !== "chosen") continue;
      const want = c.value === "yes";
      if (!!o.chosen === want) continue;
      o.chosen = want;
      changes.push(`${want ? "Added" : "Removed"} optional extra: ${o.title}`);
      continue;
    }
    const fields = c.scope === "room" ? roomFields : workPackages.find(p => p.id === c.id)?.fields;
    const f = fields?.find(x => x.key === c.key && x.clientChoice);
    if (!f) continue;
    if (f.type === "select" && !f.options?.some(([k]) => k === c.value)) continue;
    const value = f.type === "text" ? c.value.trim().slice(0, 60) : c.value;
    if (c.scope === "room") {
      const room = next.rooms.find(r => r.id === c.id); if (!room) continue;
      if (room.works[c.key] === value) continue;
      room.works = { ...room.works, [c.key]: value };
      changes.push(`${room.name} – ${f.label}: ${f.type === "select" ? f.options!.find(([k]) => k === value)![1] : value}`);
    } else {
      const p = next.packages[c.id]; if (!p) continue;
      if (p.values[c.key] === value) continue;
      p.values = { ...p.values, [c.key]: value };
      changes.push(`${workPackages.find(x => x.id === c.id)!.label} – ${f.label}: ${f.type === "select" ? f.options!.find(([k]) => k === value)![1] : value}`);
    }
  }
  return { next, changes };
}

async function load(quoteId: string) {
  const email = await clientEmail();
  const q = await getClientQuote(prismaDb(prisma), z.string().uuid().parse(quoteId), email, { books: true });
  if (!q?.version) throw new StoreError("Quote not found.");
  // Rates saved with the quote; any rate added since then falls back to the defaults.
  const saved = q.version.rates as RateBook;
  const rates: RateBook = { materials: { ...defaultRateBook.materials, ...saved.materials }, labour: { ...defaultRateBook.labour, ...saved.labour }, trades: { ...defaultRateBook.trades, ...saved.trades } };
  return { email, q, input: takeoffInputSchema.parse(q.version.input), rates, prices: q.version.prices as PriceTable };
}

/** Show the new price before the client confirms. Uses the prices the quote was made with. */
export async function previewChoices(quoteId: string, raw: unknown) {
  try {
    const { input, rates, prices } = await load(quoteId);
    const { next, changes } = applyChoices(input, raw);
    const c = customerTakeoff(calculateTakeoff(next, prices, rates), next);
    return { ok: true as const, gross: c.gross, changes };
  } catch (e) { return { ok: false as const, message: msg(e) }; }
}

export async function confirmChoices(quoteId: string, version: number, raw: unknown) {
  try {
    const { email, q, input, rates, prices } = await load(quoteId);
    if (q.version!.version !== version) throw new StoreError("The quote has just been updated. Please reload.");
    const { next, changes } = applyChoices(input, raw);
    if (!changes.length) return { ok: true as const, version };
    const result = calculateTakeoff(next, prices, rates);
    const r = await saveClientChoices(prismaDb(prisma), quoteId, email, version, { input: next, result, customer: customerTakeoff(result, next), rates, prices }, changes.join("; "));
    revalidatePath(`/my-quotes/${quoteId}`);
    return { ok: true as const, version: r.version };
  } catch (e) { return { ok: false as const, message: msg(e) }; }
}

export async function acceptClientQuote(quoteId: string, version: number, fullName: string, agreed: boolean, preferredStart = "", signature = "", newsOptIn = false, signedContract = false, method: string = "DRAWN") {
  try {
    // Both the quotation and the contract must be signed before the quote is accepted (and any invoice is raised).
    if (!agreed) throw new StoreError("Please tick the box to sign the quotation.");
    if (!signedContract) throw new StoreError("Please tick the box to sign the contract.");
    const how = z.enum(["DRAWN", "TYPED", "UPLOADED"]).catch("DRAWN").parse(method);
    const sigOn = await signaturesReady(prismaDb(prisma));
    if (sigOn && !validSignatureImage(signature)) throw new StoreError("Please add your signature – draw it, type your name and surname, or upload a photo of it.");
    const name = z.string().trim().min(3).max(120).parse(fullName);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
    // The client must say when they would like to start; we confirm the date, then send the deposit invoice.
    if (!preferredStart) throw new StoreError("Please choose the date you would like the work to start.");
    const start = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(preferredStart);
    if (start < today || start > `${Number(today.slice(0, 4)) + 2}${today.slice(4)}`) throw new StoreError("Choose a start date from today onwards.");
    const email = await clientEmail();
    const id = z.string().uuid().parse(quoteId);
    const d = prismaDb(prisma);
    const r = await acceptQuote(d, id, email, version, name);
    // The drawn signature, with when, where from and on what device – evidence of the online contract.
    if (sigOn) {
      const h = await headers();
      const sig = { quoteId: id, version, signedName: name, email, image: signature, ip: (h.get("x-forwarded-for") ?? "").split(",")[0].trim(), userAgent: h.get("user-agent") ?? "", method: how };
      // One record for each document signed: the quotation, then the contract.
      const separate = await signatureDetailsReady(d);
      for (const document of separate ? (["QUOTE", "CONTRACT"] as const) : (["QUOTE_AND_CONTRACT"] as const))
        await saveAcceptanceSignature(d, { ...sig, document }).catch(e => console.error("[accept] signature", e));
    }
    // The start date they would like; we confirm the actual date. Skipped quietly if the portal tables aren't set up yet.
    if (start) await (async () => { if (await jobsReady(d) && await portalReady(d)) await setRequestedStart(d, id, start, email); })().catch(e => console.error("[accept] requested start", e));
    if (newsOptIn === true) await recordConsent(d, { email, name, source: "QUOTE_ACCEPTED", wording: `Send me occasional news and offers from ${BRAND}. I can unsubscribe at any time.` }).catch(() => {});
    await emailQuoteAccepted({ quoteId: id, reference: r.reference, siteAddress: r.siteAddress, clientEmail: r.clientEmail, acceptedName: name, version, requestedStart: start || null });
    revalidatePath(`/my-quotes/${quoteId}`);
    return { ok: true as const };
  } catch (e) { return { ok: false as const, message: e instanceof z.ZodError ? "Please type your full name and choose a valid start date." : msg(e) }; }
}
