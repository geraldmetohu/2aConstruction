import { defaultRateBook, isClientFinish, variantGroupOf, wastePercentFor, FORMULA_LINKS, MATERIAL_KITS, PACK_SIZES, WHOLE_UNITS } from "./ratebook";
import { takeoffInputSchema, type RoomInput, type TakeoffInput } from "./schema";
import { fieldVisible, readValues, type Field, type Values, type WorkPackage } from "./package";
import { workPackages } from "./modules/index";
import { roomFields, buildRoom, roomExtraJobs, roomValues } from "./modules/rooms";
import { buildPrelims } from "./modules/prelims";
import { phaseFromWork, placeLine, processOrder } from "./phases";
import { smallJobById, smallJobPrefixes } from "./small-jobs";
import type { AreaSummary, ClientChoice, ScopeItem, ClientOrderItem, CostKind, Phase, PhaseSummary, PriceTable, RateBook, StageSummary, FinishItem, TakeoffLine, TakeoffResult, TakeoffTotals, Trade, TradeSummary, WorkPhase } from "./types";
import { ROOMS_SITE_AREA, workPhaseOrder } from "./types";
import { fmt, money } from "./util";
import { activitiesOf } from "./activities";
import { buildQuoteLayout } from "./quote-format";

/** What the client must specify for an item they supply (from their choices in that area). */
const SPEC_KEYS: [RegExp, string[]][] = [
  [/^tile_|splashback/, ["tileColour", "groutColour", "splashbackColour"]],
  [/^(suite|shower)_/, ["bathGrade", "ensuiteGrade", "layout"]],
  [/^(base|wall)_unit_|^kitchen_sundries$/, ["kitchenGrade"]],
  [/^worktop_/, ["worktop"]],
  [/^floor_/, ["flooring", "kitchenFloor"]],
];
function specFor(rateKey: string, description: string, choices: ClientChoice[]) {
  const keys = SPEC_KEYS.find(([re]) => re.test(rateKey) || re.test(description.toLowerCase()))?.[1] ?? [];
  return choices.filter(c => keys.includes(c.key)).map(c => `${c.label}: ${c.valueLabel}`).join("; ");
}

/** Automatic project name from what is in it (a demolition that is only chimney work is named for it). */
function autoProjectName(pkg: WorkPackage, v: Values): string | undefined {
  if (pkg.id !== "demolition") return undefined;
  const breasts = Number(v.chimneyBreasts) > 0, stacks = Number(v.stacks) > 0;
  if (!breasts && !stacks) return undefined;
  const SETTINGS = new Set(["chimneyBreasts", "stacks", "breastSteelLength", "loadBearingWidth", "concreteThickness", "dustScreens", "hoarding", "asbestosArea", "asbestosSum"]);
  // Sizes of the chimney work itself (steel lengths, column heights…) don't make it a wider demolition.
  if (pkg.fields.some(f => (f.type === "int" || f.type === "number") && !SETTINGS.has(f.key) && !f.key.startsWith("breast") && Number(v[f.key]) > 0)) return undefined;
  return breasts && stacks ? "Chimney removal" : breasts ? "Chimney breast removal" : "Chimney stack removal";
}

export { money, qty2, fmt } from "./util";
export const TAKEOFF_ENGINE_VERSION = "takeoff-3";

export interface Ctx {
  input: TakeoffInput;
  rates: RateBook;
  /** Add a material / supporting / prelim line priced from the rate book. */
  material(stage: string, rateKey: string, quantity: number, formula: string, description?: string, opts?: { byClient?: boolean }): void;
  /**
   * Add labour from the labour price list: cost = quantity × price per unit
   * (minimum ½ day for small jobs); days from output per day. Returns the days.
   */
  labour(stage: string, labourKey: string, quantity: number, formula?: string, description?: string): number;
  /** A sentence for the client's scope of works. Give the step it describes when it isn't the one just priced. */
  scope(text: string, stage?: string): void;
  assume(text: string): void;
  warn(text: string): void;
}

/** Programme days are whole days – part days are rounded up (1.5 → 2). */
const wholeDays = (d: number) => Math.ceil(d - 1e-9);

/** Which part of the job a stage belongs to (for the price summary). */
export function phaseOf(stage: string): Phase {
  if (stage.startsWith("Site ·")) return "SITE";
  // Roof tiling is part of the structure (the house is made watertight first); windows and outside doors go in before plastering.
  if (/roof|re-tiling/i.test(stage)) return "FIRST_FIX";
  return /second fix|decoration|painting|tiling|kitchen fit-out|flooring|finishing|cleaning$|· doors$/i.test(stage) ? "SECOND_FIX" : "FIRST_FIX";
}

export { ROOMS_SITE_AREA } from "./types";

