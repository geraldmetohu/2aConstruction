import type { Metadata } from "next";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { companyProfile, loadDocEdits } from "@/app/lib/takeoff/prices.server";
import { defaultTakeoffInput, takeoffInputSchema } from "@/app/lib/takeoff/schema";
import { calculateTakeoff, customerTakeoff } from "@/app/lib/takeoff/engine";
import { buildDocuments, DOC_PLACEHOLDERS, EDITABLE_DOCS, longDate, type EditableDoc } from "@/app/lib/takeoff/documents";
import { workPackages } from "@/app/lib/takeoff/modules";
import { WordingEditor } from "./WordingEditor";

export const metadata: Metadata = { title: "Document wording" };
export const dynamic = "force-dynamic";

/** Types of project the wording can be set for. */
const TYPES: [string, string][] = [["ALL", "Every project"], ...workPackages.map(p => [p.id, p.label] as [string, string]), ["rooms", "Room-by-room work"]];

export default async function DocumentWordingPage({ searchParams }: { searchParams: Promise<{ type?: string; doc?: string }> }) {
  await requireCatalogueAdmin();
  const sp = await searchParams;
  const type = TYPES.some(([k]) => k === sp.type) ? sp.type! : "ALL";
  const doc = (EDITABLE_DOCS.some(([k]) => k === sp.doc) ? sp.doc : "contract") as EditableDoc;
  const [{ company }, edits] = await Promise.all([companyProfile(), loadDocEdits().catch(() => undefined)]);
  const { docEdits: _ignored, ...plain } = company;
  void _ignored;

  // The standard wording for this type of project, built from a sample quote with placeholders where each quote fills in its own details.
  const base = defaultTakeoffInput();
  const input = takeoffInputSchema.parse(type === "ALL" ? base : { ...base, packages: type === "rooms" ? {} : { [type]: { enabled: true, values: {} } }, rooms: type === "rooms" ? base.rooms : [] });
  const result = calculateTakeoff(input, {});
  const customer = customerTakeoff(result, input);
  const d = buildDocuments({ customer, input, company: plain, client: { name: "{client}", email: "", siteAddress: "{site}" }, reference: "{reference}", version: 1, issueDate: new Date().toISOString().slice(0, 10) });
  const swap: [string, string][] = [
    [`£${customer.gross.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, "{price}"],
    ...(d.workingHours ? [[d.workingHours, "{hours}"] as [string, string]] : []),
    ...(d.start ? [[longDate(d.start), "{start}"] as [string, string]] : []), ...(d.finish ? [[longDate(d.finish), "{finish}"] as [string, string]] : []),
    [`${d.workingDays} working days`, "{days} working days"],
    ...((plain.registeredName || plain.name) ? [[plain.registeredName || plain.name, "{contractor}"] as [string, string]] : []),
  ];
  const tokens = (x: string) => swap.reduce((s, [a, b]) => s.split(a).join(b), x);
  const sections = (doc === "contract" ? d.contract : doc === "guarantee" ? d.guarantee.sections : d.cpp)
    .map(s => ({ title: s.heading.replace(/^\d+\.\s*/, ""), items: [...(s.items ?? []), ...(s.paragraphs ?? [])].map(tokens) }));

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4">
      <div>
        <h1 className="text-2xl font-bold text-[#071a33]">Document wording</h1>
        <p className="mt-1 text-sm text-neutral-600">Change the wording of the contract, the 10-year warranty and the construction phase plan. Wording for <strong>every project</strong> applies to all quotes; wording for a <strong>type of project</strong> (for example a loft conversion) is added on top for quotes that include it. Quotes pick up the new wording the next time they are opened; a signed quote shows the wording as it stands.</p>
      </div>
      <WordingEditor key={`${type}-${doc}`} types={TYPES} docs={EDITABLE_DOCS.map(([k, l]) => [k, l])} type={type} doc={doc} defaults={sections}
        current={edits?.[type]?.[doc] ?? null} placeholders={DOC_PLACEHOLDERS} />
    </div>
  );
}
