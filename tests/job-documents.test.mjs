// Job documents: additive migration, upload, share with client, hide (never delete).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { typescriptLoader } from './helpers/load-typescript.mjs';

const require = createRequire(import.meta.url);
const { PGlite } = require('@electric-sql/pglite');
const load = typescriptLoader();
const store = load('app/lib/takeoff/store.ts');
const jobs = load('app/lib/takeoff/jobs-store.ts');
const docs = load('app/lib/takeoff/job-documents.ts');

const pg = new PGlite();
const wrap = c => ({ query: async (text, params = []) => (await c.query(text, params)).rows });
const db = { ...wrap(pg), transaction: fn => pg.transaction(tx => fn(wrap(tx))) };
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('ok -', name); };
const mig = n => readFileSync(new URL(`../prisma/migrations/${n}/migration.sql`, import.meta.url), 'utf8');

await pg.exec(mig('20261101120000_add_takeoff_quotes'));
await pg.exec(mig('20261102120000_add_takeoff_jobs'));
const q = await store.createQuote(db, { clientName: 'Jane', clientEmail: 'jane@example.com', siteAddress: '1 High St' }, { input: {}, result: { totals: { gross: 1 } }, customer: { gross: 1 }, rates: {}, prices: {} }, 'admin');
const Q = q.id;

await test('works before the migration (empty list, clear error on upload)', async () => {
  assert.deepEqual(await docs.listDocuments(db, Q), []);
  await assert.rejects(docs.addDocuments(db, Q, [{ url: 'https://x/a.pdf', fileName: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 10, category: 'PLANS' }], 'admin'), /migration/);
});

const sql = mig('20261104120000_add_job_documents');
await pg.exec(sql); await pg.exec(sql);

await test('migration only adds', async () => {
  assert.equal(/\b(DROP|DELETE FROM|TRUNCATE)\b/i.test(sql), false);
  assert.equal(await docs.documentsReady(db), true);
});

await test('upload, share and hide', async () => {
  await docs.addDocuments(db, Q, [
    { url: 'https://x/plans_rev-B.pdf', fileName: 'plans_rev-B.pdf', mimeType: 'application/pdf', sizeBytes: 123456, category: 'PLANS' },
    { url: 'https://x/calcs.pdf', fileName: 'calcs.pdf', mimeType: 'application/pdf', sizeBytes: 999, category: 'STRUCTURAL', visibleToClient: true },
  ], 'admin');
  let all = await docs.listDocuments(db, Q);
  assert.equal(all.length, 2);
  assert.ok(all.some(d => d.title === 'plans rev B'));
  assert.equal((await docs.listDocuments(db, Q, true)).length, 1);
  const plans = all.find(d => d.category === 'PLANS');
  await docs.updateDocument(db, Q, plans.id, { visibleToClient: true, title: 'Plans – revision B' }, 'admin');
  assert.equal((await docs.listDocuments(db, Q, true)).length, 2);
  const ev = await jobs.listEvents(db, Q, true);
  assert.ok(ev.some(e => /shared with you: Plans – revision B/.test(e.message)));
  await docs.updateDocument(db, Q, plans.id, { hidden: true }, 'admin');
  assert.equal((await docs.listDocuments(db, Q)).length, 1);
  assert.equal((await db.query(`SELECT count(*)::int n FROM "TakeoffJobDocument"`))[0].n, 2); // hidden, not deleted
  await assert.rejects(docs.addDocuments(db, Q, [{ url: 'http://bad', fileName: 'x', mimeType: '', sizeBytes: 0, category: 'OTHER' }], 'admin'));
});

await test('before the ordering migration: no client uploads, office order still works by date', async () => {
  assert.equal(await docs.documentOrderReady(db), false);
  await assert.rejects(docs.addDocuments(db, Q, [{ url: 'https://x/c.pdf', fileName: 'c.pdf', mimeType: 'application/pdf', sizeBytes: 1, category: 'PLANS' }], 'jane@example.com', 'CLIENT'), /email your plans/);
  await assert.rejects(docs.reorderDocuments(db, Q, []), /20261201120000_document_order/);
  const list = await docs.listDocuments(db, Q);
  assert.ok(list.every(d => d.pinned === false && d.uploadedByKind === 'ADMIN'));
});

