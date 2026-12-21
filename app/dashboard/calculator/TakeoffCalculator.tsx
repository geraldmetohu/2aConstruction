"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle, Calculator, ChevronDown, ChevronUp, ClipboardList, Copy, FileText, FolderOpen, HardHat, History, House, LayoutList,
  Eye, EyeOff, Lock, PenLine, Plus, Printer, RotateCcw, Save, Send, Settings2, Trash2, Users, Wrench,
} from "lucide-react";
import { calculateTakeoff, customerTakeoff } from "@/app/lib/takeoff/engine";
import { workPackages } from "@/app/lib/takeoff/modules/index";
import { ROOM_JOBS, roomFields, roomGeometry, roomJobs, roomTypeDefaults } from "@/app/lib/takeoff/modules/rooms";
import { skippedStages } from "@/app/lib/takeoff/engine";
import { toSpec } from "@/app/lib/takeoff/package";
import {
  accessOptions, ageOptions, constructionOptions, defaultTakeoffInput, floorOptions, houseTypeOptions, newRoom, occupancyOptions,
  parkingOptions, roomTypeOptions, takeoffInputSchema, type CustomItem, type RoomInput, type TakeoffInput,
} from "@/app/lib/takeoff/schema";
import { confirmChange } from "@/app/componets/dashboard/confirm-change";
import { stepsNeeded, type ChangeConfirmation } from "@/app/lib/takeoff/change-guard";
import { phaseLabels, priceSourceLabels, WORK_PHASES, workPhaseLabels, type WorkPhase, type PriceSource, type PriceTable, type RateBook, type TakeoffLine, type TakeoffResult, type Trade } from "@/app/lib/takeoff/types";
import { isClientFinish, materialVariants } from "@/app/lib/takeoff/ratebook";
import { mergeMaterials, stepName } from "@/app/lib/takeoff/merge-view";
import { PackageFields } from "@/app/componets/takeoff/PackageFields";
import { DocumentsViewer } from "@/app/componets/takeoff/DocumentsViewer";
import { buildDocuments } from "@/app/lib/takeoff/documents";
import { defaultCompany, missingCompanyFields, resolveSigner, type CompanyProfile } from "@/app/lib/takeoff/company";

const todayIso = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
import { saveTakeoffQuote, sendTakeoffQuote, setQuoteSignerAction } from "./actions";
import { BEFORE_SIGNING, CLIENT_DOCS } from "@/app/lib/takeoff/doc-kinds";
import { linkVisitQuoteAction } from "../site-visits/actions";
import { JobLibrary } from "./JobLibrary";
import { DescribeJob, FindAnything, StartGuide } from "./QuoteHelpers";
import { CustomWork, fieldsForTrades, LoftRooms, TradeFilter, WordingEditor } from "./QuoteExtras";
import { ClientCard, missingClientDetails, ModePicker, packageTrades, ProjectPicker, QuickStart, ReviewCard, ScaffoldCard, TradePicker, WholeHome } from "./Wizard";

