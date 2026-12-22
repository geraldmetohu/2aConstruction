import "server-only";
import { getAuthSession } from "@/app/lib/auth/session.server";
import { isCatalogueAdmin } from "./validation";

export class CatalogueError extends Error {}
export async function requireCatalogueAdmin() {
  const { getUser } = getAuthSession();
  const user = await getUser();
  if (!user) throw new CatalogueError("You do not have permission right now – your sign-in has ended. Please sign in again.");
  if (!isCatalogueAdmin(user, process.env.ADMIN_EMAILS)) throw new CatalogueError("You do not have permission – this is for the office (admins) only.");
  return user!.id;
}
export function catalogueEnabled() { return process.env.CATALOGUE_ADMIN_ENABLED === "true"; }
export function requireCatalogueEnabled() {
  if (!catalogueEnabled()) throw new CatalogueError("The item catalogue is not enabled yet.");
}
