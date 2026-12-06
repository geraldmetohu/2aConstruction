// Internal work plan for a job: the stages in the order they are done (who, how long, what gets done) and every
// material sorted by the date it has to be ordered, so long-lead items (steels, windows, kitchens, staircases)
// are ordered weeks ahead and merchant stock a couple of days before the stage starts.
// Pure logic (no "server-only"): built from the accepted quote's lines and the programme. Internal only – never
// shown to the client (costs and suppliers are ours).
import type { ProgrammeRow } from "./documents";
import type { TakeoffLine, Trade } from "./types";
import { materialKey, type MaterialStage, type MaterialStatus } from "./materials";

export interface LeadTime { days: number; why: string }
export interface PlanMaterial {
  key: string; stage: string; stageLabel: string; step: number; description: string; quantity: number; unit: string; cost: number;
  lead: LeadTime;
  /** Working day of the programme the stage starts on (1 = first day). */
  neededDay: number;
  /** Calendar dates, when the job has a start date. */
  neededOn?: string; orderBy?: string;
  /** Working days from today to the order-by date (negative = late). */
  daysLeft?: number;
  status: MaterialStatus;
}
export interface PlanStep {
  n: number; stage: string; label: string; days: number; startDay: number; endDay: number; start?: string; end?: string;
  trades: { trade: Trade; name: string; people: number; days: number }[];
  tasks: string[];
  /** Tasks ticked as done. */
  done: string[];
  /** How far the stage is: ticked work and bought materials, by value (100 when the stage is marked done). */
  percent: number;
  materials: PlanMaterial[];
  /** Things to check or book before the stage can start. */
  before: string[];
  status: "DONE" | "IN_PROGRESS" | "NOT_STARTED";
}
export interface WorkPlan {
  steps: PlanStep[];
  /** Every material once, earliest order-by first. */
  orderList: PlanMaterial[];
  /** Order-by in the past or within the next 5 working days and not yet ordered. */
  orderNow: number;
  late: number;
  holdPoints: string[];
  dated: boolean;
}

// ---------------------------------------------------------------- Lead times (working days before the stage starts)
const LEADS: [RegExp, LeadTime][] = [
  [/^(beam_|flitch_plate|steel_column|steel_cleat|bearing_plate)/, { days: 10, why: "steel cut & drilled to the engineer's schedule" }],
  [/^(bifold_|sliding_|lantern_|roof_lantern|rooflight_custom|lantern_custom|french_|patio_door|juliet_balcony|window_alu|window_timber|window_sash|window_upvc|window_upvc_|triple_glazing|garage_window|door_composite|door_timber_front|door_alu_front|porch_kit)/, { days: 25, why: "made to measure – survey then 4–6 weeks" }],
  [/^(roof_window|rooflight_|velux_)/, { days: 7, why: "merchant order, usually a week" }],
  [/^(staircase|stair_|balustrade_kit|newel_post)/, { days: 15, why: "staircase made or ordered to size" }],
  [/^(base_unit_|wall_unit_|worktop_quartz|worktop_granite|worktop_sintered|joinery_fronts|kitchen_)/, { days: 20, why: "kitchen ordered once the layout is signed off; stone tops templated after the units" }],
  [/^(suite_|shower_|bath_|basin_|vanity_|wc_|concealed_cistern|electric_shower|towel_rail|radiator_column|radiator_vertical|radiator_aluminium|boiler_|cylinder_|heat_pump_|solar_|inverter_|battery_|ev_charger|ac_|aircon)/, { days: 7, why: "ordered in – about a week" }],
  [/^(tile_|wall_tile_|floor_tile|floor_engineered|floor_solid_oak|floor_lvt|floor_laminate|floor_bamboo|floor_carpet|paving_)/, { days: 7, why: "finish chosen by the client, then ordered" }],
  [/^(door_|fire_door_set|architrave_oak|skirting_oak)/, { days: 5, why: "doors and oak joinery ordered in" }],
  [/^(scaffold|chimney_scaffold|skip_|muck_away|props_hire|mini_digger|access_platform|welfare|hoarding|bay_suspension|skip_permit|scaffold_licence)/, { days: 3, why: "book the hire / permit" }],
  [/^(concrete_c25|concrete_part_load|screed_liquid|ready_mortar_bag)/, { days: 2, why: "book the pour / delivery" }],
];
const DEFAULT_LEAD: LeadTime = { days: 2, why: "merchant stock – next-day delivery plus a day spare" };
export function leadTime(rateKey: string): LeadTime {
  const k = rateKey.replace(/^.*::/, "");
  return LEADS.find(([re]) => re.test(k))?.[1] ?? DEFAULT_LEAD;
}

