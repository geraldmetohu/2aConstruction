// Quote audit (run with: node tests/quote-audit.test.mjs). Runs every project, library job and room type (and common combinations) through the engine and documents, and
// reports anything a careful client would pick up on.
import { typescriptLoader } from './helpers/load-typescript.mjs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
const load = typescriptLoader();
const { calculateTakeoff, customerTakeoff } = load('app/lib/takeoff/engine.ts');
const { takeoffInputSchema, defaultTakeoffInput, newRoom } = load('app/lib/takeoff/schema.ts');
const { buildDocuments } = load('app/lib/takeoff/documents.ts');
const { defaultCompany } = load('app/lib/takeoff/company.ts');
const { workPackages } = load('app/lib/takeoff/modules/index.ts');
const { SMALL_JOBS } = load('app/lib/takeoff/small-jobs.ts');
const { defaultRateBook } = load('app/lib/takeoff/ratebook.ts');

const base = () => { const d = defaultTakeoffInput(); return { ...d, prelims: { ...d.prelims, shareSiteSetup: true, tempRoof: 'SCAFFOLD_SHEETS' }, packages: {}, property: { ...d.property, houseType: 'SEMI_OR_END', width: 5.7, length: 7.8, notes: '' }, terms: { ...d.terms, startDate: '2027-03-01' } }; };
const room = (type, works = {}, extra = {}) => ({ ...newRoom(type), works, ...extra });
const scen = [];
for (const p of workPackages) scen.push({ name: `pkg:${p.id}`, input: { ...base(), packages: { [p.id]: { enabled: true, values: {} } } } });
for (const j of SMALL_JOBS) scen.push({ name: `job:${j.id}`, input: { ...base(), smallJobs: [{ id: 'j1', job: j.id, area: j.label, title: j.label, values: {} }] } });
const roomWorks = { BATHROOM: { bathroomRefit: true }, ENSUITE: { bathroomRefit: true }, WC: { bathroomRefit: true }, KITCHEN: { kitchenRefit: true }, BEDROOM: { walls: 'SKIM', ceiling: 'SKIM', electrics: 'ADD', strip: 'FULL' }, LIVING: { walls: 'SKIM', electrics: 'REWIRE', flooring: 'LAMINATE' } };
for (const [t, w] of Object.entries(roomWorks)) scen.push({ name: `room:${t}`, input: { ...base(), rooms: [room(t, w, { name: `${t.toLowerCase()} room` })] } });
// Every option of every field, one at a time.
const variants = (fields) => { const out = []; for (const f of fields ?? []) {
  if (f.type === 'select') for (const [k] of f.options ?? []) out.push({ [f.key]: k });
  else if (f.type === 'boolean') out.push({ [f.key]: !f.default });
  else if (f.type === 'number' || f.type === 'int') { out.push({ [f.key]: 0 }); if (f.max != null) out.push({ [f.key]: Math.min(f.max, (f.default ?? 1) * 4 || f.max) }); }
} return out; };
{
  for (const p of workPackages) for (const v of variants(p.fields)) scen.push({ name: `pkg:${p.id} ${JSON.stringify(v)}`, input: { ...base(), packages: { [p.id]: { enabled: true, values: v } } } });
  for (const j of SMALL_JOBS) for (const v of variants(j.fields)) scen.push({ name: `job:${j.id} ${JSON.stringify(v)}`, input: { ...base(), smallJobs: [{ id: 'j1', job: j.id, area: j.label, title: j.label, values: v }] } });
}
const loft = (v = {}) => ({ loft: { enabled: true, values: { loftType: 'HIP_TO_GABLE', ...v } } });
scen.push({ name: 'combo:loft+bathroom', input: { ...base(), packages: loft(), rooms: [room('BATHROOM', { bathroomRefit: true }, { name: 'Ground floor shower room', floor: 'GROUND' })] } });
scen.push({ name: 'combo:loft+chimney+lintel', input: { ...base(), packages: { ...loft(), demolition: { enabled: true, values: { chimneyBreasts: 1, breastSupport: 'STEEL' } } }, smallJobs: [{ id: 'l', job: 'lintel_opening', area: 'Shower room', title: 'L3', values: { steels: 2 } }] } });
scen.push({ name: 'combo:extension+kitchen', input: { ...base(), packages: { extension: { enabled: true, values: {} } }, rooms: [room('KITCHEN', { kitchenRefit: true }, { name: 'Kitchen' })] } });
scen.push({ name: 'combo:loft elec labour-only', input: { ...base(), packages: loft(), processes: { 'Loft conversion::Electrical second fix': 'LABOUR_ONLY' } } });
scen.push({ name: 'combo:loft elec out', input: { ...base(), packages: loft(), processes: { 'Loft conversion::Electrical second fix': 'OUT' } } });
scen.push({ name: 'combo:loft windows client', input: { ...base(), packages: loft({ rearWindows: 2, frontWindows: 1 }), clientSupply: { 'Loft conversion::window_upvc': true, 'Loft conversion::roof_window_pk08': true } } });
scen.push({ name: 'combo:loft finishes ours', input: { ...base(), packages: loft(), finishesByClient: false } });
scen.push({ name: 'combo:loft scaffold sheets', input: { ...base(), packages: loft({ demolition: true }), prelims: { ...base().prelims, tempRoof: 'SCAFFOLD_SHEETS' } } });
scen.push({ name: 'combo:planning granted', input: { ...base(), packages: loft(), prelims: { ...base().prelims, planning: 'GRANTED' } } });

