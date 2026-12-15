// Who runs the office side. Permanent admins are the emails in ADMIN_EMAILS (hosting settings) and can't be changed
// here. More admins can be added from the Accounts page by a permanent admin, and removed again – a removal is kept
// on the list with who removed it and when (nothing is deleted). Pure: storage is passed in.
import type { Sql } from "@/app/lib/takeoff/store";

export const ADMIN_LIST_KEY = "admin-extra";
export interface AdminEntry { email: string; name: string; addedBy: string; addedAt: string; removedAt?: string; removedBy?: string }

export const normAdminEmail = (e: string) => e.trim().toLowerCase();
export const permanentAdmins = (env = process.env.ADMIN_EMAILS) => (env ?? "").split(/[,;\s]+/).map(normAdminEmail).filter(Boolean);
const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e) && e.length <= 254;

export function parseAdminList(raw: string | null): AdminEntry[] {
  try { const v = JSON.parse(raw ?? "[]"); return Array.isArray(v) ? v.filter(x => x && typeof x.email === "string") : []; } catch { return []; }
}
export const activeExtras = (list: AdminEntry[]) => list.filter(x => !x.removedAt).map(x => x.email);

async function read(db: Sql): Promise<AdminEntry[]> {
  const ok = await db.query<{ ok: boolean }>(`SELECT to_regclass('"AppSetting"') IS NOT NULL AS "ok"`).then(r => !!r[0]?.ok).catch(() => false);
  if (!ok) return [];
  const [r] = await db.query<{ value: string }>(`SELECT "value" FROM "AppSetting" WHERE "key" = $1`, [ADMIN_LIST_KEY]);
  return parseAdminList(r?.value ?? null);
}
async function write(db: Sql, list: AdminEntry[]) {
  await db.query(`INSERT INTO "AppSetting" ("key", "value") VALUES ($1, $2) ON CONFLICT ("key") DO UPDATE SET "value" = EXCLUDED."value", "updatedAt" = now() RETURNING "key"`, [ADMIN_LIST_KEY, JSON.stringify(list)]);
}

export const listAdminEntries = read;

/** Add an admin (or bring back one who was removed). Only a permanent admin may do it. */
export async function addAdmin(db: Sql, email: string, name: string, actor: string, env = process.env.ADMIN_EMAILS) {
  const e = normAdminEmail(email), by = normAdminEmail(actor);
  if (!permanentAdmins(env).includes(by)) throw new Error("Only the permanent admins can add or remove admins.");
  if (!validEmail(e)) throw new Error("Enter a valid email address.");
  if (permanentAdmins(env).includes(e)) throw new Error("That person is already a permanent admin.");
  const list = await read(db), now = new Date().toISOString();
  const cur = list.find(x => x.email === e && !x.removedAt);
  if (cur) throw new Error("That person is already an admin.");
  list.push({ email: e, name: name.trim().slice(0, 120), addedBy: by, addedAt: now });
  await write(db, list.slice(-200));
  return list;
}

/** Remove an added admin: flagged as removed (kept on the list), never a permanent one. */
export async function removeAdmin(db: Sql, email: string, actor: string, env = process.env.ADMIN_EMAILS) {
  const e = normAdminEmail(email), by = normAdminEmail(actor);
  if (!permanentAdmins(env).includes(by)) throw new Error("Only the permanent admins can add or remove admins.");
  if (permanentAdmins(env).includes(e)) throw new Error("Permanent admins can't be removed here.");
  const list = await read(db), cur = list.find(x => x.email === e && !x.removedAt);
  if (!cur) throw new Error("That person isn't an added admin.");
  cur.removedAt = new Date().toISOString(); cur.removedBy = by;
  await write(db, list);
  return list;
}