// ---------------------------------------------------------------- Working-day maths
const iso = (d: Date) => d.toISOString().slice(0, 10);
const at = (s: string) => new Date(`${s}T00:00:00Z`);
const weekend = (d: Date) => d.getUTCDay() === 0 || d.getUTCDay() === 6;
/** Move `n` working days (Mon–Fri) from a date; negative goes back. */
export function addWorkingDays(date: string, n: number): string {
  const d = at(date), step = n < 0 ? -1 : 1;
  let left = Math.abs(n);
  while (left > 0) { d.setUTCDate(d.getUTCDate() + step); if (!weekend(d)) left--; }
  return iso(d);
}
/** Working days from `a` to `b` (negative when b is before a). */
export function workingDaysBetween(a: string, b: string): number {
  if (a === b) return 0;
  const from = at(a), to = at(b), sign = to > from ? 1 : -1, d = new Date(from);
  let n = 0;
  while (iso(d) !== iso(to)) { d.setUTCDate(d.getUTCDate() + sign); if (!weekend(d)) n += sign; }
  return n;
}

// ---------------------------------------------------------------- The plan
const r2 = (n: number) => Math.round(n * 100) / 100;
const isMaterial = (l: TakeoffLine) => (l.kind === "MATERIAL" || l.kind === "SUPPORTING") && !l.excluded && !l.clientSupplied;

export function workPlan(
  lines: TakeoffLine[],
  programme: ProgrammeRow[],
  o: { today: string; tradeNames?: Partial<Record<Trade, string>>; holdPoints?: string[]; materials?: MaterialStage[]; stageStatus?: Record<string, PlanStep["status"]>; ticks?: TaskTick[]; stagePercent?: Record<string, number> },
): WorkPlan {
  const status = new Map<string, MaterialStatus>();
  for (const st of o.materials ?? []) for (const it of st.items) status.set(materialKey(st.stage, it.description, it.unit), it.status);
  const rows = programme.filter(r => r.days > 0);
  const dated = rows.some(r => !!r.start);
  const steps: PlanStep[] = rows.map((r, i) => {
    const mine = lines.filter(l => l.stage === r.stage && !l.excluded);
    // Trades: people in the gang and the days they put in on this stage.
    const trades = new Map<Trade, { people: number; days: number }>();
    for (const l of mine) if (l.kind === "LABOUR" && l.gang?.length) for (const g of l.gang) {
      const t = trades.get(g.trade) ?? { people: 0, days: 0 };
      trades.set(g.trade, { people: Math.max(t.people, g.n), days: r2(t.days + (l.days ?? 0)) });
    }
    const tasks = [...new Set(mine.filter(l => l.kind === "LABOUR").map(taskKey))];
    const mats = new Map<string, PlanMaterial>();
    for (const l of mine) if (isMaterial(l)) {
      const key = materialKey(r.stage, l.description, l.unit), x = mats.get(key);
      if (x) { x.quantity = r2(x.quantity + l.quantity); x.cost = r2(x.cost + l.total); if (leadTime(l.rateKey).days > x.lead.days) x.lead = leadTime(l.rateKey); continue; }
      mats.set(key, { key, stage: r.stage, stageLabel: r.label, step: i + 1, description: l.description, quantity: l.quantity, unit: l.unit, cost: r2(l.total), lead: leadTime(l.rateKey), neededDay: r.startDay, status: status.get(key) ?? "NEEDED" });
    }
    for (const m of mats.values()) if (r.start) {
      m.neededOn = r.start; m.orderBy = addWorkingDays(r.start, -m.lead.days); m.daysLeft = workingDaysBetween(o.today, m.orderBy);
    }
    const before: string[] = [];
    const longest = [...mats.values()].sort((a, b) => b.lead.days - a.lead.days)[0];
    if (longest && longest.lead.days >= 7) before.push(`Order ${longest.description.toLowerCase()} ${longest.lead.days} working days ahead (${longest.lead.why}).`);
    if (mine.some(l => /^(beam_|steel_column|knock_through|structural|underpin)/.test(l.rateKey))) before.push("Engineer's calcs approved and Building Control notified; props and temporary works ready.");
    if (mine.some(l => /^(scaffold|chimney_scaffold)/.test(l.rateKey))) before.push("Scaffold up and handover certificate on site before anyone works at height.");
    if (/foundation|groundwork/i.test(r.label)) before.push("Building Control to inspect the excavation before concrete.");
    if (/first fix/i.test(r.label)) before.push("Book first-fix inspections before boarding / plastering.");
    return {
      n: i + 1, stage: r.stage, label: r.label, days: r.days, startDay: r.startDay, endDay: r.endDay, start: r.start, end: r.end,
      trades: [...trades].map(([trade, t]) => ({ trade, name: o.tradeNames?.[trade] ?? titleCase(trade), people: t.people, days: t.days })).sort((a, b) => b.days - a.days),
      tasks, done: tasks.filter(t => (o.ticks ?? []).some(k => k.stage === r.stage && k.task === t)), percent: o.stagePercent?.[r.stage] ?? 0, materials: [...mats.values()].sort((a, b) => b.lead.days - a.lead.days || a.description.localeCompare(b.description)), before,
      status: o.stageStatus?.[r.stage] ?? "NOT_STARTED",
    };
  });
  const orderList = steps.flatMap(s => s.materials).sort((a, b) =>
    (a.orderBy && b.orderBy ? a.orderBy.localeCompare(b.orderBy) : (a.neededDay - a.lead.days) - (b.neededDay - b.lead.days)) || a.step - b.step || a.description.localeCompare(b.description));
  const open = orderList.filter(m => m.status === "NEEDED" && m.daysLeft !== undefined);
  return { steps, orderList, orderNow: open.filter(m => m.daysLeft! <= 5).length, late: open.filter(m => m.daysLeft! < 0).length, holdPoints: o.holdPoints ?? [], dated };
}

