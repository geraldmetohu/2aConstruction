// The client documents by kind – plain data, safe to use in the browser (doc-share.ts has the database side).

/** Every document a client may see: [kind, name]. Same kinds as the document viewer. */
export const CLIENT_DOCS: [string, string][] = [
  ["quote", "Quotation"], ["contract", "Contract"], ["cancellation", "Cancellation form"], ["guarantee", "10-year warranty"],
  ["welcome", "Welcome letter – what to expect"], ["variation", "Variation order form"], ["privacy", "Privacy notice & complaints procedure"],
  ["cpp", "Construction phase plan"], ["rams", "Risk assessment summary, method statements & COSHH"], ["activityRams", "RAMS for each activity"],
  ["fire", "Fire & emergency plan"], ["buildingRegs", "Building Regulations checklist & inspection plan"],
  ["snagging", "Snagging list"], ["handover", "Handover: certificates, H&S file, practical completion"], ["report", "Job completion report"],
];
export const ALWAYS_SHARED = ["quote"];
/** Sent with a quote unless the office picks others when sending: the quotation, contract and cancellation form. */
export const BEFORE_SIGNING = ["quote", "contract", "cancellation"];
export const docLabel = (k: string) => CLIENT_DOCS.find(([x]) => x === k)?.[1] ?? k;