const gbp = (x: number) => `£${x.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const gbp0 = (x: number) => `£${Math.round(x).toLocaleString("en-GB")}`;
const field = "mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm outline-none focus:border-amber-600 focus:ring-2 focus:ring-amber-200";
const btn = "inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold disabled:opacity-40";
const sourceTone: Record<PriceSource, string> = {
  LIVE_SUPPLIER: "bg-emerald-100 text-emerald-800", CATALOGUE: "bg-sky-100 text-sky-800", COMPANY_RATE: "bg-neutral-200 text-neutral-800",
  DEFAULT: "bg-neutral-100 text-neutral-600", MANUAL: "bg-violet-100 text-violet-800",
};
const roomSpec = { fields: roomFields.filter(f => f.key !== "jobs"), defaults: Object.fromEntries(roomFields.map(f => [f.key, f.default])) };
const label = (opts: readonly (readonly [string, string])[], v: string) => opts.find(([k]) => k === v)?.[1] ?? v;
const STORAGE = "2a-takeoff-draft-v3";

type Step = "start" | "house" | "floors" | "rooms" | "projects" | "extras" | "site" | "review" | "wording";
type Tab = "breakdown" | "trades" | "programme" | "choices" | "documents" | "history";
type Commercial = { markupPercent: number; wastePercent: number; contingencyPercent: number } | null;
type Client = { name: string; email: string; address: string };
export type SavedQuote = {
  id: string; reference: string; status: "DRAFT" | "SENT" | "ACCEPTED" | "DECLINED"; version: number; publishedVersion: number | null;
  client: Client; input: TakeoffInput;
  versions: { version: number; reason: string; gross: number | null; visibleToClient: boolean; createdAt: string }[];
  events: { kind: string; message: string; actorKind: string; createdAt: string }[];
  /** Who signs this quote's documents ("" = company default). */
  signerId?: string;
};
/** A new quote started from a site visit (everything recorded on the visit already filled in). */
export type VisitPrefill = { visitId: string; reference: string; input: TakeoffInput; client: Client; quoteId: string | null; quoteReference: string | null; summary?: string[] };

/** An input the calculator can't use, in plain words: which field and what is wrong (not the raw validation dump). */
function readableError(e: unknown): string {
  const issues = (e as { issues?: { path: (string | number)[]; message: string; code?: string; maximum?: number; minimum?: number }[] })?.issues;
  if (!Array.isArray(issues) || !issues.length) return e instanceof Error ? e.message.slice(0, 300) : "Check the inputs.";
  const names: Record<string, string> = { notes: "Notes for the client", intro: "Covering letter", exclusions: "Not included", title: "Title", description: "Description", text: "Text" };
  return issues.slice(0, 3).map(x => {
    const key = String(x.path[x.path.length - 1] ?? "");
    const where = names[key] ?? x.path.join(" › ");
    if (x.code === "too_big" && x.maximum != null) return `${where} is too long – at most ${x.maximum.toLocaleString("en-GB")} ${typeof x.maximum === "number" && x.maximum > 50 ? "characters" : ""}`.trim() + ".";
    if (x.code === "too_small" && x.minimum != null) return `${where} needs at least ${x.minimum}.`;
    return `${where}: ${x.message}`;
  }).join(" ");
}

export function TakeoffCalculator({ rates: todayRates, prices: todayPrices, locked = null, savedResult = null, notes, commercial, storage, saved, company = defaultCompany, savedJobs = [], clientFormats = {}, prefill = null }: {
  prefill?: VisitPrefill | null;
  /** A sent quote: the prices it was sent with (used unless the office re-prices it). */
  locked?: { rates: RateBook; prices: PriceTable; at: string; version: number } | null;
  /** What the sent version worked out as (shown untouched until something is changed). */
  savedResult?: TakeoffResult | null;
  rates: RateBook; prices: PriceTable; notes: string[]; commercial: Commercial; storage: boolean; saved: SavedQuote | null; company?: CompanyProfile;
  savedJobs?: CustomItem[]; clientFormats?: Record<string, { format: string; groupBy: string }>;
}) {
  const router = useRouter();
  // Sent quotes keep their prices: the saved rate book unless "Re-price at today's rates" is pressed (then saved that way).
  const [reprice, setReprice] = useState(false);
  const [acceptedUnlock, setAcceptedUnlock] = useState<ChangeConfirmation | null>(null);
  const rates = locked && !reprice ? locked.rates : todayRates, prices = locked && !reprice ? locked.prices : todayPrices;
  // A new quote starts empty: no project ticked, nothing priced (£0) until you choose the work.
  const fresh = () => {
    const d0 = defaultTakeoffInput();
    const d = { ...d0, packages: {}, prelims: { ...d0.prelims, tempRoof: "SCAFFOLD_SHEETS" as const, shareSiteSetup: true } };
    const terms = { ...d.terms, format: company.quoteFormat ?? d.terms.format, groupBy: company.quoteGroupBy ?? d.terms.groupBy };
    return { ...d, terms, ...(commercial ? { commercial: { ...d.commercial, ...commercial } } : {}) };
  };
  const [formatTouched, setFormatTouched] = useState(!!saved);
  const [input, setInput] = useState<TakeoffInput>(() => saved?.input ?? prefill?.input ?? fresh());
  const [client, setClient] = useState<Client>(saved?.client ?? prefill?.client ?? { name: "", email: "", address: "" });
  const [step, setStep] = useState<Step>(saved ? "review" : "start");
  // A new, empty quote starts with the "What type of quote?" choice; nothing else is shown until one is picked.
  const [typeChosen, setTypeChosen] = useState<boolean>(() => !!saved || !!prefill);
  // Phones: keep the current step visible in the swipeable step strip.
  const stepStrip = useRef<HTMLElement>(null);
  useEffect(() => { const el = stepStrip.current?.querySelector<HTMLElement>('[aria-current="step"]'); if (el && stepStrip.current && getComputedStyle(stepStrip.current).display !== "none") el.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" }); }, [step]);
  const [groupBy, setGroupBy] = useState<"area" | "process">("area");
  const [tab, setTab] = useState<Tab>("breakdown");
  const [last, setLast] = useState<TakeoffResult | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState<"" | "save" | "send">("");
  // The send box: which documents go to the client with the quote (quotation, contract and cancellation form ticked).
  const [sendBox, setSendBox] = useState(false);
  // A sent quote: whether saving emails the client about the update (unticked = they just see it in their portal).
  const [emailUpdate, setEmailUpdate] = useState(true);
  const [sendDocs, setSendDocs] = useState<string[]>(BEFORE_SIGNING);
  const [reason, setReason] = useState("");
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null);
  const [signerId, setSignerId] = useState(saved?.signerId ?? "");

  // Unsaved drafts for a new quote are kept in this browser only.
  useEffect(() => {
    if (saved || prefill) return;
    try {
      const s = JSON.parse(localStorage.getItem(STORAGE) ?? "null");
      const p = takeoffInputSchema.safeParse(s?.input);
      if (p.success) setInput(p.data);
      if (s?.client) setClient(c => ({ ...c, ...s.client }));
      // A draft with something in it carries on where it was; an empty one starts with the type choice.
      if (p.success && (p.data.rooms.length || p.data.smallJobs.length || p.data.customItems.length || Object.values(p.data.packages).some(x => x?.enabled) || s?.client?.name)) setTypeChosen(true);
    } catch { /* optional */ }
  }, [saved, prefill]);
  useEffect(() => { if (!saved && !prefill) try { localStorage.setItem(STORAGE, JSON.stringify({ input, client })); } catch { /* ignore */ } }, [input, client, saved, prefill]);

  const computed = useMemo(() => {
    try { return { result: calculateTakeoff(input, prices, rates), error: "" }; }
    catch (e) { return { result: null, error: readableError(e) }; }
  }, [input, prices, rates]);
  useEffect(() => { if (computed.result) setLast(computed.result); }, [computed.result]);
  // A sent quote that hasn't been touched shows exactly what was sent (its saved result), so calculator updates since
  // then never change what you see. Change anything (or re-price) and it is worked out again.
  const asSent = !!(locked && savedResult && !dirty && !reprice && savedResult.totals && Array.isArray(savedResult.lines));
  const calcNow = computed.result ?? last;
  const result = asSent && calcNow ? { ...calcNow, ...savedResult!, totals: { ...calcNow.totals, ...savedResult!.totals } } as TakeoffResult : calcNow;
  const drift = asSent && calcNow ? Math.round((calcNow.totals.gross - savedResult!.totals.gross) * 100) / 100 : 0;

  const update = (fn: (i: TakeoffInput) => TakeoffInput) => { setInput(fn); setDirty(true); };
  const setProp = (v: Partial<TakeoffInput["property"]>) => update(i => ({ ...i, property: { ...i.property, ...v } }));
  const setPrelims = (v: Partial<TakeoffInput["prelims"]>) => update(i => ({ ...i, prelims: { ...i.prelims, ...v } }));
  const setTerms = (v: Partial<TakeoffInput["terms"]>) => update(i => ({ ...i, terms: { ...i.terms, ...v } }));
  const setCommercial = (v: Partial<TakeoffInput["commercial"]>) => update(i => ({ ...i, commercial: { ...i.commercial, ...v } }));
  // Labour basis for one line / process / project (null = back to the quote's basis); charged days for one line; this quote's day rates.
  const setBasis = (key: string, b: "UNIT" | "DAY" | null) => update(i => { const m = { ...i.labourBasisBy }; if (b) m[key] = b; else delete m[key]; return { ...i, labourBasisBy: m }; });
  const setDays = (lineId: string, v: number | null) => update(i => { const m = { ...i.daysEdits }; if (v === null) delete m[lineId]; else m[lineId] = v; return { ...i, daysEdits: m }; });
  const setProcess = (key: string, v: "OUT" | "LABOUR_ONLY" | null) => update(i => { const m = { ...i.processes }; if (v) m[key] = v; else delete m[key]; return { ...i, processes: m }; });
  const setStageDays = (stage: string, v: number | null) => update(i => { const m = { ...i.stageDays }; if (v === null) delete m[stage]; else m[stage] = v; return { ...i, stageDays: m }; });
  const setProjectName = (id: string, name: string) => update(i => { const m = { ...i.projectNames }; if (name.trim()) m[id] = name; else delete m[id]; return { ...i, projectNames: m }; });
  const setTradeRate = (t: Trade, v: number | null) => update(i => { const m = { ...i.tradeRates }; if (v === null) delete m[t]; else m[t] = v; return { ...i, tradeRates: m }; });
  const setPkg = (id: string, p: Partial<{ enabled: boolean; values: Record<string, number | boolean | string> }>) =>
    update(i => ({ ...i, packages: { ...i.packages, [id]: { enabled: i.packages[id]?.enabled ?? false, values: i.packages[id]?.values ?? {}, ...p } } }));
  const setRoom = (id: string, r: Partial<RoomInput>) => update(i => {
    const was = i.rooms.find(x => x.id === id);
    const next = { ...i, rooms: i.rooms.map(x => x.id === id ? { ...x, ...r } : x) };
    return was && r.name !== undefined && r.name !== was.name ? renameArea(next, was.name, r.name) : next;
  });
  const chooseMaterial = (materialKey: string, key: string | null) => update(i => {
    const materialChoices = { ...i.materialChoices };
    if (key === null) delete materialChoices[materialKey]; else materialChoices[materialKey] = key;
    return { ...i, materialChoices };
  });
  /** Stores only differences from the default (finishes by client), so the default can still be switched later. */
  const setClientSupply = (materialKey: string, on: boolean, byDefault: boolean) => update(i => {
    const clientSupply = { ...i.clientSupply };
    if (on === byDefault) delete clientSupply[materialKey]; else clientSupply[materialKey] = on;
    return { ...i, clientSupply };
  });
  const setExcluded = (lineId: string | string[], off: boolean) => update(i => {
    const excluded = { ...i.excluded };
    for (const id of Array.isArray(lineId) ? lineId : [lineId]) if (off) excluded[id] = true; else delete excluded[id];
    return { ...i, excluded };
  });
  const editQty = (lineId: string, value: number | null) => update(i => {
    const qtyEdits = { ...(i.qtyEdits ?? {}) };
    if (value === null) delete qtyEdits[lineId]; else qtyEdits[lineId] = value;
    return { ...i, qtyEdits };
  });
  const editPrice = (key: string, value: number | null) => update(i => {
    const priceEdits = { ...i.priceEdits };
    if (value === null) delete priceEdits[key]; else priceEdits[key] = value;
    return { ...i, priceEdits };
  });

  const sent = saved?.status === "SENT" || (saved?.status === "ACCEPTED" && !!acceptedUnlock);
  // Accepted quotes are read only; "Change accepted quote" unlocks them after three confirmations.
  const accepted = saved?.status === "ACCEPTED" && !acceptedUnlock;
  // New quotes need the full set; older saved quotes only what the server needs (name & email).
  // A draft needs only the name and postcode; the email (and phone) are needed before it's sent to the client.
  const missing = missingClientDetails(client, input).filter(m => m === "client name" || (!saved && m === "UK postcode"));
  const missingToSend = missingClientDetails(client, input).filter(m => m === "email");
  async function save() {
    if (missing.length) { setFlash({ ok: false, text: `Add the ${missing.join(", ")} first (step 1).` }); setStep("start"); return; }
    // Sent quotes: confirm twice (the last by typing the reference). Accepted: already confirmed three times to unlock.
    let confirmation: ChangeConfirmation | null = null;
    if (saved && saved.status === "ACCEPTED") confirmation = acceptedUnlock;
    else if (saved && stepsNeeded(saved.status)) {
      confirmation = confirmChange({ status: saved.status, reference: saved.reference, clientName: saved.client.name }, "save a new version that the client will see");
      if (!confirmation) return;
    }
    setSaving("save"); setFlash(null);
    const r = await saveTakeoffQuote({ confirm: confirmation, quoteId: saved?.id, expectedVersion: saved?.version, client: { clientName: client.name, clientEmail: client.email, siteAddress: client.address }, input, reason: reason || (saved ? "" : "First version"), emailClient: emailUpdate, reprice: !!locked && reprice });
    setSaving("");
    if (!r.ok) { setFlash({ ok: false, text: r.message }); return; }
    if (!saved && signerId) await setQuoteSignerAction([r.id], signerId);
    if (!saved && prefill) await linkVisitQuoteAction(prefill.visitId, r.id);
    setDirty(false); setReason("");
    try { if (!saved) localStorage.removeItem(STORAGE); } catch { /* ignore */ }
    setFlash({ ok: true, text: r.notified ? `Saved version ${r.version}. ${emailUpdate ? "The client has been emailed and" : "No email was sent; the client"} will see an "updated" notice when they log in.` : `Draft saved (version ${r.version}). The client can't see it until you press Send to client.` });
    router.push(`/dashboard/calculator?quote=${r.id}`); router.refresh();
  }
  async function send() {
    if (!saved) return;
    if (missingToSend.length || !saved.client.email.trim()) { setSendBox(false); setFlash({ ok: false, text: "Add the client's email and save before sending (step 1)." }); setStep("start"); return; }
    setSendBox(false);
    setSaving("send");
    const r = await sendTakeoffQuote(saved.id, sendDocs);
    setSaving("");
    setFlash(r.ok ? { ok: true, text: `Version ${r.version} is now visible to the client in their portal.${r.emailed ? " We've emailed them a link." : " (No email was sent – check the email settings, or send them the link yourself.)"}` } : { ok: false, text: r.message });
    router.refresh();
  }

  const mode = input.mode;
  const allSteps: Record<Step, [string, ReactNode, string]> = {
    start: ["Start", <ClipboardList key="s" className="h-4 w-4" />, "Quote type & client"],
    house: ["House", <House key="h" className="h-4 w-4" />, "General description"],
    floors: ["Floors", <LayoutList key="f" className="h-4 w-4" />, "What's included, rooms per floor"],
    rooms: [`Rooms (${input.rooms.length})`, <LayoutList key="r" className="h-4 w-4" />, mode === "TRADE" ? "Rooms / areas for this trade" : "Sizes and work in each room"],
    projects: [mode === "TRADE" ? "Services" : "Projects", <HardHat key="p" className="h-4 w-4" />, mode === "PROJECT" ? "The project's specification" : mode === "TRADE" ? "Projects this trade can do" : "Loft, extension, conversion, roof, render, garden…"],
    extras: [mode === "SMALL" ? `Jobs (${input.smallJobs.length + input.customItems.length})` : `Small jobs & custom (${input.smallJobs.length + input.customItems.length})`, <Wrench key="e" className="h-4 w-4" />, mode === "SMALL" ? "Pick jobs from the library by their sizes, or price anything by hand" : "Optional – extra jobs from the library, or priced by hand"],
    site: ["Site & margins", <Settings2 key="si" className="h-4 w-4" />, "Optional – scaffold, site costs, terms, margins (set up for you)"],
    review: ["Review", <Eye key="rv" className="h-4 w-4" />, "Check items, confirm, save draft"],
    wording: ["Quote layout", <PenLine key="w" className="h-4 w-4" />, "Simple / normal / itemised"],
  };
  // Only the steps for this type of quote, plus any part that already has something in it (a room added to a project quote…).
  const hasRooms = input.rooms.length > 0, hasProjects = workPackages.some(p => input.packages[p.id]?.enabled);
  const needsHouse = workPackages.some(p => input.packages[p.id]?.enabled && (p.usesProperty || ["loft", "roofing", "extension", "external", "windows", "exteriorPainting"].includes(p.id)));
  const base: Step[] = !typeChosen ? ["start"]
    : mode === "WHOLE_HOME" ? ["start", "house", "floors", "rooms", "projects", "extras", "site", "review", "wording"]
    : mode === "PROJECT" ? ["start", "projects", "house", "extras", "site", "review", "wording"]
    : mode === "TRADE" ? ["start", "rooms", "projects", "extras", "site", "review", "wording"]
    : mode === "SMALL" ? ["start", "extras", "site", "review", "wording"]
    : ["start", "rooms", "extras", "site", "review", "wording"];
  const CANON: Step[] = ["start", "house", "floors", "rooms", "projects", "extras", "site", "review", "wording"];
  const wanted = new Set<Step>([...base, ...(typeChosen && hasRooms ? ["rooms" as Step] : []), ...(typeChosen && hasProjects ? ["projects" as Step] : []),
    ...(typeChosen && (input.smallJobs.length + input.customItems.length > 0) ? ["extras" as Step] : []), ...(typeChosen && needsHouse ? ["house" as Step] : [])]);
  if (mode === "PROJECT" && !needsHouse && !input.property.notes) wanted.delete("house");
  const order: Step[] = CANON.filter(k => wanted.has(k));
  const steps: [Step, string, ReactNode, string][] = order.map((k, i) => [k, `${i + 1}. ${allSteps[k][0]}`, allSteps[k][1], allSteps[k][2]]);
  // A ✓ on each step once it has something in it, so it's clear what's left.
  const stepDone: Partial<Record<Step, boolean>> = {
    start: !missing.length && !!client.name.trim(), house: !!input.property.postcode?.trim(), floors: input.rooms.length > 0,
    rooms: input.rooms.length > 0, projects: workPackages.some(p => input.packages[p.id]?.enabled),
    extras: input.smallJobs.length + input.customItems.length > 0, review: !!saved && !dirty,
  };
  const addLibraryJob = (job: string) => { update(i => ({ ...i, smallJobs: [...i.smallJobs, { id: `j${Date.now().toString(36)}`, job, area: "Small works", values: {} }] })); setStep("extras"); };
  const next = (from: Step) => { const k = order[order.indexOf(from) + 1]; return k ? <NextStep onClick={() => setStep(k)} label={`Next: ${allSteps[k][0].replace(/ \(\d+\)$/, "").toLowerCase()}`} /> : null; };
  const shownPackages = workPackages.filter(p => mode === "PROJECT" ? input.packages[p.id]?.enabled
    : mode === "TRADE" ? (input.packages[p.id]?.enabled || !input.trades.length || (packageTrades[p.id] ?? []).some(t => input.trades.includes(t))) : true);
  const pickProject = (id: string, on: boolean, values?: Record<string, unknown>) =>
    setPkg(id, { enabled: on, values: { ...(input.packages[id]?.values ?? {}), ...(on && values ? values as Record<string, string | boolean> : {}) } });
  const areaNames = [...input.rooms.map(r => r.name), ...workPackages.filter(p => input.packages[p.id]?.enabled).map(p => p.label)];

  return (
    <div className={`space-y-5 ${dirty && !accepted ? "pb-20" : ""}`}>
      {/* ---------- Save bar: changes anywhere (calculator, breakdown, wording, programme) save from here ---------- */}
      {dirty && !accepted && (
        <div className="fixed inset-x-0 bottom-0 z-40 flex flex-wrap items-center justify-center gap-2 border-t border-amber-300 bg-amber-50/95 px-3 py-2 shadow-lg backdrop-blur print:hidden">
          <span className="text-sm font-semibold text-amber-900">Unsaved changes{saved ? ` to version ${saved.version}` : ""}</span>
          <input value={reason} onChange={e => setReason(e.target.value)} placeholder={saved ? "What changed? (only you see this)" : "Note (optional)"} className="w-full max-w-xs rounded-full border bg-white px-4 py-1.5 text-sm" />
          <button disabled={!storage || !!saving || (saved ? reason.trim().length < 3 : false)} onClick={save} className={`${btn} ${sent ? "bg-amber-500 text-neutral-950" : "bg-neutral-950 text-white"}`}>
            <Save className="h-4 w-4" />{saving === "save" ? "Saving…" : sent ? (emailUpdate ? "Save & email client" : "Save (no email)") : "Save draft"}</button>
          {sent && <label className="flex items-center gap-1.5 text-xs text-amber-900"><input type="checkbox" className="h-4 w-4 accent-amber-600" checked={emailUpdate} onChange={e => setEmailUpdate(e.target.checked)} />Email the client about this update</label>}
        </div>
      )}
      {/* ---------- Quote bar ---------- */}
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-white p-4 print:hidden">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-black"><Calculator className="h-6 w-6 text-amber-600" />{saved ? saved.reference : "New quote"}
            {saved && <StatusBadge status={saved.status} />}{saved && <span className="text-sm font-medium text-neutral-500">version {saved.version}{dirty ? " · unsaved changes" : ""}</span>}</h1>
          <p className="mt-1 text-xs text-neutral-500">{saved ? (sent ? "Sent to the client – protected. Saving changes needs two confirmations and creates a new version the client sees." : accepted ? "Accepted by the client – read only." : acceptedUnlock ? "Accepted by the client – unlocked after three confirmations. Saving creates a new version the client sees; their signed acceptance stays on record." : "Draft – only you can see it. Change anything, save as often as you like, then send it to the client.") : "Fill in the steps on the left. Saving keeps it as a draft – the client sees nothing until you send it."}</p>
          {locked && <p className={`mt-2 flex flex-wrap items-center gap-2 rounded-lg px-3 py-1.5 text-xs ${reprice ? "bg-amber-50 text-amber-900" : "bg-sky-50 text-sky-900"}`}>
            <Lock className="h-3.5 w-3.5" />
            {reprice ? "Re-priced at today's rates – saving makes this the new price." : asSent ? `Shown exactly as sent (version ${locked.version}, ${new Date(locked.at).toLocaleDateString("en-GB")}). Rate and calculator changes since then don't affect this quote.` : `Prices locked as sent (version ${locked.version}, ${new Date(locked.at).toLocaleDateString("en-GB")}).`}
            {asSent && Math.abs(drift) >= 1 ? <span className="w-full text-[11px] opacity-80">If you change anything, it&apos;s worked out again with today&apos;s calculator at the sent prices: {drift > 0 ? "+" : "−"}£{Math.abs(drift).toLocaleString("en-GB", { maximumFractionDigits: 2 })} on the total.</span> : null}
            {!accepted && <button type="button" className="font-semibold underline" onClick={() => {
              if (reprice) { setReprice(false); return; }
              if (confirm("Re-price this quote at today's rates? The total may change. Nothing is saved until you press Save.")) { setReprice(true); setDirty(true); }
            }}>{reprice ? "Undo – keep the sent prices" : "Re-price at today's rates"}</button>}
          </p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {accepted && <button type="button" className={`${btn} border border-red-300 text-red-700`} onClick={() => { const c = confirmChange({ status: "ACCEPTED", reference: saved!.reference, clientName: saved!.client.name }, "change this accepted quote"); if (c) setAcceptedUnlock(c); }}>Change accepted quote…</button>}
          {(saved || dirty) && !accepted && <input value={reason} onChange={e => setReason(e.target.value)} placeholder={saved ? "What changed? (only you see this)" : "Note (optional)"} className="w-full rounded-full border px-4 py-2 text-sm sm:w-56" />}
          {!accepted && <button disabled={!storage || !!saving || (saved ? !dirty || reason.trim().length < 3 : false)} onClick={save} className={`${btn} ${sent ? "bg-amber-500 text-neutral-950" : "bg-neutral-950 text-white"}`} title={storage ? "" : "Needs the new database tables"}>
            <Save className="h-4 w-4" />{saving === "save" ? "Saving…" : sent ? (emailUpdate ? "Save & email client" : "Save (no email)") : "Save draft"}</button>}
          {saved && saved.status === "DRAFT" && <button disabled={dirty || !!saving} onClick={() => setSendBox(true)} className={`${btn} border border-amber-500 text-amber-700`} title={dirty ? "Save first" : ""}><Send className="h-4 w-4" />{saving === "send" ? "Sending…" : "Send to client"}</button>}
          {sendBox && saved && (
            <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={() => setSendBox(false)}>
              <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl" onClick={e => e.stopPropagation()}>
                <h3 className="text-base font-semibold">Send version {saved.version} to {saved.client.email}</h3>
                <p className="mt-1 text-xs text-neutral-500">They get an email with the quotation PDF and a link to their client area. Tick the documents they can see there now; you can share the others from the job once they sign.</p>
                <ul className="mt-3 max-h-72 space-y-1 overflow-y-auto">{CLIENT_DOCS.map(([k, label]) => (
                  <li key={k}><label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={k === "quote"} checked={k === "quote" || sendDocs.includes(k)}
                    onChange={e => setSendDocs(d => e.target.checked ? [...d, k] : d.filter(x => x !== k))} />{label}{k === "quote" ? <span className="text-xs text-neutral-400"> – always</span> : null}</label></li>))}</ul>
                <div className="mt-4 flex justify-end gap-2">
                  <button onClick={() => setSendBox(false)} className={`${btn} border`}>Cancel</button>
                  <button onClick={send} className={`${btn} bg-amber-500 text-white`}><Send className="h-4 w-4" />Send to client</button>
                </div>
              </div>
            </div>
          )}
          {saved && <a href={`/dashboard/jobs/${saved.id}?tab=documents`} className={`${btn} border`} title="Plans, drawings and files – yours and the client's"><FolderOpen className="h-4 w-4" />Plans &amp; files</a>}
          {saved && <a href={`/dashboard/calculator/pdf?quote=${saved.id}`} target="_blank" rel="noopener noreferrer" className={`${btn} border`} title={dirty ? "PDF of the last saved version" : ""}><FileText className="h-4 w-4" />PDF</a>}
          <button onClick={() => { if (!dirty || confirm("Start a new quote? Unsaved changes will be lost.")) { try { localStorage.removeItem(STORAGE); } catch { /* */ } router.push("/dashboard/calculator"); if (!saved) { setInput(fresh()); setClient({ name: "", email: "", address: "" }); setDirty(false); setTypeChosen(false); setStep("start"); } } }} className={`${btn} border`}><RotateCcw className="h-4 w-4" />New</button>
        </div>
        {flash && <p className={`w-full rounded-lg px-3 py-2 text-sm ${flash.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-800"}`}>{flash.text}</p>}
        {prefill && !saved && <p className="w-full rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">Filled in from site visit <a href={`/dashboard/site-visits/${prefill.visitId}`} className="font-semibold underline">{prefill.reference}</a>: house, rooms, room works, projects, site set-up, and the finishes in each room&apos;s notes. Check the structure, steels, materials and measurements in each step before you send it.
          {prefill.quoteId && <> A quote was already made from this visit: <a href={`/dashboard/calculator?quote=${prefill.quoteId}`} className="font-semibold underline">{prefill.quoteReference}</a>. Saving here makes a second one.</>}</p>}
        {prefill && !!prefill.summary?.length && <details className="w-full rounded-lg border border-sky-200 bg-white px-3 py-2 text-sm"><summary className="cursor-pointer font-semibold text-sky-900">What the client told us on the visit (office only – not on the quote)</summary>
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-neutral-700">{prefill.summary.map((l, i) => <li key={i}>{l}</li>)}</ul></details>}
        {!storage && <p className="w-full rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-900">Calculating works now. Saving, sending and the client portal start working once the new database tables are applied (migration 20261101120000_add_takeoff_quotes).</p>}
      </header>
      {notes.filter(n => !n.includes("database tables")).map(n => <p key={n} className="rounded-lg bg-sky-50 px-4 py-2 text-xs text-sky-900 print:hidden">{n}</p>)}

      <div className="grid gap-6 xl:grid-cols-12">
        {/* ---------- Steps ---------- */}
        <div className="min-w-0 space-y-4 xl:col-span-5 print:hidden">
          {typeChosen && <FindAnything steps={steps.map(([k, name]) => [k, name] as [string, string])} onGo={k => setStep(k as Step)} onAddJob={addLibraryJob} />}
          {/* Phones: a swipeable strip of steps. Tablets and up: the step cards. */}
          <nav ref={stepStrip} aria-label="Steps" className="flex snap-x gap-2 overflow-x-auto pb-1 [scrollbar-width:none] sm:hidden">
            {steps.map(([k, name, icon]) => (
              <button key={k} onClick={() => setStep(k)} aria-current={step === k ? "step" : undefined} className={`flex shrink-0 snap-start items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm font-bold ${step === k ? "border-amber-500 bg-amber-500 text-neutral-950" : "bg-white"}`}>{icon}{name}{stepDone[k] && <span aria-label="done" className="text-emerald-600">✓</span>}</button>
            ))}
          </nav>
          <nav className="hidden gap-2 sm:grid sm:grid-cols-3 xl:grid-cols-2 2xl:grid-cols-3">
            {steps.map(([k, name, icon, hint]) => (
              <button key={k} onClick={() => setStep(k)} className={`rounded-xl border p-3 text-left ${step === k ? "border-amber-500 bg-amber-50" : "bg-white hover:border-neutral-400"}`}>
                <span className="flex items-center gap-2 text-sm font-bold">{icon}{name}{stepDone[k] && <span aria-label="done" className="ml-auto text-emerald-600">✓</span>}</span><span className="mt-0.5 block text-[11px] text-neutral-500">{hint}</span>
              </button>
            ))}
          </nav>

          {step === "start" && !typeChosen && <>
            <ModePicker first mode={null} onChange={m => { update(i => ({ ...i, mode: m, ...(m !== "TRADE" && i.mode === "TRADE" ? { trades: [] } : {}) })); setTypeChosen(true); }} />
          </>}
          {step === "start" && typeChosen && <>
            {!saved && <StartGuide done={{ client: !missing.length && !!client.name.trim(), work: hasRooms || hasProjects || input.smallJobs.length + input.customItems.length > 0, sizes: hasRooms || workPackages.some(p => input.packages[p.id]?.enabled && Object.keys(input.packages[p.id]?.values ?? {}).length > 0) || input.smallJobs.length + input.customItems.length > 0, saved: !!saved }} />}
            <ClientCard client={client} input={input} onClient={c => { setClient(c); setDirty(true); }}
              onPostcode={postcode => setProp({ postcode })} onPhone={clientPhone => setTerms({ clientPhone })}
              onEmail={v => { const prev = clientFormats[v.trim().toLowerCase()]; if (prev && !formatTouched) update(i => ({ ...i, terms: { ...i.terms, format: prev.format as TakeoffInput["terms"]["format"], groupBy: prev.groupBy as TakeoffInput["terms"]["groupBy"] } })); }}
              quotedBefore={clientFormats[client.email.trim().toLowerCase()] && !saved ? `Quoted before – using their last layout (${clientFormats[client.email.trim().toLowerCase()].format.toLowerCase()}).` : undefined} />
            {!saved && <DescribeJob input={input} onApply={(nextInput, go) => { update(() => ({ ...nextInput, mode: input.mode })); setStep(go); }} />}
            {!saved && mode !== "SMALL" && mode !== "TRADE" && <QuickStart input={input} onApply={(nextInput, go) => { update(() => nextInput); setStep(go); }} />}
            {mode === "PROJECT" && <ProjectPicker input={input} onPick={pickProject} />}
            {mode === "TRADE" && <TradePicker value={input.trades} rates={rates} onChange={trades => update(i => ({ ...i, trades }))} />}
            <AddToQuote mode={mode} onGo={k => setStep(k)} />
            <ModePicker mode={mode} onChange={m => update(i => ({ ...i, mode: m, ...(m !== "TRADE" && i.mode === "TRADE" ? { trades: [] } : {}) }))} />
            {missing.length > 0 && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">Needed before saving: {missing.join(", ")}.</p>}
            {next("start")}
          </>}

          {step === "floors" && <>
            <WholeHome input={input} onPackage={(id, on) => setPkg(id, { enabled: on })} onRooms={rooms => update(i => ({ ...i, rooms }))} onEdit={() => setStep("rooms")}
              costs={Object.fromEntries((result?.areas ?? []).map(a => [a.area, a.cost]))} />
            {next("floors")}
          </>}

          {step === "review" && <ReviewCard result={result} missing={missing} onSave={save} canSave={storage && !accepted && (!saved || (dirty && reason.trim().length >= 3))} saving={saving === "save"} saved={!!saved} groupBy={groupBy} onGroupBy={g => { setGroupBy(g); setTab("breakdown"); }} />}
          {step === "review" && saved && dirty && reason.trim().length < 3 && <p className="text-xs text-amber-800">Write what changed (top bar) to save a new version.</p>}
          {step === "review" && next("review")}

          {step === "house" && <>
            <Card title="The house">
              <div className="grid gap-3 sm:grid-cols-3">
                <Select label="House type" value={input.property.houseType} options={houseTypeOptions} onChange={v => setProp({ houseType: v as TakeoffInput["property"]["houseType"] })} />
                <Num label="Width (m)" hint="Party wall to party wall" value={input.property.width} onChange={v => setProp({ width: v })} />
                <Num label="Depth (m)" hint="Front to back" value={input.property.length} onChange={v => setProp({ length: v })} />
                <Num label="Storeys" int value={input.property.storeys} onChange={v => setProp({ storeys: v })} />
                <Num label="Bedrooms" int value={input.property.bedrooms} onChange={v => setProp({ bedrooms: v })} />
                <Select label="Built" value={input.property.age} options={ageOptions} onChange={v => setProp({ age: v as TakeoffInput["property"]["age"] })} />
                <Select label="Walls" value={input.property.construction} options={constructionOptions} onChange={v => setProp({ construction: v as TakeoffInput["property"]["construction"] })} />
                <Select label="During works" value={input.property.occupancy} options={occupancyOptions} onChange={v => setProp({ occupancy: v as TakeoffInput["property"]["occupancy"] })} />
                <Select label="Parking" value={input.property.parking} options={parkingOptions} onChange={v => setProp({ parking: v as TakeoffInput["property"]["parking"] })} />
                <Select label="Access" value={input.property.access} options={accessOptions} onChange={v => setProp({ access: v as TakeoffInput["property"]["access"] })} />
              </div>
              <label className="block text-xs font-semibold text-neutral-700">General description / notes
                <textarea className={`${field} min-h-24`} value={input.property.notes} maxLength={2000} onChange={e => setProp({ notes: e.target.value })} placeholder="e.g. Victorian mid-terrace, original lath & plaster ceilings, damp in rear reception, access via side return…" />
              </label>
            </Card>
            {mode !== "TRADE" && <TradeFilter value={input.trades} rates={rates} onChange={trades => update(i => ({ ...i, trades }))} />}
            {next("house")}
          </>}

          {step === "rooms" && <>
            {input.rooms.length === 0 && <p className="rounded-xl border border-dashed p-4 text-sm text-neutral-600">Add each room that needs work, with its size. Then tick what is needed in it: plastering, painting, flooring, electrics, heating, doors, windows, a new kitchen or bathroom.</p>}
            {input.trades.length > 0 && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">Pricing {input.trades.map(t => rates.trades[t]?.name.toLowerCase() ?? t).join(", ")} only – room forms show just those sections. Change it in the Start step.</p>}
            {input.rooms.map((room, idx) => <RoomCard key={room.id} room={room} index={idx} count={input.rooms.length} trades={input.trades}
              onChange={r => setRoom(room.id, r)}
              onRemove={() => update(i => ({ ...i, rooms: i.rooms.filter(x => x.id !== room.id) }))}
              onDuplicate={() => update(i => { const copy = { ...newRoom(room.type), ...room, id: newRoom().id, name: `${room.name} (copy)` }; const rooms = [...i.rooms]; rooms.splice(idx + 1, 0, copy); return { ...i, rooms }; })}
              onMove={d => update(i => { const rooms = [...i.rooms]; const j = idx + d; if (j < 0 || j >= rooms.length) return i; [rooms[idx], rooms[j]] = [rooms[j], rooms[idx]]; return { ...i, rooms }; })}
              cost={result?.areas.find(a => a.area === room.name)?.cost} />)}
            <AddRoom onAdd={(type, name) => update(i => ({ ...i, rooms: [...i.rooms, newRoom(type, name)] }))} existing={input.rooms} />
            {next("rooms")}
          </>}

          {step === "projects" && <>
            {mode === "PROJECT" && <ProjectPicker input={input} onPick={pickProject} />}
            {mode === "PROJECT" && !shownPackages.length && <p className="rounded-xl border border-dashed p-4 text-sm text-neutral-600">Choose a project above.</p>}
            {mode !== "PROJECT" && <p className="text-xs text-neutral-500">{mode === "TRADE" ? "Projects this trade can quote. Rooms-based services (painting a room, extra sockets, a new radiator…) go in the Rooms step." : "Whole-house projects. The loft uses the house width and depth from the House step."}</p>}
            {shownPackages.map(pkg => {
              const on = input.packages[pkg.id]?.enabled ?? false;
              return (
                <section key={pkg.id} className={`space-y-3 rounded-xl border bg-white p-4 ${on ? "border-amber-400" : ""}`}>
                  <label className="flex cursor-pointer items-start justify-between gap-3">
                    <span><span className="block font-bold text-[#0d3b72]">{pkg.label}</span><span className="block text-xs text-neutral-500">{pkg.description}</span></span>
                    <input type="checkbox" className="mt-1 h-5 w-5 shrink-0 accent-amber-600" checked={on} onChange={e => setPkg(pkg.id, { enabled: e.target.checked })} />
                  </label>
                  {on && <label className="block text-xs font-semibold text-neutral-700">Name on the quote
                    <input className={field} placeholder={result?.projectNames?.[pkg.id] ?? pkg.label} value={input.projectNames[pkg.id] ?? ""} onChange={e => setProjectName(pkg.id, e.target.value)} /></label>}
                  {on && <ProjectParts label={result?.projectNames?.[pkg.id] ?? pkg.label} values={input.packages[pkg.id]?.values ?? {}} lines={result?.lines ?? []} processes={input.processes} onProcess={setProcess} onChange={skip => setPkg(pkg.id, { values: { ...input.packages[pkg.id]?.values, _skip: skip } })} />}
                  {on && <PackageFields pkg={(() => { const sp = toSpec(pkg); return input.trades.length ? { ...sp, fields: fieldsForTrades(sp.fields, input.trades) } : sp; })()} values={input.packages[pkg.id]?.values} onChange={values => setPkg(pkg.id, { values: { ...input.packages[pkg.id]?.values, ...values } })} inputClass={field} showClientChoice />}
                  {on && pkg.id === "loft" && input.packages.loft?.values.fitOutBy === "ROOMS" && input.packages.loft?.values.fitOut !== false && (
                    <LoftRooms rooms={input.rooms} onChange={rooms => update(i => ({ ...i, rooms }))} onEdit={() => setStep("rooms")}
                      costs={Object.fromEntries((result?.areas ?? []).map(a => [a.area, a.cost]))} shellCost={result?.areas.find(a => a.area === pkg.label)?.cost ?? 0} />
                  )}
                </section>
              );
            })}
            {next("projects")}
          </>}

          {step === "extras" && <>
            <JobLibrary jobs={input.smallJobs} areas={areaNames.map(a => { const pkg = workPackages.find(p => p.label === a); return (pkg && result?.projectNames?.[pkg.id]) || a; })} result={result} inputClass={field} onChange={smallJobs => update(i => ({ ...i, smallJobs }))} />
            <CustomWork items={input.customItems} areas={areaNames} rates={rates} margins={input.commercial} library={savedJobs} canSave={storage} onChange={customItems => update(i => ({ ...i, customItems }))} />
            {next("extras")}
          </>}

          {step === "wording" && (result
            ? <WordingEditor input={input} result={result} rates={rates} onChange={fn => { setFormatTouched(true); update(fn); }} />
            : <p className="rounded-xl border border-dashed p-4 text-sm text-neutral-600">Add some work first – the scope table is built from it.</p>)}

          {step === "site" && <>
            <ScaffoldCard prelims={input.prelims} result={result} onChange={setPrelims} />
            <Card title="Site set-up & health and safety">
              <div className="grid gap-x-4 sm:grid-cols-2">
                <Check label="Welfare unit" value={input.prelims.welfare} onChange={v => setPrelims({ welfare: v })} />
                <Check label="Protection of floors & stairs" value={input.prelims.siteProtection} onChange={v => setPrelims({ siteProtection: v })} />
                <Check label="Building control (loft, extension, conversion, annexe)" value={input.prelims.buildingControl} onChange={v => setPrelims({ buildingControl: v })} />
                <Check label="Structural engineer" value={input.prelims.structuralEngineer} onChange={v => setPrelims({ structuralEngineer: v })} />
                <Check label="Final clean" value={input.prelims.finalClean} onChange={v => setPrelims({ finalClean: v })} />
                <Check label="Health & safety pack" value={input.prelims.healthSafety} onChange={v => setPrelims({ healthSafety: v })} />
                <Check label="Work out skips automatically" value={input.prelims.autoSkips} onChange={v => setPrelims({ autoSkips: v })} />
                <Check label="New consumer unit (board + RCBOs)" value={input.prelims.consumerUnit} onChange={v => setPrelims({ consumerUnit: v })} />
                <Check label="Electrical test & certificate (once for the job)" value={input.prelims.electricalCertificate} onChange={v => setPrelims({ electricalCertificate: v })} />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {!input.prelims.autoSkips && <Num label="Skips" int value={input.prelims.skips} onChange={v => setPrelims({ skips: v })} />}
                <Num label="Party wall neighbours" int value={input.prelims.partyWallNeighbours} onChange={v => setPrelims({ partyWallNeighbours: v })} />
              </div>
            </Card>
            <Card title="Running the job, permits & approvals">
              <p className="text-xs text-neutral-500">Sized from the job: a small job gets per-room protection and cleaning, a project gets its site set-up, supervision and snagging.</p>
              <div className="grid gap-x-4 sm:grid-cols-2">
                <Check label="Running the job: supervision, company van, small plant, deliveries" value={input.prelims.overheads} onChange={v => setPrelims({ overheads: v })} />
                <Check label="Council permits & parking (skip licences, bay suspensions, scaffold licence, parking, congestion charge)" value={input.prelims.permits} onChange={v => setPrelims({ permits: v })} />
                <Check label="Bat survey before the roof is opened (≈ £450)" value={input.prelims.batSurvey} onChange={v => setPrelims({ batSurvey: v })} />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Select label="Scaffold on the pavement (licence)" value={input.prelims.scaffoldOnPavement} options={[["AUTO", "Automatic – front scaffold on a terraced house without a driveway"], ["YES", "Yes – on the pavement"], ["NO", "No – on our own land"]]} onChange={v => setPrelims({ scaffoldOnPavement: v as TakeoffInput["prelims"]["scaffoldOnPavement"] })} />
                <Select label="Asbestos survey" value={input.prelims.asbestosSurvey} options={[["AUTO", "Automatic – house built before 2000 and the work disturbs it"], ["YES", "Always include"], ["NO", "Not needed (survey already done)"]]} onChange={v => setPrelims({ asbestosSurvey: v as TakeoffInput["prelims"]["asbestosSurvey"] })} />
                <Select label="Planning" value={input.prelims.planning} options={[["NONE", "Permitted development – no application"], ["GRANTED", "Planning already granted – no fee"], ["LDC", "Lawful development certificate (£274)"], ["HOUSEHOLDER", "Householder planning application (£548)"], ["PRIOR_APPROVAL", "Prior approval – larger home extension (£249)"]]} onChange={v => setPrelims({ planning: v as TakeoffInput["prelims"]["planning"] })} />
                <Select label="Party wall surveyors" value={input.prelims.partyWallSurveyors} options={[["AGREED", "One agreed surveyor"], ["OWN", "Neighbours appoint their own (we pay both)"]]} onChange={v => setPrelims({ partyWallSurveyors: v as TakeoffInput["prelims"]["partyWallSurveyors"] })} />
              </div>
            </Card>
            <Card title="House services (plumbing)">
              <div className="grid gap-3 sm:grid-cols-3">
                <Num label="New water main (m, 0 = none)" value={input.prelims.waterMainRun} onChange={v => setPrelims({ waterMainRun: v })} />
                <Num label="Outside taps" int value={input.prelims.outsideTaps} onChange={v => setPrelims({ outsideTaps: v })} />
              </div>
              <Check label="Move / renew the internal stopcock" value={input.prelims.moveStopcock} onChange={v => setPrelims({ moveStopcock: v })} />
            </Card>
            <Card title="Quotation & contract terms">
              <Text label="Quote title (blank = automatic)" value={input.terms.title} onChange={v => setTerms({ title: v })} />
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block text-xs font-semibold text-neutral-700">Provisional start date
                  <input type="date" className={field} value={input.terms.startDate} onChange={e => setTerms({ startDate: e.target.value })} />
                  <span className="mt-0.5 block font-normal text-neutral-500">Shown to the client as provisional (blank = two weeks after the quote). The real date is set on the job once accepted and can be changed any time.</span></label>
                <Num label="Extra time at the end %" hint="Weather, inspections, deliveries – 10% as standard" value={input.terms.programmeBufferPercent} onChange={v => setTerms({ programmeBufferPercent: Math.min(100, Math.max(0, v)) })} />
                <Num label="Or fix the job length (weeks)" hint="0 = worked out from the work + extra time" int value={input.terms.programmeWeeks} onChange={v => setTerms({ programmeWeeks: Math.min(260, Math.max(0, v)) })} />
                <label className="flex items-center gap-2 pt-5 text-xs font-semibold text-neutral-700"><input type="checkbox" checked={input.terms.workSaturdays} onChange={e => setTerms({ workSaturdays: e.target.checked })} />Work Saturdays (never Sundays)</label>
                <Num label="Deposit %" value={input.terms.depositPercent} onChange={v => setTerms({ depositPercent: v })} />
                <label className="block text-xs font-semibold text-neutral-700">Stage payments
                  <select className={field} value={input.terms.paymentPlan ?? "FIXED"} onChange={e => setTerms({ paymentPlan: e.target.value as "BY_SIZE" | "FIXED" })}>
                    <option value="BY_SIZE">By job size (over £120k: one per stage of the work)</option>
                    <option value="FIXED">A set number</option>
                  </select>
                  <span className="mt-0.5 block font-normal text-neutral-500">{(input.terms.paymentPlan ?? "FIXED") === "BY_SIZE" ? "Under £15k: 1 · £15–40k: 2 · £40–75k: 3 · £75–120k: 4 · over £120k: deposit, beams, roof structure, weatherproofing, first fix, plastering … handover" : "The number below, split by the value of the work"}</span></label>
                {(input.terms.paymentPlan ?? "FIXED") === "FIXED" && <Num label="Number of stage payments" int value={input.terms.stagePayments} onChange={v => setTerms({ stagePayments: Math.min(8, Math.max(1, v)) })} />}
                <Num label="Final payment %" value={input.terms.finalPercent} onChange={v => setTerms({ finalPercent: v })} />
                <label className="flex items-start gap-2 text-xs font-semibold text-neutral-700"><input type="checkbox" className="mt-0.5" checked={!!input.terms.splitBigStages} onChange={e => setTerms({ splitBigStages: e.target.checked || undefined })} />
                  <span>Split the biggest stage payment in two<span className="block font-normal text-neutral-500">Lofts & extensions: a very large stage (e.g. the roof structure) is paid half-way and on completion; still 17 payments.</span></span></label>
                <p className="text-xs text-neutral-500">Invoices: the deposit is invoiced when you confirm the start date on the job (payable in 7 days); every other invoice within 3 days. Lofts and extensions are paid in 17 payments.</p>
                <Num label="Quote valid for (days)" hint="Price held – 30 days as standard" int value={input.terms.validityDays} onChange={v => setTerms({ validityDays: Math.min(365, Math.max(7, v)) })} />
                <p className="text-xs text-neutral-500">Warranty: the 10-year warranty on every contract – structural 10 years, roofing 5, electrics & plumbing 2, windows & doors 2, carpentry & tiling 1.</p>
                <label className="block text-xs font-semibold text-neutral-700">Signed by (all documents)
                  <select className={field} value={signerId} disabled={!company.signatories.length} onChange={async e => {
                    const v = e.target.value;
                    if (saved) {
                      let c: ChangeConfirmation | null = null;
                      if (stepsNeeded(saved.status)) { c = confirmChange({ status: saved.status, reference: saved.reference, clientName: saved.client.name }, "change who signs its documents"); if (!c) return; }
                      setSignerId(v);
                      const r = await setQuoteSignerAction([saved.id], v, c); setFlash({ ok: r.ok, text: r.message });
                    } else setSignerId(v);
                  }}>
                    <option value="">{company.signatories.length ? `Company default${resolveSigner(company, "") ? ` – ${resolveSigner(company, "")!.name}` : " (blank lines)"}` : "Add signatures on the Company page"}</option>
                    {company.signatories.map(s => <option key={s.id} value={s.id}>{s.name}{s.role ? ` – ${s.role}` : ""}{s.signatureUrl ? "" : " (no signature uploaded)"}</option>)}
                  </select></label>
                <Text label="Site supervisor (this job)" value={input.terms.siteSupervisor} onChange={v => setTerms({ siteSupervisor: v })} />
                <Text label="Supervisor phone" value={input.terms.siteSupervisorPhone} onChange={v => setTerms({ siteSupervisorPhone: v })} />
              </div>
              <Text label="Client address (if different from the site)" value={input.terms.clientAddress} onChange={v => setTerms({ clientAddress: v })} />
              <Text label="Nearest A&E hospital (name & address – for the RAMS and emergency plan)" value={input.terms.nearestHospital} onChange={v => setTerms({ nearestHospital: v })} />
              <label className="block text-xs font-semibold text-neutral-700">Extra exclusions (one per line)
                <textarea rows={3} className={field} value={input.terms.exclusions} maxLength={3000} onChange={e => setTerms({ exclusions: e.target.value })} /></label>
              <p className="text-xs text-neutral-500">The Documents tab builds the quotation, payment schedule, contract, 10-year warranty, construction phase plan, a RAMS for every activity on this job, toolbox talks, induction, permits, registers, Building Regulations checklist, client letters and the completion set from these.</p>
            </Card>
            <Card title="Who buys the finishes">
              <Check label="Client supplies finishes: tiles, bathroom suite & shower, kitchen units & worktops, flooring, light fittings" value={input.finishesByClient} onChange={v => update(i => ({ ...i, finishesByClient: v }))} />
              <Check label="Labour only – the client buys all materials (we give them the full list)" value={input.labourOnly} onChange={v => update(i => ({ ...i, labourOnly: v }))} />
              <p className="text-xs text-neutral-500">They are listed for the client to order (with quantities) and left out of your price. Untick “Client supplies” on any line to supply it yourself.</p>
            </Card>
            <Card title="Margins & VAT">
              <div className="grid gap-3 sm:grid-cols-4">
                <Num label="Waste %" value={input.commercial.wastePercent} onChange={v => setCommercial({ wastePercent: v })} />
                <Num label="Contingency %" value={input.commercial.contingencyPercent} onChange={v => setCommercial({ contingencyPercent: v })} />
                <Num label="Markup %" value={input.commercial.markupPercent} onChange={v => setCommercial({ markupPercent: v })} />
                <Num label="VAT %" value={input.commercial.vatPercent} onChange={v => setCommercial({ vatPercent: v })} />
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <Select label="Price labour by" value={input.commercial.labourBasis} options={[["UNIT", "Unit prices (m², each…)"], ["DAY", "Day rates (gang × days)"], ["HIGHER", "Whichever is higher"]]} onChange={v => setCommercial({ labourBasis: v as TakeoffInput["commercial"]["labourBasis"] })} />
                <Select label="Waste" value={input.commercial.wasteMode} options={[["BY_MATERIAL", "By material (tiles 12%, board 10%…)"], ["FLAT", `One rate (${input.commercial.wastePercent}%)`]]} onChange={v => setCommercial({ wasteMode: v as TakeoffInput["commercial"]["wasteMode"] })} />
                <Select label="Contingency" value={input.commercial.contingencyMode} options={[["BY_RISK", "By project risk (structural ×2, decorating ×0.6)"], ["FLAT", `One rate (${input.commercial.contingencyPercent}%)`]]} onChange={v => setCommercial({ contingencyMode: v as TakeoffInput["commercial"]["contingencyMode"] })} />
              </div>
              <details className="rounded-lg border p-2 text-xs"><summary className="cursor-pointer font-semibold text-neutral-700">Day rates for this quote{Object.keys(input.tradeRates).length ? ` (${Object.keys(input.tradeRates).length} changed)` : ""}</summary>
                <div className="mt-2 grid gap-2 sm:grid-cols-3">{(Object.keys(rates.trades) as Trade[]).map(t => (
                  <label key={t} className="block text-neutral-600">{rates.trades[t].name}
                    <span className="mt-0.5 flex items-center gap-1">£<input inputMode="decimal" className="w-20 rounded border px-1.5 py-0.5 text-right" placeholder={String(rates.trades[t].dayRate)} value={input.tradeRates[t] ?? ""}
                      onChange={e => { const v = e.target.value.trim(); const n = Number(v); setTradeRate(t, v === "" ? null : Number.isFinite(n) && n >= 0 ? n : null); }} />/day</span></label>))}
                </div>
                <p className="mt-2 text-neutral-500">Blank = your standard rate (Rates page). Used for labour priced by day rates and for the day-work rates in the contract.</p>
              </details>
              <Check label="0% VAT on external wall insulation (energy-saving materials relief, to 31 March 2027)" value={input.commercial.esmZeroRate} onChange={v => setCommercial({ esmZeroRate: v })} />
              <p className="text-xs text-neutral-500">Custom jobs can carry their own VAT rate. Check unusual cases with your accountant.</p>
            </Card>
            <Card title="Discount">
              <div className="grid gap-3 sm:grid-cols-3">
                <Num label="Discount %" value={input.commercial.discountPercent} onChange={v => setCommercial({ discountPercent: v })} />
                <Num label="Discount £ (ex VAT)" value={input.commercial.discountAmount} onChange={v => setCommercial({ discountAmount: v })} />
                <Text label="Shown as" value={input.commercial.discountLabel} onChange={v => setCommercial({ discountLabel: v })} />
              </div>
              {result && result.totals.discount > 0 && <p className="text-xs text-neutral-600">Discount {gbp(result.totals.discount)} off {gbp(result.totals.netBeforeDiscount)}; it comes off your profit ({gbp0(result.totals.markup - result.totals.discount)} left).</p>}
            </Card>
            {next("site")}
          </>}
        </div>

        {/* ---------- Results ---------- */}
        <div className="min-w-0 space-y-4 xl:col-span-7">
          {computed.error && <p className="rounded-lg bg-red-50 px-4 py-2 text-sm text-red-800 print:hidden">Check the inputs: {computed.error}</p>}
          {result && <>
            <section className="rounded-2xl bg-neutral-950 p-5 text-white print:hidden">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div><p className="text-sm text-neutral-400">Total inc. VAT</p><p className="text-3xl font-black sm:text-4xl">{gbp(result.totals.gross)}</p></div>
                <div className="grid w-full grid-cols-3 gap-3 text-sm sm:w-auto sm:gap-5">
                  <Stat label="Net" value={gbp0(result.totals.net)} />
                  <Stat label="Programme" value={`${result.programme.workingDays} days`} sub={`≈ ${result.programme.weeks} wk${result.programme.bufferDays ? ` · ${result.programme.workDays} work + ${result.programme.bufferDays} extra` : ""}${result.programme.daysPerWeek === 6 ? " · Mon–Sat" : ""}`} />
                  <Stat label="Profit" value={gbp0(result.totals.markup - result.totals.discount)} sub={result.totals.discount ? `after ${gbp0(result.totals.discount)} discount` : `${input.commercial.markupPercent}% markup`} />
                </div>
              </div>
              <div className="mt-4 rounded-xl bg-white/5 p-3">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-neutral-300"><Lock className="h-3.5 w-3.5" />Margins – only you see these. The client sees prices with them already included in every part.</p>
                <div className="mt-2 grid grid-cols-3 gap-3">
                  {([["Profit markup %", "markupPercent", result.totals.markup], ["Contingency %", "contingencyPercent", result.totals.contingency], ["Waste %", "wastePercent", result.totals.waste]] as const).map(([lab, key, amount]) => (
                    <label key={key} className="text-xs text-neutral-400">{lab}
                      <input aria-label={lab} inputMode="decimal" className="mt-1 w-full rounded-lg border border-white/20 bg-white/10 px-2 py-1.5 text-base font-bold text-white" value={input.commercial[key]}
                        onChange={e => { const n = Number(e.target.value); if (e.target.value.trim() !== "" && Number.isFinite(n) && n >= 0 && n <= 300) setCommercial({ [key]: n }); }} />
                      <span className="mt-0.5 block text-neutral-300">{gbp0(amount)}</span>
                    </label>
                  ))}
                </div>
              </div>
              {result.totals.labourByUnit !== undefined && <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                <span className="text-neutral-400">Labour</span>
                {([["UNIT", "Unit prices", result.totals.labourByUnit], ["DAY", "Day rates", result.totals.labourByDay], ["HIGHER", "Higher of the two", undefined]] as const).map(([k, lab, v]) => (
                  <button key={k} onClick={() => setCommercial({ labourBasis: k })} className={`rounded-full px-3 py-1 ${input.commercial.labourBasis === k ? "bg-amber-500 font-semibold text-neutral-950" : "bg-white/10 hover:bg-white/20"}`}>{lab}{v !== undefined ? ` · ${gbp0(v)}` : ""}</button>))}
                <span className="text-neutral-400">cost · in this quote {gbp0(result.totals.labour)}</span>
              </div>}
              {result.areas.length > 0 && <div className="mt-4 flex flex-wrap gap-2 text-xs">{result.areas.map(a => <span key={a.area} className="rounded-full bg-white/10 px-3 py-1">{a.area} · {gbp0(a.cost)} cost</span>)}</div>}
              {result.unconfirmedRates.length > 0 && <p className="mt-3 flex items-start gap-2 text-xs text-amber-300"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {result.unconfirmedRates.length} lines use researched default prices. Set your own on the Rates page, or link supplier prices.</p>}
              {result.warnings.map(w => <p key={w} className="mt-2 text-xs text-red-300">{w}</p>)}
            </section>

            <nav className="grid grid-cols-3 gap-1 rounded-2xl bg-neutral-100 p-1 text-sm font-semibold sm:grid-cols-6 print:hidden">
              {([["breakdown", "Breakdown", ClipboardList], ["trades", "Trades", HardHat], ["programme", "Programme", Calculator], ["choices", `Client choices (${result.clientChoices.length})`, Users], ["documents", "Documents", Printer], ["history", "History", History]] as const)
                .filter(([k]) => k !== "history" || saved)
                .map(([k, name, Icon]) => <button key={k} onClick={() => setTab(k)} className={`flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 ${tab === k ? "bg-white shadow" : "text-neutral-600"}`}><Icon className="h-4 w-4 shrink-0" /><span className="truncate">{name}</span></button>)}
            </nav>

            {tab === "breakdown" && <><PriceSummary result={result} /><Breakdown groupBy={groupBy} onGroupBy={setGroupBy} result={result} input={input} rates={rates} editPrice={editPrice} editQty={editQty} chooseMaterial={chooseMaterial} setClientSupply={setClientSupply} setExcluded={setExcluded} setBasis={setBasis} setDays={setDays} setProcess={setProcess} /></>}
            {tab === "trades" && <Trades result={result} />}
            {tab === "programme" && <Programme result={result} input={input} setStageDays={setStageDays} setTerms={setTerms} />}
            {tab === "choices" && <Choices result={result} />}
            {tab === "documents" && <DocumentsViewer note={saved?.status === "ACCEPTED" ? "Accepted – saved with the job." : "Preview – saved with the job when the client accepts."} warnings={missingCompanyFields(company)} docs={buildDocuments({ customer: customerTakeoff(result, input), input, company,
              client: { name: client.name, email: client.email, siteAddress: client.address }, reference: saved?.reference ?? "DRAFT", version: saved?.version ?? 1, issueDate: todayIso(), signer: resolveSigner(company, signerId) })} />}
            {tab === "history" && saved && <HistoryTab saved={saved} />}
          </>}
        </div>
      </div>
    </div>
  );
}

/* ================================================================ Rooms */

/** A room's name is part of the keys for its choices, removed lines and wording edits: carry them over on rename. */
function renameArea(i: TakeoffInput, from: string, to: string): TakeoffInput {
  const move = <T,>(rec: Record<string, T>) => Object.fromEntries(Object.entries(rec).map(([k, v]) => [k.startsWith(`${from}::`) ? `${to}::${k.slice(from.length + 2)}` : k.endsWith(`::${from}`) && k.startsWith("trade:") ? `${k.slice(0, -from.length)}${to}` : k, v]));
  return { ...i, materialChoices: move(i.materialChoices), clientSupply: move(i.clientSupply), excluded: move(i.excluded),
    wording: { ...i.wording, rows: move(i.wording.rows), lines: move(i.wording.lines) },
    customItems: i.customItems.map(c => c.area === from ? { ...c, area: to } : c) };
}

/** "Jobs in this room": pick only what the client wants (floor only, floor + paint…); everything else is left out of the price. */
function RoomJobs({ room, onChange }: { room: RoomInput; onChange: (works: RoomInput["works"]) => void }) {
  const picked = roomJobs(room.works) ?? [];
  const list = ROOM_JOBS.filter(j => !j.types || j.types.includes(room.type));
  const set = (jobs: string[], extra: RoomInput["works"] = {}) => onChange({ ...room.works, ...extra, jobs: jobs.join(",") });
  const toggle = (id: string) => {
    if (picked.includes(id)) return set(picked.filter(x => x !== id));
    const job = ROOM_JOBS.find(j => j.id === id)!;
    // Switch the job on with a sensible start where its fields are still "off".
    const start = Object.fromEntries(Object.entries(job.on ?? {}).filter(([k]) => { const now = room.works[k] ?? roomSpec.defaults[k]; return now === job.off[k] || now === undefined; })) as RoomInput["works"];
    set([...picked, id], start);
  };
  return (
    <div className="mb-3 rounded-xl border border-dashed border-amber-400 bg-amber-50/50 p-2.5">
      <p className="mb-1.5 text-xs font-semibold text-neutral-700">Jobs the client wants here <span className="font-normal text-neutral-500">– {picked.length ? "only these are priced" : "all work types open"}</span></p>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={() => set([])} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${!picked.length ? "border-neutral-900 bg-neutral-900 text-white" : "bg-white"}`}>Everything</button>
        {list.map(j => <button type="button" key={j.id} onClick={() => toggle(j.id)} aria-pressed={picked.includes(j.id)} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${picked.includes(j.id) ? "border-amber-500 bg-amber-500 text-neutral-950" : "bg-white hover:border-amber-400"}`}>{j.label}</button>)}
      </div>
    </div>
  );
}

