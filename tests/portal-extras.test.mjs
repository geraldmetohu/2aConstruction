// Client portal extras against in-memory PostgreSQL (PGlite) with the migrations applied: the client's
// professionals (and our Contacts list), which documents the client can see, the price split by trade,
// the price list for custom work and variations, and a project delete that leaves Contacts alone.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { typescriptLoader } from './helpers/load-typescript.mjs';

const require = createRequire(import.meta.url);
const { PGlite } = require('@electric-sql/pglite');
const load = typescriptLoader();
const store = load('app/lib/takeoff/store.ts');
const pros = load('app/lib/takeoff/professionals.ts');
const share = load('app/lib/takeoff/doc-share.ts');
const plist = load('app/lib/takeoff/price-list.ts');
const schema = load('app/lib/takeoff/schema.ts');
const engine = load('app/lib/takeoff/engine.ts');
const fmt = load('app/lib/takeoff/quote-format.ts');
const { defaultRateBook } = load('app/lib/takeoff/ratebook.ts');
const del = load('app/lib/takeoff/delete-store.ts');

const pg = new PGlite();
const wrap = c => ({ query: async (text, params = []) => (await c.query(text, params)).rows });
const db = { ...wrap(pg), transaction: fn => pg.transaction(tx => fn(wrap(tx))) };
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('ok -', name); };

// The original Contacts table (text id, as in the first migration) and the job migrations.
await pg.exec(`CREATE TYPE "Role" AS ENUM ('client','painter','groundwork','scaffolding','roofer','carpetner','plaster','plasterboard','electric','plumbing','gas','bricklayer','labour','materials','skip','architect','other');
  CREATE TABLE "Contact" ("id" TEXT NOT NULL PRIMARY KEY, "name" TEXT NOT NULL, "email" TEXT NOT NULL, "phone" TEXT NOT NULL, "role" "Role" NOT NULL, "description" TEXT NOT NULL, "address" TEXT NOT NULL, "price" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP);`);
const dir = new URL('../prisma/migrations/', import.meta.url);
assert.equal(await pros.professionalsReady(db), false);
for (const m of readdirSync(dir).filter(n => /^\d{14}_/.test(n) && n >= '20261101' && !/project_details|more_suppliers/.test(n)).sort()) await pg.exec(readFileSync(new URL(`${m}/migration.sql`, dir), 'utf8'));

const q = await store.createQuote(db, { clientName: 'Sara Jones', clientEmail: 'sara@example.com', siteAddress: '4 Emerson Drive, Hornchurch' }, { input: {}, result: {}, customer: {}, rates: {}, prices: {} }, 'admin');

