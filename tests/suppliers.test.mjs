// Merchant registry, price / name / link parsing, matching, pack sizes and robots.txt – no network.
import assert from 'node:assert/strict';
import { typescriptLoader } from './helpers/load-typescript.mjs';

const load = typescriptLoader();
const p = load('app/lib/takeoff/supplier-parse.ts');
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('ok -', name); };

test('only https pages on the merchant’s own site', () => {
  assert.ok(p.validSupplierUrl('SCREWFIX', 'https://www.screwfix.com/p/x/12345'));
  assert.ok(p.validSupplierUrl('TOOLSTATION', 'https://www.toolstation.com/x/p12345'));
  assert.ok(!p.validSupplierUrl('SCREWFIX', 'http://www.screwfix.com/p/x/1'));
  assert.ok(!p.validSupplierUrl('SCREWFIX', 'https://www.screwfix.com.evil.com/p/x/1'));
  assert.ok(!p.validSupplierUrl('NOPE', 'https://www.screwfix.com/'));
  assert.ok(p.SUPPLIER_IDS.length >= 12);
});

const page = (name, price, extra = '') => `<html><head><script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'Product', name, offers: { '@type': 'Offer', price, priceCurrency: 'GBP' } })}</script>${extra}</head></html>`;
test('price, name and image from the product page', () => {
  const h = page('Gyproc WallBoard 12.5mm 2400 x 1200mm', '11.98', '<meta property="og:image" content="https://img.example/x.jpg">');
  assert.equal(p.extractPrice(h), 11.98);
  assert.equal(p.extractName(h), 'Gyproc WallBoard 12.5mm 2400 x 1200mm');
  assert.equal(p.extractImage(h), 'https://img.example/x.jpg');
  assert.throws(() => p.extractPrice('<html></html>'), /No price/);
  const two = `<script type="application/ld+json">${JSON.stringify([{ '@type': 'Product', offers: [{ price: 5, priceCurrency: 'GBP' }, { price: 7, priceCurrency: 'GBP' }] }])}</script>`;
  assert.throws(() => p.extractPrice(two), /Several prices/);
});

test('product links from a search page (JSON-LD list and plain links), own site only', () => {
  const ld = `<script type="application/ld+json">${JSON.stringify({ '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', url: 'https://www.screwfix.com/p/board/123456' }] })}</script>`;
  const html = ld + '<a href="/p/other-board/654321?ref=x">b</a><a href="/c/boards">cat</a><a href="https://evil.com/p/x/1">x</a>';
  assert.deepEqual(p.productLinks(html, 'SCREWFIX', 'https://www.screwfix.com/search?search=board'), ['https://www.screwfix.com/p/board/123456', 'https://www.screwfix.com/p/other-board/654321']);
});

test('name matching prefers the same product and size', () => {
  const ours = 'Plasterboard 12.5 mm 2.4 × 1.2 m';
  const good = p.matchScore(ours, 'British Gypsum Gyproc Plasterboard Tapered Edge 2400 x 1200 x 12.5mm');
  const wrongSize = p.matchScore(ours, 'Plasterboard 9.5mm 1800 x 900mm');
  const other = p.matchScore(ours, 'Dulux Trade Vinyl Matt White 10L');
  assert.ok(good > wrongSize && good > other, `${good} ${wrongSize} ${other}`);
  assert.ok(good >= 0.6 && other < 0.3);
  assert.equal(p.searchTerms('Carpet & underlay – budget (supplied & fitted)'), 'Carpet & underlay budget');
});

test('pack sizes from the product name', () => {
  assert.deepEqual(p.guessPack('Laminate flooring 8mm 2.13m² pack', 'm2'), { quantity: 2.13, sure: true });
  assert.deepEqual(p.guessPack('Drywall screws 3.5 x 38mm pack of 1000', 'each'), { quantity: 1000, sure: true });
  assert.deepEqual(p.guessPack('Gripfill 350ml', 'each'), { quantity: 1, sure: true });
  assert.equal(p.guessPack('Wall ties box', 'each').sure, false);
  assert.deepEqual(p.guessPack('MDF torus skirting 4.2m', 'm'), { quantity: 4.2, sure: true });
});

test('robots.txt is respected', () => {
  const r = 'User-agent: *\nDisallow: /search\nAllow: /search/help\nDisallow: /*?sort=\n\nUser-agent: BadBot\nDisallow: /';
  assert.equal(p.robotsAllows(r, '/search?search=osb'), false);
  assert.equal(p.robotsAllows(r, '/search/help'), true);
  assert.equal(p.robotsAllows(r, '/p/board/1'), true);
  assert.equal(p.robotsAllows(r, '/c/boards?sort=price'), false);
  assert.equal(p.robotsAllows('', '/anything'), true);
});

