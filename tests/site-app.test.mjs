// Site app: induction (RAMS) signed before check-in and re-signed when it changes, material requests from site,
// purchase orders PO000100+ with requests moving with them, timesheets, purchase order emails and payment
// reminder days – against in-memory PostgreSQL (PGlite). No application database is used.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { typescriptLoader } from './helpers/load-typescript.mjs';

const require = createRequire(import.meta.url);
const { PGlite } = require('@electric-sql/pglite');
const load = typescriptLoader();
const store = load('app/lib/takeoff/store.ts');
const jobs = load('app/lib/takeoff/jobs-store.ts');
const site = load('app/lib/takeoff/site-store.ts');
const { siteRams } = load('app/lib/takeoff/site-rams.ts');
const { poText, poHtml, poSubject } = load('app/lib/takeoff/purchase-orders.ts');
const ts = load('app/lib/takeoff/timesheets.ts');
const { remindPaymentToday } = load('app/lib/takeoff/jobs.ts');

const pg = new PGlite();
const wrap = c => ({ query: async (text, params = []) => (await c.query(text, params)).rows });
const db = { ...wrap(pg), transaction: fn => pg.transaction(tx => fn(wrap(tx))) };
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('ok -', name); };
const rejects = async (p, re) => { await assert.rejects(p, e => re.test(String(e.message ?? e))); };
const mig = n => readFileSync(new URL(`../prisma/migrations/${n}/migration.sql`, import.meta.url), 'utf8');

await pg.exec(mig('20261101120000_add_takeoff_quotes'));
await pg.exec(mig('20261102120000_add_takeoff_jobs'));
await pg.exec(mig('20261206120000_price_runs_notices'));
const q = await store.createQuote(db, { clientName: 'Jane', clientEmail: 'jane@example.com', siteAddress: '4 Emerson Drive' }, { input: {}, result: { totals: { gross: 1000 } }, customer: { gross: 1000 }, rates: {}, prices: {} }, 'admin');
const Q = q.id;
const [w] = await db.query(`INSERT INTO "TakeoffWorker" ("name") VALUES ('Ardit Builder') RETURNING "id"::text AS id`);

await test('before the update: everything reads empty and check-in is not blocked', async () => {
  assert.equal(await site.siteAppReady(db), false);
  assert.deepEqual(await site.listMaterialRequests(db, { quoteId: Q }), []);
  assert.equal(await site.hasSigned(db, Q, w.id, 'x'), true);
  await rejects(site.addMaterialRequest(db, Q, { item: 'Plasterboard', quantity: 1, unit: 'sheet', neededBy: null, note: '' }, { workerId: w.id, name: 'Ardit', kind: 'WORKER' }), /20261207120000_site_app/);
});
await pg.exec(mig('20261207120000_site_app'));

const docs = { risks: [{ title: 'Work at height', before: 12, controls: ['Scaffold with handrails'] }, { title: 'Dust', before: 6, controls: ['On-tool extraction'] }],
  methods: [{ title: 'Scaffold', ppe: ['Hard hat', 'Boots'], competence: 'CISRS' }, { title: 'Strip-out', ppe: ['Boots', 'FFP3 mask'], competence: 'Trained' }],
  zones: [{ level: 'RED', area: 'Under the scaffold', controls: ['Barrier'] }], holdPoints: ['Building Control before concrete'] };
const company = { name: '2A', siteManager: 'Ensi', siteManagerPhone: '0790', healthSafetyLead: '', firstAider: 'Ardit', workingHours: '08:00–17:30' };

await test('RAMS: this job\'s risks, PPE once each, a stable hash that changes with the content', () => {
  const r = siteRams(docs, { siteAddress: '4 Emerson Drive', reference: 'Q000101', company });
  assert.match(r.title, /Emerson Drive/);
  const text = JSON.stringify(r.sections);
  assert.match(text, /Work at height: Scaffold with handrails/);
  assert.equal(r.sections.find(s => /PPE/.test(s.heading)).items.filter(x => x === 'Boots').length, 1);
  assert.ok(r.sections[0].items[0].includes('Ensi – 0790'));
  assert.equal(siteRams(docs, { siteAddress: '4 Emerson Drive', reference: 'Q000101', company }).hash, r.hash);
  assert.notEqual(siteRams(docs, { siteAddress: '4 Emerson Drive', reference: 'Q000101', company, accessNotes: 'Key in the safe' }).hash, r.hash);
});

