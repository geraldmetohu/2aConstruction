// Trader & subcontractor accounts: the additive migration, linking a sign-in to a worker, encrypted details, the join
// link, approval, and who may act on a site (signed-in trader vs check-in link). In-memory PostgreSQL (PGlite).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { typescriptLoader } from './helpers/load-typescript.mjs';

const require = createRequire(import.meta.url);
const { PGlite } = require('@electric-sql/pglite');
const pg = new PGlite();
const wrap = c => ({ query: async (text, params = []) => (await c.query(text, params)).rows });
const db = { ...wrap(pg), transaction: fn => pg.transaction(tx => fn(wrap(tx))) };
let session = null;
const load = typescriptLoader({
  './jobs.server': { db: () => db },
  '@/app/lib/auth/session.server': { currentUser: async () => session },
});
const store = load('app/lib/takeoff/store.ts');
const jobs = load('app/lib/takeoff/jobs-store.ts');
const trader = load('app/lib/takeoff/trader.ts');
const ts = load('app/lib/takeoff/trader-store.ts');
const srv = load('app/lib/takeoff/trader.server.ts');
const auth = load('app/lib/auth/store.ts');
let passed = 0;
const test = async (name, fn) => { await fn(); passed++; console.log('ok -', name); };
const rejects = async (p, re) => { await assert.rejects(p, e => re.test(String(e.message ?? e))); };

const dir = new URL('../prisma/migrations/', import.meta.url);
const all = readdirSync(dir).filter(n => /^\d{14}_/.test(n) && n >= '20261101' && !/project_details|more_suppliers|trader_accounts|trader_reminders/.test(n)).sort();
for (const m of all) await pg.exec(readFileSync(new URL(`${m}/migration.sql`, dir), 'utf8'));
const MIG = readFileSync(new URL('20261213200000_trader_accounts/migration.sql', dir), 'utf8');
const MIG2 = readFileSync(new URL('20261213210000_trader_reminders/migration.sql', dir), 'utf8');

// A fake key: reversible and clearly changes the text (the real one is AES-256-GCM).
const crypt = { encrypt: s => 'enc:test:' + Buffer.from(s).toString('base64'), decrypt: s => Buffer.from(s.slice(9), 'base64').toString() };
const noKey = { encrypt: s => s, decrypt: s => s };

const old = await jobs.saveWorker(db, { name: 'Dan Sparks', kind: 'SUBCONTRACTOR', trade: 'Electrician', phone: '07700900001', email: 'dan@example.com', payBasis: 'DAY', dayRate: 200, active: true, notes: '' });

await test('migration is additive, runs twice, keeps existing workers', async () => {
  assert.equal(await ts.traderReady(db), false);
  await pg.exec(MIG); await pg.exec(MIG);
  assert.equal(await ts.traderReady(db), true);
  const w = await ts.traderById(db, old.id);
  assert.equal(w.name, 'Dan Sparks'); assert.equal(w.accountId, null); assert.equal(w.joinedVia, 'OFFICE');
});

const acc = await auth.createAccount(db, { email: 'dan@example.com', name: 'Dan Sparks', role: 'TRADE' });

await test('link an account to a worker; one account cannot be on two workers', async () => {
  await ts.linkAccount(db, old.id, acc.id);
  assert.equal((await ts.traderByAccount(db, acc.id)).id, old.id);
  const other = await jobs.saveWorker(db, { name: 'Other', kind: 'EMPLOYEE', trade: '', phone: '', email: '', payBasis: 'DAY', dayRate: 0, active: true, notes: '' });
  await rejects(ts.linkAccount(db, other.id, acc.id), /already/i);
});

