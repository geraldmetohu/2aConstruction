// Trader & subcontractor accounts (migration 20261213200000_trader_accounts): which sign-in account belongs to which
// worker, their profile (sensitive parts encrypted), invites, the open join link and the office's approval.
// Pure store functions: the caller passes the encrypt / decrypt functions, so tests can run them.
import { createHash, randomBytes } from "node:crypto";
import { StoreError, type Sql } from "./store";
import { getSetting, setSetting } from "../settings/app-settings";
import { traderProfileSchema, type TraderProfile } from "./trader";

export interface Crypt { encrypt: (s: string) => string; decrypt: (s: string) => string }
export interface TraderRow {
  id: string; name: string; kind: string; trade: string; phone: string; email: string; active: boolean;
  accountId: string | null; company: string; trades: string; insuranceExpiry: string | null;
  profileCompletedAt: Date | null; invitedAt: Date | null; joinedVia: string;
}
const COLS = `"id"::text AS "id", "name", "kind", "trade", "phone", "email", "active", "accountId"::text AS "accountId", "company", "trades",
  to_char("insuranceExpiry", 'YYYY-MM-DD') AS "insuranceExpiry", "profileCompletedAt", "invitedAt", "joinedVia"`;

export async function traderReady(db: Sql): Promise<boolean> {
  try {
    const [r] = await db.query<{ ok: boolean }>(`SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'TakeoffWorker' AND column_name = 'profileEnc') AS ok`);
    return !!r?.ok;
  } catch { return false; }
}
const ready = async (db: Sql) => { if (!(await traderReady(db))) throw new StoreError("Trader accounts need the database update 20261213200000_trader_accounts."); };

/** The worker a signed-in account belongs to (active or waiting for approval). */
export async function traderByAccount(db: Sql, accountId: string): Promise<TraderRow | null> {
  if (!(await traderReady(db))) return null;
  const [w] = await db.query<TraderRow>(`SELECT ${COLS} FROM "TakeoffWorker" WHERE "accountId" = $1::uuid`, [accountId]);
  return w ?? null;
}
export async function traderById(db: Sql, id: string): Promise<TraderRow | null> {
  await ready(db);
  const [w] = await db.query<TraderRow>(`SELECT ${COLS} FROM "TakeoffWorker" WHERE "id" = $1::uuid`, [id]);
  return w ?? null;
}
export async function listTraders(db: Sql): Promise<TraderRow[]> {
  if (!(await traderReady(db))) return [];
  return db.query<TraderRow>(`SELECT ${COLS} FROM "TakeoffWorker" ORDER BY "name"`);
}

/** Link a worker to a sign-in account (one account per worker, one worker per account). */
export async function linkAccount(db: Sql, workerId: string, accountId: string) {
  await ready(db);
  const [other] = await db.query<{ id: string }>(`SELECT "id"::text AS "id" FROM "TakeoffWorker" WHERE "accountId" = $1::uuid AND "id" <> $2::uuid`, [accountId, workerId]);
  if (other) throw new StoreError("That email already belongs to another person on your team.");
  const [r] = await db.query<{ id: string }>(`UPDATE "TakeoffWorker" SET "accountId" = $2::uuid, "invitedAt" = now(), "updatedAt" = now() WHERE "id" = $1::uuid RETURNING "id"::text AS "id"`, [workerId, accountId]);
  if (!r) throw new StoreError("Worker not found.");
}

/** The profile, decrypted (null before they have filled it in). */
export async function getProfile(db: Sql, workerId: string, c: Crypt): Promise<TraderProfile | null> {
  await ready(db);
  const [r] = await db.query<{ profileEnc: string }>(`SELECT "profileEnc" FROM "TakeoffWorker" WHERE "id" = $1::uuid`, [workerId]);
  if (!r?.profileEnc) return null;
  try { const p = traderProfileSchema.safeParse(JSON.parse(c.decrypt(r.profileEnc))); return p.success ? p.data : null; } catch { return null; }
}

/** Save the profile: everything encrypted in one field; name, phone, trades, company and insurance expiry also in plain
 *  columns so the Team page can list and warn without decrypting. */
