// The site induction a worker reads and signs on their phone before the first check-in at a site: this job's own
// risk assessment and method statements (from the quote's health & safety documents), the site zones, PPE, who is
// in charge and the access notes. Pure logic; the hash changes whenever the content does, so a changed RAMS is
// signed again.
import { createHash } from "node:crypto";
import type { QuoteDocs } from "./documents";
import type { CompanyProfile } from "./company";

export interface RamsSection { heading: string; items: string[] }
export interface SiteRams { title: string; sections: RamsSection[]; hash: string }

export function siteRams(docs: Pick<QuoteDocs, "risks" | "methods" | "zones" | "holdPoints">, o: { siteAddress: string; reference: string; company: Pick<CompanyProfile, "name" | "siteManager" | "siteManagerPhone" | "healthSafetyLead" | "firstAider" | "workingHours">; accessNotes?: string; manager?: { name: string; phone: string } }): SiteRams {
  const c = o.company, sections: RamsSection[] = [];
  const boss = o.manager?.name || c.siteManager;
  const bossPhone = o.manager?.phone || c.siteManagerPhone;
  sections.push({ heading: "Who is in charge", items: [
    `Site manager: ${boss || "ask the office"}${bossPhone ? ` – ${bossPhone}` : ""}`,
    `Health & safety lead: ${c.healthSafetyLead || boss || "ask the office"}`,
    `First aider: ${c.firstAider || "ask the site manager"}`,
    ...(c.workingHours ? [`Working hours: ${c.workingHours}`] : []),
    "Emergency: call 999, then the site manager. Know where the first-aid kit, fire extinguisher and nearest A&E are before you start.",
  ] });
  if (o.accessNotes?.trim()) sections.push({ heading: "Access & the client's home", items: o.accessNotes.trim().split(/\n+/).map(s => s.trim()).filter(Boolean) });
  const zones = docs.zones ?? [];
  if (zones.length) sections.push({ heading: "Site zones", items: zones.map(z => `${z.level === "RED" ? "RED – no entry" : z.level === "AMBER" ? "AMBER – authorised only" : "GREEN – safe"}: ${z.area}. ${z.controls.join("; ")}`) });
  const risks = [...(docs.risks ?? [])].sort((a, b) => b.before - a.before);
  if (risks.length) sections.push({ heading: "Main risks on this job and how we control them", items: risks.map(r => `${r.title}: ${r.controls.join("; ")}`) });
  const ppe = [...new Set((docs.methods ?? []).flatMap(m => m.ppe))];
  if (ppe.length) sections.push({ heading: "PPE you must wear", items: ppe });
  const methods = docs.methods ?? [];
  if (methods.length) sections.push({ heading: "Method statements (ask to read the full one for your work)", items: methods.map(m => `${m.title} – competence: ${m.competence}`) });
  if (docs.holdPoints?.length) sections.push({ heading: "Stop and check before carrying on", items: docs.holdPoints });
  sections.push({ heading: "Your declaration", items: [
    "I have read and understood this induction and the risk assessment and method statement for my work.",
    "I will wear the PPE listed, keep out of red and amber zones unless authorised, and stop and tell the site manager if anything is unsafe.",
    "I hold the cards / training for the work I do (CSCS or equivalent) and I am fit to work today.",
  ] });
  const title = `Site induction & RAMS – ${o.siteAddress || o.reference}`;
  const hash = createHash("sha256").update(JSON.stringify({ title, sections })).digest("hex").slice(0, 32);
  return { title, sections, hash };
}