await test('details are stored encrypted and read back; nothing saved without a key', async () => {
  const p = { name: 'Dan Sparks', phone: '07700 900001', trades: ['Electrician'], company: 'Sparks Ltd', utr: '12345 67890', sortCode: '12-34-56', accountNumber: '12345678', insuranceExpiry: '2027-03-01', cards: [{ kind: 'CSCS', number: 'C1', expiry: '' }] };
  await rejects(ts.saveProfile(db, old.id, p, noKey), /securely/);
  const saved = await ts.saveProfile(db, old.id, p, crypt);
  assert.equal(saved.sortCode, '123456'); assert.equal(saved.utr, '1234567890');
  const [raw] = await db.query(`SELECT "profileEnc", "trades", "company", "insuranceExpiry"::text AS "exp" FROM "TakeoffWorker" WHERE "id" = $1::uuid`, [old.id]);
  assert.ok(raw.profileEnc.startsWith('enc:test:')); assert.ok(!raw.profileEnc.includes('12345678'));
  assert.equal(raw.trades, 'Electrician'); assert.equal(raw.company, 'Sparks Ltd'); assert.equal(raw.exp, '2027-03-01');
  assert.equal((await ts.getProfile(db, old.id, crypt)).accountNumber, '12345678');
  await rejects(ts.saveProfile(db, old.id, { ...p, sortCode: '12' }, crypt), /6 digits/);
  await rejects(ts.saveProfile(db, old.id, { ...p, trades: [] }, crypt), /trade/i);
});

await test('join link: only the newest code works, and it can be switched off', async () => {
  assert.equal(await ts.joinLinkOn(db), false);
  const a = await ts.newJoinCode(db), b = await ts.newJoinCode(db);
  assert.equal(await ts.checkJoinCode(db, a), false); assert.equal(await ts.checkJoinCode(db, b), true);
  assert.equal(await ts.checkJoinCode(db, ''), false);
  await ts.stopJoinLink(db);
  assert.equal(await ts.checkJoinCode(db, b), false); assert.equal(await ts.joinLinkOn(db), false);
});

let joiner;
await test('someone who joins waits for approval; an existing worker with that email is linked, not duplicated', async () => {
  const a2 = await auth.createAccount(db, { email: 'pat@example.com', name: 'Pat', role: 'TRADE' });
  joiner = await ts.createJoiner(db, { name: 'Pat Plaster', email: 'pat@example.com', phone: '07700900002', trades: ['Plasterer'], company: '' }, a2.id);
  const j = await ts.traderById(db, joiner);
  assert.equal(j.active, false); assert.equal(j.joinedVia, 'JOIN'); assert.equal(j.kind, 'SUBCONTRACTOR'); assert.equal(j.trades, 'Plasterer');
  const before = (await jobs.listWorkers(db)).length;
  assert.equal(await ts.createJoiner(db, { name: 'Pat', email: 'PAT@example.com', phone: '', trades: ['Plasterer'], company: '' }, a2.id), joiner);
  assert.equal((await jobs.listWorkers(db)).length, before);
  await ts.setTraderActive(db, joiner, true);
  assert.equal((await ts.traderById(db, joiner)).active, true);
});

await test('trade names map to the work plan trades', async () => {
  assert.deepEqual(trader.tradeKeysFor(['Electrician', 'Gas engineer']).sort(), ['ELECTRICIAN', 'PLUMBER'].sort());
  assert.equal(trader.insuranceWarning('2020-01-01', '2026-12-13'), 'EXPIRED');
  assert.equal(trader.insuranceWarning('2026-12-30', '2026-12-13'), 'SOON');
  assert.equal(trader.insuranceWarning('2027-06-01', '2026-12-13'), null);
  assert.ok(!trader.TRADER_DOC_CATEGORIES.includes('CONTRACT') && !trader.TRADER_DOC_CATEGORIES.includes('INVOICE'));
});

await test('signed-in trader acts only on sites they are booked on, and only once approved', async () => {
  const q = await store.createQuote(db, { clientName: 'C', clientEmail: 'c@example.com', siteAddress: '1 High St' }, { input: {}, result: { totals: { gross: 1 } }, customer: { gross: 1 }, rates: {}, prices: {} }, 'admin');
  await jobs.getJob(db, q.id);
  session = null;
  await rejects(srv.workerFromAuth(trader.TRADER_SESSION, q.id), /sign in/i);
  session = { accountId: acc.id, role: 'TRADE', email: 'dan@example.com' };
  await rejects(srv.workerFromAuth(trader.TRADER_SESSION, q.id), /not booked/);
  await jobs.assignWorker(db, q.id, old.id, { trade: 'Electrician', payBasis: 'DAY', dayRate: 200, agreedPrice: null, active: true }, 'admin');
  assert.equal((await srv.workerFromAuth(trader.TRADER_SESSION, q.id)).id, old.id);
  await ts.setTraderActive(db, old.id, false);
  await rejects(srv.workerFromAuth(trader.TRADER_SESSION, q.id), /approved/);
  await ts.setTraderActive(db, old.id, true);
  session = { accountId: acc.id, role: 'CLIENT' };
  await rejects(srv.workerFromAuth(trader.TRADER_SESSION, q.id), /sign in/i);
  await rejects(srv.workerFromAuth('short', q.id), /no longer valid/);
  assert.equal(srv.sitePath(trader.TRADER_SESSION, q.id), `/trade/jobs/${q.id}`);
  assert.equal(srv.sitePath('x'.repeat(30)), `/crew/${'x'.repeat(30)}`);
});