const fmtQty = (n: number) => (Math.round(n * 100) / 100).toLocaleString("en-GB");
const titleCase = (t: string) => t.toLowerCase().replace(/_/g, " ").replace(/^./, c => c.toUpperCase());

// ---------------------------------------------------------------- Progress from ticked work and bought materials
export interface TaskTick { stage: string; task: string }
/** The name a labour line is ticked by (the same work on one stage twice is one task). */
export const taskKey = (l: Pick<TakeoffLine, "description" | "quantity" | "unit">) => `${l.description}${l.quantity && l.unit ? ` – ${fmtQty(l.quantity)} ${l.unit}` : ""}`;

/**
 * Percent done of each stage: the value of its ticked work plus its materials bought, delivered or not needed, over
 * the value of all its work and materials (our own materials only). Stages with nothing to tick are left out.
 */
export function autoProgress(lines: TakeoffLine[], ticks: TaskTick[], materials: { stage: string; description: string; unit: string; status: MaterialStatus }[] = []): Map<string, number> {
  const done = new Set(ticks.map(t => `${t.stage}\u0000${t.task}`));
  const confirmed = new Set<string>();
  for (const it of materials) if (it.status !== "NEEDED") confirmed.add(materialKey(it.stage, it.description, it.unit));
  const by = new Map<string, { total: number; done: number }>();
  for (const l of lines) {
    if (l.excluded) continue;
    const labour = l.kind === "LABOUR", mat = isMaterial(l);
    if (!labour && !mat) continue;
    const w = Math.max(0.01, l.total), x = by.get(l.stage) ?? { total: 0, done: 0 };
    x.total += w;
    if (labour ? done.has(`${l.stage}\u0000${taskKey(l)}`) : confirmed.has(materialKey(l.stage, l.description, l.unit))) x.done += w;
    by.set(l.stage, x);
  }
  return new Map([...by].filter(([, x]) => x.total > 0).map(([st, x]) => [st, Math.round(x.done / x.total * 100)]));
}
