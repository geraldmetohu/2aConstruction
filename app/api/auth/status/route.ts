import { NextResponse } from "next/server";
import { getAuthSession } from "@/app/lib/auth/session.server";
import { isCatalogueAdmin } from "@/app/lib/catalogue/validation";

export const dynamic = "force-dynamic";

/** Is this browser still signed in (and as the office)? Used by error screens to offer "Sign in again". Nothing personal is returned. */
export async function GET() {
  const user = await getAuthSession().getUser();
  return NextResponse.json({ signedIn: !!user, admin: isCatalogueAdmin(user, process.env.ADMIN_EMAILS) }, { headers: { "Cache-Control": "no-store" } });
}