await test('professionals: saved on the job and in Contacts, the same person not added twice', async () => {
  const a = await pros.saveProfessional(db, q.id, { role: 'ARCHITECT', name: 'Neil Rouse', company: 'NJ Rouse Design', email: 'neil@njrouse.co.uk', phone: '07700 900001' }, 'CLIENT');
  const e = await pros.saveProfessional(db, q.id, { role: 'STRUCTURAL_ENGINEER', name: 'John Peck', phone: '01708 123456', reference: 'Calcs Rev A' }, 'CLIENT');
  const bc = await pros.saveProfessional(db, q.id, { role: 'BUILDING_CONTROL', company: 'Havering Building Control', reference: 'BC/26/1234' }, 'ADMIN');
  let list = await pros.listProfessionals(db, q.id);
  assert.deepEqual(list.map(p => p.role), ['ARCHITECT', 'STRUCTURAL_ENGINEER', 'BUILDING_CONTROL']);
  const contacts = (await pg.query(`SELECT * FROM "Contact" ORDER BY "createdAt"`)).rows;
  assert.equal(contacts.length, 3);
  assert.equal(contacts.find(c => c.email === 'neil@njrouse.co.uk').role, 'architect');
  assert.match(contacts.find(c => /Peck/.test(c.name)).description, /Structural engineer · ref Calcs Rev A · from the client at 4 Emerson Drive/);
  assert.equal(list[0].contactId, a.contactId);
  // Same email on another job → the existing contact is updated, not duplicated.
  const q2 = await store.createQuote(db, { clientName: 'B', clientEmail: 'b@example.com', siteAddress: '1 High St' }, { input: {}, result: {}, customer: {}, rates: {}, prices: {} }, 'admin');
  const a2 = await pros.saveProfessional(db, q2.id, { role: 'ARCHITECT', name: 'Neil Rouse', email: 'NEIL@njrouse.co.uk' }, 'CLIENT');
  assert.equal(a2.contactId, a.contactId);
  assert.equal((await pg.query(`SELECT count(*)::int AS n FROM "Contact"`)).rows[0].n, 3);
  // Edit, then remove from the job (kept in the database and in Contacts).
  await pros.saveProfessional(db, q.id, { id: e.id, role: 'STRUCTURAL_ENGINEER', name: 'John Peck', phone: '01708 123456', email: 'john@peck.co.uk' }, 'CLIENT');
  list = await pros.listProfessionals(db, q.id);
  assert.equal(list.find(p => p.id === e.id).email, 'john@peck.co.uk');
  await pros.removeProfessional(db, q.id, bc.id);
  assert.equal((await pros.listProfessionals(db, q.id)).length, 2);
  assert.equal((await pg.query(`SELECT count(*)::int AS n FROM "TakeoffProfessional"`)).rows[0].n, 4);
  await assert.rejects(pros.saveProfessional(db, q.id, { role: 'OTHER' }, 'CLIENT'), /name or a company/);
  await assert.rejects(pros.saveProfessional(db, q.id, { role: 'OTHER', name: 'X', email: 'not-an-email' }, 'CLIENT'), /email/);
  await assert.rejects(pros.removeProfessional(db, q2.id, e.id), /not found/, 'another job\'s contact cannot be removed');
});

await test('documents: default = everything for the client, the office shares and holds back per job, the quotation always shows', async () => {
  let d = await share.docShares(db, q.id);
  assert.ok(d.every(x => x.shared), 'until chosen, every client document is shared (as before)');
  await share.setDefaultSharedDocs(db, ['contract', 'guarantee', 'nonsense']);
  assert.deepEqual(await share.sharedKinds(db, q.id), ['quote', 'contract', 'guarantee']);
  await share.setDocsShared(db, q.id, ['cpp', 'rams'], true, 'admin', true);
  await share.setDocsShared(db, q.id, ['quote', 'guarantee'], false, 'admin');
  d = await share.docShares(db, q.id);
  assert.deepEqual(d.filter(x => x.shared).map(x => x.kind), ['quote', 'contract', 'cpp', 'rams']);
  assert.ok(d.find(x => x.kind === 'cpp').sentAt, 'emailed time recorded');
  assert.equal(d.find(x => x.kind === 'guarantee').explicit, true);
});

await test('price by trade adds up to the total, even when the quote is set out by room', async () => {
  const i = schema.defaultTakeoffInput();
  i.mode = 'WHOLE_HOME'; i.terms.groupBy = 'AREA';
  const r = engine.calculateTakeoff(i, {});
  const L = fmt.buildQuoteLayout(r, i, defaultRateBook.trades);
  assert.ok(L.byTrade.length > 3);
  const sum = Math.round(L.byTrade.reduce((s, t) => s + t.net, 0) * 100) / 100;
  const rows = Math.round(L.groups.reduce((s, g) => s + g.net, 0) * 100) / 100;
  assert.equal(sum, rows);
  assert.ok(L.byTrade.some(t => t.trade === 'Site set-up & preliminaries'));
  assert.ok(L.byTrade.some(t => /Electrician/.test(t.trade)), 'electrics shown as one trade total');
});