export function calculateTakeoff(rawInput: unknown, prices: PriceTable = {}, rates: RateBook = defaultRateBook): TakeoffResult {
  const input = takeoffInputSchema.parse(rawInput);
  const lines: TakeoffLine[] = [];
  // To finish the job completely (not in our price): what the client provides and work by others.
  const toFinish: FinishItem[] = [], byOthers: { area: string; work: string }[] = [];
  const addOthers = (area: string, work: string) => { if (!byOthers.some(b => b.area === area && b.work === work)) byOthers.push({ area, work }); };
  const leaveOut = (l: TakeoffLine, what: string) => {
    if (l.excluded) return;
    if ((l.kind === "MATERIAL" || l.kind === "SUPPORTING") && l.quantity > 0) toFinish.push({ area: l.area, item: l.description, quantity: l.quantity, unit: l.unit, note: `${what} – not in our price`, estimate: money(l.quantity * l.unitPrice) });
    if (l.kind === "LABOUR") addOthers(l.area, what);
  };
  // Project names: set on the quote, else automatic (a demolition that is only chimney work is "Chimney breast removal").
  // Everything is worked out with the standard names (stable line ids); the names on the quote are put on at the end.
  const nameOf = new Map<string, string>(), shortName = new Map<string, string>(), projectNames: Record<string, string> = {};
  for (const pkg of workPackages) {
    const p = input.packages[pkg.id]; if (!p?.enabled) continue;
    const name = input.projectNames[pkg.id]?.trim() || autoProjectName(pkg, readValues(pkg, p.values));
    if (name && name !== pkg.label) { nameOf.set(pkg.label, name); shortName.set(pkg.short, name); projectNames[pkg.id] = name; }
  }
  const toInternal = (a: string) => { for (const [k, v] of nameOf) if (v === a) return k; return a; };
  const keyIn = (k: string) => { const parts = k.split("::"); if (parts.length > 2) return k; parts[0] = toInternal(parts[0]); return parts.join("::"); };
  const stageIn = (st: string) => { const i = st.indexOf(" · "); if (i < 0) return st; const pre = st.slice(0, i); for (const [sh, v] of shortName) if (v === pre) return `${sh}${st.slice(i)}`; return st; };
  const stageOut = (st: string) => { const i = st.indexOf(" · "); if (i < 0) return st; const name = shortName.get(st.slice(0, i)); return name ? `${name}${st.slice(i)}` : st; };
  if (nameOf.size) {
    input.projectOrder = input.projectOrder.map(toInternal);
    input.labourBasisBy = Object.fromEntries(Object.entries(input.labourBasisBy).map(([k, v]) => [keyIn(k), v]));
    input.processes = Object.fromEntries(Object.entries(input.processes).map(([k, v]) => [keyIn(k), v]));
    input.stageDays = Object.fromEntries(Object.entries(input.stageDays).map(([k, v]) => [stageIn(k), v]));
    input.customItems = input.customItems.map(c => ({ ...c, area: toInternal(c.area) }));
  }
  const stageDaysFor = (st: string) => input.stageDays[st] ?? input.stageDays[stageIn(st)];
  const scope: string[] = [], assumptions: string[] = [], warnings: string[] = [];
  const scopeItems: ScopeItem[] = [];
  const clientChoices: ClientChoice[] = [];
  let n = 0;

  const resolve = (priceKey: string, fallback: number, fallbackConfirmed: boolean) => {
    const edit = input.priceEdits[priceKey];
    if (edit !== undefined) return { unitPrice: edit, source: "MANUAL" as const, confirmed: true, label: undefined };
    const p = prices[priceKey];
    if (p) return { unitPrice: p.price, source: p.source, confirmed: true, label: p.label };
    return { unitPrice: fallback, source: "DEFAULT" as const, confirmed: fallbackConfirmed, label: undefined };
  };
  // Day rates: this quote's own (if set), else the company's.
  const dayRateOf = (t: Trade) => input.tradeRates[t] ?? rates.trades[t]?.dayRate ?? 0;
  const gangDayOf = (gang: { trade: Trade; n: number }[]) => gang.reduce((s, m) => s + m.n * dayRateOf(m.trade), 0);
  const gangText = (gang: { trade: Trade; n: number }[]) => gang.map(m => `${m.n} ${rates.trades[m.trade].name.toLowerCase()}${m.n > 1 ? "s" : ""}`).join(" + ");

  // Stable line ids: same area, stage and rate key are numbered in order of appearance.
  const seen = new Map<string, number>();
  const lineIdFor = (area: string, stage: string, rateKey: string) => {
    const base = `${area}::${stage}::${rateKey}`, i = (seen.get(base) ?? 0) + 1;
    seen.set(base, i);
    return `${base}::${i}`;
  };
  const makeCtx = (area: string, prefix: string): Ctx => {
    const st = (stage: string) => `${prefix} · ${stage}`;
    let current = "";
    // Lines priced since the last scope sentence, by stage: a sentence describes the block of work just before it.
    let block = new Map<string, number>();
    // The same material twice in one stage (e.g. plasterboard for ceilings, walls and party walls) is one line on the order.
    const merged = new Map<string, { line: TakeoffLine; parts: string[] }>();
    const mergedLabour = new Map<string, { line: TakeoffLine; formulas: (string | undefined)[]; parts: string[] }>();
    const touch = (stage: string, weight: number) => { current = stage; block.set(stage, (block.get(stage) ?? 0) + weight); };
    return {
      input, rates,
      material(stage, rateKey, quantity, formula, description, opts) {
        if (!rates.materials[rateKey]) { warnings.push(`Missing material rate "${rateKey}".`); return; }
        if (!(quantity > 0)) return;
        touch(st(stage), 1);
        // A chosen type/size for this material in this area (same group, same unit) replaces the default.
        const materialKey = `${area}::${rateKey}`;
        const group = variantGroupOf(rateKey);
        const chosen = input.materialChoices[materialKey];
        const useKey = chosen && group && group.keys.includes(chosen) && rates.materials[chosen] ? chosen : rateKey;
        const rate = rates.materials[useKey];
        // A "system" priced per m² (felt roof, GRP, tile hanging, render…) is bought as real products: rolls, tins, trims, bags.
        // Kept as one line only when the company has set its own price for the whole system.
        const kit = MATERIAL_KITS[useKey];
        if (kit && input.priceEdits[useKey] === undefined && prices[useKey]?.source !== "COMPANY_RATE" && prices[useKey]?.source !== "MANUAL") {
          for (const [k, q, how] of kit(quantity)) if (rates.materials[k] && q > 0) this.material(stage, k, q, `${how} (${rate.name.toLowerCase()}: ${formula})`, undefined, opts);
          return;
        }
        const r = resolve(useKey, rate.price, rate.confirmed);
        const buyable = rate.kind === "MATERIAL" || rate.kind === "SUPPORTING";
        const clientSupplied = buyable && (input.labourOnly || (input.clientSupply[materialKey] ?? (opts?.byClient ?? (input.finishesByClient && isClientFinish(useKey)))));
        const mergeKey = `${st(stage)}::${useKey}::${clientSupplied ? "client" : "us"}`;
        const prev = merged.get(mergeKey);
        if (prev && !prev.line.excluded) {
          const L = prev.line, d0 = description ?? rate.name;
          const part = d0 === rate.name ? "" : d0.startsWith(rate.name) ? d0.slice(rate.name.length).replace(/^\s*[–-]\s*/, "") : d0;
          if (part && !prev.parts.includes(part)) prev.parts.push(part);
          L.quantity = Math.round((L.quantity + quantity) * 100) / 100;
          const value = money(L.quantity * L.unitPrice);
          L.total = L.clientSupplied ? 0 : value;
          L.formula = `${L.formula.replace(/ · supplied by client \(≈ £[^)]*\)$/, "")} + ${formula}${L.clientSupplied ? ` · supplied by client (≈ £${fmt(value)})` : ""}`;
          L.description = prev.parts.length ? `${rate.name} (${prev.parts.join("; ")})` : rate.name;
          return;
        }
        const lineId = lineIdFor(area, stage, rateKey);
        const excluded = input.excluded[lineId] === true;
        const desc = useKey !== rateKey ? rate.name + (description && description !== rates.materials[rateKey].name ? ` – ${description.split(" – ").slice(1).join(" – ") || description}` : "") : description ?? rate.name;
        const value = money(quantity * r.unitPrice);
        lines.push({ key: `${rateKey}#${++n}`, lineId, area, package: area, stage: st(stage), phase: phaseOf(st(stage)), kind: rate.kind, rateKey: useKey, materialKey, variantGroup: group?.id,
          description: desc, quantity, unit: rate.unit, unitPrice: r.unitPrice, total: clientSupplied || excluded ? 0 : value,
          formula: excluded ? `${formula} · removed from this quote` : clientSupplied ? `${formula} · supplied by client (≈ £${fmt(value)})` : formula,
          source: r.source, sourceLabel: r.label, confirmed: r.confirmed, clientSupplied: clientSupplied && !excluded, excluded, imageUrl: prices[useKey]?.imageUrl });
        const d0 = description ?? rate.name;
        const part0 = d0 === rate.name ? "" : d0.startsWith(rate.name) ? d0.slice(rate.name.length).replace(/^\s*[–-]\s*/, "") : d0;
        merged.set(mergeKey, { line: lines[lines.length - 1], parts: part0 ? [part0] : [] });
      },
      labour(stage, key, quantity, formula, description) {
        const item = rates.labour[key];
        if (!item) { warnings.push(`Missing labour rate "${key}".`); return 0; }
        if (!(quantity > 0)) return 0;
        touch(st(stage), 2); // the job itself counts more than its materials
        // Day work follows the trade's day rate (this quote's, else the company's) unless priced by hand.
        const r = key.startsWith("day_") && input.priceEdits[`labour:${key}`] === undefined
          ? { unitPrice: dayRateOf(item.gang[0].trade), source: "DEFAULT" as const, confirmed: true, label: undefined }
          : resolve(`labour:${key}`, item.price, item.confirmed);
        const work = (q: number) => {
          let days: number, charged = q, working: string;
          if (item.perDay) {
            // Raw days per line; the programme rounds each stage up to half days.
            const minDays = item.minDays ?? 0;
            days = Math.max(minDays, Math.round(q / item.perDay * 100) / 100);
            const minQty = minDays * item.perDay;
            if (q < minQty) charged = minQty;
            working = `${fmt(q)} ${item.unit} × £${fmt(r.unitPrice)}${charged > q ? ` (minimum ${fmt(minDays, 1)} day = ${fmt(minQty)} ${item.unit})` : ""} · ${fmt(days, 1)} day${days === 1 ? "" : "s"} at ${fmt(item.perDay)} ${item.unit}/day · ${gangText(item.gang)}`;
          } else {
            days = Math.round((item.daysPerUnit ?? 0) * q * 100) / 100;
            working = `${fmt(q)} ${item.unit} × £${fmt(r.unitPrice)} · ${fmt(days, 1)} day${days === 1 ? "" : "s"} · ${gangText(item.gang)}`;
          }
          return { days, charged, working };
        };
        // The same job priced by days: days on site × difficulty (hard jobs are charged for more days) × the gang's day rates.
        const diff = item.difficulty ?? 1, gangDay = gangDayOf(item.gang);
        const both = (charged: number, days: number) => {
          const chargedDays = Math.round(Math.max(days, item.minDays ?? 0) * diff * 100) / 100;
          return { byUnit: money(charged * r.unitPrice), chargedDays, byDay: money(chargedDays * gangDay) };
        };
        // The same job twice in one stage (e.g. board & skim for ceilings, walls and party walls) is one line.
        // Different wording for the same job (e.g. hand dig the foundations and the slab) is still one line, naming each part.
        const labKey = `${st(stage)}::labour:${key}`;
        const prevLab = mergedLabour.get(labKey);
        if (prevLab && !prevLab.line.excluded) {
          const L = prevLab.line, before = L.days ?? 0;
          L.quantity = Math.round((L.quantity + quantity) * 100) / 100;
          prevLab.formulas.push(formula);
          const part = description && description !== item.name ? description : "";
          if (part && !prevLab.parts.includes(part)) prevLab.parts.push(part);
          if (prevLab.parts.length > 1) L.description = `${item.name} (${prevLab.parts.map(x => x.toLowerCase().startsWith(item.name.toLowerCase()) ? x.slice(item.name.length).replace(/^\s*[–-]\s*/, "") : x).join("; ")})`;
          const w = work(L.quantity), b = both(w.charged, w.days);
          L.total = b.byUnit; L.byUnit = b.byUnit; L.byDay = b.byDay; L.chargedDays = b.chargedDays;
          L.days = w.days;
          L.formula = `${prevLab.formulas.filter(Boolean).join(" + ")} → ${w.working}`;
          return w.days - before;
        }
        const { days, working } = work(quantity), charged = work(quantity).charged, b = both(charged, days);
        const lineId = lineIdFor(area, stage, `labour:${key}`);
        const excluded = input.excluded[lineId] === true;
        lines.push({ key: `labour:${key}#${++n}`, lineId, area, package: area, stage: st(stage), phase: phaseOf(st(stage)), kind: "LABOUR", rateKey: `labour:${key}`,
          description: description ?? item.name, quantity, unit: item.unit, unitPrice: r.unitPrice, total: excluded ? 0 : money(charged * r.unitPrice),
          formula: (formula ? `${formula} → ${working}` : working) + (excluded ? " · removed from this quote" : ""), source: r.source, sourceLabel: r.label, confirmed: r.confirmed,
          days: excluded ? 0 : days, crew: item.gang.reduce((s, m) => s + m.n, 0), gang: item.gang, excluded,
          byUnit: excluded ? 0 : b.byUnit, byDay: excluded ? 0 : b.byDay, chargedDays: b.chargedDays, gangDayCost: gangDay, ...(diff !== 1 ? { difficulty: diff } : {}) });
        mergedLabour.set(labKey, { line: lines[lines.length - 1], formulas: [formula], parts: description && description !== item.name ? [description] : [] });
        return excluded ? 0 : days;
      },
      scope: (t, stage) => {
        if (stage) { scope.push(t); scopeItems.push({ text: t, area, stage: st(stage) }); block = new Map(); return; }
        const ranked = [...block.entries()].sort((a, b) => b[1] - a[1]);
        const total = ranked.reduce((n, [, w]) => n + w, 0);
        // Work across three or more steps with no main one: a summary of the area, not one step.
        const summary = ranked.length >= 3 && ranked[0][1] / total < 0.5;
        scope.push(t); scopeItems.push({ text: t, area, stage: ranked[0]?.[0] ?? (current || st("Start")), ...(summary ? { summary: true } : {}) });
        block = new Map();
      },
      assume: t => { if (!assumptions.includes(t)) assumptions.push(t); },
      warn: t => warnings.push(t),
    };
  };

  const collectChoices = (fields: Field[], v: Values, visibleWith: Values, scopeKind: "room" | "package", id: string, area: string) => {
    for (const f of fields) if (f.clientChoice && (f.type === "select" || f.type === "text") && fieldVisible(f, visibleWith)) {
      const value = String(v[f.key]);
      clientChoices.push({ scope: scopeKind, id, area, key: f.key, label: f.label, value, valueLabel: f.type === "text" ? (value || "To be chosen") : f.options?.find(([k]) => k === value)?.[1] ?? value, options: f.options ?? [] });
    }
  };

  // Whole-house projects first (loft, extension, roof), then rooms, then site costs.
  const active: { pkg: WorkPackage; values: Values }[] = [];
  for (const pkg of workPackages) {
    const p = input.packages[pkg.id];
    if (!p?.enabled) continue;
    const values = readValues(pkg, p.values);
    active.push({ pkg, values });
    const from = lines.length, scopeFrom = scopeItems.length;
    pkg.build(makeCtx(pkg.label, pkg.short), values);
    // Parts of the project the client is not having (e.g. structure only): those stages are left out.
    const skip = skippedStages(p.values);
    if (skip.size) {
      const out = (stage: string) => skip.has(stage.slice(stage.indexOf(" · ") + 3));
      for (let i = lines.length - 1; i >= from; i--) if (out(lines[i].stage)) { leaveOut(lines[i], lines[i].stage.slice(lines[i].stage.indexOf(" · ") + 3)); lines.splice(i, 1); }
      for (let i = scopeItems.length - 1; i >= scopeFrom; i--) if (out(scopeItems[i].stage)) { const at = scope.indexOf(scopeItems[i].text); if (at >= 0) scope.splice(at, 1); scopeItems.splice(i, 1); }
      assumptions.push(`${pkg.label}: priced for part of the project only – not included: ${[...skip].join(", ").toLowerCase()}.`);
    }
    collectChoices(pkg.fields, values, values, "package", pkg.id, pkg.label);
  }
  const roomWork = new Map<string, Values>();
  // Each room is its own area; two rooms with the same name are kept apart ("Bedroom (2)").
  const usedNames = new Set(active.map(a => a.pkg.label));
  for (const original of input.rooms) {
    let name = original.name, k = 2;
    while (usedNames.has(name)) name = `${original.name} (${k++})`;
    usedNames.add(name);
    const room = name === original.name ? original : { ...original, name };
    const values = roomValues(room);
    buildRoom(makeCtx(room.name, "Rooms"), room, values);
    // Walls taken down, openings and new partitions in this room: the job library's wall jobs, in the room.
    for (const ej of roomExtraJobs(room, values)) { const def = smallJobById.get(ej.job); if (def) def.build(makeCtx(room.name, "Rooms"), readValues(def, ej.values)); }
    roomWork.set(room.name, values);
    collectChoices(roomFields, values, { ...values, roomType: room.type }, "room", room.id, room.name);
  }
  // Jobs priced by hand for this project (a job price, plus materials when given).
  // Jobs from the job library: each priced from its own measurements, in "Small works" or the project / room it belongs to.
  const smallAreas = new Map<string, { dusty: boolean; outdoor: boolean; structural: boolean; count: number }>();
  const prefixes = smallJobPrefixes(input.smallJobs);
  for (const sj of input.smallJobs) {
    const def = smallJobById.get(sj.job);
    if (!def) { warnings.push(`A job on this quote is no longer in the job library ("${sj.job}").`); continue; }
    const area = toInternal(sj.area?.trim() || "Small works"), from = lines.length;
    // A job whose size is 0 (no length, area, count…) is not priced at all – no leftover skip, delivery or fixings.
    const vals = readValues(def, sj.values);
    const size = def.fields.filter(f => (f.type === "number" || f.type === "int") && Number(f.default) > 0 && /^(length|area|count|width|height|steps|items|by|panels|doors|windows|rooms|points|units|lengths|radiators|sockets|lights)$/.test(f.key));
    if (size.some(f => !(Number(vals[f.key]) > 0))) { warnings.push(`${sj.title || def.label}: ${size.filter(f => !(Number(vals[f.key]) > 0)).map(f => f.label.toLowerCase()).join(", ")} is 0 – not priced.`); continue; }
    const rv = roomWork.get(area);
    if (rv) { const clash = roomOverlap(sj.job, rv); if (clash) warnings.push(`${sj.title || def.label} in ${area}: ${clash} is already priced in the room's own work – check it isn't counted twice.`); }
    def.build(makeCtx(area, prefixes.get(sj.id) ?? def.label), vals);
    if (lines.length === from) continue;
    if (sj.basis) for (let k = from; k < lines.length; k++) if (lines[k].kind === "LABOUR") lines[k].jobBasis = sj.basis;
    const f = smallAreas.get(area) ?? { dusty: false, outdoor: true, structural: false, count: 0 };
    smallAreas.set(area, { dusty: f.dusty || !!def.dusty, outdoor: f.outdoor && !!def.outdoor, structural: f.structural || !!def.structural, count: f.count + 1 });
  }

  for (const it of input.customItems) {
    const area = it.area.trim() || "Additional works", stage = `Extra · ${it.title}`;
    const c = input.commercial;
    const gang = [{ trade: it.trade, n: 1 }];
    const parts: { kind: "LABOUR" | "MATERIAL"; price: number; suffix: string; days: number }[] = [{ kind: it.kind, price: it.price, suffix: "", days: it.days }];
    if (it.materialPrice > 0) parts.push({ kind: "MATERIAL", price: it.materialPrice, suffix: " – materials", days: 0 });
    for (const part of parts) {
      const margin = (part.kind === "MATERIAL" ? 1 + c.wastePercent / 100 : 1) * (1 + c.contingencyPercent / 100) * (1 + c.markupPercent / 100);
      const unitCost = it.priceMode === "CLIENT" ? part.price / margin : part.price;
      const rk = `custom:${it.id}${part.suffix ? ":materials" : ""}`;
      const lineId = lineIdFor(area, stage, rk);
      const excluded = input.excluded[lineId] === true;
      lines.push({ key: `${rk}#${++n}`, lineId, area, package: area, stage, phase: it.phase, kind: part.kind, rateKey: rk, customId: it.id, trade: it.trade,
        description: it.title + part.suffix, quantity: it.quantity, unit: it.unit, unitPrice: money(unitCost), total: excluded ? 0 : money(it.quantity * unitCost),
        formula: (it.priceMode === "CLIENT"
          ? `${fmt(it.quantity)} ${it.unit} × £${fmt(part.price)} client price ÷ ${fmt(margin, 3)} (${part.kind === "MATERIAL" ? "waste, " : ""}contingency & markup) = cost`
          : `${fmt(it.quantity)} ${it.unit} × £${fmt(part.price)} cost`) + (part.days ? ` · ${fmt(part.days, 1)} day${part.days === 1 ? "" : "s"}` : "") + (it.provisional ? " · provisional sum" : "") + (excluded ? " · removed from this quote" : ""),
        source: "MANUAL", confirmed: true, days: excluded ? 0 : part.days, crew: 1, gang, excluded,
        ...(it.vatPercent !== null ? { vatPercent: it.vatPercent } : {}), ...(it.provisional ? { provisional: true } : {}) });
    }
    const text = (it.description ? `${it.title}: ${it.description}` : `${it.title}.`) + (it.provisional ? " (Provisional sum – adjusted to the actual cost.)" : "");
    scope.push(text); scopeItems.push({ text, area, stage });
    if (it.provisional) assumptions.push(`${it.title} is a provisional sum: the final account is adjusted up or down to the actual cost.`);
  }

  if (input.labourOnly) assumptions.push("Labour only: you supply all materials to our list and timings (site set-up, plant and waste removal are included in our price). Delays caused by late or wrong materials are charged at our day rates.");

  // Optional extras the client has chosen are priced in at the price offered (ex VAT, margins included).
  input.wording.options.forEach((o, idx) => {
    if (!o.chosen || o.price === null) return;
    const area = "Optional extras", stage = `Extra · ${o.title}`;
    const c = input.commercial, margin = (1 + c.contingencyPercent / 100) * (1 + c.markupPercent / 100);
    const rk = `option:${idx}`, lineId = lineIdFor(area, stage, rk);
    lines.push({ key: `${rk}#${++n}`, lineId, area, package: area, stage, phase: "SECOND_FIX", kind: "LABOUR", rateKey: rk, customId: `option:${idx}`, trade: "GENERAL_BUILDER",
      description: o.title, quantity: 1, unit: "item", unitPrice: money(o.price / margin), total: money(o.price / margin),
      formula: `optional extra chosen by the client: £${fmt(o.price)} ÷ ${fmt(margin, 3)} (contingency & markup) = cost`, source: "MANUAL", confirmed: true, days: 0, crew: 1, gang: [{ trade: "GENERAL_BUILDER", n: 1 }] });
    const text = `${o.title} (optional extra you chose).`;
    scope.push(text); scopeItems.push({ text, area, stage });
  });

  // Who does each line: labour from its gang; materials from their family, else the main trade of the same stage.
  tagTrades(lines);
  // Trade filter: only the chosen trades are priced (site set-up and hand-priced jobs are always kept).
  if (input.trades.length) {
    const keep = new Set(input.trades);
    const trimmed = new Set<string>();
    for (let i = lines.length - 1; i >= 0; i--) if (lines[i].phase !== "SITE" && !lines[i].customId && lines[i].trade && !keep.has(lines[i].trade!)) { trimmed.add(lines[i].area); lines.splice(i, 1); }
    const stagesLeft = new Set(lines.map(l => `${l.area}::${l.stage}`));
    // Where other trades' work was taken out, the written sentences would still describe it: drop them so the quote
    // describes only the jobs left (the scope table then lists those jobs with their quantities).
    for (let i = scopeItems.length - 1; i >= 0; i--) if (!stagesLeft.has(`${scopeItems[i].area}::${scopeItems[i].stage}`) || (trimmed.has(scopeItems[i].area) && !scopeItems[i].stage.startsWith("Extra · "))) { const at = scope.indexOf(scopeItems[i].text); if (at >= 0) scope.splice(at, 1); scopeItems.splice(i, 1); }
    for (let i = clientChoices.length - 1; i >= 0; i--) if (!lines.some(l => l.area === clientChoices[i].area)) clientChoices.splice(i, 1);
    assumptions.push(`Priced for ${input.trades.map(t => rates.trades[t]?.name.toLowerCase() ?? t).join(", ")} work only; other trades are by others.`);
  }

  // Quantities set by hand on the review screen replace the worked-out quantity (the working stays, with the change noted).
  for (const l of lines) {
    const q = input.qtyEdits?.[l.lineId];
    if (q === undefined || l.excluded || l.customId || q === l.quantity) continue;
    const was = l.quantity;
    l.quantity = q;
    if (l.kind === "LABOUR") {
      const item = rates.labour[l.rateKey.replace(/^labour:/, "")];
      if (!item) continue;
      const days = item.perDay ? Math.max(item.minDays ?? 0, Math.round(q / item.perDay * 100) / 100) : Math.round((item.daysPerUnit ?? 0) * q * 100) / 100;
      const chargedDays = Math.round(Math.max(days, item.minDays ?? 0) * (item.difficulty ?? 1) * 100) / 100, byUnit = money(q * l.unitPrice);
      Object.assign(l, { days, chargedDays, byUnit, byDay: money(chargedDays * (l.gangDayCost ?? 0)), total: byUnit });
    } else l.total = l.clientSupplied ? 0 : money(q * l.unitPrice);
    l.formula = `${l.formula} · quantity set by hand: ${fmt(was)} → ${fmt(q)} ${l.unit}`;
  }

  // First and second fix are two visits where the walls are plastered in between: electrical points are cabled and
  // boxed at first fix, the accessories fitted and tested at second fix; radiators are piped at first fix and hung at
  // second fix. Each such job is split (60/40 electrics, 50/50 radiators) and the accessories / radiators move to second fix.
  const plasteredAreas = new Set(lines.filter(l => /^labour:(skim|plasterboard|dot_and_dab|bonding_coat)$/.test(l.rateKey) && !l.excluded).map(l => l.area));
  const ACCESSORY = /^(socket_double|socket_(screwless|chrome|black|usb)|light_switch|switch_(screwless|chrome|black|dimmer)|downlight|shaver_socket|fused_spur|ceiling_rose|pendant_fitting|pendant_premium|data_point|tv_point|cooker_switch|outside_light|wall_light_fitting|led_strip|fan_isolator|dimmer)/;
  const ELEC_POINT = /^labour:elec_(socket|switch|downlight|light_point|spur|isolator|data|shaver|cooker|outside|wall_light|led_strip|fan_fit|dimmer|outdoor_socket)$/;
  const splitFix = (l: TakeoffLine, first: number, place: { phase: WorkPhase; process: string }, firstText: string, secondText: string) => {
    const f = (x: number | undefined) => x === undefined ? undefined : money(x * first), g2 = (x: number | undefined) => x === undefined ? undefined : money(x - money(x * first));
    const d1 = (x: number | undefined) => x === undefined ? undefined : Math.round(x * first * 100) / 100, d2 = (x: number | undefined) => x === undefined ? undefined : Math.round((x - x * first) * 100) / 100;
    const lineId = `${l.lineId}::2nd`, off = l.excluded || input.excluded[lineId] === true;
    const second: TakeoffLine = { ...l, key: `${l.key}b`, lineId, stage: secondStage(l.stage), description: `${l.description} – ${secondText}`, unitPrice: g2(l.unitPrice)!, total: off ? 0 : g2(l.total)!,
      byUnit: off ? 0 : g2(l.byUnit), byDay: off ? 0 : g2(l.byDay), chargedDays: d2(l.chargedDays), days: off ? 0 : d2(l.days), excluded: off, placeAs: place,
      formula: `${Math.round((1 - first) * 100)}% at second fix of: ${l.formula}${off && !l.excluded ? " · removed from this quote" : ""}` };
    Object.assign(l, { description: `${l.description} – ${firstText}`, unitPrice: f(l.unitPrice), total: f(l.total), byUnit: f(l.byUnit), byDay: f(l.byDay), chargedDays: d1(l.chargedDays), days: d1(l.days),
      formula: `${Math.round(first * 100)}% at first fix of: ${l.formula}` });
    lines.splice(lines.indexOf(l) + 1, 0, second);
  };
  // The second visit is its own step of the programme (after plastering), not part of the first fix step.
  const secondStage = (st: string) => { const i = st.indexOf(" · "); return i < 0 ? st : `${st.slice(0, i)} · Second fix`; };
  const moveToSecond = (l: TakeoffLine, place: { phase: WorkPhase; process: string }) => { l.placeAs = place; l.stage = secondStage(l.stage); };
  for (const l of [...lines]) {
    if (!plasteredAreas.has(l.area) || l.customId) continue;
    const at = placeLine(l).process, mat = l.kind === "MATERIAL" || l.kind === "SUPPORTING";
    if (at === "Electrical first fix") {
      if (mat && ACCESSORY.test(l.rateKey)) moveToSecond(l, { phase: "SECOND_FIX", process: "Electrical second fix" });
      else if (ELEC_POINT.test(l.rateKey)) splitFix(l, 0.6, { phase: "SECOND_FIX", process: "Electrical second fix" }, "first fix: cable runs and back boxes", "second fix: fit, connect and test");
    } else if (at === "Plumbing & heating first fix") {
      if (mat && /^(radiator|rad_)/.test(l.rateKey)) moveToSecond(l, { phase: "SECOND_FIX", process: "Radiators" });
      else if (l.rateKey === "labour:radiator_fit") splitFix(l, 0.5, { phase: "SECOND_FIX", process: "Radiators" }, "first fix: pipework to the radiator positions", "second fix: hang, connect and balance");
    }
  }

  // Processes of a project: left out (the client or others do it) or labour only (the client buys the materials).
  const processOf = (l: TakeoffLine) => {
    if (l.placeAs) return l.placeAs.process;
    if (l.customId?.startsWith("option:")) return l.description;
    if (l.customId) { const it = input.customItems.find(c => c.id === l.customId); return it?.process || it?.title || l.description; }
    return placeLine(l).process;
  };
  if (Object.keys(input.processes).length) {
    const wordsOf = (t: string) => new Set(t.toLowerCase().match(/[a-z]{4,}/g) ?? []);
    const stageProcs = new Map<string, Map<string, string>>(), outStages = new Map<string, Set<string>>(), outByArea = new Map<string, Set<string>>(), labourOnly = new Map<string, Set<string>>();
    for (const l of lines) { const k = `${l.area}::${l.stage}`, pr = processOf(l), m = stageProcs.get(k) ?? stageProcs.set(k, new Map()).get(k)!; m.set(pr, `${m.get(pr) ?? pr} ${l.description} ${l.rateKey.replace(/[_:]/g, " ")}`); }
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i], pr = processOf(l), choice = input.processes[`${l.area}::${pr}`];
      if (choice === "OUT") {
        leaveOut(l, pr);
        const k = `${l.area}::${l.stage}`; (outStages.get(k) ?? outStages.set(k, new Set()).get(k)!).add(pr);
        (outByArea.get(l.area) ?? outByArea.set(l.area, new Set()).get(l.area)!).add(pr);
        lines.splice(i, 1);
      } else if (choice === "LABOUR_ONLY" && (l.kind === "MATERIAL" || l.kind === "SUPPORTING") && !l.excluded && !l.clientSupplied && l.materialKey && input.clientSupply[l.materialKey] !== false) {
        const value = money(l.quantity * l.unitPrice);
        l.clientSupplied = true; l.total = 0; l.formula += ` · supplied by client (≈ £${fmt(value)})`;
        (labourOnly.get(l.area) ?? labourOnly.set(l.area, new Set()).get(l.area)!).add(pr);
      }
    }
    // Sentences about left-out work go too (a step with nothing left, or a sentence that is about a left-out process).
    for (let i = scopeItems.length - 1; i >= 0; i--) {
      const sItem = scopeItems[i], k = `${sItem.area}::${sItem.stage}`, outs = outStages.get(k); if (!outs) continue;
      const w = wordsOf(sItem.text); let best = "", score = -1;
      for (const [pr, text] of stageProcs.get(k) ?? []) { const pw = wordsOf(text); let n0 = 0; for (const x of w) if (pw.has(x)) n0++; if (n0 > score) { score = n0; best = pr; } }
      if (!lines.some(l => `${l.area}::${l.stage}` === k) || outs.has(best)) { const at = scope.indexOf(sItem.text); if (at >= 0) scope.splice(at, 1); scopeItems.splice(i, 1); }
    }
    for (const [area, prs] of outByArea) assumptions.push(`${nameOf.get(area) ?? area}: not included – by you or others: ${[...prs].join(", ").toLowerCase()}.`);
    for (const [area, prs] of labourOnly) assumptions.push(`${nameOf.get(area) ?? area}: labour only for ${[...prs].join(", ").toLowerCase()} – you supply the materials (listed for you to order).`);
  }

  // Who supplies the sockets and switches follows the electrical second fix: you supply them when it is labour only.
  const elecStd = "Electrics: sockets and switches are standard white, included in the price; a different style or finish (chrome, black, screwless, USB) is a variation.";
  const fix2 = Object.entries(input.processes).filter(([k]) => k.endsWith("::Electrical second fix")).map(([, v]) => v);
  if (fix2.length && assumptions.includes(elecStd)) {
    const at = assumptions.indexOf(elecStd);
    assumptions[at] = fix2.includes("LABOUR_ONLY") ? "Electrics: you supply the sockets, switches and light fittings (standard white or your choice); we fit, test and certify them – the fitting is included in our price."
      : "Electrics: the second fix (fitting the sockets, switches and lights) is not in this price.";
  }

  if (!active.length && !input.rooms.length && !input.customItems.length && !input.smallJobs.length) warnings.push("Add a room, a project or a job from the library to start.");

  // Preliminaries depend on the programme length of the work above.
  const workDays = summariseStages(lines, stageDaysFor).reduce((s, x) => s + x.days, 0);
  // The programme: the work, plus extra time at the end (or the number of weeks you fix), on a 5 or 6 day week (never Sundays).
  const daysPerWeek = input.terms.workSaturdays ? 6 : 5;
  const planDays = (work: number) => input.terms.programmeWeeks > 0 ? input.terms.programmeWeeks * daysPerWeek : Math.ceil(Math.ceil(work) * (1 + input.terms.programmeBufferPercent / 100));
  const live = lines.filter(l => !l.excluded);
  const elec = {
    any: live.some(l => l.rateKey.startsWith("labour:elec_")),
    // A job that already includes the test & certificate (e.g. an EICR or a fuse board from the job library).
    certified: live.some(l => l.rateKey === "labour:elec_certificate"),
    sockets: live.filter(l => l.rateKey === "socket_double").reduce((s, l) => s + l.quantity, 0),
    cookers: live.filter(l => l.rateKey === "cooker_switch").reduce((s, l) => s + l.quantity, 0),
  };
  // Each project carries its own site preparation, health & safety, waste and snagging (sized from its own days on
  // site); things done once for the whole house go in the first project.
  const roomNames = new Set(lines.filter(l => !active.some(a => a.pkg.label === l.area) && !l.customId).map(l => l.area));
  // Projects in the order they are done: as set by hand, else the biggest project first (its site set-up carries the
  // things done once for the whole house), then the rooms.
  const costOf = (areas: Set<string>) => lines.filter(l => areas.has(l.area)).reduce((s, l) => s + l.total, 0);
  const setOrder = (area: string) => { const i = input.projectOrder.indexOf(area); return i < 0 ? 1e6 : i; };
  // A project with nothing chosen in it brings no site costs either.
  const groups: { area: string; prefix: string; active: typeof active; rooms: typeof input.rooms; areas: Set<string> }[] = [
    ...active.filter(a => lines.some(l => l.area === a.pkg.label)).map(a => ({ area: a.pkg.label, prefix: a.pkg.short, active: [a], rooms: [], areas: new Set([a.pkg.label]) }))
      .map(g => ({ g, k: setOrder(g.area), c: costOf(g.areas) })).sort((x, y) => x.k - y.k || y.c - x.c).map(x => x.g),
    ...(input.rooms.length ? [{ area: ROOMS_SITE_AREA, prefix: "Rooms", active: [], rooms: input.rooms, areas: roomNames }] : []),
  ];
  // Small works not inside a project or room: their own site set-up, sized from the jobs.
  const smallGroup = new Map<string, { dusty: boolean; outdoor: boolean; structural: boolean; count: number }>();
  for (const [area, f] of smallAreas) if (!groups.some(g => g.areas.has(area))) { groups.push({ area, prefix: area, active: [], rooms: [], areas: new Set([area]) }); smallGroup.set(area, f); }
  if (input.projectOrder.length && (input.rooms.length || smallGroup.size)) groups.sort((x, y) => setOrder(x.area) - setOrder(y.area));
  mergeOnceOnly(lines, assumptions);
  if (!groups.length && lines.length) groups.push({ area: "Site set-up & safety", prefix: "Site", active: [], rooms: [], areas: new Set(lines.map(l => l.area)) });
  // Rooms and library jobs done next to a bigger project (loft, extension, conversion, basement, re-roof) share that
  // project's site set-up instead of adding a second one.
  const BIG = new Set(["loft", "extension", "conversion", "basement", "roofing", "outbuilding"]);
  const bigFirst = groups.some(g => g.active.some(a => BIG.has(a.pkg.id)));
  groups.forEach((g, i) => {
    const days = summariseStages(lines.filter(l => g.areas.has(l.area)), stageDaysFor).reduce((s, x) => s + x.days, 0);
    const alongside = bigFirst && (!g.active.length || (input.prelims.shareSiteSetup && i > 0 && !g.active.some(a => BIG.has(a.pkg.id))));
    buildPrelims(makeCtx(g.area, g.prefix), days, g.active, g.rooms, elec, { planDays: planDays(days), daysPerWeek }, i === 0, smallGroup.get(g.area), alongside);
  });
  tagTrades(lines);

  // Project → phase → process: place every line, then set each project out in the order of its phases.
  for (const l of lines) {
    if (l.customId?.startsWith("option:")) { l.workPhase = "SECOND_FIX"; l.process = l.description; continue; }
    if (l.customId) { const it = input.customItems.find(c => c.id === l.customId); l.workPhase = it?.workPhase ?? (it?.phase === "SECOND_FIX" ? "SECOND_FIX" : "FIRST_FIX"); l.process = it?.process || it?.title || l.description; continue; }
    if (l.placeAs) { l.workPhase = l.placeAs.phase; l.process = l.placeAs.process; l.phase = phaseFromWork(l); continue; }
    const at = placeLine(l);
    l.workPhase = at.phase; l.process = at.process;
    l.phase = phaseFromWork(l);
  }
  const areaOrder = new Map<string, number>();
  groups.forEach((g, i) => areaOrder.set(g.area, i));
  for (const l of lines) if (!areaOrder.has(l.area)) areaOrder.set(l.area, l.area === "Optional extras" ? 1e6 : groups.length + areaOrder.size);
  for (const [a] of areaOrder) if (input.projectOrder.includes(a)) areaOrder.set(a, setOrder(a) - 1000);
  // The rooms' shared site set-up comes before the rooms and their snagging after them.
  const roomPos = [...roomNames].map(a => areaOrder.get(a) ?? 0);
  if (areaOrder.has(ROOMS_SITE_AREA) && roomPos.length) areaOrder.set(ROOMS_SITE_AREA, Math.min(...roomPos) - 0.5);
  const roomsEnd = roomPos.length ? Math.max(...roomPos) + 0.5 : 0;
  // With rooms or jobs done alongside a big project, that project's final clean, snagging and handover close the whole
  // job, after the rooms.
  const sharedTail = bigFirst && groups.some(g => !g.active.length) ? Math.max(roomsEnd, ...[...areaOrder.values()].filter(v => v < 1e5)) + 1 : 0;
  const roomsTail = (l: TakeoffLine) => sharedTail && l.workPhase === "SNAGGING" && groups.some(g => g.active.length && g.areas.has(l.area)) ? sharedTail
    : l.area === ROOMS_SITE_AREA && roomPos.length && l.workPhase !== "SITE_PREP" && l.workPhase !== "STRIP_OUT" ? roomsEnd : areaOrder.get(l.area) ?? 0;
  const pos = new Map(lines.map((l, i) => [l, i]));
  const first = new Map<string, number>();
  lines.forEach((l, i) => { const k = `${l.area}::${l.workPhase}::${l.process}`; if (!first.has(k)) first.set(k, i); });
  const firstOf = (l: TakeoffLine) => first.get(`${l.area}::${l.workPhase}::${l.process}`) ?? 0;
  lines.sort((a, b) => roomsTail(a) - roomsTail(b) || workPhaseOrder(a.workPhase) - workPhaseOrder(b.workPhase) || processOrder(a.process) - processOrder(b.process) || firstOf(a) - firstOf(b) || pos.get(a)! - pos.get(b)!);
  // Each scope sentence goes with the process of its step that it talks about (the words it shares with that
  // process's items), else the process holding most of the step's value.
  const words = (t: string) => new Set(t.toLowerCase().match(/[a-z]{4,}/g) ?? []);
  const procs = new Map<string, Map<string, { workPhase: WorkPhase; v: number; text: string }>>();
  for (const l of lines) {
    const k = `${l.area}::${l.stage}`, m = procs.get(k) ?? procs.set(k, new Map()).get(k)!;
    const p = m.get(l.process!) ?? { workPhase: l.workPhase!, v: 0, text: l.process! };
    p.v += l.total; p.text += ` ${l.description} ${l.rateKey.replace(/[_:]/g, " ")}`; m.set(l.process!, p);
  }
  for (const s of scopeItems) {
    const m = procs.get(`${s.area}::${s.stage}`); if (!m) continue;
    const w = words(s.text);
    let best: [string, { workPhase: WorkPhase; v: number; text: string }] | undefined, bestScore = -1;
    for (const e of m) {
      // A word of the process's own name (e.g. "windows", "leadwork") counts for more than one from its items.
      const pw = words(e[1].text), named = words(e[0]); let n = 0; for (const x of w) if (pw.has(x)) n += named.has(x) ? 3 : 1;
      if (n > bestScore || (n === bestScore && e[1].v > (best?.[1].v ?? 0))) { best = e; bestScore = n; }
    }
    if (best) { s.process = best[0]; s.workPhase = best[1].workPhase; }
  }

  // Labour priced two ways; the quote uses the basis chosen for the line, its process, its project / room, else the quote.
  const c0 = input.commercial;
  const basisSet = (l: TakeoffLine) => input.labourBasisBy[l.lineId] ?? l.jobBasis ?? input.labourBasisBy[`${l.area}::${l.process}`] ?? input.labourBasisBy[l.area];
  for (const l of lines) {
    if (l.kind !== "LABOUR" || l.byUnit === undefined) continue;
    const edit = input.daysEdits[l.lineId];
    if (edit !== undefined) { l.chargedDays = edit; l.byDay = money(edit * (l.gangDayCost ?? 0)); }
    if (l.excluded) { l.byUnit = 0; l.byDay = 0; }
    const b = basisSet(l) ?? (c0.labourBasis === "HIGHER" ? ((l.byDay ?? 0) > l.byUnit ? "DAY" : "UNIT") : c0.labourBasis);
    l.basis = b;
    l.total = b === "DAY" ? l.byDay ?? 0 : l.byUnit;
    if (b === "DAY") l.formula += ` → by day rates: ${fmt(l.chargedDays ?? 0)} day${l.chargedDays === 1 ? "" : "s"}${l.difficulty ? ` (${fmt(l.days ?? 0)} on site × ${fmt(l.difficulty)} for a hard job)` : ""}${edit !== undefined ? " (set on this quote)" : ""} × £${fmt(l.gangDayCost ?? 0)} a day (${gangText(l.gang ?? [])})`;
  }
  // Minimum charge: a trade that comes to site is paid at least half a day.
  const leadOf = (l: TakeoffLine) => l.gang?.[0]?.trade ?? l.trade;
  const tradeValue = new Map<Trade, { v: number; last: TakeoffLine }>();
  for (const l of lines) {
    if (l.kind !== "LABOUR" || l.excluded || l.customId || l.workPhase === "SITE_PREP" || l.workPhase === "SNAGGING" || !l.total) continue;
    const t = leadOf(l); if (!t) continue;
    const cur = tradeValue.get(t) ?? { v: 0, last: l };
    tradeValue.set(t, { v: cur.v + l.total, last: l });
  }
  for (const [t, { v, last }] of tradeValue) {
    const half = money(dayRateOf(t) / 2);
    if (v >= half) continue;
    const lineId = lineIdFor(last.area, last.stage, `labour:minimum_${t}`);
    const top = money(half - v), excluded = input.excluded[lineId] === true;
    lines.splice(lines.indexOf(last) + 1, 0, { key: `labour:minimum_${t}#${++n}`, lineId, area: last.area, package: last.area, stage: last.stage, phase: last.phase, workPhase: last.workPhase, process: last.process,
      kind: "LABOUR", rateKey: `labour:minimum_${t}`, trade: t, description: `Minimum charge – ${rates.trades[t].name.toLowerCase()} (half a day)`, quantity: 1, unit: "visit", unitPrice: top, total: excluded ? 0 : top,
      formula: `½ day at £${fmt(dayRateOf(t))} = £${fmt(half)} minimum, less £${fmt(v)} of work = £${fmt(top)}${excluded ? " · removed from this quote" : ""}`, source: "DEFAULT", confirmed: true, days: 0, crew: 1, gang: [{ trade: t, n: 1 }], excluded });
  }

  // Waste by material type and contingency by the risk of each project (custom and optional items keep the flat rates
  // their client prices were worked back from).
  const riskOfPkg: Record<string, number> = { loft: 2, extension: 2, basement: 2, demolition: 2, conversion: 2, damp: 2, roofing: 1.4, internal: 1.4, outbuilding: 1.4, external: 1.4, windows: 1.2, heating: 1.2, energy: 0.8, aircon: 0.8, joinery: 0.8, garden: 0.8, cleaning: 0.6, exteriorPainting: 0.8 };
  const areaRisk = new Map<string, number>();
  for (const a of active) areaRisk.set(a.pkg.label, riskOfPkg[a.pkg.id] ?? 1);
  for (const r of input.rooms) {
    const v = roomValues(r), ls = lines.filter(l => l.area === r.name && l.kind === "LABOUR");
    areaRisk.set(r.name, v.kitchenRefit === true || v.bathroomRefit === true || v.strip === "FULL" || v.ceiling === "REPLACE" ? 1.4 : ls.length && ls.every(l => ["DECORATOR", "CLEANER"].includes(leadOf(l) ?? "")) ? 0.6 : 1);
  }
  for (const l of lines) {
    const flat = !!l.customId;
    const isMat = l.kind === "MATERIAL" || l.kind === "SUPPORTING";
    // Where the quantity already allows for cuts (e.g. "× 1.1 waste", "+ 10% cutting", "+ 5% breakages") no more is added.
    const inQty = /× 1\.1\b|\+ ?\d+ ?% (cut|waste|break|laps)|\+ 10%|waste ÷|\+ laps|\+ joins/.test(l.formula);
    l.wastePercent = !isMat ? 0 : flat || c0.wasteMode === "FLAT" ? c0.wastePercent : inQty ? 0 : wastePercentFor(l.rateKey, l.kind, l.unit, c0.wastePercent);
    const f = flat || c0.contingencyMode === "FLAT" ? 1 : l.kind === "PRELIM" || l.kind === "HEALTH_SAFETY" ? 0.5 : areaRisk.get(l.area) ?? 1;
    l.contingencyPercent = Math.round(c0.contingencyPercent * f * 100) / 100;
  }

  // Site set-up, waste and handover of a project stay at the standard rate (only the installation itself is relieved).
  const siteCost = (l: TakeoffLine) => l.kind === "PRELIM" || l.kind === "HEALTH_SAFETY" || l.workPhase === "SITE_PREP" || l.workPhase === "SNAGGING" || l.rateKey === "skip_8yd";
  // Energy-saving materials relief: installing external wall insulation in a home is zero-rated (GB, to 31 March 2027).
  const ewi = active.find(a => a.pkg.id === "external" && a.values.insulation === true && ["SILICONE", "ACRYLIC", "MONOCOUCHE", "POLYMER"].includes(String(a.values.system)));
  if (ewi && input.commercial.esmZeroRate && input.commercial.vatPercent > 0) {
    for (const l of lines) if (l.area === ewi.pkg.label && l.vatPercent === undefined && !siteCost(l)) l.vatPercent = 0;
    assumptions.push("The external wall insulation installation is zero-rated for VAT (energy-saving materials relief, available to 31 March 2027); other work is at the standard rate.");
    if (input.terms.startDate && input.terms.startDate > "2027-03-31") warnings.push("The 0% VAT relief for energy-saving materials is due to end on 31 March 2027 – check the VAT rate for work after that date.");
  }
  // Same relief for solar panels, batteries, insulation and heat pumps (not EV chargers, boilers or radiators on their own).
  const energyLabel = workPackages.find(p => p.id === "energy")?.label, heatingLabel = workPackages.find(p => p.id === "heating")?.label;
  const esm = (l: TakeoffLine) => !siteCost(l) && (l.package === energyLabel && !/ · EV charging$/.test(l.stage)) || (l.package === heatingLabel && / · Heat pump$/.test(l.stage));
  const esmLines = input.commercial.esmZeroRate && input.commercial.vatPercent > 0 ? lines.filter(l => esm(l) && l.vatPercent === undefined) : [];
  if (esmLines.length) {
    for (const l of esmLines) l.vatPercent = 0;
    assumptions.push("Solar panels, batteries, insulation and heat pumps are zero-rated for VAT when installed in a home (energy-saving materials relief, available to 31 March 2027); other work is at the standard rate.");
    if (input.terms.startDate && input.terms.startDate > "2027-03-31" && !ewi) warnings.push("The 0% VAT relief for energy-saving materials is due to end on 31 March 2027 – check the VAT rate for work after that date.");
  }

  // To finish the job: what is plastered but not decorated, boarded but not floored, framed but without doors, or
  // finishing items taken out of our price – the client provides them (with quantities) or has others do it.
  for (const area of new Set(lines.map(l => l.area))) {
    const all = lines.filter(l => l.area === area), ls = all.filter(l => !l.excluded);
    const has = (re: RegExp) => ls.some(l => re.test(l.rateKey) && (l.total > 0 || l.clientSupplied));
    const qty = (re: RegExp, from = ls) => from.filter(l => re.test(l.rateKey)).reduce((a, l) => a + l.quantity, 0);
    const plastered = qty(/^labour:skim$/) || qty(/^labour:(plasterboard|dot_and_dab)$/);
    const plaster = Math.max(0, plastered - qty(/^labour:(paint_walls|paint_ceilings|mist_coat)$/) / (has(/^labour:mist_coat$/) ? 2 : 1));
    if (plaster > 5) {
      const litres = Math.max(5, Math.ceil(plaster * 3 / 12 / 5) * 5);
      toFinish.push({ area, item: "Paint for the new plaster: mist coat and 2 coats of emulsion (walls & ceilings)", quantity: litres, unit: "litre", note: `about ${Math.round(plaster)} m² of new plaster – decoration is not in our price`, estimate: money(litres * 4) });
      addOthers(area, "Decoration");
    }
    const boarded = qty(/^(floorboard_|chipboard_|osb_18)/) && ls.find(l => /^(floorboard_|chipboard_)/.test(l.rateKey))?.unit === "m2" ? qty(/^(floorboard_|chipboard_)/) : qty(/^labour:floor_board_fit$/);
    if (boarded > 0 && !has(/^labour:(laminate_floor|engineered_floor|lvt_floor|solid_floor|vinyl_floor|carpet)/) && !has(/^floor_(laminate|engineered|lvt|carpet|vinyl|solid)/)) {
      toFinish.push({ area, item: "Floor covering (carpet, laminate or LVT) with underlay", quantity: Math.ceil(boarded), unit: "m2", note: "flooring is not in our price" });
      addOthers(area, "Flooring");
    }
    for (const l of all.filter(x => x.excluded && /^(skirting_|architrave|door_(standard|fire|premium|oak|glazed)|floor_|paint_|wall_light|pendant|downlight|tile_)/.test(x.rateKey) && x.quantity > 0))
      toFinish.push({ area, item: l.description, quantity: l.quantity, unit: l.unit, note: "taken out of our price", estimate: money(l.quantity * l.unitPrice) });
    const linings = qty(/^door_lining/);
    if (linings > 0 && !has(/^door_(standard|fire|premium|oak|glazed)/)) {
      toFinish.push({ area, item: "Internal door leaves with hinges, handles and latches", quantity: Math.ceil(linings), unit: "door", note: "the openings are framed and lined; the doors are not in our price" });
      addOthers(area, "Hanging the doors");
    }
    // Door leaves or windows the client buys: we fit them, the supply is theirs.
    if (ls.some(l => l.clientSupplied && /^door_(standard|fire|premium|oak|glazed)/.test(l.rateKey))) addOthers(area, "Supplying the doors");
    if (ls.some(l => l.clientSupplied && /(window|velux|roof_light|rooflight)/.test(l.rateKey))) addOthers(area, "Supplying the windows");
  }

  // The names on the quote (e.g. "Chimney breast removal" instead of "Demolition & strip-out").
  if (nameOf.size) {
    const disp = (a: string) => nameOf.get(a) ?? a;
    for (const l of lines) { l.area = disp(l.area); l.package = disp(l.package); l.stage = stageOut(l.stage); }
    for (const x of scopeItems) { x.area = disp(x.area); x.stage = stageOut(x.stage); }
    for (const c of clientChoices) c.area = disp(c.area);
    for (const f of toFinish) f.area = disp(f.area);
    for (const b of byOthers) b.area = disp(b.area);
  }

  // Materials are bought whole: a part roll, bag or tin is a whole one (e.g. 52 m² of membrane on 50 m² rolls = 2 rolls).
  roundToWholeProducts(lines, prices, rates);

  const stages = summariseStages(lines, stageDaysFor);
  const totals = summariseTotals(lines, input);
  const workOnly = Math.ceil(stages.reduce((s, x) => s + x.days, 0));
  const workingDays = planDays(workOnly);
  if (input.terms.programmeWeeks > 0 && workingDays < workOnly) warnings.push(`${input.terms.programmeWeeks} weeks is shorter than the work itself (${workOnly} working days) – add more people or more weeks.`);
  const unconfirmedRates = [...new Set(lines.filter(l => !l.confirmed && !l.excluded && !l.clientSupplied).map(l => l.description))];

  // CDM 2015: notify HSE (F10) when the work lasts over 30 working days with more than 20 people on site at once, or over 500 person-days.
  const personDays = stages.reduce((s, x) => s + x.personDays, 0), peakCrew = Math.max(0, ...stages.map(x => x.crew));
  if ((workingDays > 30 && peakCrew > 20) || personDays > 500) warnings.push(`This project is notifiable to HSE (F10) under CDM 2015: ${Math.round(personDays)} person-days${peakCrew > 20 ? `, up to ${peakCrew} on site` : ""}. Send the F10 before the start and display it on site.`);

  // Ordering, inspections and sign-offs the programme waits on.
  const liveLines = lines.filter(l => !l.excluded && l.total > 0);
  const hasKey = (re: RegExp) => liveLines.some(l => re.test(l.rateKey));
  const holdPoints: string[] = [];
  // The site set-up's own asbestos survey covers the demolition too.
  if (hasKey(/^asbestos_survey/)) for (let i = warnings.length - 1; i >= 0; i--) if (/^No asbestos survey: one is required before demolition/.test(warnings[i])) warnings.splice(i, 1);
  if (hasKey(/^asbestos_survey/)) holdPoints.push("Asbestos survey before anything is stripped out; if asbestos is found, it is removed first.");
  if (hasKey(/^bat_survey/)) holdPoints.push("Bat survey before the roof is opened (any further surveys only run May–September).");
  if (hasKey(/^(ldc_fee|planning_fee|prior_approval_fee)/)) holdPoints.push("Planning / lawful development certificate granted before the start (about 8 weeks from the application).");
  if (hasKey(/^party_wall/)) holdPoints.push("Party wall notices served at least 2 months before work on the party wall (1 month for excavations); awards agreed before that work starts.");
  if (hasKey(/^structural_engineer/) || hasKey(/^beam_\d/)) holdPoints.push("Structural calculations approved by Building Control before the steel is ordered; steel takes about 1–2 weeks to make and deliver.");
  if (hasKey(/^building_control/)) holdPoints.push("Building Control inspections – the work waits for each: start, foundations before concrete, drains before backfilling, steel and structure before covering, insulation before boarding, and completion.");
  if (hasKey(/^scaffold_licence/)) holdPoints.push("Scaffold licence and any parking suspensions applied for at least 2 weeks before the scaffold or skip arrives.");
  if (hasKey(/^(window_|roof_window|rooflight_|lantern_|sliding_|bifold|door_set|patio_door|front_door)/)) holdPoints.push("Windows, doors and roof windows ordered at the start – allow 3–6 weeks to make.");
  if (hasKey(/^(staircase|labour:staircase)/)) holdPoints.push("New staircase measured once the floor is in – allow 2–3 weeks to make.");
  if (hasKey(/^(base_unit|wall_unit|worktop)/)) holdPoints.push("Kitchen ordered after the final measure – allow 4–8 weeks; worktops templated once the units are fixed.");
  if (clientChoices.length) holdPoints.push("Your choices (tiles, sanitaryware, colours and finishes) are needed at least 2 weeks before second fix so nothing waits.");
  if (hasKey(/^labour:elec_/)) holdPoints.push("Electrics: first fix checked before plastering; tested and certified at the end.");
  if (hasKey(/^labour:(boiler|gas_pipe|heat_pump)/)) holdPoints.push("Gas and heating work by a Gas Safe / MCS engineer, notified to Building Control; commissioning certificate at handover.");

  // Day-work rates for extra work charged by time: day rate + contingency + markup, rounded to £5.
  const cm = (1 + input.commercial.contingencyPercent / 100) * (1 + input.commercial.markupPercent / 100);
  const dayTrades = [...new Set<Trade>(["GENERAL_BUILDER", "LABOURER", ...lines.filter(l => l.kind === "LABOUR" && l.gang?.length && !l.excluded).flatMap(l => l.gang!.map(g => g.trade))])];
  const dayworks = dayTrades.filter(t => rates.trades[t]).map(t => ({ trade: t, name: rates.trades[t].name, rate: Math.round(dayRateOf(t) * cm / 5) * 5 }));

  const scaffoldCost = money(lines.filter(l => l.rateKey.startsWith("scaffold_") || l.rateKey === "chimney_scaffold").reduce((s, l) => s + l.total, 0));
  const clientOrders: ClientOrderItem[] = lines.filter(l => l.clientSupplied && !l.excluded).map(l => ({ area: l.area, description: l.description, quantity: l.quantity, unit: l.unit, estimate: money(l.quantity * l.unitPrice), imageUrl: l.imageUrl, materialKey: l.materialKey!,
    stage: l.stage, spec: specFor(l.rateKey, l.description, clientChoices.filter(c => c.area === l.area)) }));
  return {
    lines, stages, totals, clientChoices, clientOrders,
    phases: summarisePhases(lines),
    scaffolding: { included: scaffoldCost > 0, cost: scaffoldCost },
    areas: summariseAreas(lines),
    trades: summariseTrades(lines, input.tradeRates && Object.keys(input.tradeRates).length ? { ...rates, trades: Object.fromEntries(Object.entries(rates.trades).map(([k, t]) => [k, { ...t, dayRate: dayRateOf(k as Trade) }])) as RateBook["trades"] } : rates),
    programme: {
      workingDays, workDays: workOnly, bufferDays: Math.max(0, workingDays - workOnly), daysPerWeek, fixedWeeks: input.terms.programmeWeeks > 0,
      weeks: input.terms.programmeWeeks > 0 ? input.terms.programmeWeeks : Math.max(1, Math.ceil(workingDays / daysPerWeek)),
      personDays: Math.round(stages.reduce((s, x) => s + x.personDays, 0) * 10) / 10,
      peakCrew: Math.max(0, ...stages.map(s => s.crew)),
    },
    scope, scopeItems, assumptions, warnings, unconfirmedRates, holdPoints, dayworks, toFinish, byOthers, projectNames,
  };
}

