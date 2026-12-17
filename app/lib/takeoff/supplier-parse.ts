// Merchant registry and page parsing for supplier prices (pure – no network, so it can be tested).
// Prices come from the public product page (schema.org Product / Offer JSON-LD, or standard price meta tags).
// Automatic product finding uses each merchant's public search page, only where robots.txt allows it.

export const SUPPLIERS = {
  SELCO: { name: "Selco", hosts: ["www.selcobw.com", "selcobw.com"], search: "https://www.selcobw.com/search?q={q}", product: /\/product\/|-\d{4,}$|\/p\//i },
  BUILDER_DEPOT: { name: "Builder Depot", hosts: ["www.builderdepot.co.uk", "builderdepot.co.uk"], search: "https://www.builderdepot.co.uk/catalogsearch/result/?q={q}", product: /\.html$/i },
  TOOLSTATION: { name: "Toolstation", hosts: ["www.toolstation.com", "toolstation.com"], search: "https://www.toolstation.com/search?q={q}", product: /\/p\d{3,}$/i },
  SCREWFIX: { name: "Screwfix", hosts: ["www.screwfix.com", "screwfix.com"], search: "https://www.screwfix.com/search?search={q}", product: /\/p\/[^/]+\/\d+/i },
  TRAVIS_PERKINS: { name: "Travis Perkins", hosts: ["www.travisperkins.co.uk", "travisperkins.co.uk"], search: "https://www.travisperkins.co.uk/search?text={q}", product: /\/p\/\d+/i },
  WICKES: { name: "Wickes", hosts: ["www.wickes.co.uk", "wickes.co.uk"], search: "https://www.wickes.co.uk/search?text={q}", product: /\/p\/\d+/i },
  JEWSON: { name: "Jewson", hosts: ["www.jewson.co.uk", "jewson.co.uk"], search: "https://www.jewson.co.uk/search?text={q}", product: /\/p\/[^/]+|_\d{5,}/i },
  B_AND_Q: { name: "B&Q", hosts: ["www.diy.com", "diy.com"], search: "https://www.diy.com/search?term={q}", product: /\.prd$|\/departments\/.+_BQ/i },
  MKM: { name: "MKM", hosts: ["www.mkmbs.co.uk", "mkmbs.co.uk"], search: "https://www.mkmbs.co.uk/search?q={q}", product: /\/p\/|\/product\//i },
  CITY_PLUMBING: { name: "City Plumbing", hosts: ["www.cityplumbing.co.uk", "cityplumbing.co.uk"], search: "https://www.cityplumbing.co.uk/search?text={q}", product: /\/p\/[^/]+/i },
  CEF: { name: "CEF", hosts: ["www.cef.co.uk", "cef.co.uk"], search: "https://www.cef.co.uk/search?q={q}", product: /\/catalogue\/products\//i },
  TOPPS_TILES: { name: "Topps Tiles", hosts: ["www.toppstiles.co.uk", "toppstiles.co.uk"], search: "https://www.toppstiles.co.uk/search?q={q}", product: /\.html$|\/p\//i },
  FH_BRUNDLE: { name: "F H Brundle (steel)", hosts: ["www.fhbrundle.co.uk", "fhbrundle.co.uk"], search: "https://www.fhbrundle.co.uk/search?q={q}", product: /^\/products\/\d{6,}/i },
  VICTORIAN_PLUMBING: { name: "Victorian Plumbing", hosts: ["www.victorianplumbing.co.uk", "victorianplumbing.co.uk"], search: "https://www.victorianplumbing.co.uk/search?q={q}", product: /^\/[a-z0-9-]+$/i },
  JJ_ROOFING: { name: "JJ Roofing Supplies", hosts: ["www.jjroofingsupplies.co.uk", "jjroofingsupplies.co.uk"], search: "https://www.jjroofingsupplies.co.uk/catalogsearch/result/?q={q}", product: /^\/[a-z0-9-]+\/$/i },
} as const;
export type SupplierId = keyof typeof SUPPLIERS;
export const SUPPLIER_IDS = Object.keys(SUPPLIERS) as SupplierId[];
export const supplierName = (s: string) => SUPPLIERS[s as SupplierId]?.name ?? s;
export const supplierHome = (s: SupplierId) => `https://${SUPPLIERS[s].hosts[0]}/`;
export const searchUrl = (s: SupplierId, q: string) => SUPPLIERS[s].search.replace("{q}", encodeURIComponent(q));

export function validSupplierUrl(supplier: string, url: string) {
  const s = SUPPLIERS[supplier as SupplierId];
  if (!s) return false;
  try { const u = new URL(url); return u.protocol === "https:" && (s.hosts as readonly string[]).includes(u.hostname); } catch { return false; }
}

/** Every JSON-LD object on the page (flattening @graph and arrays). */
function jsonLd(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const visit = (node: unknown) => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== "object") return;
    const o = node as Record<string, unknown>;
    out.push(o);
    if (o["@graph"]) visit(o["@graph"]);
    if (o.itemListElement) visit(o.itemListElement);
    if (o.item && typeof o.item === "object") visit(o.item);
  };
  for (const m of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) { try { visit(JSON.parse(m[1])); } catch { /* ignore broken blocks */ } }
  return out;
}
const isType = (o: Record<string, unknown>, t: string) => (Array.isArray(o["@type"]) ? o["@type"] : [o["@type"]]).includes(t);

/** The single product price on a product page; ranges and several different prices are rejected. */
export function extractPrice(html: string): number {
  const found: number[] = [];
  const add = (v: unknown) => { const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[£,\s]/g, "")) : NaN; if (Number.isFinite(n) && n > 0 && n < 100000) found.push(Math.round(n * 100) / 100); };
  for (const o of jsonLd(html)) if (isType(o, "Product")) {
    const offers = Array.isArray(o.offers) ? o.offers : [o.offers];
    for (const off of offers) if (off && typeof off === "object") {
      const of = off as Record<string, unknown>;
      if (of.priceCurrency && of.priceCurrency !== "GBP") continue;
      if (of["@type"] === "AggregateOffer") continue; // a range, not a price
      add(of.price ?? (of.priceSpecification as Record<string, unknown> | undefined)?.price);
    }
  }
  if (!found.length) {
    for (const m of html.matchAll(/<meta\b[^>]*(?:itemprop\s*=\s*["']price["']|property\s*=\s*["'](?:product:price:amount|og:price:amount)["'])[^>]*>/gi)) {
      const c = m[0].match(/content\s*=\s*["']([^"']+)["']/i); if (c) add(c[1]);
    }
  }
  // F H Brundle shows its ex-VAT price on the product block (data-pmprice), not in JSON-LD.
  if (!found.length) {
    const pm = [...html.matchAll(/class\s*=\s*["']full_product["'][^>]*?data-pmprice\s*=\s*["'](?:&pound;|£)?\s*([\d.,]+)["']/gi)];
    for (const m of pm) add(m[1]);
  }
  const unique = [...new Set(found)];
  if (!unique.length) throw new Error("No price found on the page");
  if (unique.length > 1) throw new Error(`Several prices on the page (${unique.slice(0, 4).join(", ")}): link the exact product variant`);
  return unique[0];
}

/** Product image from og:image or JSON-LD (https only). */
export function extractImage(html: string): string | undefined {
  const og = html.match(/<meta\b[^>]*property\s*=\s*["']og:image["'][^>]*>/i)?.[0].match(/content\s*=\s*["']([^"']+)["']/i)?.[1];
  const ld = html.match(/"image"\s*:\s*"(https:[^"]+)"/)?.[1];
  const url = og ?? ld;
  return url && /^https:\/\//.test(url) && url.length < 1000 ? url : undefined;
}

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
export function extractName(html: string): string | undefined {
  for (const o of jsonLd(html)) if (isType(o, "Product") && typeof o.name === "string") return decode(o.name).slice(0, 300);
  const og = html.match(/<meta\b[^>]*property\s*=\s*["']og:title["'][^>]*>/i)?.[0].match(/content\s*=\s*["']([^"']+)["']/i)?.[1];
  const title = og ?? html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1];
  return title ? decode(title).split(/ [|–-] /)[0].slice(0, 300) : undefined;
}

/** Product page links on a search results page: JSON-LD ItemList first, then links matching the merchant's product URL pattern. */
export function productLinks(html: string, supplier: SupplierId, base: string, max = 5): string[] {
  const s = SUPPLIERS[supplier];
  const out: string[] = [];
  const push = (href: unknown) => {
    if (typeof href !== "string" || out.length >= max) return;
    try {
      const u = new URL(decode(href), base); u.hash = ""; u.search = "";
      if (u.protocol === "https:" && (s.hosts as readonly string[]).includes(u.hostname) && s.product.test(u.pathname) && !out.includes(u.toString())) out.push(u.toString());
    } catch { /* ignore */ }
  };
  for (const o of jsonLd(html)) { if (isType(o, "ListItem") || isType(o, "Product")) push(o.url ?? (o.item as Record<string, unknown> | undefined)?.url); }
  for (const m of html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["']/gi)) push(m[1]);
  return out;
}

// ---------------------------------------------------------------- Matching

const STOP = new Set(["the", "and", "with", "for", "per", "of", "x", "mm", "m", "kg", "pack", "each", "inc", "incl", "to", "in", "a", "–", "-", "&"]);
// "18mm", "2440mm", "3.6m", "25kg" count as the number itself, so "18 mm" and "18mm" match.
const words = (s: string) => s.toLowerCase().replace(/[×]/g, " x ").replace(/[^a-z0-9. ]+/g, " ").split(/\s+/).map(w => w.replace(/^(\d+(?:\.\d+)?)(mm|m|kg|l|ltr|w|a)$/, "$1").replace(/\.$/, "")).filter(w => w && !STOP.has(w));
const numbers = (s: string) => new Set((s.replace(/,/g, "").match(/\d+(?:\.\d+)?/g) ?? []).map(Number).filter(n => n > 0));

/** How well a merchant product name matches our material (0–1): shared words, plus sizes / numbers that agree. */
export function matchScore(ours: string, theirs: string): number {
  const a = new Set(words(ours)), b = new Set(words(theirs));
  if (!a.size || !b.size) return 0;
  const shared = [...a].filter(w => b.has(w) || [...b].some(x => x.length > 4 && (x.startsWith(w) || w.startsWith(x)))).length;
  const na = numbers(ours), nb = numbers(theirs);
  const numShare = na.size ? [...na].filter(n => nb.has(n) || nb.has(n * 1000) || nb.has(n / 1000)).length / na.size : 0.5;
  const clash = na.size > 0 && nb.size > 0 && numShare === 0 ? 0.25 : 0;
  return Math.max(0, Math.min(1, (shared / a.size) * 0.7 + numShare * 0.3 - clash));
}

/** Search words for a material: drop pack descriptions and brackets; sizes the way merchants write them ("47 x 100mm"). */
export const searchTerms = (name: string) => name.replace(/\([^)]*\)/g, " ").replace(/\b(supplied|fitted|allowance|client|per|set|pack|with brackets|standard price)\b/gi, " ")
  .replace(/[–—]/g, " ").replace(/\s*×\s*/g, " x ")
  // sheet sizes in metres the way merchants list them: "2.44 x 1.22 m" → "2440 x 1220mm"
  .replace(/\b(\d\.\d{1,3}) x (\d\.\d{1,3})\s*m\b/g, (_, a, b) => `${Math.round(Number(a) * 1000)} x ${Math.round(Number(b) * 1000)}mm`)
  .replace(/\b(\d+(?:\.\d+)?) (mm|kg)\b/g, "$1$2")
  .replace(/(?<!x )\b(\d+(?:\.\d+)?) x (\d+(?:\.\d+)?)\b(?! x)(?!\s*mm)(?!mm)/g, "$1 x $2mm").replace(/\s+/g, " ").trim().slice(0, 80);

/**
 * Which merchants to look in for a material, best first, from what it is (its key and name). Structural steel only at
 * the steel stockholder; electrical at CEF / Toolstation / Screwfix; plumbing at City Plumbing; roofing at JJ Roofing…
 */
export function merchantsFor(key: string, name: string): SupplierId[] {
  // Screwfix doesn't allow automatic reading (robots.txt), so it is never searched; B&Q, MKM and Wickes back up the rest.
  const k = key.toLowerCase(), n = name.toLowerCase();
  if (/^(ub_|uc_|pfc_|shs_|rhs_|chs_|angle_|flat_bar_|flatbar_|plate_\d|beam_|column_weld|holding_down|flitch_plate|steel_)/.test(k)) return ["FH_BRUNDLE"];
  if (/^(lead_|rf_|rooftile_|roofwin_|flat_|slate_|tile_concrete|tile_clay|ridge|dry_|eaves|batten|breather|roof_window|grp_|epdm|felt)/.test(k) || /\b(lead|slate|ridge|roof)\b/.test(n)) return ["JJ_ROOFING", "SELCO", "BUILDER_DEPOT", "MKM", "TRAVIS_PERKINS"];
  if (/^(acc_|elmisc_|te_|te3c_|dist_|light_|contain_|swa_|mcb|rcbo|rcd|cu_|cable|socket|switch|downlight|elec_|meter_|mf_junction|earth_rod|outdoor_socket|smoke_alarm)/.test(k)) return ["CEF", "TOOLSTATION", "B_AND_Q", "SELCO"];
  if (/^(fit_|valve_|trap_|waste_|soil_|ug_|mdpe_|radval_|rad_k|towelrail_|designer_rad|heat_|pipe_|elbow|tee_|boiler|cylinder|radiator|flue_|condensate|magnetic|inhibitor|isolating)/.test(k)) return ["CITY_PLUMBING", "TOOLSTATION", "SELCO", "B_AND_Q", "BUILDER_DEPOT"];
  if (/^(sanit_|basin|wc_|bath|shower|tap_)/.test(k)) return ["VICTORIAN_PLUMBING", "CITY_PLUMBING", "TOOLSTATION", "B_AND_Q"];
  if (/^(tile_|tiling_|trim_|wall_tile|floor_tile|grout|tile_adhesive)/.test(k)) return ["TOPPS_TILES", "TOOLSTATION", "SELCO", "B_AND_Q"];
  if (/^(screw_|fixing_|nail_|adh_|connector_|bolt_|threaded_rod|iron_|hinge|handle|deco_|paint_)/.test(k)) return ["TOOLSTATION", "SELCO", "B_AND_Q", "WICKES"];
  if (/^(idoor_|firedoor_|door_|win_|extdoor_|exdoor_|window_)/.test(k)) return ["WICKES", "SELCO", "B_AND_Q", "TRAVIS_PERKINS", "JEWSON"];
  if (/^(kit_|kitpart_|floor_|land_|fence|drainage_)/.test(k)) return ["WICKES", "B_AND_Q", "SELCO", "TOOLSTATION", "BUILDER_DEPOT"];
  return ["SELCO", "BUILDER_DEPOT", "MKM", "TRAVIS_PERKINS", "JEWSON", "TOOLSTATION", "B_AND_Q"];
}

/** Units where one product is one of ours unless its name says otherwise (a sheet, a bag, a box…). */
const SINGLE_UNITS = new Set(["each", "sheet", "bag", "roll", "tin", "box", "pack", "set", "kit", "pair", "tub", "drum", "item", "length", "pallet", "skip", "load", "week", "day"]);

/**
 * The best found product for a material, if it's a good enough match to accept in bulk: a reasonable name match, the
 * pack size read from its name (or one product = one of ours for "each", "sheet", "bag"… units), and a price per our
 * unit within 0.4–2.5 × our price (ex VAT). Highest score, then cheapest. `why` says what stopped the others.
 */
export function bestGoodMatch<T extends { score: number; packPrice: number | null; packGuess: number; packSure: boolean; supplier?: string }>(found: T[], ourPrice: number, unit = "each", minScore = 0.5, estimated = false): T | null {
  return goodMatches(found, ourPrice, unit, minScore, estimated)[0] ?? null;
}
/** `estimated`: our price is only an estimate (never checked), so a close name match is trusted over it – the merchant
 *  price may be 0.2–5 × ours when the name matches well (score ≥ 0.65); otherwise 0.4–2.5 ×. */
export function goodMatches<T extends { score: number; packPrice: number | null; packGuess: number; packSure: boolean; supplier?: string }>(found: T[], ourPrice: number, unit = "each", minScore = 0.5, estimated = false) {
  const single = SINGLE_UNITS.has(unit.toLowerCase());
  const pack = (f: T) => (f.packSure && f.packGuess > 0 ? f.packGuess : single ? 1 : 0);
  const exVat = (f: T) => (f.packPrice ?? 0) / (f.supplier === "SELCO" ? 1 : 1.2);
  const inRange = (f: T) => { if (ourPrice <= 0) return true; const r = exVat(f) / pack(f) / ourPrice; return (r >= 0.4 && r <= 2.5) || (estimated && f.score >= 0.65 && r >= 0.2 && r <= 5); };
  const ok = found.filter(f => f.score >= minScore && f.packPrice && f.packPrice > 0 && pack(f) > 0 && inRange(f));
  ok.sort((a, b) => b.score - a.score || exVat(a) / pack(a) - exVat(b) / pack(b));
  return ok.map(f => ({ ...f, packGuess: pack(f) }));
}
/** Why a material's found products weren't accepted in bulk: the first rule they all fail. */
export function whyNotGood(found: { score: number; packPrice: number | null; packGuess: number; packSure: boolean; supplier?: string }[], ourPrice: number, unit = "each", minScore = 0.5): "NAME" | "PACK" | "PRICE" | "NO_PRICE" {
  if (!found.some(f => f.packPrice && f.packPrice > 0)) return "NO_PRICE";
  if (!found.some(f => f.score >= minScore)) return "NAME";
  const single = SINGLE_UNITS.has(unit.toLowerCase());
  if (!found.some(f => f.score >= minScore && ((f.packSure && f.packGuess > 0) || single))) return "PACK";
  return "PRICE";
}

/**
 * A found product is linked straight away (no confirming) only when it's clearly the same thing: a close name match,
 * a pack size read from its name, and a price per our unit within a third to three times our own price.
 */
export function autoLinkable(f: { score: number; packPrice: number | null; packGuess: number; packSure: boolean }, ourPrice: number) {
  if (!(f.score >= 0.72) || !f.packSure || !(f.packPrice && f.packPrice > 0) || !(f.packGuess > 0)) return false;
  const perUnit = f.packPrice / f.packGuess;
  return ourPrice <= 0 || (perUnit >= ourPrice / 3 && perUnit <= ourPrice * 3);
}

/**
 * How many of our units one merchant pack holds, read from the product name, e.g. "Pack of 10", "2.4 m² pack", "25 kg".
 * Returns 1 (and sure = false) when the name doesn't say – the admin confirms before the link is used.
 */
export function guessPack(name: string, unit: string): { quantity: number; sure: boolean } {
  const n = name.toLowerCase().replace(/,/g, "");
  const num = (re: RegExp) => { const m = n.match(re); return m ? Number(m[1]) : 0; };
  if (unit === "m2") { const q = num(/(\d+(?:\.\d+)?)\s*(?:m²|m2|sq\.? ?m|square met)/); if (q) return { quantity: q, sure: true }; }
  if (unit === "m") { const q = num(/(\d+(?:\.\d+)?)\s*m(?:etre)?s?\b(?!m)/); if (q && q < 100) return { quantity: q, sure: true }; }
  if (unit === "each" || unit === "set" || unit === "box" || unit === "length" || unit === "sheet" || unit === "bag" || unit === "pair") {
    const q = num(/(?:pack|box|bag|tub) of (\d+)/) || num(/(\d+)\s*(?:pack|pk)\b/) || num(/\bx\s?(\d+)\b(?!\s*mm)/);
    if (q && q < 10000) return { quantity: q, sure: true };
    return { quantity: 1, sure: !(unit === "box" ? /\b(pack|pk)\b/ : /\b(pack|box|pk)\b/).test(n) };
  }
  return { quantity: 1, sure: false };
}

// ---------------------------------------------------------------- robots.txt

/** Is `path` allowed for any robot under robots.txt (User-agent: * groups; longest matching rule wins)? */
export function robotsAllows(robots: string, path: string): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  let cur: (typeof groups)[number] | null = null, lastWasAgent = false;
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2].trim();
    if (key === "user-agent") { if (!cur || !lastWasAgent) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(val.toLowerCase()); lastWasAgent = true; continue; }
    lastWasAgent = false;
    if (cur && (key === "allow" || key === "disallow")) cur.rules.push({ allow: key === "allow", path: val });
  }
  const rules = groups.filter(g => g.agents.includes("*")).flatMap(g => g.rules).filter(r => r.path);
  const toRe = (p: string) => new RegExp("^" + p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));
  let best: { allow: boolean; len: number } | null = null;
  for (const r of rules) if (toRe(r.path).test(path) && (!best || r.path.length > best.len || (r.path.length === best.len && r.allow))) best = { allow: r.allow, len: r.path.length };
  return best ? best.allow : true;
}