await test('price list: every job (including the small alterations) can be found and priced with margins', async () => {
  const list = plist.priceList(defaultRateBook);
  for (const k of ['remove_partition', 'partition_build', 'door_close_stud', 'door_close_block', 'doorway_form', 'window_close', 'box_in_pipes', 'coving_fit', 'radiator_move', 'elec_socket_move', 'fire_door_fit'])
    assert.ok(list.some(x => x.key === k), k);
  assert.equal(plist.searchPriceList(list, 'close doorway')[0].key.startsWith('door_close'), true);
  assert.ok(plist.searchPriceList(list, 'partition').some(x => x.key === 'remove_partition'));
  const item = list.find(x => x.key === 'door_close_stud');
  assert.equal(plist.clientRate(item, { wastePercent: 10, contingencyPercent: 5, markupPercent: 15 }), Math.round(item.cost * 1.05 * 1.15 * 100) / 100);
  const saved = plist.savedJobsList([{ id: 'a', title: 'Oak shelf', description: '', trade: 'CARPENTER', unit: 'shelf', price: 120, materialPrice: 30, priceMode: 'CLIENT', kind: 'LABOUR', days: 0.5, quantity: 1 }]);
  assert.equal(plist.clientRate(saved[0], { wastePercent: 10, contingencyPercent: 5, markupPercent: 15 }), 150, 'a saved client price is used as it is');
  // Every labour item has a trade, a unit and a positive price.
  for (const [k, l] of Object.entries(defaultRateBook.labour)) assert.ok(l.price > 0 && l.unit && l.gang.length, k);
});

await test('deleting the project removes its professionals and document choices, but keeps Contacts', async () => {
  const before = (await pg.query(`SELECT count(*)::int AS n FROM "Contact"`)).rows[0].n;
  await del.deleteProject(db, q.id);
  assert.equal((await pg.query(`SELECT count(*)::int AS n FROM "TakeoffProfessional" WHERE "quoteId" = $1`, [q.id])).rows[0].n, 0);
  assert.equal((await pg.query(`SELECT count(*)::int AS n FROM "TakeoffDocumentShare" WHERE "quoteId" = $1`, [q.id])).rows[0].n, 0);
  assert.equal((await pg.query(`SELECT count(*)::int AS n FROM "Contact"`)).rows[0].n, before);
});

await test('professionals also work when the Contacts id column is a uuid', async () => {
  const pg2 = new PGlite();
  const db2 = { ...wrap(pg2), transaction: fn => pg2.transaction(tx => fn(wrap(tx))) };
  await pg2.exec(`CREATE TYPE "Role" AS ENUM ('architect','other');
    CREATE TABLE "Contact" ("id" UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY, "name" TEXT NOT NULL, "email" TEXT NOT NULL, "phone" TEXT NOT NULL, "role" "Role" NOT NULL, "description" TEXT NOT NULL, "address" TEXT NOT NULL, "price" TEXT NOT NULL, "createdAt" TIMESTAMP(6) DEFAULT now());`);
  for (const m of readdirSync(dir).filter(n => /^\d{14}_/.test(n) && n >= '20261101' && !/project_details|more_suppliers/.test(n)).sort()) await pg2.exec(readFileSync(new URL(`${m}/migration.sql`, dir), 'utf8'));
  const q3 = await store.createQuote(db2, { clientName: 'C', clientEmail: 'c@example.com', siteAddress: '2 Low Rd' }, { input: {}, result: {}, customer: {}, rates: {}, prices: {} }, 'admin');
  const a = await pros.saveProfessional(db2, q3.id, { role: 'ARCHITECT', name: 'A B', email: 'ab@x.co.uk' }, 'CLIENT');
  const b = await pros.saveProfessional(db2, q3.id, { role: 'OTHER', name: 'A B', email: 'ab@x.co.uk' }, 'CLIENT');
  assert.match(a.contactId, /^[0-9a-f-]{36}$/); assert.equal(b.contactId, a.contactId);
});

console.log(`\n${passed} portal extras tests passed`);