await test('induction: name needed; signed once per RAMS version; logged internally', async () => {
  await rejects(site.signInduction(db, Q, w.id, 'Ardit', 'h1', ' a '), /full name/);
  assert.equal(await site.hasSigned(db, Q, w.id, 'h1'), false);
  await site.signInduction(db, Q, w.id, 'Ardit', 'h1', 'Ardit  Builder');
  await site.signInduction(db, Q, w.id, 'Ardit', 'h1', 'Ardit Builder');
  assert.equal(await site.hasSigned(db, Q, w.id, 'h1'), true);
  assert.equal(await site.hasSigned(db, Q, w.id, 'h2'), false, 'a changed RAMS is signed again');
  const list = await site.listInductions(db, { quoteId: Q });
  assert.equal(list.length, 1); assert.equal(list[0].signedName, 'Ardit Builder');
  assert.equal((await jobs.listEvents(db, Q, true)).filter(e => e.kind === 'INDUCTION').length, 0, 'not shown to the client');
});

let reqId;
await test('material request from site: office notice, internal event, validation', async () => {
  await rejects(site.addMaterialRequest(db, Q, { item: 'x', quantity: 1, unit: '', neededBy: null, note: '' }, { workerId: w.id, name: 'Ardit', kind: 'WORKER' }), /what you need/);
  await rejects(site.addMaterialRequest(db, Q, { item: 'Plasterboard', quantity: 0, unit: '', neededBy: null, note: '' }, { workerId: w.id, name: 'Ardit', kind: 'WORKER' }), /how many/);
  const r = await site.addMaterialRequest(db, Q, { item: '12.5mm plasterboard', quantity: 10, unit: 'sheets', neededBy: '2027-01-12', note: 'Kitchen' }, { workerId: w.id, name: 'Ardit', kind: 'WORKER' }, 'Q000101');
  reqId = r.id;
  assert.equal(r.status, 'OPEN'); assert.equal(r.neededBy, '2027-01-12'); assert.equal(r.quantity, 10);
  const [n] = await db.query(`SELECT "title", "href" FROM "AdminNotice"`);
  assert.match(n.title, /Ardit needs 10 sheets 12.5mm plasterboard/); assert.match(n.href, /tab=orders/);
  assert.equal((await site.listMaterialRequests(db, { open: true })).length, 1);
});

await test('purchase orders: PO000100 then PO000101; requests move with the order; nothing deleted', async () => {
  await rejects(site.createPurchaseOrder(db, Q, { supplier: 'Selco', supplierEmail: '', deliverTo: '', neededBy: null, note: '', lines: [] }, 'admin'), /at least one/);
  const po = await site.createPurchaseOrder(db, Q, { supplier: 'Selco Enfield', supplierEmail: 'orders@selco.test', deliverTo: '4 Emerson Drive', neededBy: '2027-01-12', note: '',
    lines: [{ description: '12.5mm plasterboard', quantity: 10, unit: 'sheets', requestId: reqId }, { description: 'Bonding coat', quantity: 4, unit: 'bags', price: 12.5, itemKey: 'k', stage: 'S' }] }, 'admin');
  assert.equal(po.number, 'PO000100'); assert.equal(po.status, 'DRAFT'); assert.equal(po.total, 50); assert.equal(po.lines.length, 2);
  const po2 = await site.createPurchaseOrder(db, Q, { supplier: 'Brundle', supplierEmail: '', deliverTo: '', neededBy: null, note: '', lines: [{ description: 'UB', quantity: 1, unit: 'each' }] }, 'admin');
  assert.equal(po2.number, 'PO000101');
  await site.setPurchaseOrderStatus(db, Q, po.id, 'SENT', 'admin');
  let [r] = await site.listMaterialRequests(db, { quoteId: Q });
  assert.equal(r.status, 'ORDERED'); assert.equal(r.poId, po.id);
  await site.setPurchaseOrderStatus(db, Q, po.id, 'DELIVERED', 'admin');
  [r] = await site.listMaterialRequests(db, { quoteId: Q });
  assert.equal(r.status, 'DELIVERED');
  const got = await site.getPurchaseOrder(db, po.id);
  assert.ok(got.sentAt && got.deliveredAt);
  await site.setPurchaseOrderStatus(db, Q, po2.id, 'CANCELLED', 'admin');
  assert.equal((await site.listPurchaseOrders(db, Q)).length, 2, 'a cancelled order is kept');
});

