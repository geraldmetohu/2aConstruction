// Types of uploaded project documents (plain data: safe in the browser).

export const DOC_CATEGORIES = [
  ["PLANS", "Architectural plans & drawings"],
  ["STRUCTURAL", "Structural calculations"],
  ["PLANNING", "Planning / permitted development"],
  ["BUILDING_CONTROL", "Building Control"],
  ["PARTY_WALL", "Party wall"],
  ["SURVEY", "Surveys & reports"],
  ["CONTRACT", "Signed contracts & variations"],
  ["HEALTH_SAFETY", "Health & safety"],
  ["CERTIFICATE", "Certificates (electrical, gas, FENSA…)"],
  ["WARRANTY", "Warranties & manuals"],
  ["INVOICE", "Invoices & receipts"],
  ["OTHER", "Other"],
] as const;
export type DocCategory = (typeof DOC_CATEGORIES)[number][0];
export const docCategoryLabel = (c: string) => DOC_CATEGORIES.find(([k]) => k === c)?.[1] ?? "Other";

/** What a client may choose when they upload (the office files the rest). */
export const CLIENT_DOC_CATEGORIES = DOC_CATEGORIES.filter(([k]) => ["PLANS", "STRUCTURAL", "PLANNING", "BUILDING_CONTROL", "PARTY_WALL", "SURVEY", "WARRANTY", "OTHER"].includes(k));
