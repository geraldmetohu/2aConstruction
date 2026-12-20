// Messages between the office and the trades: each person sees only their own conversation plus messages to everyone,
// the client never sees any of it, urgent messages are marked, and unanswered ones are found. In-memory PostgreSQL.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { typescriptLoader } from './helpers/load-typescript.mjs';

const require = createRequire(import.meta.url);
const { PGlite } = require('@electric-sql/pglite');
const pg = new PGlite();
const db = { query: async (t, p = []) => (await pg.query(t, p)).rows };
const tm = typescriptLoader()('app/lib/takeoff/team-messages.ts');
let passed = 0; const test = async (n, f) => { await f(); passed++; console.log('ok -', n); };

const dir = new URL('../prisma/migrations/', import.meta.url);
for (const m of readdirSync(dir).filter(n => /^\d{14}_/.test(n) && n >= '20261101' && !/project_details|more_suppliers/.test(n)).sort()) {
  try { await pg.exec(readFileSync(new URL(`${m}/migration.sql`, dir), 'utf8')); } catch (e) { if (m >= '20261220') throw e; }
}
const [q] = await db.query(`INSERT INTO "TakeoffQuote" ("reference", "clientName", "clientEmail", "siteAddress", "status", "createdBy") VALUES ('Q9', 'C', 'c@x.co', '1 Road', 'ACCEPTED', 'o') RETURNING "id"::text AS "id"`);
const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';

await test('the team update migration adds its columns and runs twice', async () => {
  const sql = readFileSync(new URL('20261220120000_team_updates/migration.sql', dir), 'utf8');
  await pg.exec(sql); await pg.exec(sql);
  const cols = (await db.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'TakeoffJobAssignment' AND column_name IN ('notifiedPlan', 'notifiedDay')`)).map(r => r.column_name).sort();
  assert.deepEqual(cols, ['notifiedDay', 'notifiedPlan']);
  assert.doesNotMatch(sql, /\bDROP\b|\bDELETE\b/i);
});

await test('each person sees their own conversation and messages to everyone; the office sees all', async () => {
  await tm.postOfficeMessage(db, q.id, null, 'Skip swap Thursday.', 'office');
  await tm.postWorkerMessage(db, q.id, { id: A, name: 'Adam Smith' }, 'Steel not here.', true);
  await tm.postWorkerMessage(db, q.id, { id: B, name: 'Bea Jones' }, 'Need more screws.', false);
  await tm.postOfficeMessage(db, q.id, A, 'Chasing it now.', 'office');
  const a = await tm.listTeamMessages(db, q.id, A), b = await tm.listTeamMessages(db, q.id, B), all = await tm.listTeamMessages(db, q.id);
  assert.deepEqual(a.map(m => m.text), ['Skip swap Thursday.', 'Steel not here.', 'Chasing it now.']);
  assert.deepEqual(b.map(m => m.text), ['Skip swap Thursday.', 'Need more screws.']);
  assert.equal(all.length, 4);
  assert.equal(a[1].urgent, true); assert.equal(a[1].from, 'WORKER'); assert.equal(a[1].name, 'Adam Smith'); assert.equal(a[2].to, A);
});

await test('the client never sees team messages', async () => {
  const seen = await db.query(`SELECT count(*)::int AS n FROM "TakeoffJobEvent" WHERE "quoteId" = $1::uuid AND "visibleToClient"`, [q.id]);
  assert.equal(seen[0].n, 0);
});

await test('unanswered: Bea is waiting; Adam was answered', async () => {
  const w = tm.unanswered(await tm.listTeamMessages(db, q.id));
  assert.deepEqual(w.map(m => m.name), ['Bea Jones']);
  await tm.postOfficeMessage(db, q.id, null, 'Screws arriving 10am.', 'office');
  assert.equal(tm.unanswered(await tm.listTeamMessages(db, q.id)).length, 0, 'a message to everyone answers it');
});

console.log(`\n${passed} passed`);