test('JJ Roofing: own site only, product pages end in a slash', () => {
  assert.ok(p.validSupplierUrl('JJ_ROOFING', 'https://www.jjroofingsupplies.co.uk/code-4-lead-roll/'));
  assert.ok(!p.validSupplierUrl('JJ_ROOFING', 'https://www.selcobw.com/code-4-lead-roll/'));
  const html = '<a href="/code-5-lead-390mm-x-6m-15inch-roofing-lead-roll/">Lead</a><a href="/customer/account/login/x">x</a><a href="https://www.jjroofingsupplies.co.uk/catalogsearch/result/?q=lead">s</a>';
  assert.deepEqual(p.productLinks(html, 'JJ_ROOFING', 'https://www.jjroofingsupplies.co.uk/catalogsearch/result/?q=lead'), ['https://www.jjroofingsupplies.co.uk/code-5-lead-390mm-x-6m-15inch-roofing-lead-roll/']);
  assert.equal(p.supplierName('JJ_ROOFING'), 'JJ Roofing Supplies');
  assert.ok(p.validSupplierUrl('FH_BRUNDLE', 'https://www.fhbrundle.co.uk/products/301220320346'));
  assert.ok(p.validSupplierUrl('VICTORIAN_PLUMBING', 'https://www.victorianplumbing.co.uk/type-22-compact-600mm-high-double-convector-radiator-various-sizes-d610k?preSelected=true&sku=D610K'));
  assert.equal(p.extractPrice('<script type="application/ld+json">{"@context":"https://schema.org/","@type":"Product","name":"600 x 1000mm Double Panel Radiator - Type 22","offers":{"@type":"Offer","priceCurrency":"GBP","price":164.94}}</script>'), 164.94, 'Victorian Plumbing product price (inc VAT)');
  assert.equal(p.extractPrice('<div class="full_product" data-product="301220320346" data-unit_qty="1" data-uos_description="EACH" data-pmprice="&pound;94.50"><div>'), 94.5, 'F H Brundle ex-VAT product price');
  // Their product pages carry the inc-VAT price in a meta tag.
  assert.equal(p.extractPrice('<meta property="product:price:amount" content="659.700001"/>'), 659.7);
});

const srv = load('app/lib/takeoff/supplier.server.ts');
const selcoFetch = items => async url => {
  const u = new URL(url);
  assert.equal(u.hostname, 'www.selcobw.com'); assert.equal(u.pathname, '/graphql');
  const v = JSON.parse(u.searchParams.get('variables'));
  return new Response(JSON.stringify({ data: { fredhopperSearch: { items: items(v.search_term) } } }), { status: 200, headers: { 'content-type': 'application/json' } });
};
await (async () => {
  const items = term => [
    { name: 'Concrete Padstone 440 x 140 x 215mm', url_key: 'concrete-padstone-440-x-140-x-215mm', price: '£35.50', price_incl_tax: '£42.60' },
    { name: 'Concrete Padstone 440 x 215 x 102mm', url_key: 'concrete-padstone-440-x-215-x-102mm', price: '£30.50', price_incl_tax: '£36.60', _thumburl: 'https://www.selcobw.com/i.jpg' },
  ].filter(() => /padstone/.test(term));
  const r = await srv.fetchSupplierPrice({ supplier: 'SELCO', url: 'https://www.selcobw.com/concrete-padstone-440-x-215-x-102mm' }, selcoFetch(items));
  assert.equal(r.price, 30.5); assert.equal(r.exVat, true); assert.equal(r.imageUrl, 'https://www.selcobw.com/i.jpg');
  await assert.rejects(srv.fetchSupplierPrice({ supplier: 'SELCO', url: 'https://www.selcobw.com/concrete-padstone-999' }, selcoFetch(items)), /not found/);
  await assert.rejects(srv.selcoPrice('https://evil.com/concrete-padstone-440-x-215-x-102mm', selcoFetch(items)), /Only https Selco/);
  // One size of a product sold in several lengths: the link ends ?sku=…, read from Selco's product data (inc VAT ÷ 1.2).
  const productFetch = async url => {
    const u = new URL(url); const v = JSON.parse(u.searchParams.get('variables'));
    assert.equal(v.k, 'graded-roof-batten-treated-50-x-25mm-2-x-1-020062099p');
    return new Response(JSON.stringify({ data: { products: { items: [{ name: 'Graded Roof Batten', sku: '020062099P', price_range: { minimum_price: { final_price: { value: 4.79 } } },
      variants: [{ product: { sku: '020062093', name: 'Batten 4.2m', price_range: { minimum_price: { final_price: { value: 4.79 } } } } }, { product: { sku: '020062094', name: 'Batten 4.8m', price_range: { minimum_price: { final_price: { value: 5.47 } } } } }] }] } } }), { status: 200 });
  };
  const v48 = await srv.selcoPrice('https://www.selcobw.com/graded-roof-batten-treated-50-x-25mm-2-x-1-020062099p?sku=020062094', productFetch);
  assert.equal(v48.price, 4.56); assert.equal(v48.exVat, true);
  await assert.rejects(srv.selcoPrice('https://www.selcobw.com/graded-roof-batten-treated-50-x-25mm-2-x-1-020062099p?sku=999', productFetch), /no longer sold/);
  // An ex-VAT Selco price on a link saved as "VAT included" is turned into the inc-VAT pack price, so the unit price stays right.
  const seen = [];
  const db = { query: async (sql, params = []) => {
    if (/FROM "TakeoffSupplierLink"/.test(sql)) return [{ id: '00000000-0000-0000-0000-000000000001', rateKey: 'padstone', supplier: 'SELCO', url: 'https://www.selcobw.com/concrete-padstone-440-x-215-x-102mm', packQuantity: 1, vatIncluded: true, active: true }];
    if (/INSERT INTO "TakeoffPriceObservation"/.test(sql)) { seen.push(params); return [{ id: 'x' }]; }
    return [];
  } };
  const res = await srv.refreshSupplierPrices(db, 5, selcoFetch(items), 1);
  assert.equal(res.ok, 1);
  assert.equal(Number(seen[0][4]), 36.6); assert.ok(Math.abs(Number(seen[0][5]) - 30.5) < 0.001);
  passed++; console.log('ok - Selco prices come from their product search (ex VAT), matched on the exact product address');
})();