/** Process choice: included (as priced), labour only (the client buys the materials) or left out (by the client / others). */
const PROCESS_STATES = [[undefined, "Included", "border-amber-500 bg-amber-500 text-neutral-950"], ["LABOUR_ONLY", "Labour only", "border-sky-500 bg-sky-100 text-sky-900"], ["OUT", "Left out", "border-neutral-300 bg-white text-neutral-400 line-through"]] as const;
const nextState = (v?: "OUT" | "LABOUR_ONLY") => v === undefined ? "LABOUR_ONLY" : v === "LABOUR_ONLY" ? "OUT" : null;
function ProcessChip({ name, state, onChange }: { name: string; state?: "OUT" | "LABOUR_ONLY"; onChange: (v: "OUT" | "LABOUR_ONLY" | null) => void }) {
  const st = PROCESS_STATES.find(x => x[0] === state) ?? PROCESS_STATES[0];
  return <button type="button" title={`${name}: ${st[1].toLowerCase()} – click to change`} onClick={() => onChange(nextState(state))} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${st[2]}`}>{name}{state === "LABOUR_ONLY" ? " · labour only" : ""}</button>;
}

/** "Parts of this project": each phase with its processes – included, labour only (client buys the materials) or left out. */
function ProjectParts({ label, values, lines, processes, onProcess, onChange }: { label: string; values: Record<string, unknown>; lines: TakeoffLine[]; processes: Record<string, "OUT" | "LABOUR_ONLY">; onProcess: (key: string, v: "OUT" | "LABOUR_ONLY" | null) => void; onChange: (skip: string) => void }) {
  const skip = skippedStages(values);
  const mine = lines.filter(l => l.area === label && l.process && l.workPhase);
  const byPhase = new Map<WorkPhase, string[]>();
  for (const l of mine) { const ps = byPhase.get(l.workPhase!) ?? byPhase.set(l.workPhase!, []).get(l.workPhase!)!; if (!ps.includes(l.process!)) ps.push(l.process!); }
  const outs = Object.entries(processes).filter(([k, v]) => v === "OUT" && k.startsWith(`${label}::`)).map(([k]) => k.slice(label.length + 2)).filter(p => !mine.some(l => l.process === p));
  if (!mine.length && !skip.size && !outs.length) return null;
  return (
    <div className="space-y-2 rounded-xl border border-dashed border-amber-400 bg-amber-50/50 p-2.5">
      <p className="text-xs font-semibold text-neutral-700">Parts of this project <span className="font-normal text-neutral-500">– click a process: included → labour only (client buys the materials) → left out (by the client or others) → included</span></p>
      {WORK_PHASES.filter(([ph]) => byPhase.has(ph)).map(([ph, phLabel]) => (
        <div key={ph} className="flex flex-wrap items-center gap-1.5"><span className="w-28 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">{phLabel}</span>
          {byPhase.get(ph)!.map(p => <ProcessChip key={p} name={p} state={processes[`${label}::${p}`]} onChange={v => onProcess(`${label}::${p}`, v)} />)}</div>))}
      {outs.length > 0 && <div className="flex flex-wrap items-center gap-1.5"><span className="w-28 shrink-0 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">Left out</span>
        {outs.map(p => <ProcessChip key={p} name={p} state="OUT" onChange={v => onProcess(`${label}::${p}`, v)} />)}</div>}
      {skip.size > 0 && <p className="text-xs text-neutral-600">Whole steps left out: {[...skip].join(", ")} <button type="button" onClick={() => onChange("")} className="ml-1 underline">put them back</button></p>}
    </div>
  );
}

function RoomCard({ room, index, count, onChange, onRemove, onDuplicate, onMove, cost, trades = [] }: {
  trades?: Trade[];
  room: RoomInput; index: number; count: number; onChange: (r: Partial<RoomInput>) => void; onRemove: () => void; onDuplicate: () => void; onMove: (d: number) => void; cost?: number;
}) {
  const [open, setOpen] = useState(true);
  const g = roomGeometry(room);
  return (
    <section className="rounded-xl border bg-white">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-2.5 sm:flex-nowrap sm:gap-x-2 sm:px-4 sm:py-3">
        <button onClick={() => setOpen(!open)} className="flex min-w-0 basis-full items-center gap-2 text-left sm:flex-1 sm:basis-auto">
          {open ? <ChevronUp className="h-4 w-4 shrink-0" /> : <ChevronDown className="h-4 w-4 shrink-0" />}
          <span className="min-w-0 sm:flex sm:items-center sm:gap-2"><span className="block truncate font-bold">{room.name}</span>
            <span className="block truncate text-xs text-neutral-500">{label(roomTypeOptions, room.type)} · {fmt(room.length)} × {fmt(room.width)} m · {fmt(g.floor)} m²</span></span>
        </button>
        {cost !== undefined && <span className="mr-auto shrink-0 pl-6 text-xs font-semibold text-neutral-700 sm:mr-0 sm:pl-0">{gbp0(cost)} cost</span>}
        <button title="Move up" disabled={index === 0} onClick={() => onMove(-1)} className="text-neutral-400 hover:text-neutral-800 disabled:opacity-30"><ChevronUp className="h-4 w-4" /></button>
        <button title="Move down" disabled={index === count - 1} onClick={() => onMove(1)} className="text-neutral-400 hover:text-neutral-800 disabled:opacity-30"><ChevronDown className="h-4 w-4" /></button>
        <button title="Duplicate room" onClick={onDuplicate} className="text-neutral-400 hover:text-neutral-800"><Copy className="h-4 w-4" /></button>
        <button title="Remove room" onClick={() => { if (confirm(`Remove ${room.name}?`)) onRemove(); }} className="text-neutral-400 hover:text-red-700"><Trash2 className="h-4 w-4" /></button>
      </header>
      {open && <div className="space-y-4 p-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Text label="Room name" value={room.name} onChange={v => onChange({ name: v || "Room" })} />
          <Select label="Type" value={room.type} options={roomTypeOptions} onChange={v => {
            // New type: electrical items restart from that type's typical numbers.
            const works = { ...room.works }; for (const k of Object.keys(roomTypeDefaults(room.type))) delete works[k];
            onChange({ type: v as RoomInput["type"], works });
          }} />
          <Select label="Floor" value={room.floor} options={floorOptions} onChange={v => onChange({ floor: v as RoomInput["floor"] })} />
          <Num label="Length (m)" value={room.length} onChange={v => onChange({ length: v })} />
          <Num label="Width (m)" value={room.width} onChange={v => onChange({ width: v })} />
          <Num label="Ceiling height (m)" value={room.height} onChange={v => onChange({ height: v })} />
          <Num label="Doors" int value={room.doors} onChange={v => onChange({ doors: v })} />
          <Num label="Windows" int value={room.windows} onChange={v => onChange({ windows: v })} />
          <Num label="Radiators" int value={room.radiators} onChange={v => onChange({ radiators: v })} />
        </div>
        <p className="rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-600">Floor & ceiling {fmt(g.floor)} m² · walls {fmt(g.walls)} m² (less doors & windows) · skirting {fmt(g.skirting)} m</p>
        <Text label="Notes about this room" value={room.notes} onChange={v => onChange({ notes: v })} />
        <div className="border-t pt-3"><p className="mb-2 text-sm font-bold">Work needed</p>
          <RoomJobs room={room} onChange={works => onChange({ works })} />
          <PackageFields pkg={(() => {
            const jobs = roomJobs(room.works);
            const groups = jobs && new Set(ROOM_JOBS.filter(j => jobs.includes(j.id)).flatMap(j => j.groups));
            const fields = (trades.length ? fieldsForTrades(roomSpec.fields, trades) : roomSpec.fields).filter(f => !groups || groups.has(f.group ?? "") || f.group === "Conversion");
            return { ...roomSpec, fields };
          })()} values={{ ...roomTypeDefaults(room.type), ...room.works }} context={{ roomType: room.type }} onChange={works => onChange({ works: { ...room.works, ...works } })} inputClass={field} showClientChoice />
        </div>
      </div>}
    </section>
  );
}

function AddRoom({ onAdd, existing }: { onAdd: (type: RoomInput["type"], name: string) => void; existing: RoomInput[] }) {
  const [type, setType] = useState<RoomInput["type"]>("BEDROOM");
  const add = (t: RoomInput["type"]) => {
    const base = label(roomTypeOptions, t), n = existing.filter(r => r.type === t).length;
    onAdd(t, n ? `${base} ${n + 1}` : base);
  };
  return (
    <section className="space-y-2 rounded-xl border border-dashed bg-white p-4">
      <p className="text-sm font-bold">Add a room</p>
      <div className="flex gap-2">
        <select className={`${field} mt-0`} value={type} onChange={e => setType(e.target.value as RoomInput["type"])}>{roomTypeOptions.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <button onClick={() => add(type)} className={`${btn} shrink-0 bg-neutral-950 text-white`}><Plus className="h-4 w-4" />Add</button>
      </div>
      <div className="flex flex-wrap gap-1.5">{(["BEDROOM", "LIVING", "KITCHEN", "BATHROOM", "HALL", "LANDING"] as const).map(t => <button key={t} onClick={() => add(t)} className="rounded-full border px-3 py-1 text-xs hover:border-amber-500">+ {label(roomTypeOptions, t)}</button>)}</div>
    </section>
  );
}

/* ================================================================ Results tabs */

function PriceSummary({ result }: { result: TakeoffResult }) {
  const t = result.totals;
  const markupShare = t.costSubtotal > 0 ? (t.net) / (t.costSubtotal - t.waste) : 1;
  return (
    <section className="rounded-xl border bg-white p-4">
      <h3 className="font-bold">Price summary</h3>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-neutral-500"><tr><th className="py-1">Part of the job</th><th className="text-right">Materials</th><th className="text-right">Labour</th><th className="text-right">Site costs</th><th className="text-right">Cost</th><th className="text-right">Selling (ex VAT)</th></tr></thead>
          <tbody>
            {result.phases.map(p => <tr key={p.phase} className="border-t"><td className="py-1.5">{phaseLabels[p.phase]}</td><td className="text-right">{gbp0(p.materials)}</td><td className="text-right">{gbp0(p.labour)}</td><td className="text-right">{gbp0(p.siteCosts)}</td><td className="text-right font-semibold">{gbp0(p.total)}</td><td className="text-right">{gbp0(p.total * markupShare)}</td></tr>)}
            <tr className="border-t font-bold"><td className="py-1.5">Total</td><td className="text-right">{gbp0(t.material + t.supporting)}</td><td className="text-right">{gbp0(t.labour)}</td><td className="text-right">{gbp0(t.prelim + t.healthSafety)}</td><td className="text-right">{gbp0(t.costSubtotal - t.waste)}</td><td className="text-right">{gbp0(t.net)}</td></tr>
          </tbody>
        </table>
      </div>
      <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        <p className={`rounded-lg px-3 py-2 ${result.scaffolding.included ? "bg-emerald-50 text-emerald-900" : "bg-neutral-50 text-neutral-700"}`}>Scaffolding: <strong>{result.scaffolding.included ? `included (${gbp0(result.scaffolding.cost)} cost)` : "not included"}</strong></p>
        <p className="rounded-lg bg-sky-50 px-3 py-2 text-sky-900">Client supplies: <strong>{result.clientOrders.length ? `${result.clientOrders.length} item${result.clientOrders.length > 1 ? "s" : ""} (≈ ${gbp0(result.clientOrders.reduce((s, o) => s + o.estimate, 0))}, not in our price)` : "nothing"}</strong></p>
      </div>
      {result.clientOrders.length > 0 && <ul className="mt-2 space-y-1 text-xs text-neutral-700">{result.clientOrders.map((o, i) => <li key={i}>• {o.area}: {o.description} – {o.quantity} {o.unit}</li>)}</ul>}
      {(() => { const n = result.lines.filter(l => l.excluded).length; return n ? <p className="mt-2 text-xs text-neutral-600">{n} line{n > 1 ? "s" : ""} marked “not needed” (shown faded below, not in the price).</p> : null; })()}
    </section>
  );
}

function Breakdown({ result, input, rates, editPrice, editQty, chooseMaterial, setClientSupply, setExcluded, setBasis, setDays, setProcess, groupBy = "area", onGroupBy }: { result: TakeoffResult; input: TakeoffInput; rates: RateBook; editPrice: (k: string, v: number | null) => void; editQty?: (lineId: string, v: number | null) => void; chooseMaterial: (mk: string, key: string | null) => void; setClientSupply: (mk: string, on: boolean, byDefault: boolean) => void; setBasis?: (key: string, b: "UNIT" | "DAY" | null) => void; setDays?: (lineId: string, v: number | null) => void; setProcess?: (key: string, v: "OUT" | "LABOUR_ONLY" | null) => void; setExcluded: (id: string | string[], off: boolean) => void; groupBy?: "area" | "process"; onGroupBy?: (g: "area" | "process") => void }) {
  const t = result.totals, c = input.commercial;
  // In order of work: site set-up, then first fix, then second fix; stages in programme order inside each.
  const stageOrder = new Map(result.stages.map((s, i) => [s.stage, i]));
  const byStage = (a: string, b: string) => (stageOrder.get(a) ?? 999) - (stageOrder.get(b) ?? 999);
  const cost = (ls: TakeoffLine[]) => ls.filter(l => !l.excluded).reduce((s, l) => s + l.total, 0);
  // The same material in one room / project at several steps is one line here (what to buy), with where each part goes.
  const { merged, hidden } = mergeMaterials(result.lines, s => stageOrder.get(s) ?? 999);
  const groups = groupBy === "area"
    ? result.areas.map(a => ({ key: a.area, title: a.area, lines: result.lines.filter(l => l.area === a.area), cost: a.cost, full: false }))
    : WORK_PHASES.map(([ph, label]) => {
      const lines = result.lines.filter(l => (l.workPhase ?? "FIRST_FIX") === ph);
      return { key: ph, title: label, lines, cost: cost(lines), full: true };
    }).filter(g => g.lines.length).map((g, i) => ({ ...g, title: `${i + 1}. ${g.title}` }));
  // Inside a project: its phases in order, each with its processes; across projects (by phase): project – process.
  const sectionOf = (l: TakeoffLine, full: boolean) => full ? `${l.area} – ${l.process ?? stepName(l.stage)}` : `${l.workPhase ?? ""}::${l.process ?? stepName(l.stage)}`;
  return (
    <div className="space-y-4">
      {onGroupBy && <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold print:hidden"><span className="text-neutral-500">Group items</span>
        {([["area", "By project → phase → process"], ["process", "By phase (all projects)"]] as const).map(([k, v]) => <button key={k} onClick={() => onGroupBy(k)} className={`rounded-full border px-3 py-1 ${groupBy === k ? "border-amber-500 bg-amber-500 text-neutral-950" : "bg-white hover:border-amber-500"}`}>{v}</button>)}</div>}
      {groups.map(group => {
        const lines = group.lines;
        const stages = [...new Set(lines.map(l => sectionOf(l, group.full)))];
        return (
          <details key={group.key} open className="overflow-hidden rounded-xl border bg-white">
            <summary className="flex cursor-pointer items-center justify-between gap-3 bg-neutral-50 px-4 py-3">
              <span className="font-bold">{group.title}</span>
              <span className="flex flex-wrap items-center gap-3 text-sm text-neutral-600">
                {!group.full && setBasis && (() => { const lab = lines.filter(l => l.kind === "LABOUR" && l.byUnit !== undefined && !l.excluded); return lab.length ? <span onClick={e => e.preventDefault()}><BasisToggle unit={lab.reduce((a, l) => a + (l.byUnit ?? 0), 0)} day={lab.reduce((a, l) => a + (l.byDay ?? 0), 0)} chosen={input.labourBasisBy[group.key]} onChoose={b => setBasis(group.key, b)} label={`Labour in ${group.title}`} /></span> : null; })()}
                <span><strong className="text-neutral-900">{gbp(group.cost)}</strong> cost</span></span>
            </summary>
            {stages.map((stage, si) => { const ph = !group.full && stage.split("::")[0] as WorkPhase, prevPh = si > 0 && !group.full && stages[si - 1].split("::")[0]; return (
              <div key={stage}>
                {ph && ph !== prevPh && <p className="border-t bg-amber-50 px-4 py-1.5 text-xs font-bold text-amber-900">{workPhaseLabels[ph]} <span className="font-normal text-amber-800">· {gbp(cost(lines.filter(l => l.workPhase === ph)))}</span></p>}
                {(() => {
                  const ls = lines.filter(l => sectionOf(l, group.full) === stage && !l.excluded), lab = ls.filter(l => l.kind === "LABOUR" && l.byUnit !== undefined);
                  const procKey = `${ls[0]?.area ?? group.key}::${ls[0]?.process ?? ""}`, set = input.labourBasisBy[procKey];
                  return <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-white px-4 pt-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">{group.full ? stage : stage.split("::")[1]} <span className="font-normal normal-case text-neutral-400">· {gbp(cost(ls))}</span></p>
                    {setProcess && ls[0]?.process && <ProcessChip name={input.processes[procKey] === "LABOUR_ONLY" ? "Labour only" : "Included"} state={input.processes[procKey]} onChange={v => setProcess(procKey, v)} />}
                    {lab.length > 0 && setBasis && <BasisToggle unit={lab.reduce((a, l) => a + (l.byUnit ?? 0), 0)} day={lab.reduce((a, l) => a + (l.byDay ?? 0), 0)} chosen={set} onChoose={b => setBasis(procKey, b)} label="Labour in this process" />}
                  </div>;
                })()}
                <div className="overflow-x-auto">
                  <table className="w-full text-sm"><tbody>
                    {lines.filter(l => sectionOf(l, group.full) === stage && !hidden.has(l.lineId)).map(l => { const mm = merged.get(l.lineId); return (
                      <tr key={l.key} className={`align-top ${l.excluded ? "bg-neutral-50 opacity-40" : ""}`}>
                        <td className="px-4 py-2">
                          <div className="flex gap-3">
                            {l.imageUrl && <img src={l.imageUrl} alt="" className="h-10 w-10 shrink-0 rounded border object-contain" loading="lazy" />}
                            <div className="min-w-0">
                              <p className={`font-medium ${l.excluded ? "line-through" : ""}`}>{l.kind === "LABOUR" && <HardHat className="mr-1 inline h-3.5 w-3.5 text-amber-600" />}{l.description}{l.excluded && <span className="ml-1 rounded bg-neutral-200 px-1.5 text-xs font-semibold text-neutral-700 no-underline">not in quote</span>} {!l.confirmed && <span title="Researched default – confirm" className="ml-1 rounded bg-amber-100 px-1.5 text-xs font-semibold text-amber-800">confirm</span>}{l.clientSupplied && <span className="ml-1 rounded bg-sky-100 px-1.5 text-xs font-semibold text-sky-800">client supplies</span>}</p>
                              {mm ? <div className="mt-1 space-y-0.5 text-xs text-neutral-500">
                                <p className="font-semibold text-neutral-700">Needed for {mm.parts.length} steps – one order of {mm.quantity} {l.unit}:</p>
                                {mm.parts.map(p => <p key={p.lineId}><span className="font-medium text-neutral-700">{stepName(p.stage)}</span>{p.description !== l.description ? ` (${p.description})` : ""}: {p.quantity} {p.unit} · {gbp(p.total)} – {p.formula}</p>)}
                              </div> : <p className="mt-0.5 text-xs text-neutral-500">{l.formula}</p>}
                              {l.kind === "LABOUR" && l.byUnit !== undefined && !l.excluded && setBasis && <LabourBoth line={l} input={input} setBasis={setBasis} setDays={setDays} />}
                              <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs">
                                <button onClick={() => setExcluded(mm ? mm.parts.map(p => p.lineId) : l.lineId, !l.excluded)} title={l.excluded ? "Put back in the quote" : "Not needed – take out of the quote"} className="inline-flex items-center gap-1 rounded border border-neutral-200 px-1.5 py-0.5 text-neutral-600 hover:border-neutral-500">
                                  {l.excluded ? <><Eye className="h-3 w-3" />Put back</> : <><EyeOff className="h-3 w-3" />Not needed</>}
                                </button>
                                {!l.excluded && <LineOptions line={l} rates={rates} input={input} chooseMaterial={chooseMaterial} setClientSupply={setClientSupply} />}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-right">{mm || l.excluded || l.customId || !editQty ? `${mm ? mm.quantity : l.quantity} ${l.unit}` : <QtyInput value={l.quantity} unit={l.unit} edited={input.qtyEdits?.[l.lineId] !== undefined} onChange={v => editQty?.(l.lineId, v)} />}</td>
                        <td className="px-2 py-2">
                          <PriceInput value={l.unitPrice} edited={input.priceEdits[l.rateKey] !== undefined} onChange={v => editPrice(l.rateKey, v)} />
                          <span title={l.sourceLabel} className={`mt-1 inline-block rounded px-1.5 text-[10px] font-semibold ${sourceTone[l.source]}`}>{l.sourceLabel ?? priceSourceLabels[l.source]}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2 text-right font-semibold">{gbp(mm ? mm.total : l.total)}</td>
                      </tr>
                    ); })}
                  </tbody></table>
                </div>
              </div>
            ); })}
          </details>
        );
      })}
      <section className="rounded-xl border bg-white p-4">
        <h3 className="mb-2 font-bold">Totals</h3>
        <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-sm">
          {([["Main materials", t.material], ["Supporting materials", t.supporting], [c.wasteMode === "BY_MATERIAL" ? "Waste (by material type)" : `Waste (${c.wastePercent}% of materials)`, t.waste], ["Labour", t.labour], ["Site costs, plant & fees", t.prelim], ["Health & safety", t.healthSafety]] as const).map(([k, v]) => <Row key={k} k={k} v={gbp(v)} />)}
          <Row k="Cost subtotal" v={gbp(t.costSubtotal)} strong />
          <Row k={c.contingencyMode === "BY_RISK" ? `Contingency (${c.contingencyPercent}% × project risk)` : `Contingency (${c.contingencyPercent}%)`} v={gbp(t.contingency)} />
          <Row k={`Markup (${c.markupPercent}%)`} v={gbp(t.markup)} />
          <Row k="Net price" v={gbp(t.net)} strong />
          <Row k={`VAT (${c.vatPercent}%)`} v={gbp(t.vat)} />
          <Row k="Total inc. VAT" v={gbp(t.gross)} strong />
        </dl>
        <p className="mt-3 text-xs text-neutral-500">Unit prices edited here apply to this quote only. To change your standard prices for every quote, use Dashboard → Labour & material rates.</p>
      </section>
      <FinishList result={result} />
    </div>
  );
}

/** Type / size dropdown and "client supplies" switch for a material line. */
function LineOptions({ line, rates, input, chooseMaterial, setClientSupply }: { line: TakeoffLine; rates: RateBook; input: TakeoffInput; chooseMaterial: (mk: string, key: string | null) => void; setClientSupply: (mk: string, on: boolean, byDefault: boolean) => void }) {
  if (!line.materialKey || (line.kind !== "MATERIAL" && line.kind !== "SUPPORTING")) return null;
  const group = line.variantGroup ? materialVariants.find(g => g.id === line.variantGroup) : undefined;
  const original = line.materialKey.split("::").pop()!;
  const chosen = input.materialChoices[line.materialKey];
  const byDefault = input.finishesByClient && isClientFinish(line.rateKey);
  return (
    <>
      {group && <label className="flex items-center gap-1 text-neutral-600">{group.label}:
        <select className="rounded border border-neutral-200 px-1.5 py-0.5" value={chosen ?? original} onChange={e => chooseMaterial(line.materialKey!, e.target.value === original ? null : e.target.value)}>
          {group.keys.map(k => <option key={k} value={k}>{rates.materials[k].name} – £{rates.materials[k].price.toFixed(2)}/{rates.materials[k].unit}</option>)}
        </select></label>}
      <label className="flex items-center gap-1 text-neutral-600"><input type="checkbox" checked={!!line.clientSupplied} onChange={e => setClientSupply(line.materialKey!, e.target.checked, byDefault)} /> Client supplies</label>
    </>
  );
}

function Trades({ result }: { result: TakeoffResult }) {
  return (
    <section className="overflow-x-auto rounded-xl border bg-white">
      <table className="w-full min-w-[520px] text-sm">
        <thead className="bg-neutral-50 text-left"><tr><th className="px-4 py-2">Trade</th><th className="px-2 py-2 text-right">Days on site</th><th className="px-2 py-2 text-right">Person-days</th><th className="px-2 py-2 text-right">£ / person-day</th><th className="px-4 py-2 text-right">Labour cost</th></tr></thead>
        <tbody>
          {result.trades.map(t => (
            <tr key={t.trade} className="border-t align-top">
              <td className="px-4 py-2"><p className="font-semibold">{t.name}</p><p className="text-xs text-neutral-500">{t.stages.join(" · ")}</p></td>
              <td className="px-2 py-2 text-right">{t.days}</td>
              <td className="px-2 py-2 text-right">{t.personDays}</td>
              <td className="px-2 py-2 text-right">{gbp0(t.dayRate)}</td>
              <td className="px-4 py-2 text-right font-semibold">{gbp(t.cost)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t px-4 py-2 text-xs text-neutral-500">Labour is priced from your labour price list (per m², per door, per job…). £/person-day shows what each trade earns on this quote, so you can compare with what they charge.</p>
    </section>
  );
}

function Programme({ result, input, setStageDays, setTerms }: { result: TakeoffResult; input: TakeoffInput; setStageDays: (stage: string, v: number | null) => void; setTerms: (v: Partial<TakeoffInput["terms"]>) => void }) {
  const staged = result.stages.filter(s => s.days > 0 || s.workedDays !== undefined || input.stageDays[s.stage] !== undefined);
  const total = staged.reduce((s, x) => s + x.days, 0) || 1;
  let start = 0;
  return (
    <section className="space-y-3 rounded-xl border bg-white p-4">
      <p className="text-sm text-neutral-600">About <strong>{result.programme.workingDays} working days</strong> (≈ {result.programme.weeks} weeks{result.programme.bufferDays ? `, including ${result.programme.bufferDays} days of extra time at the end` : ""}). Change the days of any stage – the programme, the finish date and the client&apos;s quote follow. Site costs that run by the week (scaffold, welfare, supervision) follow too.</p>
      <div className="flex flex-wrap items-end gap-3 text-xs">
        <label className="font-semibold text-neutral-700">Extra time at the end %
          <input inputMode="decimal" className="ml-2 w-16 rounded border px-1.5 py-0.5 text-right" value={input.terms.programmeBufferPercent} onChange={e => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 0 && n <= 100) setTerms({ programmeBufferPercent: n }); }} /></label>
        {Object.keys(input.stageDays).length > 0 && <button onClick={() => Object.keys(input.stageDays).forEach(k => setStageDays(k, null))} className="text-neutral-500 underline">All stages back to the worked-out days</button>}
      </div>
      {staged.map(s => {
        const left = start / total * 100, width = s.days / total * 100; start += s.days;
        const set = s.workedDays !== undefined;
        return (
          <div key={s.stage} className="grid grid-cols-[7.5rem_4.5rem_1fr] items-center gap-2 text-sm sm:grid-cols-[13rem_5.5rem_1fr] sm:gap-3">
            <span className="truncate font-medium" title={s.stage}>{s.stage}</span>
            <DaysCell value={s.days} set={set} worked={s.workedDays} onChange={v => setStageDays(s.stage, v)} />
            <div className="relative h-7 rounded bg-neutral-100"><div className={`absolute inset-y-0 flex items-center overflow-hidden whitespace-nowrap rounded px-2 text-xs font-bold text-neutral-950 ${set ? "bg-violet-400" : "bg-amber-500"}`} style={{ left: `${Math.min(left, 93)}%`, width: `${Math.max(width, 7)}%` }}>{s.days}d</div></div>
          </div>
        );
      })}
    </section>
  );
}
function DaysCell({ value, set, worked, onChange }: { value: number; set: boolean; worked?: number; onChange: (v: number | null) => void }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-1 text-xs">
      <input aria-label="Days" inputMode="decimal" className={`w-12 rounded border px-1 py-0.5 text-right ${set ? "border-violet-400 bg-violet-50" : ""}`} value={text ?? String(value)}
        onFocus={() => setText(String(value))} onChange={e => setText(e.target.value)}
        onBlur={() => { const n = Number(text); if (text !== null && text.trim() !== "" && Number.isFinite(n) && n >= 0 && n !== value) onChange(n); setText(null); }} />
      {set && <button title={`Back to ${worked} days (worked out)`} onClick={() => onChange(null)} className="text-neutral-400 hover:text-neutral-800"><RotateCcw className="h-3 w-3" /></button>}
    </span>
  );
}

function Choices({ result }: { result: TakeoffResult }) {
  if (!result.clientChoices.length) return <p className="rounded-xl border bg-white p-4 text-sm text-neutral-600">No client choices in this quote.</p>;
  const areas = [...new Set(result.clientChoices.map(c => c.area))];
  return (
    <section className="space-y-3 rounded-xl border bg-white p-4 text-sm">
      <p className="text-neutral-600">These options are priced with the choice shown for now. When the quote is sent, the client chooses them in their portal and the price updates automatically (you are told in Saved quotes).</p>
      {areas.map(a => (
        <div key={a}><p className="font-bold">{a}</p>
          <ul className="mt-1 grid gap-1 sm:grid-cols-2">{result.clientChoices.filter(c => c.area === a).map(c => <li key={c.key} className="rounded-lg bg-sky-50 px-3 py-1.5"><span className="text-neutral-600">{c.label}:</span> <strong>{c.valueLabel}</strong></li>)}</ul>
        </div>
      ))}
    </section>
  );
}

function HistoryTab({ saved }: { saved: SavedQuote }) {
  const when = (d: string) => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <section className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-xl border bg-white p-4"><h3 className="font-bold">Versions</h3>
        <ul className="mt-2 space-y-2 text-sm">{saved.versions.map(v => <li key={v.version} className="flex justify-between gap-3 border-b pb-2"><span><strong>v{v.version}</strong> {v.reason}{saved.publishedVersion === v.version && <span className="ml-2 rounded bg-emerald-100 px-1.5 text-xs text-emerald-800">client sees this</span>}<span className="block text-xs text-neutral-500">{when(v.createdAt)}</span></span><span className="shrink-0">{v.gross != null ? gbp0(v.gross) : ""}</span></li>)}</ul>
      </div>
      <div className="rounded-xl border bg-white p-4"><h3 className="font-bold">Activity</h3>
        <ul className="mt-2 space-y-2 text-sm">{saved.events.map((e, i) => <li key={i} className="border-b pb-2"><span className={`mr-2 rounded px-1.5 text-xs font-semibold ${e.actorKind === "CLIENT" ? "bg-sky-100 text-sky-800" : "bg-neutral-100 text-neutral-700"}`}>{e.actorKind === "CLIENT" ? "Client" : "You"}</span>{e.message}<span className="block text-xs text-neutral-500">{when(e.createdAt)}</span></li>)}</ul>
      </div>
    </section>
  );
}

/* ================================================================ Small parts */

const fmt = (x: number) => Number(x.toFixed(2)).toString();
function StatusBadge({ status }: { status: SavedQuote["status"] }) {
  const tone = { DRAFT: "bg-neutral-100 text-neutral-700", SENT: "bg-amber-100 text-amber-800", ACCEPTED: "bg-emerald-100 text-emerald-800", DECLINED: "bg-red-100 text-red-800" }[status];
  return <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${tone}`}>{{ DRAFT: "Draft", SENT: "Sent", ACCEPTED: "Accepted", DECLINED: "Declined" }[status]}</span>;
}
function NextStep({ onClick, label: text }: { onClick: () => void; label: string }) {
  return <button onClick={onClick} className={`${btn} w-full justify-center border bg-white hover:border-amber-500`}><FileText className="h-4 w-4" />{text}</button>;
}
/** To finish the job completely: what the client buys (client supplies + the finishing items not in our price) and work by others. */
function FinishList({ result }: { result: TakeoffResult }) {
  const orders = result.clientOrders, fin = result.toFinish ?? [], others = result.byOthers ?? [];
  if (!orders.length && !fin.length && !others.length) return null;
  const areas = [...new Set([...orders.map(o => o.area), ...fin.map(f => f.area), ...others.map(o => o.area)])];
  const est = orders.reduce((a, o) => a + o.estimate, 0) + fin.reduce((a, f) => a + (f.estimate ?? 0), 0);
  return (
    <section className="rounded-xl border bg-white p-4 text-sm">
      <h3 className="font-bold">To finish the job – what the client provides</h3>
      <p className="mt-1 text-xs text-neutral-500">Not in our price. The client sees this list on the quote so the whole job can be finished{est ? ` (materials ≈ ${gbp0(est)} at merchant prices)` : ""}.</p>
      {areas.map(a => (
        <div key={a} className="mt-3"><p className="font-semibold">{a}</p>
          <ul className="mt-1 space-y-0.5 text-neutral-700">
            {orders.filter(o => o.area === a).map((o, i) => <li key={`o${i}`}>• {o.description} – {fmt(o.quantity)} {o.unit} <span className="text-xs text-neutral-500">(you supply, we fit{o.estimate ? ` · ≈ ${gbp0(o.estimate)}` : ""})</span></li>)}
            {fin.filter(f => f.area === a).map((f, i) => <li key={`f${i}`}>• {f.item} – {fmt(f.quantity)} {f.unit === "m2" ? "m²" : f.unit} <span className="text-xs text-neutral-500">({f.note}{f.estimate ? ` · ≈ ${gbp0(f.estimate)}` : ""})</span></li>)}
            {others.filter(o => o.area === a).length > 0 && <li className="text-neutral-600">• Work by you or others: {others.filter(o => o.area === a).map(o => o.work.toLowerCase()).join(", ")}</li>}
          </ul></div>
      ))}
    </section>
  );
}