export async function saveProfile(db: Sql, workerId: string, raw: unknown, c: Crypt): Promise<TraderProfile> {
  await ready(db);
  const p = traderProfileSchema.parse(raw);
  const clean: TraderProfile = { ...p, utr: p.utr.replace(/\s/g, ""), sortCode: p.sortCode.replace(/[\s-]/g, ""), accountNumber: p.accountNumber.replace(/\s/g, "") };
  const enc = c.encrypt(JSON.stringify(clean));
  if (!enc || enc === JSON.stringify(clean)) throw new StoreError("Your details could not be saved securely – please tell the office (the data key is not set).");
  const [r] = await db.query<{ id: string }>(`UPDATE "TakeoffWorker" SET "name" = $2, "phone" = $3, "trades" = $4, "trade" = CASE WHEN "trade" = '' THEN $5 ELSE "trade" END,
      "company" = $6, "insuranceExpiry" = $7::date, "profileEnc" = $8, "profileCompletedAt" = coalesce("profileCompletedAt", now()), "updatedAt" = now()
    WHERE "id" = $1::uuid RETURNING "id"::text AS "id"`,
    [workerId, clean.name, clean.phone, clean.trades.join(", "), clean.trades[0] ?? "", clean.company, clean.insuranceExpiry || null, enc]);
  if (!r) throw new StoreError("Your account isn't linked to the team yet – ask the office.");
  return clean;
}

// ---------------------------------------------------------------- Open join link

const JOIN_KEY = "trade-join-code";
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
/** A new join code (the old link stops working). Only its hash is kept. */
export async function newJoinCode(db: Sql): Promise<string> {
  const code = randomBytes(18).toString("base64url");
  await setSetting(db, JOIN_KEY, hash(code));
  return code;
}
export async function stopJoinLink(db: Sql) { await setSetting(db, JOIN_KEY, ""); }
export async function joinLinkOn(db: Sql) { return !!(await getSetting(db, JOIN_KEY)); }
export async function checkJoinCode(db: Sql, code: string): Promise<boolean> {
  const h = await getSetting(db, JOIN_KEY);
  return !!h && !!code && code.length >= 16 && code.length <= 64 && hash(code) === h;
}

/** Someone signs up from the join link: a new subcontractor, not active until the office approves them. */
export async function createJoiner(db: Sql, p: { name: string; email: string; phone: string; trades: string[]; company: string }, accountId: string): Promise<string> {
  await ready(db);
  const [dup] = await db.query<{ id: string }>(`SELECT "id"::text AS "id" FROM "TakeoffWorker" WHERE lower("email") = lower($1) OR "accountId" = $2::uuid`, [p.email, accountId]);
  if (dup) { await linkAccount(db, dup.id, accountId); return dup.id; }
  const [r] = await db.query<{ id: string }>(`INSERT INTO "TakeoffWorker" ("name", "kind", "trade", "phone", "email", "payBasis", "notes", "active", "accountId", "company", "trades", "invitedAt", "joinedVia")
    VALUES ($1, 'SUBCONTRACTOR', $2, $3, $4, 'JOB', 'Joined from the join link', false, $5::uuid, $6, $7, now(), 'JOIN') RETURNING "id"::text AS "id"`,
    [p.name, p.trades[0] ?? "", p.phone, p.email, accountId, p.company, p.trades.join(", ")]);
  return r.id;
}
/** The office approves (or pauses) a trader. */
export async function setTraderActive(db: Sql, workerId: string, active: boolean) {
  await ready(db);
  const [r] = await db.query<{ id: string }>(`UPDATE "TakeoffWorker" SET "active" = $2::boolean, "updatedAt" = now() WHERE "id" = $1::uuid RETURNING "id"::text AS "id"`, [workerId, active]);
  if (!r) throw new StoreError("Worker not found.");
}

// ---------------------------------------------------------------- Expiry reminders

export async function remindersReady(db: Sql) {
  const [r] = await db.query<{ ok: boolean }>(`SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'TakeoffWorker' AND column_name = 'remindersSent') AS "ok"`);
  return !!r?.ok;
}
/** Active workers with something that can expire (insurance date, or encrypted details that may hold cards). */
export async function reminderCandidates(db: Sql) {
  return db.query<{ id: string; name: string; email: string; accountId: string | null; insuranceExpiry: string | null; remindersSent: string }>(
    `SELECT "id"::text AS "id", "name", coalesce("email", '') AS "email", "accountId"::text AS "accountId", to_char("insuranceExpiry", 'YYYY-MM-DD') AS "insuranceExpiry", "remindersSent"
     FROM "TakeoffWorker" WHERE "active" AND ("insuranceExpiry" IS NOT NULL OR "profileEnc" <> '') ORDER BY "name"`);
}
/** Remember reminders as sent (keeps the newest 60 tags). */
export async function markReminders(db: Sql, workerId: string, previous: string, tags: string[]) {
  const all = [...previous.split("\n").filter(Boolean), ...tags].slice(-60).join("\n");
  await db.query(`UPDATE "TakeoffWorker" SET "remindersSent" = $2 WHERE "id" = $1::uuid RETURNING "id"`, [workerId, all]);
}
