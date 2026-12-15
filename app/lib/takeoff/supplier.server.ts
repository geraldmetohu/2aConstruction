import "server-only";
import { addSuggestion, countLinksDue, linksDue, listLinks, materialsToSearch, recordObservation, suggestionsReady, upsertLink, type Db, type LinkRow, type SupplierCode } from "./store";
import {
  autoLinkable, extractImage, extractName, extractPrice, guessPack, matchScore, merchantsFor, productLinks, robotsAllows, searchTerms, searchUrl, SUPPLIER_IDS, supplierName, validSupplierUrl,
  type SupplierId,
} from "./supplier-parse";

export { extractImage, extractPrice, validSupplierUrl } from "./supplier-parse";

const UA = "2AConstruction-PriceCheck/2.0 (weekly trade price check; contact via 2aconstruction.co.uk)";
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// robots.txt per host, cached for the run.
const robotsCache = new Map<string, Promise<string>>();
async function allowed(url: string, fetcher: typeof fetch) {
  const u = new URL(url);
  if (!robotsCache.has(u.host)) robotsCache.set(u.host, fetcher(`${u.origin}/robots.txt`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(10000), cache: "no-store" })
    .then(r => (r.ok ? r.text() : "")).catch(() => ""));
  return robotsAllows(await robotsCache.get(u.host)!, u.pathname + u.search);
}

async function getPage(url: string, supplier: string, fetcher: typeof fetch) {
  if (!validSupplierUrl(supplier, url)) throw new Error(`Only https ${supplierName(supplier)} links are allowed`);
  if (!(await allowed(url, fetcher))) throw new Error(`${supplierName(supplier)}'s robots.txt does not allow automated reading of this page – use a price list import or enter the price by hand`);
  const res = await fetcher(url, { redirect: "follow", cache: "no-store", signal: AbortSignal.timeout(15000), headers: { "User-Agent": UA, Accept: "text/html", "Accept-Language": "en-GB" } });
  if (res.status === 403 || res.status === 429) throw new Error(`${supplierName(supplier)} blocked the automatic check (${res.status}) – import their price list or enter the price by hand`);
  if (!res.ok) throw new Error(`Supplier page returned ${res.status}`);
  if (res.url && !validSupplierUrl(supplier, res.url)) throw new Error("Redirected away from the supplier site");
  return (await res.text()).slice(0, 3_000_000);
}

// Selco draws its product pages in the browser, so the price is read from Selco's own product search instead:
// search for the words in the product's address and take the product with exactly that address. Price ex VAT.
const SELCO_QUERY = "query fredhopperSearch($search_term:String!,$page:Int){fredhopperSearch(search_term:$search_term,page:$page){items{name url_key price price_incl_tax _thumburl}}}";
const money = (s: unknown) => { const n = Number(String(s ?? "").replace(/[£,\s]/g, "")); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null; };
type SelcoItem = { name: string; url_key: string; price: string; price_incl_tax: string; _thumburl?: string };
async function selcoSearch(term: string, fetcher: typeof fetch = fetch, attempt = 0): Promise<SelcoItem[]> {
  const q = new URL("https://www.selcobw.com/graphql");
  q.searchParams.set("query", SELCO_QUERY); q.searchParams.set("operationName", "fredhopperSearch");
  q.searchParams.set("variables", JSON.stringify({ search_term: term.slice(0, 80), page: 1 }));
  const res = await fetcher(q.toString(), { cache: "no-store", signal: AbortSignal.timeout(15000), headers: { "User-Agent": UA, Accept: "application/json" } });
  // Too many requests: Selco asks us to slow down – wait and try again (twice) before giving up on this product.
  if (res.status === 429 && attempt < 2) { await sleep(4000 * (attempt + 1)); return selcoSearch(term, fetcher, attempt + 1); }
  if (res.status === 403 || res.status === 429) throw new Error(`Selco blocked the automatic check (${res.status}) – import the price list or enter the price by hand`);
  if (!res.ok) throw new Error(`Selco search returned ${res.status}`);
  const j = await res.json() as { data?: { fredhopperSearch?: { items?: SelcoItem[] } } };
  return j.data?.fredhopperSearch?.items ?? [];
}
// Selco's product data by address – used for one size of a product sold in several sizes (link ends ?sku=…), and when
// the search can't find a product. These prices include VAT, so they are turned into ex-VAT prices (÷ 1.2).
const SELCO_PRODUCT = "query($k:String!){products(filter:{url_key:{eq:$k}}){items{__typename name sku small_image{url} price_range{minimum_price{final_price{value}}} ... on ConfigurableProduct{variants{product{sku name price_range{minimum_price{final_price{value}}}}}}}}}";
type SelcoProduct = { name: string; sku: string; small_image?: { url?: string }; price_range?: { minimum_price?: { final_price?: { value?: number } } }; variants?: { product: { sku: string; name: string; price_range?: { minimum_price?: { final_price?: { value?: number } } } } }[] };
async function selcoProduct(slug: string, fetcher: typeof fetch, attempt = 0): Promise<SelcoProduct | undefined> {
  const q = new URL("https://www.selcobw.com/graphql");
  q.searchParams.set("query", SELCO_PRODUCT); q.searchParams.set("variables", JSON.stringify({ k: slug }));
  const res = await fetcher(q.toString(), { cache: "no-store", signal: AbortSignal.timeout(15000), headers: { "User-Agent": UA, Accept: "application/json" } });
  if (res.status === 429 && attempt < 2) { await sleep(4000 * (attempt + 1)); return selcoProduct(slug, fetcher, attempt + 1); }
  if (res.status === 403 || res.status === 429) throw new Error(`Selco blocked the automatic check (${res.status}) – it will be tried again on the next run`);
  if (!res.ok) throw new Error(`Selco returned ${res.status}`);
  const j = await res.json() as { data?: { products?: { items?: SelcoProduct[] } } };
  return j.data?.products?.items?.[0];
}
const exVat = (inc?: number) => (inc && inc > 0 ? Math.round(inc / 1.2 * 100) / 100 : null);