/** Unit prices vs day rates for a process / project, with a choice (or back to the quote's basis). */
function BasisToggle({ unit, day, chosen, onChoose, label }: { unit: number; day: number; chosen?: "UNIT" | "DAY"; onChoose: (b: "UNIT" | "DAY" | null) => void; label: string }) {
  const btn = (k: "UNIT" | "DAY", t: string, v: number) => <button title={`${label}: ${t.toLowerCase()}`} onClick={() => onChoose(chosen === k ? null : k)} className={`rounded px-1.5 py-0.5 ${chosen === k ? "bg-amber-500 font-semibold text-neutral-950" : "border border-neutral-200 text-neutral-600 hover:border-amber-500"}`}>{t} {gbp(v)}</button>;
  return <span className="flex items-center gap-1 text-[11px]">{btn("UNIT", "Unit", unit)}{btn("DAY", "Days", day)}{chosen && <span className="text-neutral-400">set here</span>}</span>;
}
/** One labour line priced both ways: unit price, and charged days × the gang's day rates (days editable). */
function LabourBoth({ line: l, input, setBasis, setDays }: { line: TakeoffLine; input: TakeoffInput; setBasis: (key: string, b: "UNIT" | "DAY" | null) => void; setDays?: (lineId: string, v: number | null) => void }) {
  const set = input.labourBasisBy[l.lineId], edited = input.daysEdits[l.lineId] !== undefined;
  const [text, setText] = useState<string | null>(null);
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 rounded bg-neutral-50 px-2 py-1 text-[11px] text-neutral-600">
      <button onClick={() => setBasis(l.lineId, set === "UNIT" ? null : "UNIT")} className={`rounded px-1.5 py-0.5 ${l.basis === "UNIT" ? "bg-neutral-900 text-white" : "border border-neutral-200"}`}>Unit {gbp(l.byUnit ?? 0)}</button>
      <button onClick={() => setBasis(l.lineId, set === "DAY" ? null : "DAY")} className={`rounded px-1.5 py-0.5 ${l.basis === "DAY" ? "bg-neutral-900 text-white" : "border border-neutral-200"}`}>Days {gbp(l.byDay ?? 0)}</button>
      <span className="inline-flex items-center gap-1">
        <input aria-label="Days charged" inputMode="decimal" className={`w-14 rounded border px-1 py-0.5 text-right ${edited ? "border-violet-400 bg-violet-50" : ""}`} value={text ?? String(l.chargedDays ?? 0)}
          onFocus={() => setText(String(l.chargedDays ?? 0))} onChange={e => setText(e.target.value)}
          onBlur={() => { const n = Number(text); if (text !== null && text.trim() !== "" && Number.isFinite(n) && n >= 0 && n !== l.chargedDays) setDays?.(l.lineId, n); setText(null); }} />
        days × £{l.gangDayCost}/day{l.difficulty ? <span className="text-amber-700" title="Hard job: charged for more days than it takes"> (on site {l.days} × {l.difficulty} hard job)</span> : null}
        {edited && <button onClick={() => setDays?.(l.lineId, null)} className="text-neutral-400 underline">reset</button>}
      </span>
      {set && <span className="text-neutral-400">chosen for this line</span>}
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return <section className="space-y-3 rounded-xl border bg-white p-4"><h2 className="flex items-center gap-2 font-bold text-[#0d3b72]"><span aria-hidden className="h-5 w-1.5 rounded-full bg-amber-500" />{title}</h2>{children}</section>;
}
function Text({ label: l, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return <label className="block text-xs font-semibold text-neutral-700">{l}<input className={field} value={value} onChange={e => onChange(e.target.value)} /></label>;
}
function Num({ label: l, value, onChange, int, hint }: { label: string; value: number; onChange: (v: number) => void; int?: boolean; hint?: string }) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => { if (!focused) setText(String(value)); }, [value, focused]);
  return (
    <label className="block text-xs font-semibold text-neutral-700">{l}
      <input className={field} inputMode={int ? "numeric" : "decimal"} value={text} onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); setText(String(value)); }}
        onChange={e => { setText(e.target.value); const v = Number(e.target.value); if (e.target.value.trim() !== "" && Number.isFinite(v)) onChange(int ? Math.max(0, Math.round(v)) : v); }} />
      {hint && <span className="mt-0.5 block font-normal text-neutral-500">{hint}</span>}
    </label>
  );
}
function Select({ label: l, value, options, onChange }: { label: string; value: string; options: readonly (readonly [string, string])[]; onChange: (v: string) => void }) {
  return <label className="block text-xs font-semibold text-neutral-700">{l}<select className={field} value={value} onChange={e => onChange(e.target.value)}>{options.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>;
}
function Check({ label: l, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return <label className="flex items-center gap-2 py-1 text-sm"><input type="checkbox" className="h-4 w-4 accent-amber-600" checked={value} onChange={e => onChange(e.target.checked)} />{l}</label>;
}
/** The quantity of one line, editable (the worked-out quantity comes back with the undo button). */
function QtyInput({ value, unit, edited, onChange }: { value: number; unit: string; edited: boolean; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => { setText(String(value)); }, [value]);
  return (
    <div className="flex items-center justify-end gap-1">
      <input aria-label="Quantity" className={`w-16 rounded border px-1.5 py-0.5 text-right text-sm focus:border-amber-600 focus:outline-none ${edited ? "border-amber-400 bg-amber-50" : "border-neutral-200"}`} value={text} inputMode="decimal"
        onChange={e => setText(e.target.value)} onBlur={() => { const v = Number(text); if (Number.isFinite(v) && v >= 0 && Math.abs(v - value) > 0.0001) onChange(Math.round(v * 100) / 100); else setText(String(value)); }} />
      <span className="text-neutral-500">{unit}</span>
      {edited && <button title="Back to the worked-out quantity" onClick={() => onChange(null)} className="text-neutral-400 hover:text-neutral-800"><RotateCcw className="h-3 w-3" /></button>}
    </div>
  );
}
function PriceInput({ value, edited, onChange }: { value: number; edited: boolean; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(value.toFixed(2));
  useEffect(() => { setText(value.toFixed(2)); }, [value]);
  return (
    <div className="flex items-center gap-1">
      <span className="text-neutral-400">£</span>
      <input aria-label="Unit price" className="w-20 rounded border border-neutral-200 px-1.5 py-0.5 text-right text-sm focus:border-amber-600 focus:outline-none" value={text} inputMode="decimal"
        onChange={e => setText(e.target.value)} onBlur={() => { const v = Number(text); if (Number.isFinite(v) && v >= 0 && Math.abs(v - value) > 0.0001) onChange(v); else setText(value.toFixed(2)); }} />
      {edited && <button title="Undo price edit" onClick={() => onChange(null)} className="text-neutral-400 hover:text-neutral-800"><RotateCcw className="h-3 w-3" /></button>}
    </div>
  );
}
function Stat({ label: l, value, sub }: { label: string; value: string; sub?: string }) {
  return <div><p className="text-neutral-400">{l}</p><p className="font-bold">{value}</p>{sub && <p className="text-xs text-neutral-400">{sub}</p>}</div>;
}
function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return <><dt className={strong ? "border-t pt-1 font-bold" : "text-neutral-700"}>{k}</dt><dd className={`text-right ${strong ? "border-t pt-1 font-bold" : ""}`}>{v}</dd></>;
}


/** Bring another part into this quote at any time (its step then appears in the list). */
function AddToQuote({ mode, onGo }: { mode: string; onGo: (s: Step) => void }) {
  const items: [Step, string][] = ([["rooms", "Rooms"], ["projects", "A project (loft, extension, roof…)"], ["extras", "Jobs from the library or priced by hand"], ["house", "House details"]] as [Step, string][])
    .filter(([k]) => !(mode === "SMALL" && k === "extras") && !(mode === "ROOMS" && k === "rooms") && !(mode === "PROJECT" && k === "projects"));
  return (
    <section className="rounded-xl border border-dashed bg-white p-3">
      <p className="text-xs font-semibold text-neutral-600">Add to this quote (optional)</p>
      <div className="mt-2 flex flex-wrap gap-2">{items.map(([k, label]) => <button key={k} onClick={() => onGo(k)} className="rounded-full border px-3 py-1.5 text-xs font-semibold hover:border-amber-500 hover:bg-amber-50">+ {label}</button>)}</div>
    </section>
  );
}