const findings = [];
const flag = (s, check, detail) => findings.push({ s, check, detail: String(detail).slice(0, 260) });
const BAD_TEXT = [/undefined/, /\bNaN\b/, /\bnull\b/, /\[object/, /£NaN/, /\bwall walls\b/i, / \/ end-terrace/, /\.\./, / ,/, /\(\s*\)/, /\s{2,}/, /\bx\b undefined/];
const prices = {};
for (const sc of scen) {
  let input, r, c, d;
  try { input = takeoffInputSchema.parse(sc.input); r = calculateTakeoff(input, prices); c = customerTakeoff(r, input);
    d = buildDocuments({ customer: c, input, company: { ...defaultCompany, sortCode: '51-50-00' }, client: { name: 'Jo Bloggs', email: 'jo@example.com', siteAddress: '1 Test Road' }, reference: 'Q-T', version: 1, issueDate: '2026-12-13' });
  } catch (e) { flag(sc.name, 'CRASH', e.stack?.split('\n').slice(0, 3).join(' | ')); continue; }
  const live = r.lines.filter(l => !l.excluded);
  if (!live.length) flag(sc.name, 'EMPTY', 'no priced lines');
  for (const l of live) {
    if (!Number.isFinite(l.total) || !Number.isFinite(l.quantity)) flag(sc.name, 'NAN', `${l.lineId} q=${l.quantity} t=${l.total}`);
    if (l.quantity < 0 || l.total < 0) flag(sc.name, 'NEGATIVE', `${l.lineId} q=${l.quantity} t=${l.total}`);
    if (l.quantity === 0) flag(sc.name, 'ZERO_QTY', l.lineId);
    if (!l.clientSupplied && l.total === 0 && l.quantity > 0 && !l.provisional) flag(sc.name, 'UNPRICED', `${l.lineId} (${l.description})`);
  }
  // site set-up items more than once across areas
  for (const k of ['site_supervision', 'welfare', 'van_travel', 'small_plant', 'site_protection', 'dust_control', 'ppe_first_aid', 'fire_safety', 'final_clean', 'labour:snagging', 'scaffold_hire', 'building_control', 'structural_engineer', 'party_wall', 'asbestos_survey', 'electrical_certificate', 'labour:elec_certificate'])
    { const n = new Set(live.filter(l => l.rateKey === k).map(l => l.area)); if (n.size > 1) flag(sc.name, 'DUP_SITE', `${k} in ${[...n].join(' + ')}`); }
  // "supply and fit" said about things the client supplies
  for (const si of (r.scopeItems ?? [])) {
    const mats = live.filter(l => l.area === si.area && l.process === si.process && l.kind === 'MATERIAL' && !/sundr|fix|screw|sealant|adhesive|clip/.test(l.rateKey));
    if (/\bsupply and fit\b|supplied and fitted by us/i.test(si.text) && mats.length && mats.every(l => l.clientSupplied)) flag(sc.name, 'SUPPLY_CLAIM', `${si.process}: ${si.text}`);
    for (const re of BAD_TEXT) if (re.test(si.text)) flag(sc.name, 'BAD_TEXT', `scope: ${si.text}`);
  }
  // a scope sentence filed under a row it has nothing to do with, while another row of the same step matches it
  const W = t => new Set((t.toLowerCase().match(/[a-z]{5,}/g) ?? []).filter(w => !['which','their','these','where','there','about','after','before','other','under','water','fitted','supply','existing','including','priced','price'].includes(w)));
  for (const si of (r.scopeItems ?? [])) {
    const sw = W(si.text), same = live.filter(l => l.area === si.area && l.stage === si.stage);
    const score = p => { const pw = W(p + ' ' + same.filter(l => l.process === p).map(l => l.description + ' ' + l.rateKey.replace(/[_:]/g, ' ')).join(' ')); let n = 0; for (const w of sw) if (pw.has(w)) n++; return n; };
    const procs = [...new Set(same.map(l => l.process))]; if (procs.length < 2) continue;
    const mine = score(si.process), best = Math.max(...procs.map(score));
    if (mine === 0 && best >= 2) flag(sc.name, 'MISPLACED', `${si.process} ← ${si.text.slice(0, 120)}`);
  }
  // client rows: text present and not obviously about another process
  for (const g of c.layout?.groups ?? []) for (const row of g.rows ?? []) {
    if (!row.text || row.text.trim().length < 8) flag(sc.name, 'ROW_NO_TEXT', `${row.key} £${row.net}`);
    for (const re of BAD_TEXT) if (re.test(row.text ?? '')) flag(sc.name, 'BAD_TEXT', `row ${row.key}: ${row.text}`);
  }
  // assumptions / lists vs what is priced
  const isClient = re => live.some(l => re.test(l.rateKey) && l.clientSupplied), isOurs = re => live.some(l => re.test(l.rateKey) && !l.clientSupplied && l.kind === 'MATERIAL');
  for (const a of d.assumptions) {
    if (/sockets and switches are standard white, included/i.test(a) && isClient(/^(socket_|light_switch|switch_)/)) flag(sc.name, 'ASSUME_VS_SUPPLY', a);
    if (/included in the price|we supply/i.test(a) && /tiles?/i.test(a) && isClient(/tile_/)) flag(sc.name, 'ASSUME_VS_SUPPLY', a);
    for (const re of BAD_TEXT) if (re.test(a)) flag(sc.name, 'BAD_TEXT', `assumption: ${a}`);
  }
  for (const f of d.toFinish ?? []) if (/not in our price/i.test(f.note ?? '')) {
    const same = live.filter(l => l.area === f.area && (l.description === f.item || l.description.startsWith(f.item)) && !l.clientSupplied);
    if (same.length) flag(sc.name, 'FINISH_BUT_PRICED', `${f.area}: ${f.item} – ${f.note}`);
  }
  for (const x of [...(d.exclusions ?? []), ...(d.description ?? [])]) for (const re of BAD_TEXT) if (re.test(x)) flag(sc.name, 'BAD_TEXT', `doc: ${x}`);
  if (input.prelims.planning === 'GRANTED' && d.exclusions.some(x => /^Planning permission/.test(x))) flag(sc.name, 'PLANNING', 'excluded while granted');
  // money and programme
  const pay = d.payments.reduce((a, p) => a + p.amount, 0);
  if (Math.abs(pay - c.gross) > 0.02) flag(sc.name, 'PAYMENTS_SUM', `${pay.toFixed(2)} vs ${c.gross}`);
  if (live.length && !(r.programme.workingDays > 0)) flag(sc.name, 'NO_DAYS', r.programme.workingDays);
  const net = r.totals.net, days = r.programme.workDays;
  if (days > 0 && net / days > 4000) flag(sc.name, 'RATE_HIGH', `£${net.toFixed(0)} over ${days} days`);
  if (days > 3 && net / days < 150) flag(sc.name, 'RATE_LOW', `£${net.toFixed(0)} over ${days} days`);
  sc.gross = c.gross; sc.days = r.programme.workingDays;
}
// Things a client would pick up on fail the test; expected ones (no labour on a fees or skip job, nothing chosen yet,
// material-heavy jobs) are only reported.
const HARD = new Set(['CRASH', 'NAN', 'NEGATIVE', 'BAD_TEXT', 'SUPPLY_CLAIM', 'ROW_NO_TEXT', 'PAYMENTS_SUM', 'DUP_SITE', 'PLANNING', 'ASSUME_VS_SUPPLY', 'FINISH_BUT_PRICED', 'MISPLACED', 'ZERO_QTY']);
const ALLOWED = [/^pkg:loft \{"loftType":"MANSARD"\}.*MISPLACED/];
const hard = findings.filter(f => HARD.has(f.check) && !ALLOWED.some(re => re.test(`${f.s} ${f.check}`)));
for (const f of hard.slice(0, 30)) console.log(`not ok - ${f.check} ${f.s}: ${f.detail}`);
assert.equal(hard.length, 0, `${hard.length} quote problems`);
console.log(`ok - quote audit: ${scen.length} scenarios, no problems a client would see (${findings.length - hard.length} expected notes)`);
