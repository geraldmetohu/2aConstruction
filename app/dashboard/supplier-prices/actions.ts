"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/app/lib/db";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { defaultRateBook } from "@/app/lib/takeoff/ratebook";
import { companyRates } from "@/app/lib/takeoff/prices.server";
import { priceSourceOf } from "@/app/lib/takeoff/price-sources";
import { countLinksDue, latestRateSet, saveRateSet, listSuggestions, prismaDb, recordObservation, storageReady, suggestionsReady, upsertLink, listLinks, StoreError, type SupplierCode } from "@/app/lib/takeoff/store";
import { findAndLink, findProduct, monthlyPriceRun, refreshSupplierPrices } from "@/app/lib/takeoff/supplier.server";
import { bestGoodMatch, whyNotGood } from "@/app/lib/takeoff/supplier-parse";
import { SUPPLIER_IDS, supplierHome, supplierName, validSupplierUrl, type SupplierId } from "@/app/lib/takeoff/supplier-parse";
import { latestRun, priceRunsReady, runPercent, startRun, type PriceRun } from "@/app/lib/takeoff/price-run";
import { driveRunLater } from "@/app/lib/takeoff/price-run.server";

const supplier = z.enum(SUPPLIER_IDS as [SupplierId, ...SupplierId[]]);
const linkSchema = z.object({
  rateKey: z.string().refine(k => !!defaultRateBook.materials[k], "Unknown material"),
  supplier,
  url: z.string().trim().max(1000),
  packQuantity: z.number().finite().positive().max(100000),
  vatIncluded: z.boolean(),
  active: z.boolean(),
});
const msg = (e: unknown) => e instanceof StoreError ? e.message : e instanceof z.ZodError ? e.issues.map(i => i.message).join("; ") : e instanceof Error ? e.message : "Could not save.";
const NEW_MERCHANTS = "More merchants and automatic product finding need migration 20261110120000_more_suppliers.";

async function ready() {
  const db = prismaDb(prisma);
  if (!(await storageReady(db))) throw new StoreError("Supplier prices need the new database tables (migration 20261101120000_add_takeoff_quotes).");
  return db;
}
const done = () => { revalidatePath("/dashboard/supplier-prices"); revalidatePath("/dashboard/calculator"); };
/** Before the new migration only Selco and Builder Depot can be stored. */
async function checkMerchant(db: Awaited<ReturnType<typeof ready>>, s: SupplierId) {
  if (s !== "SELCO" && s !== "BUILDER_DEPOT" && !(await suggestionsReady(db))) throw new StoreError(NEW_MERCHANTS);
}

export async function saveSupplierLink(raw: unknown) {
  try {
    const actor = await requireCatalogueAdmin();
    const db = await ready();
    const l = linkSchema.parse(raw);
    await checkMerchant(db, l.supplier);
    if (l.url && !validSupplierUrl(l.supplier, l.url)) throw new StoreError(`Paste a https link to the product page on ${supplierHome(l.supplier).replace("https://", "").replace(/\/$/, "")}.`);
    await upsertLink(db, { ...l, active: l.active && !!l.url, url: l.url || supplierHome(l.supplier) }, actor);
    done();
    return { ok: true as const };
  } catch (e) { return { ok: false as const, message: msg(e) }; }
}

/** Read every linked product again now (anything not read in the last 15 minutes), 8 at a time. */
export async function refreshNow() {
  try {
    await requireCatalogueAdmin();
    const db = await ready();
    const r = await refreshSupplierPrices(db, 1000, fetch, 0.25, 8);
    done();
    return { ok: true as const, checked: r.checked, updated: r.ok, failed: r.results.filter(x => !x.ok).map(x => `${x.rateKey} (${supplierName(x.supplier)}): ${x.error}`) };
  } catch (e) { return { ok: false as const, message: msg(e) }; }
}

/**
 * Update prices now, in steps: each call reads up to 50 linked products not read since `startedAt`, and says how many
 * are left. The page calls it again and again until none are left, so any number of products gets done, 50 at a time.
 * `retry`: read again the ones that have not given a good price since `startedAt` (a merchant that was busy).
 */
export async function updateStep(startedAt: string, retry = false) {
  try {
    await requireCatalogueAdmin();
    const db = await ready();
    const start = new Date(startedAt).getTime();
    if (!Number.isFinite(start) || start > Date.now() + 60_000) throw new StoreError("Bad start time");
    const hours = Math.max(0, (Date.now() - start) / 3_600_000);
    const r = await refreshSupplierPrices(db, 50, fetch, hours, 4, retry);
    const left = await countLinksDue(db, Math.max(0, (Date.now() - start) / 3_600_000), retry);
    if (left === 0) done();
    return { ok: true as const, checked: r.checked, updated: r.ok, left, failed: r.results.filter(x => !x.ok).map(x => `${x.rateKey} (${supplierName(x.supplier)}): ${x.error}`) };
  } catch (e) { return { ok: false as const, message: msg(e) }; }
}

