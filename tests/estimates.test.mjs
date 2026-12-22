// Budget estimates ("assumption quotes"): the additive migration, copying a previous job's stage costs, only the area
// of the previous job's address, totals and the client range, who can see one, and that nothing is ever deleted.
// In-memory PostgreSQL (PGlite).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { typescriptLoader } from './helpers/load-typescript.mjs';

const require = createRequire(import.meta.url);
const { PGlite } = require('@electric-sql/pglite');
const pg = new PGlite();
const wrap = c => ({ query: async (text, params = []) => (await c.query(text, params)).rows });
const db = { ...wrap(pg), transaction: fn => pg.transaction(tx => fn(wrap(tx))) };
const load = typescriptLoader();
const est = load('app/lib/takeoff/estimates.ts');
const es = load('app/lib/takeoff/estimate-store.ts');
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('ok -', name); };

const dir = new URL('../prisma/migrations/', import.meta.url);
const all = readdirSync(dir).filter(n => /^\d{14}_/.test(n) && n >= '20261101' && n < '20261217200000' && !/project_details|more_suppliers/.test(n)).sort();
for (const m of all) await pg.exec(readFileSync(new URL(`${m}/migration.sql`, dir), 'utf8'));
const MIG = readFileSync(new URL('20261217200000_estimates/migration.sql', dir), 'utf8');

// A previous, accepted loft job with a published client breakdown and photos.
const [q] = await db.query(`INSERT INTO "TakeoffQuote" ("reference", "clientName", "clientEmail", "siteAddress", "status", "publishedVersion", "acceptedAt", "createdBy")
  VALUES ('Q000050', 'Old Client', 'old@client.com', '12 Secret Road\nLondon SW18 2AB', 'ACCEPTED', 1, now(), 'office') RETURNING "id"::text AS "id"`);
const customer = { sections: [{ stage: 'Loft · Strip out', package: 'loft', days: 3, net: 2400 }, { stage: 'Loft · Steels', package: 'loft', days: 4, net: 9100.5 }, { stage: 'Loft · Nothing', net: 0 }],
  scopeItems: [{ stage: 'Loft · Steels', text: 'Two steels on padstones.' }], scope: ['Rear dormer.', 'Shower room.'] };
await db.query(`INSERT INTO "TakeoffQuoteVersion" ("quoteId", "version", "input", "result", "customer", "rates", "prices", "reason", "createdBy")
  VALUES ($1::uuid, 1, $2::jsonb, $3::jsonb, $4::jsonb, '{}', '{}', 'x', 'office')`, [q.id, JSON.stringify({ packages: { loft: { enabled: true }, kitchen: { enabled: false } } }), JSON.stringify({ totals: { gross: 50000 }, programme: { weeks: 9.6 } }), JSON.stringify(customer)]);
await db.query(`INSERT INTO "TakeoffJobPhoto" ("quoteId", "url", "caption", "stage", "visibleToClient", "favourite", "hidden", "uploadedBy") VALUES
  ($1::uuid, 'https://utfs.io/f/a.jpg', 'Dormer framed', 'Loft', true, true, false, 'o'), ($1::uuid, 'https://utfs.io/f/b.jpg', 'Hidden one', 'Loft', true, false, true, 'o')`, [q.id]).catch(e => { throw new Error('photo insert: ' + e.message); });