export async function selcoPrice(url: string, fetcher: typeof fetch = fetch) {
  if (!validSupplierUrl("SELCO", url)) throw new Error("Only https Selco links are allowed");
  const u = new URL(url), slug = u.pathname.replace(/^\/+|\/+$/g, "").split("/").pop() ?? "", sku = u.searchParams.get("sku");
  if (!slug) throw new Error("Link the Selco product page");
  if (sku) {
    // One size of a product sold in several sizes / lengths.
    const p = await selcoProduct(slug, fetcher);
    if (!p) throw new Error("This product was not found on Selco – check the link");
    const v = p.variants?.find(x => x.product.sku.toLowerCase() === sku.toLowerCase());
    const price = exVat(v ? v.product.price_range?.minimum_price?.final_price?.value : p.sku.toLowerCase() === sku.toLowerCase() ? p.price_range?.minimum_price?.final_price?.value : undefined);
    if (!v && p.sku.toLowerCase() !== sku.toLowerCase()) throw new Error(`Size ${sku} is no longer sold on this Selco page – pick the size again`);
    if (!price) throw new Error("Selco shows no price for this size");
    const img = p.small_image?.url;
    return { price, imageUrl: img && /^https:\/\//.test(img) ? img : undefined, exVat: true };
  }
  const term = slug.replace(/-\d{6,}p?$/i, "").replace(/-/g, " ");
  const item = (await selcoSearch(term, fetcher)).find(i => i.url_key === slug);
  if (item) {
    const price = money(item.price);
    if (!price) throw new Error("Selco shows no price for this product (price on application)");
    return { price, imageUrl: item._thumburl && /^https:\/\//.test(item._thumburl) ? item._thumburl : undefined, exVat: true };
  }
  // Not in the first page of search results: read the product by its address instead.
  const p = await selcoProduct(slug, fetcher).catch(() => undefined);
  const price = exVat(p?.price_range?.minimum_price?.final_price?.value);
  if (!p || !price) throw new Error("This product was not found in Selco's search – check the link");
  return { price, imageUrl: undefined, exVat: true };
}

export async function fetchSupplierPrice(link: Pick<LinkRow, "supplier" | "url">, fetcher: typeof fetch = fetch) {
  if (link.supplier === "SELCO") return selcoPrice(link.url, fetcher);
  const html = await getPage(link.url, link.supplier, fetcher);
  return { price: extractPrice(html), imageUrl: extractImage(html) };
}

/** Check links not checked for `hours` hours. One request per product, a few at a time, a second apart. */
export async function refreshSupplierPrices(db: Db, limit = 40, fetcher: typeof fetch = fetch, hours = 20, parallel = 4, okOnly = false, notTriedHours?: number) {
  const due = await linksDue(db, hours, limit, okOnly, notTriedHours);
  const results: { rateKey: string; supplier: string; ok: boolean; price?: number; error?: string }[] = [];
  // Different merchants in each batch, so no one site gets more than a couple of requests at once.
  due.sort((a, b) => a.supplier.localeCompare(b.supplier));
  const order: typeof due = []; const by = new Map<string, typeof due>();
  for (const l of due) by.set(l.supplier, [...(by.get(l.supplier) ?? []), l]);
  while (order.length < due.length) for (const list of by.values()) { const l = list.shift(); if (l) order.push(l); }
  // No more than two requests at a time to any one merchant (Selco answers 429 "too many requests" otherwise).
  const busy = new Map<string, number>();
  const take = async (sup: string) => { while ((busy.get(sup) ?? 0) >= 2) await sleep(150); busy.set(sup, (busy.get(sup) ?? 0) + 1); };
  for (let i = 0; i < order.length; i += parallel) {
    await Promise.all(order.slice(i, i + parallel).map(async link => {
      await take(link.supplier);
      try {
        const r = await fetchSupplierPrice(link, fetcher);
        // Selco's search gives the ex-VAT price; keep it consistent with how the link was saved.
        const price = "exVat" in r && r.exVat && link.vatIncluded ? Math.round(r.price * 120) / 100 : r.price, imageUrl = r.imageUrl;
        await recordObservation(db, link, { ok: true, packPrice: price, imageUrl });
        results.push({ rateKey: link.rateKey, supplier: link.supplier, ok: true, price });
      } catch (e) {
        const error = e instanceof Error ? e.message : "Unknown error";
        await recordObservation(db, link, { ok: false, error });
        results.push({ rateKey: link.rateKey, supplier: link.supplier, ok: false, error });
      } finally { busy.set(link.supplier, (busy.get(link.supplier) ?? 1) - 1); }
    }));
    if (i + parallel < order.length) await sleep(parallel > 4 ? 400 : 1000);
  }
  return { checked: results.length, ok: results.filter(r => r.ok).length, results };
}

/**
 * Find a material on a merchant's site: search page → first few product pages → best name match.
 * Saves a suggestion (product, price, pack size guess) for the admin to confirm; never changes prices by itself.
 */
export async function findProduct(db: Db, material: { key: string; name: string; unit: string }, supplier: SupplierId, fetcher: typeof fetch = fetch) {
  const q = searchTerms(material.name);
  if (supplier === "SELCO") {
    // Selco: search through their product search and take the closest name.
    const items = await selcoSearch(q, fetcher);
    const scored = items.map(i => ({ ...i, score: matchScore(material.name, i.name) })).sort((a, b) => b.score - a.score);
    const top = scored[0];
    if (!top || top.score < 0.4) throw new Error(top ? `Closest match "${top.name}" is not close enough` : "No products found in the search results");
    const pack = guessPack(top.name, material.unit);
    const url = `https://www.selcobw.com/${top.url_key}`;
    await addSuggestion(db, { rateKey: material.key, supplier: "SELCO", url, productName: top.name, packPrice: money(top.price), imageUrl: top._thumburl ?? null, packGuess: pack.quantity, packSure: pack.sure, score: Math.round(top.score * 1000) / 1000 });
    return { url, name: top.name, price: money(top.price), score: top.score };
  }
  const html = await getPage(searchUrl(supplier, q), supplier, fetcher);
  const links = productLinks(html, supplier, searchUrl(supplier, q), 4);
  if (!links.length) throw new Error("No products found in the search results");
  let best: { url: string; name: string; price: number | null; image?: string; score: number } | null = null;
  for (const url of links) {
    await sleep(800);
    try {
      const page = await getPage(url, supplier, fetcher);
      const name = extractName(page) ?? "";
      const score = matchScore(material.name, name);
      let price: number | null = null; try { price = extractPrice(page); } catch { /* product without a single price */ }
      if (!best || score > best.score) best = { url, name, price, image: extractImage(page), score };
    } catch { /* skip this candidate */ }
  }
  if (!best || best.score < 0.4) throw new Error(best ? `Closest match "${best.name}" is not close enough` : "Could not read the product pages");
  const pack = guessPack(best.name, material.unit);
  await addSuggestion(db, { rateKey: material.key, supplier: supplier as SupplierCode, url: best.url, productName: best.name, packPrice: best.price, imageUrl: best.image ?? null, packGuess: pack.quantity, packSure: pack.sure, score: Math.round(best.score * 1000) / 1000 });
  return best;
}

/**
 * Look for a material at the merchants that sell it (best first) and link it: a clear match (close name, pack size
 * read from the name, sensible price) becomes the live link straight away; anything less is left as a product found
 * for you to confirm with one tap. Stops at the first merchant that links.
 */
export async function findAndLink(db: Db, m: { key: string; name: string; unit: string; price: number }, actor: string, fetcher: typeof fetch = fetch) {
  const tried: string[] = [];
  let found = 0;
  for (const s of merchantsFor(m.key, m.name)) {
    try {
      const best = await findProduct(db, m, s, fetcher);
      found++;
      const pack = guessPack(best.name, m.unit);
      if (autoLinkable({ score: best.score, packPrice: best.price, packGuess: pack.quantity, packSure: pack.sure }, m.price)) {
        await upsertLink(db, { rateKey: m.key, supplier: s as SupplierCode, url: best.url, packQuantity: pack.quantity, vatIncluded: true, active: true }, actor);
        const link = (await listLinks(db)).find(l => l.rateKey === m.key && l.supplier === s);
        if (link && best.price) await recordObservation(db, link, { ok: true, packPrice: best.price });
        return { linked: true as const, supplier: s, product: best.name, found, tried };
      }
      tried.push(`${supplierName(s)}: "${best.name}" needs your OK`);
    } catch (e) {
      tried.push(`${supplierName(s)}: ${e instanceof Error ? e.message : "error"}`);
      if (e instanceof Error && /robots|blocked/.test(e.message)) continue;
    }
  }
  return { linked: false as const, found, tried };
}

/** Rate keys for structural steel sections and plates (bought from a steel stockholder). */
export const isSteelKey = (k: string) => /^(ub_|uc_|pfc_|shs_|rhs_|chs_|angle_|flat_bar_|flatbar_|plate_\d|beam_|column_weld|holding_down|flitch_plate|steel_)/.test(k);

/**
 * The weekly run (every Monday, and Tuesday to finish): re-check every linked product not checked in the last 6 days,
 * then look for unlinked materials on the merchants chosen, until the time budget runs out.
 */
export async function monthlyPriceRun(db: Db, materials: { key: string; name: string; unit: string }[], opts: { budgetMs?: number; suppliers?: SupplierId[]; fetcher?: typeof fetch; recheckHours?: number; parallel?: number; retry?: boolean } = {}) {
  const t0 = Date.now(), budget = opts.budgetMs ?? 250_000, fetcher = opts.fetcher ?? fetch;
  // Weekly run: products not read for 6 days. "Update prices now": every product not read in the last 15 minutes.
  const hours = opts.recheckHours ?? 6 * 24, parallel = opts.parallel ?? 4, batch = parallel * 5;
  let checked = 0, updated = 0; const failed: string[] = [];
  // retry (Tuesday's run): also read again the products that gave no good price in that time – each one once.
  let rounds = opts.retry ? Math.ceil(await countLinksDue(db, hours, true) / batch) : Infinity;
  while (Date.now() - t0 < budget * 0.75 && rounds-- > 0) {
    const r = await refreshSupplierPrices(db, batch, fetcher, hours, parallel, !!opts.retry);
    checked += r.checked; updated += r.ok; failed.push(...r.results.filter(x => !x.ok).map(x => `${x.rateKey} (${supplierName(x.supplier)}): ${x.error}`));
    if (r.checked < batch) break;
  }
  const found: string[] = [], notFound: string[] = [];
  if (await suggestionsReady(db)) {
    for (const s of opts.suppliers ?? (["SELCO", "FH_BRUNDLE", "BUILDER_DEPOT", "JJ_ROOFING", "TOOLSTATION", "SCREWFIX", "WICKES", "TRAVIS_PERKINS", "TOPPS_TILES"] as SupplierId[])) {
      if (Date.now() - t0 > budget) break;
      // Structural steel (beams, columns, channels, angles, plates) is looked for at the steel stockholder only;
      // the builders' merchants get everything else.
      const pool = materials.map(m => m.key).filter(k => (s === "FH_BRUNDLE") === isSteelKey(k));
      const keys = await materialsToSearch(db, s as SupplierCode, pool, 25, 6);
      for (const key of keys) {
        if (Date.now() - t0 > budget) break;
        const m = materials.find(x => x.key === key)!;
        try { const b = await findProduct(db, m, s, fetcher); found.push(`${m.name} → ${supplierName(s)}: ${b.name}`); }
        catch (e) {
          notFound.push(`${m.name} (${supplierName(s)}): ${e instanceof Error ? e.message : "error"}`);
          if (e instanceof Error && /robots|blocked/.test(e.message)) break; // the site doesn't allow it – don't keep trying
        }
      }
    }
  }
  return { checked, updated, failed, found, notFound, remaining: Date.now() - t0 > budget };
}

export const supplierList = SUPPLIER_IDS.map(id => ({ id, name: supplierName(id) }));