const runView = (r: PriceRun | null) => r && { ...r, percent: runPercent(r) };

/**
 * Update prices now, in the background: starts a run (or carries on the one going) and returns at once. The run reads
 * 50 products at a time, step after step, with nobody needing to keep the page open, and posts a notice at 100%.
 */
export async function startPriceRun() {
  try {
    const actor = await requireCatalogueAdmin();
    const db = await ready();
    if (!(await priceRunsReady(db))) throw new StoreError("Background updates need migration 20261206120000_price_runs_notices (npx prisma migrate deploy). Until then the page reads them while it stays open.");
    const { run, started } = await startRun(db, actor);
    driveRunLater(run.id);
    return { ok: true as const, started, run: runView(run) };
  } catch (e) { return { ok: false as const, message: msg(e) }; }
}

/** Where the background run is. A run nobody has moved on for 3 minutes (no cron secret set) is moved on from here. */
export async function priceRunStatus() {
  try {
    await requireCatalogueAdmin();
    const db = await ready();
    if (!(await priceRunsReady(db))) return { ok: true as const, ready: false, run: null };
    const run = await latestRun(db);
    if (run?.status === "RUNNING" && (!run.lastStepAt || Date.now() - new Date(run.lastStepAt).getTime() > 180_000)) driveRunLater(run.id);
    if (run && run.status !== "RUNNING") done();
    return { ok: true as const, ready: true, run: runView(run) };
  } catch (e) { return { ok: false as const, message: msg(e) }; }
}

/** Update prices now: read every linked product again, then look for unlinked materials – up to 4 minutes. */
export async function monthlyRunNow() {
  try {
    await requireCatalogueAdmin();
    const db = await ready();
    const { rates } = await companyRates();
    const materials = Object.entries(rates.materials).filter(([key, m]) => (m.kind === "MATERIAL" || m.kind === "SUPPORTING") && priceSourceOf(key) === "PRODUCT").map(([key, m]) => ({ key, name: m.name, unit: m.unit }));
    // Pressing the button reads every linked product again (not just the ones due), then looks for unlinked materials.
    const r = await monthlyPriceRun(db, materials, { budgetMs: 240_000, recheckHours: 0.25, parallel: 8 });
    done();
    return { ok: true as const, ...r };
  } catch (e) { return { ok: false as const, message: msg(e) }; }
}

/** Look for one material on one merchant's site now. */
export async function findNow(rateKey: string, s: string) {
  try {
    await requireCatalogueAdmin();
    const db = await ready();
    const sup = supplier.parse(s);
    if (!(await suggestionsReady(db))) throw new StoreError(NEW_MERCHANTS);
    const { rates } = await companyRates();
    const m = rates.materials[rateKey];
    if (!m) throw new StoreError("Unknown material");
    const b = await findProduct(db, { key: rateKey, name: m.name, unit: m.unit }, sup);
    done();
    return { ok: true as const, name: b.name, price: b.price };
  } catch (e) { return { ok: false as const, message: msg(e) }; }
}

/** Use a product that was found: becomes the link for that material and merchant, with the pack size you confirmed. */
export async function acceptSuggestion(id: string, packQuantity: number, vatIncluded: boolean) {
  try {
    const actor = await requireCatalogueAdmin();
    const db = await ready();
    const s = (await listSuggestions(db)).find(x => x.id === id);
    if (!s) throw new StoreError("That suggestion is no longer available.");
    if (!(packQuantity > 0 && packQuantity <= 100000)) throw new StoreError("Enter the pack size.");
    await upsertLink(db, { rateKey: s.rateKey, supplier: s.supplier, url: s.url, packQuantity, vatIncluded, active: true }, actor);
    if (s.packPrice) {
      const link = (await listLinks(db)).find(l => l.rateKey === s.rateKey && l.supplier === s.supplier)!;
      await recordObservation(db, link, { ok: true, packPrice: s.packPrice, imageUrl: s.imageUrl ?? undefined });
    }
    done();
    return { ok: true as const };
  } catch (e) { return { ok: false as const, message: msg(e) }; }
}

/**
 * Import a merchant price list (CSV from your trade account): columns rateKey (or material name), supplier, price,
 * and optionally packQuantity, vatIncluded (yes/no), url. Each row becomes a price observation dated today.
 */