/** Material families and the trade that fits them (roof tiles before wall / floor tiles). */
const MATERIAL_TRADE: [RegExp, Trade][] = [
  [/^(tile_(concrete|clay)|slate_|ridge_tile|dry_ridge|lead_|breather_membrane|batten_|felt_system|grp_system|roof_trims|fascia|soffit|gutter|downpipe|eaves_protector|over_fascia|polytop|pipe_clip$|offset_bend|pipe_socket|pipe_shoe|roof_window|rooflight_|lantern_|roof_lantern|upstand_kerb|clad_)/, "ROOFER"],
  [/^(render_|ewi_|masonry_paint$)/, "RENDERER"],
  [/^(cable_|back_box|elec_|light_switch|socket_double|fused_spur|fan_isolator|data_point|tv_point|cooker_switch|shaver_socket|outside_light|ceiling_rose|pendant_fitting|downlight|consumer_unit|rcbo|main_bonding|smoke_alarm|ufh_mat|extractor_fan)/, "ELECTRICIAN"],
  [/^(pipe_(cu|pex)|elbow|tee_|pipe_insert|isolating_valve|flexi_|tap_connector|pipe_clip_|solder|ptfe|waste_|bend(45|90)_|trap_|basin_waste|bath_waste|shower_waste|sink_waste|washer_valve|standpipe|soil_|pan_connector|wc_fixing|stopcock|drain_cock|mdpe|duct_sleeve|outside_tap|rad_valves|inhibitor|radiator|towel_rail|heating_pipework|suite_|shower_(standard|mid|premium)$|plumbing_sundries|sink_tap)/, "PLUMBER"],
  [/^(tile_|grout|wall_tile_|floor_tile$|tanking_kit|splashback_tile)/, "TILER"],
  [/^(paint_|mist_coat_paint|wood_(trade|premium|undercoat)|stain_block|filler_caulk|masking|emulsion|decor_sundries|knotting_primer|door_paint|dust_sheets)/, "DECORATOR"],
  [/^(plasterboard_|dab_adhesive|drywall_screws|board_screws)/, "DRYLINER"],
  [/^(multifinish|scrim_beads|bonding_plaster|pva_bond|grit_primer|angle_bead|stop_bead|jointing_tape|coving)/, "PLASTERER"],
  [/^(base_unit|wall_unit|worktop|kitchen_sundries)/, "KITCHEN_FITTER"],
  [/^(facing_brick|dense_block|thermal_block|mortar_|wall_ties|cavity_|lintel|wall_starter|weep_vent|dpc$)/, "BRICKLAYER"],
  [/^(timber_|door_(standard|fire|premium|oak|glazed|lining|fixings|stop)|architrave|skirting_|hinges_|handle_|gripfill|fire_door_kit|door_closer|floorboard_|plywood_|osb_|staircase|window_board)/, "CARPENTER"],
];

