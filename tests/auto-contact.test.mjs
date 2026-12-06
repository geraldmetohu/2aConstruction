// Contacts are saved automatically (clients, trades, workers, enquiries): one contact per person, existing details
// never overwritten, and a failure never stops the main save.
import assert from 'node:assert/strict';
import test from 'node:test';
import { typescriptLoader } from './helpers/load-typescript.mjs';

const { upsertContact, roleForTrade } = typescriptLoader()('app/lib/contacts/auto-contact.ts');

// A tiny stand-in for the Contact table, answering the queries upsertContact makes.
function fakeDb(rows = [], table = true) {
  const calls = [];
  return { rows, calls, async query(text, p = []) {
    calls.push(text);
    if (text.includes('to_regclass')) return [{ ok: table }];
    if (text.includes('lower("email") = $1')) return rows.filter(r => r.email.toLowerCase() === p[0]).map(r => ({ id: r.id }));
    if (text.includes('regexp_replace("phone"')) return rows.filter(r => r.phone.replace(/\D/g, '') === p[0].replace(/\D/g, '') && r.name.toLowerCase() === p[1].toLowerCase()).map(r => ({ id: r.id }));
    if (text.startsWith('UPDATE')) {
      const r = rows.find(x => x.id === p[0]);
      if (!r.name) r.name = p[1]; if (!r.email) r.email = p[2]; if (!r.phone) r.phone = p[3]; if (!r.address) r.address = p[4];
      r.description = r.description.includes(p[5]) ? r.description : r.description ? `${r.description}\n${p[5]}` : p[5];
      return [];
    }
    if (text.startsWith('INSERT')) { const r = { id: `c${rows.length + 1}`, name: p[0], email: p[1], phone: p[2], role: p[3], description: p[4], address: p[5] }; rows.push(r); return [{ id: r.id }]; }
    throw new Error('unexpected query');
  } };
}

test('a new person is added with their role and a dated note', async () => {
  const db = fakeDb();
  const id = await upsertContact(db, { name: 'Jane Client', email: 'Jane@Example.com', phone: '07700 900123', address: '1 High St', role: 'client', note: 'Website enquiry – loft' });
  assert.equal(id, 'c1');
  assert.equal(db.rows[0].email, 'jane@example.com');
  assert.equal(db.rows[0].role, 'client');
  assert.match(db.rows[0].description, /^Website enquiry – loft \(\d+ \w+ \d{4}\)$/);
});

test('the same person is updated, never duplicated or overwritten', async () => {
  const db = fakeDb([{ id: 'x', name: 'Jane C', email: 'jane@example.com', phone: '', role: 'client', description: 'Old note', address: '' }]);
  assert.equal(await upsertContact(db, { name: 'Jane Client', email: 'JANE@example.com', phone: '07700 900123', role: 'client', note: 'Client – quote Q-1' }), 'x');
  assert.equal(db.rows.length, 1);
  assert.equal(db.rows[0].name, 'Jane C', 'name kept');
  assert.equal(db.rows[0].phone, '07700 900123', 'empty phone filled');
  assert.match(db.rows[0].description, /^Old note\nClient – quote Q-1/);
  // Same phone and name without an email also matches.
  const db2 = fakeDb([{ id: 'y', name: 'Bob Sparks', email: '', phone: '07700 111222', role: 'electric', description: '', address: '' }]);
  assert.equal(await upsertContact(db2, { name: 'bob sparks', phone: '07700111222', role: 'electric', note: 'Subcontractor' }), 'y');
});

test('never throws, and does nothing without the table or any details', async () => {
  assert.equal(await upsertContact(fakeDb([], false), { name: 'A', role: 'client', note: 'n' }), null);
  assert.equal(await upsertContact(fakeDb(), { name: ' ', email: '', role: 'client', note: 'n' }), null);
  assert.equal(await upsertContact({ query: async () => { throw new Error('db down'); } }, { name: 'A', role: 'client', note: 'n' }), null);
});

test('trades map to contact roles', () => {
  assert.deepEqual(['ELECTRICIAN', 'PLUMBER', 'DECORATOR', 'GENERAL_BUILDER', 'ROOFER', 'PLASTERER', 'CARPENTER', 'BRICKLAYER', 'SOMETHING'].map(roleForTrade),
    ['electric', 'plumbing', 'painter', 'labour', 'roofer', 'plaster', 'carpetner', 'bricklayer', 'other']);
});
