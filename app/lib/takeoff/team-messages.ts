// Messages between the office and the trades on a job. Stored as job events that the client never sees
// (visibleToClient = false): "TEAM_ALL" (office → everyone booked), "TEAM_TO:<workerId>" (office → one person) and
// "TEAM_FROM:<workerId>" (a trade → the office). Urgent messages from site start with "URGENT: ".
import type { Sql } from "./store";

export interface TeamMessage {
  id: string; at: string; from: "OFFICE" | "WORKER"; workerId: string | null; to: string | null; name: string; text: string; urgent: boolean;
}

const KIND_ALL = "TEAM_ALL";
const kindTo = (workerId: string) => `TEAM_TO:${workerId}`;
const kindFrom = (workerId: string) => `TEAM_FROM:${workerId}`;
const URGENT = "URGENT: ";

/** Office → one person (workerId) or everyone booked on the job (null). */
export async function postOfficeMessage(db: Sql, quoteId: string, to: string | null, text: string, actor: string) {
  await db.query(`INSERT INTO "TakeoffJobEvent" ("quoteId", "kind", "message", "actorKind", "actor", "visibleToClient") VALUES ($1::uuid, $2, $3, 'ADMIN', $4, false) RETURNING "id"`,
    [quoteId, to ? kindTo(to) : KIND_ALL, text.slice(0, 2000), actor]);
}

/** A trade → the office. */
export async function postWorkerMessage(db: Sql, quoteId: string, worker: { id: string; name: string }, text: string, urgent: boolean) {
  await db.query(`INSERT INTO "TakeoffJobEvent" ("quoteId", "kind", "message", "actorKind", "actor", "visibleToClient") VALUES ($1::uuid, $2, $3, 'WORKER', $4, false) RETURNING "id"`,
    [quoteId, kindFrom(worker.id), `${urgent ? URGENT : ""}${text}`.slice(0, 2000), `crew:${worker.name}`]);
}

/** The conversation on a job: everything (office view), or only what one person sent and was sent (their view). */
export async function listTeamMessages(db: Sql, quoteId: string, workerId?: string): Promise<TeamMessage[]> {
  const rows = await db.query<{ id: string; kind: string; message: string; actor: string; actorKind: string; createdAt: Date }>(
    `SELECT "id"::text AS "id", "kind", "message", "actor", "actorKind", "createdAt" FROM "TakeoffJobEvent"
     WHERE "quoteId" = $1::uuid AND ${workerId ? `"kind" IN ('${KIND_ALL}', $2, $3)` : `("kind" = '${KIND_ALL}' OR "kind" LIKE 'TEAM\\_TO:%' OR "kind" LIKE 'TEAM\\_FROM:%')`}
     ORDER BY "createdAt" ASC, "id" ASC LIMIT 300`, workerId ? [quoteId, kindTo(workerId), kindFrom(workerId)] : [quoteId]);
  return rows.map(r => {
    const fromWorker = r.kind.startsWith("TEAM_FROM:"), urgent = fromWorker && r.message.startsWith(URGENT);
    return {
      id: r.id, at: new Date(r.createdAt).toISOString(), from: fromWorker ? "WORKER" : "OFFICE",
      workerId: fromWorker ? r.kind.slice(10) : r.kind.startsWith("TEAM_TO:") ? r.kind.slice(8) : null,
      to: r.kind.startsWith("TEAM_TO:") ? r.kind.slice(8) : null,
      name: r.actor.replace(/^crew:/, ""), text: urgent ? r.message.slice(URGENT.length) : r.message, urgent,
    };
  });
}

/** Messages from site that the office hasn't answered yet (nothing from the office to that person, or to everyone, since). */
export function unanswered(msgs: TeamMessage[]): TeamMessage[] {
  return msgs.filter((m, i) => m.from === "WORKER" && !msgs.slice(i + 1).some(r => r.from === "OFFICE" && (r.to === null || r.to === m.workerId)));
}
