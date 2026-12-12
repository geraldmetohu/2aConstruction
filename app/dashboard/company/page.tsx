import type { Metadata } from "next";
import { prisma } from "@/app/lib/db";
import { requireCatalogueAdmin } from "@/app/lib/catalogue/access";
import { companyProfile } from "@/app/lib/takeoff/prices.server";
import { prismaDb, storageReady } from "@/app/lib/takeoff/store";
import { CompanyForm } from "./CompanyForm";
import { plainCompanyVersions } from "./actions";
import { encryptionReady, usingOwnKey } from "@/app/lib/takeoff/company-crypto";

export const metadata: Metadata = { title: "Company & documents" };
export const dynamic = "force-dynamic";

export default async function CompanyPage() {
  await requireCatalogueAdmin();
  const [{ company, version }, storage, plain] = await Promise.all([companyProfile(), storageReady(prismaDb(prisma)), plainCompanyVersions()]);
  // Document wording is edited on its own page and never saved with the company details.
  const { docEdits: _docEdits, ...plainCompany } = company;
  void _docEdits;
  return <CompanyForm company={plainCompany} version={version} storage={storage} security={{ ready: encryptionReady(), ownKey: usingOwnKey(), plainVersions: plain }} />;
}