await test('migration is additive and runs twice', async () => {
  assert.equal(await es.estimatesReady(db), false);
  await pg.exec(MIG); await pg.exec(MIG);
  assert.equal(await es.estimatesReady(db), true);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM "TakeoffQuote"`))[0].n, 1);
  assert.doesNotMatch(MIG, /\bDROP\b|\bDELETE\b|\bTRUNCATE\b/i);
});

await test('case jobs: accepted jobs with packages, weeks and visible photo count', async () => {
  const list = await es.listCaseJobs(db);
  assert.equal(list.length, 1); assert.deepEqual(list[0].packages, ['loft']); assert.equal(list[0].photos, 1); assert.equal(list[0].area, 'SW18');
});

await test('copying a case: stage costs (zero stages left out), notes, area only, hidden photos left out', async () => {
  const c = await es.caseDetails(db, q.id, (s) => s.split(' · ')[1]);
  assert.deepEqual(c.lines.map(l => [l.label, l.net]), [['Opening up', 2400], ['Structural steels', 9100.5]]);
  assert.match(c.lines[1].note, /structural engineer/, 'plain-English what & why');
  assert.equal(c.area, 'SW18'); assert.ok(!JSON.stringify(c).includes('Secret') && !JSON.stringify(c).includes('Old Client'));
  assert.deepEqual(c.photos.map(p => p.url), ['https://utfs.io/f/a.jpg']);
});

await test('area helper never returns the street', () => {
  assert.equal(est.caseArea('1 High St, Croydon CR0 1AA'), 'CR0');
  assert.equal(est.caseArea('Flat 2, 5 The Lane, Kingston'), 'Kingston');
  assert.equal(est.caseArea('5 The Lane'), '');
});

await test('totals, VAT and the rounded client range', () => {
  const t = est.estimateTotals({ lines: [{ net: 2400 }, { net: 9100.5 }], vatRate: 20, rangePct: 10 });
  assert.equal(t.net, 11500.5); assert.equal(t.vat, 2300.1); assert.equal(t.gross, 13800.6);
  assert.equal(t.low, 12400); assert.equal(t.high, 15200);
});

await test('standard explanations: loft gets Building Control, party wall and engineer; a bathroom no party wall', () => {
  const loft = est.defaultSections('LOFT').map(s => s.title), bath = est.defaultSections('BATHROOM').map(s => s.title);
  for (const x of ['Building Control', 'Party wall agreement', 'Structural engineer', 'Drawings and planning']) assert.ok(loft.includes(x), x);
  assert.ok(!bath.includes('Party wall agreement'));
});

await test('conservation area: planning section says permission is needed, and switches back', () => {
  const plan = (c) => est.defaultSections('LOFT', c).find(s => s.title === 'Drawings and planning').body;
  assert.match(plan(true), /not permitted development/); assert.match(plan(true), /tile or slate/);
  assert.match(plan(false), /permitted development and don't need planning/);
  assert.equal(est.planningText('LOFT', false), plan(false)); assert.equal(est.planningText('LOFT', true), plan(true));
  assert.match(est.planningText('KITCHEN', true), /may need planning permission/);
  assert.equal(est.estimateSchema.parse({ clientName: 'x' }).conservation, false);
});

await test('plain-English wording: stages joined by what they are to a homeowner; unknown stages keep their name and notes', () => {
  const w = load('app/lib/takeoff/estimate-wording.ts');
  const lines = est.linesFromCase({ sections: [{ stage: 'Steel beams', net: 2000 }, { stage: 'Beam preparation', net: 500 }, { stage: 'Electrical first fix', net: 900 }, { stage: 'Electrical second fix', net: 600 }, { stage: 'Pond liner', net: 300 }],
    scopeItems: [{ stage: 'Pond liner', text: 'Butyl liner.' }] }, s => s);
  assert.deepEqual(lines.map(l => [l.label, l.net]), [['Structural steels', 2500], ['Electrics', 1500], ['Pond liner', 300]]);
  assert.equal(lines[2].note, 'Butyl liner.');
  assert.equal(w.describeStage('Flat roof structure').title, 'Building the new shape');
  assert.equal(w.describeStage('Floor boarding').title, 'The new floor');
  assert.match(w.defaultIntro('LOFT', 'Sam'), /^Dear Sam,/);
  assert.ok(w.suggestedExtras('LOFT').every(x => x.net === 0 && x.note));
  const e = est.estimateSchema.parse({ clientName: 'x', extras: [{ label: 'Wardrobes', net: 1800 }], lines: [{ label: 'a', net: 1000 }] });
  assert.equal(est.estimateTotals(e).net, 1000, 'extras are never in the total');
  assert.equal(e.caseStudy.house, '');
});

let id;
await test('create, edit, references in order; drafts are not shown to the client', async () => {
  const a = await es.createEstimate(db, { clientName: 'New Client', clientEmail: 'New@Client.com ', projectType: 'LOFT', sections: est.defaultSections('LOFT') }, 'office@2a.co.uk');
  const b = await es.createEstimate(db, { clientName: 'Second' }, 'office@2a.co.uk');
  assert.equal(a.reference, 'E000001'); assert.equal(b.reference, 'E000002'); id = a.id;
  const c = await es.caseDetails(db, q.id, s => s);
  const row = await es.getEstimate(db, id);
  await es.updateEstimate(db, id, { ...row.data, lines: c.lines, caseStudy: { quoteId: q.id, title: 'Loft in SW18', area: 'SW18', summary: 'Went well.', weeks: 10, photos: c.photos.map(p => ({ url: p.url, caption: p.caption })) } });
  const saved = await es.getEstimate(db, id);
  assert.equal(saved.clientEmail, 'new@client.com'); assert.equal(saved.gross, 13800.6); assert.equal(saved.caseQuoteId, q.id); assert.equal(saved.data.caseStudy.photos.length, 1);
  assert.equal((await es.listClientEstimates(db, 'new@client.com')).length, 0);
});

await test('rejects bad input: http photos, negative prices, bad email', async () => {
  const row = await es.getEstimate(db, id);
  await assert.rejects(es.updateEstimate(db, id, { ...row.data, caseStudy: { ...row.data.caseStudy, photos: [{ url: 'http://x.com/a.jpg' }] } }));
  await assert.rejects(es.updateEstimate(db, id, { ...row.data, lines: [{ label: 'x', net: -5 }] }));
  await assert.rejects(es.updateEstimate(db, id, { ...row.data, clientEmail: 'nope' }));
});

await test('sent: the client sees it (case-insensitive email); seen and request are recorded once', async () => {
  await es.markEstimateSent(db, id);
  const mine = await es.listClientEstimates(db, 'NEW@client.com');
  assert.equal(mine.length, 1); assert.equal((await es.listClientEstimates(db, 'old@client.com')).length, 0);
  await es.markEstimateViewed(db, id); const v1 = (await es.getEstimate(db, id)).viewedAt;
  await es.markEstimateViewed(db, id); assert.equal(+(await es.getEstimate(db, id)).viewedAt, +v1);
  await es.markEstimateRequested(db, id); assert.ok((await es.getEstimate(db, id)).requestedAt);
});

await test('linking the full quote that follows, and unlinking', async () => {
  await es.linkEstimateQuote(db, id, q.id); assert.equal((await es.getEstimate(db, id)).linkedQuoteId, q.id);
  await es.linkEstimateQuote(db, id, null); assert.equal((await es.getEstimate(db, id)).linkedQuoteId, null);
});

await test('withdraw hides it from the client but keeps it; it can no longer be edited or sent', async () => {
  await es.withdrawEstimate(db, id);
  assert.equal((await es.listClientEstimates(db, 'new@client.com')).length, 0);
  const row = await es.getEstimate(db, id); assert.equal(row.status, 'WITHDRAWN'); assert.ok(row.withdrawnAt);
  await assert.rejects(es.updateEstimate(db, id, row.data), /can't be changed/);
  await assert.rejects(es.markEstimateSent(db, id), /can't be sent/);
  assert.equal((await es.listEstimates(db)).length, 2);
});

test('case-study wording never carries the previous client\'s name, contact details or "0 items"', () => {
  const { scrubCaseText, linesFromCase } = load('app/lib/takeoff/estimates.ts');
  assert.equal(scrubCaseText('Exact position confirmed on site with Cara before work starts.', 'Cara Goodbody'), 'Exact position confirmed on site with the client before work starts.');
  assert.equal(scrubCaseText('Hang 0 FD30 fire doors with closers to the protected stair; fit skirting (33.93 m²).', ''), 'Fit skirting (33.93 m²).');
  assert.ok(!/07903|@/.test(scrubCaseText('Call Cara on 07903 095967 or cara@example.com.', 'Cara Goodbody')));
  const lines = linesFromCase({ sections: [{ stage: 'Odd stage', net: 100 }], scopeItems: [{ stage: 'Odd stage', text: 'Agreed with Cara Goodbody on site.' }] }, s => s, 'Cara Goodbody');
  assert.ok(!/Cara|Goodbody/.test(JSON.stringify(lines)));
});

console.log(`\n${passed} passed`);