await test('office can fill in details for someone with no app sign-in', async () => {
  const w = await jobs.saveWorker(db, { name: 'Mo Bricks', kind: 'SUBCONTRACTOR', trade: '', phone: '', email: '', payBasis: 'DAY', dayRate: 180, active: true, notes: '' });
  await ts.saveProfile(db, w.id, { name: 'Mo Bricks', phone: '07700900003', trades: ['Bricklayer'], insuranceExpiry: '2027-01-05' }, crypt);
  const t = await ts.traderById(db, w.id);
  assert.equal(t.accountId, null); assert.equal(t.trade, 'Bricklayer'); assert.equal(t.insuranceExpiry, '2027-01-05');
  assert.equal((await ts.getProfile(db, w.id, crypt)).phone, '07700900003');
});

await test('booking summary picks their stages and dates', async () => {
  const steps = [{ n: 1, label: 'Strip out', start: '2027-01-04', end: '2027-01-05', trades: ['LABOURER'] },
    { n: 2, label: 'First fix electrics', start: '2027-01-10', end: '2027-01-12', trades: ['ELECTRICIAN'] },
    { n: 3, label: 'Second fix electrics', start: '2027-02-01', end: '2027-02-02', trades: ['ELECTRICIAN'] }];
  const b = trader.bookingSummary(steps, ['ELECTRICIAN']);
  assert.equal(b.own, true); assert.equal(b.stages.length, 2); assert.equal(b.start, '2027-01-10'); assert.equal(b.end, '2027-02-02');
  const all = trader.bookingSummary(steps, ['ROOFER']);
  assert.equal(all.own, false); assert.equal(all.stages.length, 3); assert.equal(all.start, '2027-01-04');
});

await test('expiry reminders: 30 days, 7 days, expired – each once', async () => {
  const items = trader.expiringItems({ insurer: 'Acme', insuranceExpiry: '2027-01-10', cards: [{ kind: 'CSCS', number: 'C1', expiry: '2026-12-01' }, { kind: 'IPAF', number: '', expiry: '' }] }, null);
  assert.equal(items.length, 2);
  let due = trader.expiryReminders(items, '2026-12-13', []);
  assert.deepEqual(due.map(d => d.stage).sort(), ['30', 'EXPIRED']);
  const sent = due.map(d => d.tag);
  assert.equal(trader.expiryReminders(items, '2026-12-14', sent).length, 0);
  due = trader.expiryReminders(items, '2027-01-04', sent);
  assert.deepEqual(due.map(d => [d.key, d.stage, d.daysLeft]), [['insurance', '7', 6]]);
  assert.equal(trader.expiryReminders(items, '2026-10-01', []).length, 0);
  // A new expiry date (renewed) starts again.
  assert.equal(trader.expiryReminders([{ key: 'insurance', label: 'x', expiry: '2027-12-20' }], '2027-12-01', sent).length, 1);
});

await test('reminder migration is additive and remembers what was sent', async () => {
  assert.equal(await ts.remindersReady(db), false);
  await pg.exec(MIG2); await pg.exec(MIG2);
  assert.equal(await ts.remindersReady(db), true);
  const c = await ts.reminderCandidates(db);
  const dan = c.find(x => x.id === old.id);
  assert.equal(dan.insuranceExpiry, '2027-03-01'); assert.equal(dan.remindersSent, '');
  await ts.markReminders(db, old.id, '', ['insurance:2027-03-01:30']);
  await ts.markReminders(db, old.id, 'insurance:2027-03-01:30', ['insurance:2027-03-01:7']);
  assert.equal((await ts.reminderCandidates(db)).find(x => x.id === old.id).remindersSent, 'insurance:2027-03-01:30\ninsurance:2027-03-01:7');
});

console.log(`\n${passed} passed`);
