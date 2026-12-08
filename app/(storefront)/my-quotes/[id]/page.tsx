import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getAuthSession } from "@/app/lib/auth/session.server";
import { z } from "zod";
import { clientPortalView } from "./portal-view";
import { HomeScreenHint } from "../HomeScreenHint";

export const metadata: Metadata = { title: "Your quote", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function ClientQuotePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ tab?: string }> }) {
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);
  const user = await getAuthSession().getUser();
  if (!user?.email) redirect("/my-quotes");
  if (!z.string().uuid().safeParse(id).success) notFound();
  const view = await clientPortalView({ id, email: user.email, tab, givenName: user.given_name });
  if (!view) notFound();
  return <><HomeScreenHint />{view}</>;
}