const order = mig('20261201120000_document_order');
await pg.exec(order); await pg.exec(order);

await test('ordering migration only adds', async () => {
  assert.equal(/\b(DROP|DELETE FROM|TRUNCATE|RENAME)\b/i.test(order), false);
  assert.equal(await docs.documentOrderReady(db), true);
  assert.equal((await db.query(`SELECT count(*)::int n FROM "TakeoffJobDocument"`))[0].n, 2, 'existing documents kept');
});

await test('the client uploads plans: they see them, the office is told, private office files stay private', async () => {
  await docs.addDocuments(db, Q, [{ url: 'https://x/private.pdf', fileName: 'private.pdf', mimeType: 'application/pdf', sizeBytes: 1, category: 'CONTRACT' }], 'admin');
  await docs.addDocuments(db, Q, [{ url: 'https://x/architect-plans.pdf', fileName: 'architect-plans.pdf', mimeType: 'application/pdf', sizeBytes: 5, category: 'PLANS', visibleToClient: false }], 'jane@example.com', 'CLIENT');
  const mine = (await docs.listDocuments(db, Q, true)).filter(d => d.uploadedByKind === 'CLIENT');
  assert.equal(mine.length, 1);
  assert.equal(mine[0].visibleToClient, true, 'a client always sees their own upload');
  assert.ok(!(await docs.listDocuments(db, Q, true)).some(d => d.title === 'private'));
  assert.ok((await docs.listDocuments(db, Q)).some(d => d.title === 'private'), 'the office sees everything');
  const ev = await jobs.listEvents(db, Q);
  assert.ok(ev.some(e => e.actorKind === 'CLIENT' && /You uploaded 1 document \(Architectural plans/.test(e.message)));
});

await test('the office pins and orders documents; the client sees the same order', async () => {
  await docs.addDocuments(db, Q, [
    { url: 'https://x/p1.pdf', fileName: 'p1.pdf', mimeType: 'application/pdf', sizeBytes: 1, category: 'PLANS', visibleToClient: true },
    { url: 'https://x/p2.pdf', fileName: 'p2.pdf', mimeType: 'application/pdf', sizeBytes: 1, category: 'PLANS', visibleToClient: true },
  ], 'admin');
  const plans = async (client = false) => (await docs.listDocuments(db, Q, client)).filter(d => d.category === 'PLANS').map(d => d.title);
  const ids = Object.fromEntries((await docs.listDocuments(db, Q)).map(d => [d.title, d.id]));
  await docs.reorderDocuments(db, Q, [ids.p1, ids['architect plans'], ids.p2]);
  assert.deepEqual(await plans(), ['p1', 'architect plans', 'p2']);
  await docs.updateDocument(db, Q, ids.p2, { pinned: true }, 'admin');
  assert.deepEqual(await plans(), ['p2', 'p1', 'architect plans'], 'pinned first');
  assert.deepEqual(await plans(true), ['p2', 'p1', 'architect plans'], 'client sees the same order');
  await assert.rejects(docs.reorderDocuments(db, Q, [ids.p1, '00000000-0000-0000-0000-000000000000']), /not found/);
  const other = await store.createQuote(db, { clientName: 'Bob', clientEmail: 'bob@example.com', siteAddress: '2 Low St' }, { input: {}, result: { totals: { gross: 1 } }, customer: { gross: 1 }, rates: {}, prices: {} }, 'admin');
  await assert.rejects(docs.reorderDocuments(db, other.id, [ids.p1]), /not found/, "another project's documents can't be moved");
});

await test('the office can still delete a client upload for good', async () => {
  const del = load('app/lib/takeoff/delete-store.ts');
  const d = (await docs.listDocuments(db, Q)).find(x => x.uploadedByKind === 'CLIENT');
  await del.deleteRecord(db, 'document', d.id);
  assert.equal((await docs.listDocuments(db, Q)).some(x => x.id === d.id), false);
});

console.log(`\n${passed} job document tests passed`);