{ // Bulk linking: right merchants, merchant-style sizes, and only clear matches linked without asking.
  assert.equal(p.searchTerms('C16 treated timber 47 × 50'), 'C16 treated timber 47 x 50mm');
  assert.equal(p.searchTerms('Steel beam 203 × 133 × 30 UB (S355)'), 'Steel beam 203 x 133 x 30 UB');
  assert.deepEqual(p.merchantsFor('ub_203x133x30', 'Steel beam'), ['FH_BRUNDLE']);
  assert.equal(p.merchantsFor('rcbo_b32_a', 'RCBO')[0], 'CEF'); assert.equal(p.merchantsFor('lead_code4_150', 'Code 4 lead')[0], 'JJ_ROOFING');
  assert.equal(p.merchantsFor('fit_push_fit_15_elbow_90', 'Push-fit elbow')[0], 'CITY_PLUMBING'); assert.equal(p.merchantsFor('timber_c16_47x50', 'C16 treated timber')[0], 'SELCO');
  assert.ok(p.autoLinkable({ score: 0.8, packPrice: 4.2, packGuess: 3.6, packSure: true }, 1.08), '3.6 m length at £4.20 = £1.17/m');
  assert.ok(!p.autoLinkable({ score: 0.8, packPrice: 42, packGuess: 1, packSure: true }, 1.08), 'price far off: ask');
  assert.ok(!p.autoLinkable({ score: 0.6, packPrice: 4.2, packGuess: 3.6, packSure: true }, 1.08), 'weak name match: ask');
  assert.ok(!p.autoLinkable({ score: 0.9, packPrice: 4.2, packGuess: 1, packSure: false }, 1.08), 'pack size not read: ask');
  assert.ok(!p.merchantsFor('acc_antique_brass_1_gang_2_way_switch', 'switch').includes('SCREWFIX'), 'Screwfix blocks robots – never searched');
  assert.equal(p.searchTerms('MDF 18 mm 2.44 × 1.22 m'), 'MDF 18mm 2440 x 1220mm', 'sheet sizes as merchants list them');
  assert.ok(p.matchScore('MDF 18 mm 2.44 × 1.22 m', 'General Purpose MDF Sheet - 18 x 1220 x 2440mm') >= 0.6, '18 mm = 18mm, 2.44 m = 2440mm');
  const f = [{ score: 0.6, packPrice: 3.6, packGuess: 3, packSure: true, id: 'a' }, { score: 0.9, packPrice: 9, packGuess: 1, packSure: true, id: 'b' }, { score: 0.95, packPrice: 50, packGuess: 1, packSure: true, id: 'c' }, { score: 0.99, packPrice: 1, packGuess: 1, packSure: false, id: 'd' }];
  assert.equal(p.bestGoodMatch(f, 1.0, 'm').id, 'a', 'price-sane, pack read (ex VAT)'); assert.equal(p.bestGoodMatch(f, 7.5, 'm').id, 'b'); assert.equal(p.bestGoodMatch([f[3]], 1, 'm'), null, 'per-metre needs the length read');
  assert.equal(p.bestGoodMatch([f[3]], 0.9, 'each').id, 'd', 'each: one product = one item');
  const far = [{ score: 0.8, packPrice: 12, packGuess: 1, packSure: true, id: 'e' }];
  assert.equal(p.bestGoodMatch(far, 3, 'each'), null, 'checked price: 3.3 × is too far'); assert.equal(p.bestGoodMatch(far, 3, 'each', 0.5, true).id, 'e', 'estimated price: a strong name match wins'); assert.equal(p.whyNotGood([f[2]], 1, 'each'), 'PRICE'); assert.equal(p.whyNotGood([{ score: 0.2, packPrice: 1, packGuess: 1, packSure: true }], 1), 'NAME');
  passed++; console.log('ok - bulk linking: merchants by material, sizes as merchants write them, only clear matches linked');
}

console.log(`\n${passed} supplier tests passed`);
