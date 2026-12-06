// Background supplier price run: 50 products a step, each retry pass reads each failed product once more, the run
// finishes at 100% with an in-app notice, and only one step works on a run at a time.
import assert from 'node:assert/strict';
import test from 'node:test';
import { typescriptLoader } from './helpers/load-typescript.mjs';

const { stepRun, runPercent, RETRY_PASSES } = typescriptLoader()('app/lib/takeoff/price-run.ts');

function world(n, { alwaysFail = [], failOnce = [] } = {}) {
  const links = Array.from({ length: n }, (_, i) => ({ i, attempted: false, ok: false, tries: 0, triedThisPass: false }));
  const run = { id: 'r1', startedAt: new Date().toISOString(), finishedAt: null, status: 'RUNNING', pass: 0, passLeft: 0, total: n, done: 0, checked: 0, updated: 0, failed: 0, requestedBy: 't', leaseUntil: null, lastStepAt: null };
  const notices = [];
  const out = () => ({ ...run });
  const db = { async query(text, p = []) {
    if (text.includes('"leaseUntil" = now() + ')) { if (run.status !== 'RUNNING' || run.leaseUntil) return []; run.leaseUntil = 'held'; return [out()]; }
    if (text.startsWith('SELECT "passLeft"')) return [{ passLeft: run.passLeft, passStartedAt: null }];
    if (text.includes('count(*)::int AS "n" FROM "TakeoffSupplierLink"')) return [{ n: links.filter(l => p[1] ? !l.ok : !l.attempted).length }];
    if (text.includes('SET "passStartedAt" = now()')) { links.forEach(l => { l.triedThisPass = false; }); return []; }
    if (text.includes('SET "checked" = $2')) { Object.assign(run, { checked: p[1], updated: p[2], done: p[3], pass: p[4], passLeft: p[5] }); return []; }
    if (text.includes(`SET "status" = 'DONE'`)) { Object.assign(run, { status: 'DONE', finishedAt: new Date().toISOString(), done: run.total, failed: p[1], pass: p[2], leaseUntil: null }); return [out()]; }
    if (text.includes('SET "leaseUntil" = NULL')) { run.leaseUntil = null; return [out()]; }
    if (text.startsWith('INSERT INTO "AdminNotice"')) { notices.push({ title: p[1], body: p[2] }); return []; }
    if (text.startsWith('SELECT')) return [out()];
    throw new Error('unexpected ' + text.slice(0, 60));
  } };
  const refresh = async (_db, limit, _h, retry) => {
    const pick = links.filter(l => retry ? !l.ok && !l.triedThisPass : !l.attempted).slice(0, limit);
    for (const l of pick) { l.attempted = true; l.triedThisPass = true; l.tries++; l.ok = !alwaysFail.includes(l.i) && !(failOnce.includes(l.i) && l.tries === 1); }
    return { checked: pick.length, ok: pick.filter(l => l.ok).length };
  };
  return { links, run, notices, db, refresh };
}

test('reads every product, retries failures twice (each once per pass) and posts a 100% notice', async () => {
  const w = world(130, { alwaysFail: [3, 77], failOnce: [10, 20, 30] });
  const { run } = await stepRun(w.db, 'r1', w.refresh, 60_000);
  assert.equal(run.status, 'DONE');
  assert.equal(run.done, 130);
  assert.equal(run.failed, 2);
  assert.equal(run.pass, RETRY_PASSES);
  assert.equal(w.links[3].tries, 1 + RETRY_PASSES, 'a product that never answers is tried once per pass, not over and over');
  assert.equal(w.links[10].tries, 2);
  assert.equal(w.links[50].tries, 1);
  assert.equal(w.notices.length, 1);
  assert.match(w.notices[0].title, /100%/);
  assert.match(w.notices[0].body, /2 products could not be read/);
  assert.equal(runPercent(run), 100);
});

test('a step stops when its time is up and the next step carries on', async () => {
  const w = world(200);
  let t = 0; const clock = () => (t += 30_000);
  const first = await stepRun(w.db, 'r1', w.refresh, 60_000, clock);
  assert.equal(first.run.status, 'RUNNING');
  assert.ok(first.run.done > 0 && first.run.done < 200);
  assert.ok(runPercent(first.run) > 0 && runPercent(first.run) < 100);
  const second = await stepRun(w.db, 'r1', w.refresh, 600_000);
  assert.equal(second.run.status, 'DONE');
  assert.equal(w.links.every(l => l.tries === 1), true);
});

test('only one step at a time', async () => {
  const w = world(10);
  w.run.leaseUntil = 'held';
  const r = await stepRun(w.db, 'r1', w.refresh, 60_000);
  assert.equal(r.busy, true);
  assert.equal(w.links.some(l => l.attempted), false);
});