await test('purchase order email: items, delivery, contact, order number; text escaped in HTML', () => {
  const po = { number: 'PO000100', supplier: 'Selco', deliverTo: '4 Emerson Drive', neededBy: '2027-01-12', note: 'Call <first>', lines: [{ description: 'Plasterboard & screws', quantity: 10, unit: 'sheets' }], jobReference: 'Q000101' };
  const co = { name: '2A Construction', registeredName: '2A Construction Ltd', address: 'London', phone: '0790', email: 'a@b.c', siteManager: 'Ensi', siteManagerPhone: '0790 1' };
  assert.match(poSubject(po, co), /PO000100 – 2A Construction – needed Tue 12 Jan 2027/);
  const t = poText(po, co);
  assert.match(t, /1\. Plasterboard & screws – 10 sheets/); assert.match(t, /Deliver to: 4 Emerson Drive/); assert.match(t, /Site contact: Ensi \(0790 1\)/);
  assert.ok(!/£/.test(t), 'our prices are not sent');
  const h = poHtml(po, co);
  assert.match(h, /Plasterboard &amp; screws/); assert.match(h, /Call &lt;first&gt;/);
});

await test('timesheets: days counted as pay is, cost at the day rate, job-price days not costed', () => {
  const at = s => new Date(s);
  const ci = [
    { workerId: 'a', quoteId: 'J1', kind: 'IN', at: at('2027-01-11T08:00:00Z') }, { workerId: 'a', quoteId: 'J1', kind: 'OUT', at: at('2027-01-11T16:30:00Z') },
    { workerId: 'a', quoteId: 'J1', kind: 'IN', at: at('2027-01-12T08:00:00Z') }, { workerId: 'a', quoteId: 'J1', kind: 'OUT', at: at('2027-01-12T11:00:00Z') },
    { workerId: 'a', quoteId: 'J1', kind: 'IN', at: at('2027-01-13T08:00:00Z') },
    { workerId: 'b', quoteId: 'J2', kind: 'IN', at: at('2027-01-11T08:00:00Z') }, { workerId: 'b', quoteId: 'J2', kind: 'OUT', at: at('2027-01-11T17:00:00Z') },
    { workerId: 'a', quoteId: 'J1', kind: 'IN', at: at('2027-01-18T08:00:00Z') },
  ];
  assert.equal(ts.weekStart('2027-01-14'), '2027-01-11'); assert.equal(ts.weekStart('2027-01-17'), '2027-01-11');
  const sheet = ts.weekSheet(ci, '2027-01-11', (wk, j) => (j === 'J2' ? null : 200));
  const a = sheet.find(x => x.workerId === 'a'), b = sheet.find(x => x.workerId === 'b');
  assert.equal(a.days, 2.5); assert.equal(a.cost, 500); assert.equal(a.missingOut, 1); assert.equal(a.rows.length, 3, 'next week not included');
  assert.equal(a.hours, 11.5);
  assert.equal(b.cost, 0); assert.equal(b.unpriced, 1);
  assert.equal(ts.workedDays(ci, 'J1'), 3.5);
  assert.equal(ts.pricedLabourDays([{ kind: 'LABOUR', days: 3, gang: [{ trade: 'X', n: 2 }, { trade: 'Y', n: 1 }] }, { kind: 'LABOUR', days: 2, excluded: true, gang: [] }, { kind: 'MATERIAL', days: 9 }]), 9);
});

await test('payment reminders: 3 days before, on the day, day after, a week after, then weekly', () => {
  const due = '2027-01-15';
  const days = ['2027-01-11', '2027-01-12', '2027-01-15', '2027-01-16', '2027-01-17', '2027-01-22', '2027-01-25', '2027-01-29'];
  assert.deepEqual(days.filter(d => remindPaymentToday(due, d)), ['2027-01-12', '2027-01-15', '2027-01-16', '2027-01-22', '2027-01-29']);
});

await test('variations can be stored as job requests once the check is widened', async () => {
  await pg.exec(mig('20261207130000_variation_requests'));
  const r = await jobs.addAction(db, Q, { kind: 'VARIATION', title: 'Extra socket', detail: 'Price: £100.00 + VAT at 20% = £120.00 including VAT', dueDate: null }, 'admin');
  assert.ok(r.id);
  const [a] = (await jobs.listActions(db, Q)).filter(x => x.kind === 'VARIATION');
  assert.equal(a.title, 'Extra socket');
});

console.log(`\n${passed} passed`);