/** Give every line a trade. Labour: the lead of its gang. Materials: their family, else the biggest labour trade in the same stage / area. */
function tagTrades(lines: TakeoffLine[]) {
  const main = (ls: TakeoffLine[]) => {
    const by = new Map<Trade, number>();
    for (const l of ls) if (l.kind === "LABOUR" && l.gang?.length) by.set(l.gang[0].trade, (by.get(l.gang[0].trade) ?? 0) + l.quantity * l.unitPrice);
    return [...by.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  const byStage = new Map<string, TakeoffLine[]>(), byArea = new Map<string, TakeoffLine[]>();
  for (const l of lines) { (byStage.get(`${l.area}::${l.stage}`) ?? byStage.set(`${l.area}::${l.stage}`, []).get(`${l.area}::${l.stage}`)!).push(l); (byArea.get(l.area) ?? byArea.set(l.area, []).get(l.area)!).push(l); }
  const stageMain = new Map<string, Trade | undefined>(), areaMain = new Map<string, Trade | undefined>();
  for (const l of lines) {
    if (l.trade || l.phase === "SITE") continue;
    if (l.kind === "LABOUR" && l.gang?.length) { l.trade = l.gang[0].trade; continue; }
    const fam = MATERIAL_TRADE.find(([re]) => re.test(l.rateKey))?.[1];
    if (fam) { l.trade = fam; continue; }
    const sk = `${l.area}::${l.stage}`;
    if (!stageMain.has(sk)) stageMain.set(sk, main(byStage.get(sk) ?? []));
    if (!areaMain.has(l.area)) areaMain.set(l.area, main(byArea.get(l.area) ?? []));
    l.trade = stageMain.get(sk) ?? areaMain.get(l.area) ?? "GENERAL_BUILDER";
  }
}

function summarisePhases(lines: TakeoffLine[]): PhaseSummary[] {
  return (["FIRST_FIX", "SECOND_FIX", "SITE"] as Phase[]).map(phase => {
    const ls = lines.filter(l => l.phase === phase);
    const materials = money(ls.filter(l => l.kind === "MATERIAL" || l.kind === "SUPPORTING").reduce((s, l) => s + l.total, 0));
    const labour = money(ls.filter(l => l.kind === "LABOUR").reduce((s, l) => s + l.total, 0));
    const siteCosts = money(ls.filter(l => l.kind === "PRELIM" || l.kind === "HEALTH_SAFETY").reduce((s, l) => s + l.total, 0));
    return { phase, materials, labour, siteCosts, total: money(materials + labour + siteCosts) };
  }).filter(p => p.total > 0);
}

function summariseAreas(lines: TakeoffLine[]): AreaSummary[] {
  const map = new Map<string, AreaSummary>();
  for (const l of lines) {
    const a = map.get(l.area) ?? { area: l.area, cost: 0, days: 0 };
    a.cost = money(a.cost + l.total);
    a.days = Math.round((a.days + (l.days ?? 0)) * 100) / 100;
    map.set(l.area, a);
  }
  return [...map.values()];
}

/**
 * Stage duration: different trades work side by side, the same trade works in
 * sequence. Stage days = the longest single-trade total within the stage.
 */
function summariseStages(lines: TakeoffLine[], daysSet: (stage: string) => number | undefined = () => undefined): StageSummary[] {
  const order: string[] = [];
  const map = new Map<string, StageSummary & { byTrade: Map<string, number>; crewByTrade: Map<string, number> }>();
  for (const l of lines) {
    if (!map.has(l.stage)) { order.push(l.stage); map.set(l.stage, { stage: l.stage, package: l.area, days: 0, crew: 0, personDays: 0, cost: 0, byTrade: new Map(), crewByTrade: new Map() }); }
    const s = map.get(l.stage)!;
    s.cost = money(s.cost + l.total);
    if (l.days && l.gang?.length) {
      const lead = l.gang[0].trade;
      s.byTrade.set(lead, (s.byTrade.get(lead) ?? 0) + l.days);
      s.crewByTrade.set(lead, Math.max(s.crewByTrade.get(lead) ?? 0, l.crew ?? 0));
      s.personDays += l.days * (l.crew ?? 0);
    }
  }
  return order.map(k => {
    const { byTrade, crewByTrade, ...s } = map.get(k)!;
    const worked = wholeDays(Math.max(0, ...byTrade.values())), set = daysSet(s.stage);
    // Days set by hand for this stage win (you can do it faster – or need longer); the finish date follows.
    const days = set !== undefined ? set : worked;
    const crew = [...crewByTrade.values()].reduce((a, b) => a + b, 0);
    return { ...s, days, crew, personDays: Math.round(s.personDays * 10) / 10, ...(set !== undefined ? { workedDays: worked } : {}) };
  });
}

function summariseTrades(lines: TakeoffLine[], rates: RateBook): TradeSummary[] {
  const map = new Map<Trade, TradeSummary>();
  for (const l of lines) {
    if (l.kind !== "LABOUR" || !l.gang?.length) continue;
    const weights = l.gang.map(m => m.n * rates.trades[m.trade].dayRate);
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    l.gang.forEach((m, i) => {
      const s = map.get(m.trade) ?? { trade: m.trade, name: rates.trades[m.trade].name, dayRate: rates.trades[m.trade].dayRate, days: 0, personDays: 0, cost: 0, stages: [] };
      s.days = Math.round((s.days + (l.days ?? 0)) * 100) / 100;
      s.personDays = Math.round((s.personDays + (l.days ?? 0) * m.n) * 100) / 100;
      s.cost = money(s.cost + l.total * weights[i] / total);
      if (!s.stages.includes(l.area)) s.stages.push(l.area);
      map.set(m.trade, s);
    });
  }
  // Implied day rate = what this quote pays per person-day.
  for (const s of map.values()) { if (s.personDays > 0) s.dayRate = Math.round(s.cost / s.personDays); s.days = wholeDays(s.days); }
  return [...map.values()].sort((a, b) => b.cost - a.cost);
}

/** A line's waste and contingency (by material type / project risk when set on the line, else the quote's flat %). */
export const lineWaste = (l: TakeoffLine, c: { wastePercent: number }) => l.kind === "MATERIAL" || l.kind === "SUPPORTING" ? (l.wastePercent ?? c.wastePercent) : 0;
export const lineContingency = (l: TakeoffLine, c: { contingencyPercent: number }) => l.contingencyPercent ?? c.contingencyPercent;
/** Selling price of a line before any discount: cost + waste, + contingency, + markup. */
export const lineSell = (l: TakeoffLine, c: { wastePercent: number; contingencyPercent: number; markupPercent: number }) =>
  l.total * (1 + lineWaste(l, c) / 100) * (1 + lineContingency(l, c) / 100) * (1 + c.markupPercent / 100);

function summariseTotals(lines: TakeoffLine[], input: TakeoffInput): TakeoffTotals {
  const by = (k: CostKind) => money(lines.filter(l => l.kind === k).reduce((s, l) => s + l.total, 0));
  const c = input.commercial;
  const material = by("MATERIAL"), supporting = by("SUPPORTING"), labour = by("LABOUR"), prelim = by("PRELIM"), healthSafety = by("HEALTH_SAFETY");
  const waste = money(lines.reduce((s, l) => s + l.total * lineWaste(l, c) / 100, 0));
  const costSubtotal = money(material + supporting + waste + labour + prelim + healthSafety);
  const contingency = money(lines.reduce((s, l) => s + l.total * (1 + lineWaste(l, c) / 100) * lineContingency(l, c) / 100, 0));
  const markup = money((costSubtotal + contingency) * c.markupPercent / 100);
  const labourByUnit = money(lines.filter(l => l.kind === "LABOUR").reduce((s, l) => s + (l.byUnit ?? l.total), 0));
  const labourByDay = money(lines.filter(l => l.kind === "LABOUR").reduce((s, l) => s + (l.byDay ?? l.total), 0));
  const netBeforeDiscount = money(costSubtotal + contingency + markup);
  const discount = money(Math.min(netBeforeDiscount, netBeforeDiscount * c.discountPercent / 100 + c.discountAmount));
  const net = money(netBeforeDiscount - discount);
  // VAT by rate: each line's selling price (margins applied, discount spread evenly) at its own rate.
  const sellRaw = lines.reduce((s, l) => s + lineSell(l, c), 0);
  const scale = sellRaw > 0 ? net / sellRaw : 0;
  const byRate = new Map<number, number>();
  for (const l of lines) {
    const rate = l.vatPercent ?? c.vatPercent;
    byRate.set(rate, (byRate.get(rate) ?? 0) + lineSell(l, c) * scale);
  }
  if (!byRate.size) byRate.set(c.vatPercent, 0);
  const vatBreakdown = [...byRate.entries()].sort((a, b) => b[0] - a[0]).map(([percent, n]) => ({ percent, net: money(n), vat: money(n * percent / 100) }));
  // Rounding: the breakdown nets add up to the net.
  const nd = money(net - vatBreakdown.reduce((s, x) => s + x.net, 0));
  if (nd) { vatBreakdown[0].net = money(vatBreakdown[0].net + nd); vatBreakdown[0].vat = money(vatBreakdown[0].net * vatBreakdown[0].percent / 100); }
  const vat = money(vatBreakdown.reduce((s, x) => s + x.vat, 0));
  return { material, supporting, waste, labour, prelim, healthSafety, costSubtotal, contingency, markup, netBeforeDiscount, discount, net, vat, gross: money(net + vat), vatBreakdown, labourByUnit, labourByDay };
}

/**
 * Customer-safe projection: selling prices per room / project and stage, programme,
 * scope and the choices still to make. No unit costs, suppliers, waste, contingency or markup.
 */
export function customerTakeoff(result: TakeoffResult, input?: TakeoffInput) {
  const direct = result.lines.reduce((s, l) => s + l.total, 0);
  const factor = direct > 0 ? result.totals.net / direct : 0;
  const sections = result.stages.map(s => ({ stage: s.stage, package: s.package, days: s.days, net: money(s.cost * factor) }));
  const drift = money(result.totals.net - sections.reduce((s, x) => s + x.net, 0));
  if (sections.length && drift) sections[sections.length - 1].net = money(sections[sections.length - 1].net + drift);
  const areas = result.areas.map(a => ({ area: a.area, net: money(a.cost * factor) }));
  const areaDrift = money(result.totals.net - areas.reduce((s, x) => s + x.net, 0));
  if (areas.length && areaDrift) areas[areas.length - 1].net = money(areas[areas.length - 1].net + areaDrift);
  return {
    sections, areas,
    packages: areas.map(a => ({ package: a.area, net: a.net })),
    net: result.totals.net, vat: result.totals.vat, gross: result.totals.gross,
    /** Discount before VAT (0 when none) and VAT by rate. Missing on older versions. */
    discount: result.totals.discount ? { label: input?.commercial.discountLabel || "Discount", amount: result.totals.discount, netBeforeDiscount: result.totals.netBeforeDiscount } : undefined as { label: string; amount: number; netBeforeDiscount: number } | undefined,
    vatBreakdown: result.totals.vatBreakdown as TakeoffTotals["vatBreakdown"] | undefined,
    guide: { low: Math.floor(result.totals.gross * 0.95 / 50) * 50, high: Math.ceil(result.totals.gross * 1.1 / 50) * 50 },
    programme: result.programme,
    trades: result.trades.map(t => ({ trade: t.name, days: t.days })),
    scope: result.scope,
    scopeItems: result.scopeItems,
    activities: activitiesOf(result.lines.filter(l => !l.excluded && (l.total > 0 || l.clientSupplied)).map(l => l.rateKey)),
    assumptions: result.assumptions,
    /** Ordering, inspections and sign-offs the programme waits on; day-work rates for extras. Missing on older versions. */
    holdPoints: result.holdPoints ?? [],
    toFinish: (result.toFinish ?? []).map(({ estimate: _e, ...f }) => f),
    byOthers: result.byOthers ?? [],
    projectNames: result.projectNames ?? {},
    dayworks: result.dayworks ?? [],
    clientChoices: result.clientChoices,
    phases: result.phases.map(p => ({ phase: p.phase, materials: money(p.materials * factor), labour: money(p.labour * factor), siteCosts: money(p.siteCosts * factor), total: money(p.total * factor) })),
    clientOrders: result.clientOrders.map(o => ({ area: o.area, description: o.description, quantity: o.quantity, unit: o.unit, imageUrl: o.imageUrl, stage: o.stage, spec: o.spec })),
    scaffolding: { included: result.scaffolding.included },
    rooms: (input?.rooms ?? []).map((r: RoomInput) => ({ id: r.id, name: r.name, type: r.type, floor: r.floor, length: r.length, width: r.width, height: r.height })),
    /** Scope table in the chosen format (simple / normal / itemised). Missing on versions saved before formats existed. */
    // The client's layout is always set out by project / room: prices per trade are for the office only.
    layout: buildQuoteLayout(result, input ? { ...input, terms: { ...input.terms, groupBy: "AREA" } } : input, defaultRateBook.trades) as ReturnType<typeof buildQuoteLayout> | undefined,
  };
}
export type CustomerTakeoff = ReturnType<typeof customerTakeoff>;

/** Stages of a project left out of the price, stored in the project's values as `_skip` ("Plastering,Decoration"). */
export function skippedStages(values: Record<string, unknown> | undefined): Set<string> {
  return new Set(String(values?._skip ?? "").split(",").map(x => x.trim()).filter(Boolean));
}

/**
 * Rounds each material up to whole products for each area: the pack size comes from the supplier link
 * (e.g. 50 m² a roll), else the rate book's usual pack, else 1 for things bought by the roll, bag, tin, sheet…
 * The extra goes on the largest line of that material, with a note in its working.
 */
export function roundToWholeProducts(lines: TakeoffLine[], prices: PriceTable, rates: RateBook) {
  const groups = new Map<string, TakeoffLine[]>();
  for (const l of lines) {
    if ((l.kind !== "MATERIAL" && l.kind !== "SUPPORTING") || l.excluded || l.clientSupplied || l.customId || !(l.quantity > 0)) continue;
    const k = `${l.area}::${l.rateKey}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(l);
  }
  for (const group of groups.values()) {
    const L0 = group[0], unit = rates.materials[L0.rateKey]?.unit ?? L0.unit;
    const linked = prices[L0.rateKey]?.pack;
    // A formula link converts a representative product to our unit: its "pack" is not a pack to buy.
    const pack = linked && linked > 0 && !FORMULA_LINKS.has(L0.rateKey) ? linked : PACK_SIZES[L0.rateKey] ?? (WHOLE_UNITS.has(unit) ? 1 : 0);
    if (!(pack > 0)) continue;
    if (pack === 1) {
      // Bought one at a time (tiles, sheets, rolls, bags): every line is a whole number.
      for (const L of group) {
        const whole = Math.ceil(L.quantity - 1e-6);
        if (whole - L.quantity < 0.005) { L.quantity = whole; continue; }
        L.quantity = whole;
        L.total = money(L.quantity * L.unitPrice);
        L.formula += ` · rounded up to ${whole}${wholeWord(L.unit, whole)}`;
      }
      continue;
    }
    const sum = group.reduce((s, l) => s + l.quantity, 0);
    const count = Math.ceil(sum / pack - 1e-6);
    const extra = Math.round((count * pack - sum) * 100) / 100;
    if (extra < 0.005) continue;
    const L = group.reduce((a, b) => (b.quantity > a.quantity ? b : a));
    L.quantity = Math.round((L.quantity + extra) * 100) / 100;
    L.total = money(L.quantity * L.unitPrice);
    L.formula += pack === 1 ? ` · rounded up to ${count} whole` : ` · rounded up to ${count} × ${fmt(pack)} ${unit} (whole products)`;
  }
}

const wholeWord = (unit: string, n: number) => unit === "each" || unit === "item" ? " whole" : ` whole ${n === 1 || unit.endsWith("s") ? unit : /(x|sh|ch)$/.test(unit) ? unit + "es" : unit + "s"}`;


/** Library jobs that repeat what a room's own work already prices (warned, not removed – the user decides). */
const OVERLAPS: [RegExp, (v: Values) => boolean, string][] = [
  [/^(bathroom_strip|bathroom_refit|bathroom_parts|sanitary|shower_fit)$/, v => v.bathroomRefit === true, "bathroom work"],
  [/^(kitchen_strip|kitchen_fit|worktop_replace|kitchen_doors|appliance_fit|kitchen_plumbing)$/, v => v.kitchenRefit === true, "kitchen work"],
  [/^(strip_room)$/, v => v.strip !== "NONE" || v.bathroomRefit === true || v.kitchenRefit === true, "strip out"],
  [/^(tile_remove)$/, v => Number(v.oldTiles) > 0 || (v.convertFrom !== "SAME" && v.convertFrom !== undefined), "tile removal"],
  [/^(skim|replaster|board_skim|patch_plaster|artex_skim)$/, v => (v.walls ?? "NONE") !== "NONE" || (v.ceiling ?? "NONE") !== "NONE", "plastering"],
  [/^(ceiling_replace|ceiling_overboard)$/, v => v.ceiling === "REPLACE" || v.ceiling === "OVERBOARD" || v.bpRemoveCeiling === true, "the ceiling"],
  [/^(paint|hallway_paint)$/, v => v.paintWalls === true || v.paintCeiling === true, "painting"],
  [/^(floor_lay|carpet_fit|tile_floor|floor_level|floor_ply_overlay)$/, v => (v.flooring ?? "NONE") !== "NONE", "flooring"],
  [/^(elec_points|elec_downlights|elec_wall_lights|elec_swap|socket_move)$/, v => (v.electrics ?? "NONE") !== "NONE", "electrics"],
  [/^(radiator_new|radiator_replace|radiator_hang)$/, v => Number(v.newRadiators) > 0, "radiators"],
  [/^(door_internal|door_hang_only)$/, v => Number(v.newDoors) > 0, "doors"],
  [/^(wall_remove|structural_opening|lintel_opening|doorway_new|stud_wall_build)$/, v => (v.openUp ?? "NONE") !== "NONE" || Number(v.newWall) > 0, "walls & openings"],
];
export function roomOverlap(job: string, v: Values): string | null {
  for (const [re, on, what] of OVERLAPS) if (re.test(job) && on(v)) return what;
  return null;
}

/** Actions done once however many jobs need them. Whole quote: one drain-down, test & refill for all the plumbing.
 *  Each area (room / project): one bathroom or kitchen strip-out, one ceiling pull-down, one loft clearance, one kitchen plumbing first fix. */
const ONCE_PER_QUOTE = new Set(["labour:plumb_test"]);
const ONCE_PER_AREA = new Set(["labour:strip_bathroom", "labour:strip_kitchen", "labour:ceiling_pull_down", "labour:ceiling_joist_remove", "labour:strip_loft_clear", "labour:kitchen_plumbing", "labour:bathroom_first_fix", "labour:services_cap"]);
export function mergeOnceOnly(lines: TakeoffLine[], assumptions: string[]) {
  const keep = new Map<string, TakeoffLine>(), drop = new Set<TakeoffLine>(), shared: string[] = [];
  for (const l of lines) {
    if (l.excluded || l.customId) continue;
    const k = ONCE_PER_QUOTE.has(l.rateKey) ? l.rateKey : ONCE_PER_AREA.has(l.rateKey) ? `${l.area}::${l.rateKey}` : "";
    if (!k) continue;
    const first = keep.get(k);
    if (!first) { keep.set(k, l); continue; }
    // Keep the bigger one (a whole ceiling beats part of one); the other is covered by it.
    const [big, small] = l.quantity > first.quantity ? [l, first] : [first, l];
    keep.set(k, big); drop.add(small);
    big.formula = `${big.formula} · also covers ${small.area === big.area ? small.stage.split(" · ").pop() : small.area} (done once)`;
    if (ONCE_PER_QUOTE.has(l.rateKey)) shared.push(small.area);
  }
  if (!drop.size) return;
  for (let i = lines.length - 1; i >= 0; i--) if (drop.has(lines[i])) lines.splice(i, 1);
  if (shared.length) { const t = "All the plumbing is drained down, tested and refilled once, not room by room."; if (!assumptions.includes(t)) assumptions.push(t); }
}