export async function importPriceList(csv: string) {
  try {
    const actor = await requireCatalogueAdmin();
    const db = await ready();
    const { rates } = await companyRates();
    const byName = new Map(Object.entries(rates.materials).map(([k, m]) => [m.name.toLowerCase(), k]));
    const rows = csv.split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(0, 2001);
    if (rows.length < 2) throw new StoreError("Paste a header row and at least one price row.");
    const split = (l: string) => (l.match(/("([^"]|"")*"|[^,]*)(,|$)/g) ?? []).map(c => c.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"').trim()).slice(0, 10);
    const head = split(rows[0]).map(h => h.toLowerCase().replace(/[^a-z]/g, ""));
    const col = (...n: string[]) => head.findIndex(h => n.includes(h));
    const ci = { key: col("ratekey", "key", "material", "name"), sup: col("supplier", "merchant"), price: col("price", "packprice", "cost"), pack: col("packquantity", "pack", "packsize"), vat: col("vatincluded", "incvat", "vat"), url: col("url", "link") };
    if (ci.key < 0 || ci.sup < 0 || ci.price < 0) throw new StoreError("The header needs rateKey (or material), supplier and price columns.");
    let imported = 0; const problems: string[] = [];
    for (const [i, line] of rows.slice(1).entries()) {
      const c = split(line);
      const rawKey = c[ci.key] ?? "", key = rates.materials[rawKey] ? rawKey : byName.get(rawKey.toLowerCase());
      const sRaw = (c[ci.sup] ?? "").toUpperCase().replace(/&/g, "_AND_").replace(/[^A-Z_]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "");
      const sup = SUPPLIER_IDS.find(x => x === sRaw || supplierName(x).toUpperCase().replace(/[^A-Z]/g, "") === sRaw.replace(/_/g, ""));
      const price = Number((c[ci.price] ?? "").replace(/[£,\s]/g, ""));
      if (!key) { problems.push(`row ${i + 2}: unknown material "${rawKey}"`); continue; }
      if (!sup) { problems.push(`row ${i + 2}: unknown supplier "${c[ci.sup]}"`); continue; }
      if (!(price > 0 && price < 100000)) { problems.push(`row ${i + 2}: price "${c[ci.price]}"`); continue; }
      try { await checkMerchant(db, sup); } catch (e) { problems.push(`row ${i + 2}: ${msg(e)}`); continue; }
      const url = ci.url >= 0 && c[ci.url] && validSupplierUrl(sup, c[ci.url]) ? c[ci.url] : undefined;
      const existing = (await listLinks(db)).find(l => l.rateKey === key && l.supplier === sup);
      const pack = ci.pack >= 0 && Number(c[ci.pack]) > 0 ? Number(c[ci.pack]) : existing?.packQuantity ?? 1;
      const vat = ci.vat >= 0 && c[ci.vat] ? /^(y|yes|true|1|inc)/i.test(c[ci.vat]) : existing?.vatIncluded ?? false;
      await upsertLink(db, { rateKey: key, supplier: sup as SupplierCode, url: url ?? existing?.url ?? supplierHome(sup), packQuantity: pack, vatIncluded: vat, active: true }, actor);
      const link = (await listLinks(db)).find(l => l.rateKey === key && l.supplier === sup)!;
      await recordObservation(db, link, { ok: true, packPrice: price });
      imported++;
    }
    done();
    return { ok: true as const, imported, problems: problems.slice(0, 20) };
  } catch (e) { return { ok: false as const, message: msg(e) }; }
}

/**
 * Edit a material's price (or clear the edit with null) and choose which price quotes use:
 * the edited price or the website price. Saved as a new version of the company rates – nothing is deleted.
 */
export async function saveMaterialPrice(rateKey: string, price: number | null, use: "EDITED" | "WEBSITE") {
  try {
    const actor = await requireCatalogueAdmin();
    const db = await ready();
    const base = defaultRateBook.materials[rateKey];
    if (!base) throw new StoreError("Unknown material");
    if (price !== null && !(Number.isFinite(price) && price >= 0 && price <= 1_000_000)) throw new StoreError("Enter a price in pounds.");
    if (use !== "EDITED" && use !== "WEBSITE") throw new StoreError("Choose the edited or the website price.");
    const set = await latestRateSet(db);
    const current = (set?.overrides ?? {}) as Record<string, unknown>;
    const materials = { ...((current.materials ?? {}) as Record<string, unknown>) };
    const choice = { ...((current.materialChoice ?? {}) as Record<string, unknown>) };
    if (price === null) { delete materials[rateKey]; delete choice[rateKey]; }
    else { materials[rateKey] = { price: Math.round(price * 100) / 100 }; choice[rateKey] = use; }
    const what = price === null ? "edit cleared" : `£${price.toFixed(2)}, using the ${use === "EDITED" ? "edited" : "website"} price`;
    await saveRateSet(db, set?.version ?? 0, { ...current, materials, materialChoice: choice }, `Material price – ${base.name}: ${what}`.slice(0, 500), actor);
    done(); revalidatePath("/dashboard/rates");
    return { ok: true as const };
  } catch (e) { return { ok: false as const, message: msg(e) }; }
}

/**
 * "Find & link everything": one step of the bulk search. Takes the materials with no live link (merchant products only,
 * A–Z after `after`), looks each up at the merchants that sell it, links the clear matches and leaves the rest as
 * products found to confirm. Runs for about 40 seconds; the page calls it again until `done`.
 */
export async function linkAllStep(after: string) {
  try {
    const actor = await requireCatalogueAdmin();
    const db = await ready();
    if (!(await suggestionsReady(db))) throw new StoreError(NEW_MERCHANTS);
    const { rates } = await companyRates();
    const linked = new Set((await listLinks(db, true)).map(l => l.rateKey));
    // Materials already found (waiting for you to confirm) aren't searched again – only the ones not found yet.
    // (A material whose only finds were poor name matches is searched again with the newer search words.)
    const found = new Set((await listSuggestions(db)).filter(x => x.score >= 0.5).map(x => x.rateKey));
    const todo = Object.keys(rates.materials).filter(k => priceSourceOf(k) === "PRODUCT" && !linked.has(k) && !found.has(k)).sort();
    const queue = todo.filter(k => k > after), t0 = Date.now();
    let last = after, linkedNow = 0, toConfirm = 0, notFound = 0;
    const notes: string[] = [];
    while (queue.length && Date.now() - t0 < 40_000) {
      const batch = queue.splice(0, 3);
      const results = await Promise.all(batch.map(k => findAndLink(db, { key: k, ...rates.materials[k] }, actor).catch(e => ({ linked: false as const, found: 0, tried: [e instanceof Error ? e.message : "error"] }))));
      results.forEach((r, i) => {
        if (r.linked) linkedNow++; else if (r.found) toConfirm++; else { notFound++; if (notes.length < 8) notes.push(`${rates.materials[batch[i]].name}: ${r.tried.slice(-1)[0] ?? "not found"}`); }
      });
      last = batch[batch.length - 1];
    }
    if (linkedNow || toConfirm) done();
    return { ok: true as const, after: last, left: queue.length, total: todo.length, linked: linkedNow, toConfirm, notFound, notes, done: !queue.length };
  } catch (e) { return { ok: false as const, message: msg(e) }; }
}

/**
 * Confirm the good matches in one go: for every material with no live link, the best product found (pack size read
 * from its name, a reasonable name match, price per unit 0.4–2.5 × ours) becomes its link. `preview` only counts.
 * The rest stay under "Found" to check one by one.
 */
export async function acceptGoodMatches(preview: boolean) {
  try {
    const actor = await requireCatalogueAdmin();
    const db = await ready();
    const { rates } = await companyRates();
    const linked = new Set((await listLinks(db, true)).map(l => l.rateKey));
    const byKey = new Map<string, Awaited<ReturnType<typeof listSuggestions>>>();
    for (const s of await listSuggestions(db)) if (!linked.has(s.rateKey) && rates.materials[s.rateKey]) byKey.set(s.rateKey, [...(byKey.get(s.rateKey) ?? []), s]);
    // Prices you've typed yourself count as checked; the rate book's own estimates don't.
    const ov = (await latestRateSet(db).catch(() => null))?.overrides as { materials?: Record<string, unknown> } | undefined;
    const edited = new Set(Object.keys(ov?.materials ?? {}));
    const picks = [...byKey].map(([k, list]) => bestGoodMatch(list, rates.materials[k].price, rates.materials[k].unit, 0.5, rates.materials[k].confirmed === false && !edited.has(k))).filter((x): x is NonNullable<typeof x> => !!x);
    const why = { NAME: 0, PACK: 0, PRICE: 0, NO_PRICE: 0 };
    const picked = new Set(picks.map(p => p.rateKey));
    for (const [k, list] of byKey) if (!picked.has(k)) why[whyNotGood(list, rates.materials[k].price, rates.materials[k].unit)]++;
    if (preview) return { ok: true as const, count: picks.length, waiting: byKey.size, why };
    let n = 0;
    for (const s of picks) {
      await upsertLink(db, { rateKey: s.rateKey, supplier: s.supplier, url: s.url, packQuantity: s.packGuess, vatIncluded: true, active: true }, actor);
      if (s.packPrice) { const link = (await listLinks(db)).find(l => l.rateKey === s.rateKey && l.supplier === s.supplier); if (link) await recordObservation(db, link, { ok: true, packPrice: s.packPrice, imageUrl: s.imageUrl ?? undefined }); }
      n++;
    }
    done();
    return { ok: true as const, count: n, waiting: byKey.size - n, why };
  } catch (e) { return { ok: false as const, message: msg(e) }; }
}
