// Admins: permanent ones (ADMIN_EMAILS) can't be changed; permanent admins add and remove others; removals are kept.
import assert from 'node:assert/strict';
import { typescriptLoader } from './helpers/load-typescript.mjs';
const a = typescriptLoader()('app/lib/auth/admins.ts');
const v = typescriptLoader()('app/lib/catalogue/validation.ts');
const store = new Map();
const db = { query: async (sql, p = []) => {
  if (/to_regclass/.test(sql)) return [{ ok: true }];
  if (/^SELECT "value"/.test(sql.trim())) return store.has(p[0]) ? [{ value: store.get(p[0]) }] : [];
  if (/INSERT INTO "AppSetting"/.test(sql)) { store.set(p[0], p[1]); return [{ key: p[0] }]; }
  throw new Error('unexpected ' + sql);
} };
const ENV = 'boss@2a.co.uk, partner@2a.co.uk';
let passed = 0; const ok = m => { passed++; console.log('ok -', m); };
const rejects = async (p, re) => assert.rejects(p, e => re.test(e.message));

await rejects(a.addAdmin(db, 'new@2a.co.uk', 'New', 'someone@else.com', ENV), /permanent admins/); ok('only a permanent admin can add');
await rejects(a.addAdmin(db, 'partner@2a.co.uk', '', 'boss@2a.co.uk', ENV), /already a permanent/); ok('a permanent admin is not added twice');
await a.addAdmin(db, ' New@2A.co.uk ', 'New Person', 'BOSS@2a.co.uk', ENV);
assert.deepEqual(a.activeExtras(await a.listAdminEntries(db)), ['new@2a.co.uk']); ok('added (email tidied)');
await rejects(a.addAdmin(db, 'new@2a.co.uk', '', 'boss@2a.co.uk', ENV), /already an admin/); ok('no duplicates');
await rejects(a.addAdmin(db, 'other@x.com', '', 'new@2a.co.uk', ENV), /permanent admins/); ok('an added admin cannot add more admins');
await rejects(a.removeAdmin(db, 'partner@2a.co.uk', 'boss@2a.co.uk', ENV), /can't be removed/); ok('permanent admins cannot be removed');
await rejects(a.removeAdmin(db, 'boss@2a.co.uk', 'new@2a.co.uk', ENV), /permanent admins/); ok('an added admin cannot remove anyone');
await a.removeAdmin(db, 'new@2a.co.uk', 'partner@2a.co.uk', ENV);
const list = await a.listAdminEntries(db);
assert.equal(a.activeExtras(list).length, 0); assert.equal(list.length, 1); assert.equal(list[0].removedBy, 'partner@2a.co.uk'); assert.ok(list[0].removedAt); ok('removal is flagged and kept, not deleted');
await a.addAdmin(db, 'new@2a.co.uk', 'Back', 'boss@2a.co.uk', ENV);
assert.equal((await a.listAdminEntries(db)).length, 2); assert.deepEqual(a.activeExtras(await a.listAdminEntries(db)), ['new@2a.co.uk']); ok('can be added back; history kept');
assert.ok(v.isCatalogueAdmin({ id: '1', email: 'new@2a.co.uk', role: 'ADMIN' }, ENV)); assert.ok(!v.isCatalogueAdmin({ id: '1', email: 'new@2a.co.uk', role: 'STAFF' }, ENV));
assert.ok(v.isCatalogueAdmin({ id: '1', email: 'boss@2a.co.uk' }, ENV)); ok('office gates accept the session ADMIN role and the permanent list');
console.log(`\n${passed} admin tests passed`);
