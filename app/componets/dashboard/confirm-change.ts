"use client";
// The browser side of change-guard.ts: asks the office to confirm a change to a sent (twice) or accepted (three times)
// quote. The last step is typing the quote reference. Returns null if they stop at any step.
import { stepsNeeded, type ChangeConfirmation } from "@/app/lib/takeoff/change-guard";

export function confirmChange(q: { status: string; reference: string; clientName?: string }, what: string): ChangeConfirmation | null {
  const need = stepsNeeded(q.status);
  if (!need) return { typed: q.reference, steps: 0 };
  const who = q.clientName ? ` (${q.clientName})` : "";
  if (q.status === "ACCEPTED") {
    if (!window.confirm(`1 of 3 – ${q.reference}${who} has been ACCEPTED and signed by the client.\n\nYou are about to ${what}. Continue?`)) return null;
    if (!window.confirm(`2 of 3 – Are you sure? Changing an accepted quote changes the agreement the client signed. The client's signed acceptance stays on record.`)) return null;
  } else if (!window.confirm(`1 of 2 – ${q.reference}${who} has been SENT to the client.\n\nYou are about to ${what}. Continue?`)) return null;
  const typed = window.prompt(`${need} of ${need} – Type ${q.reference} to confirm.`) ?? "";
  if (typed.trim().toUpperCase() !== q.reference.trim().toUpperCase()) { if (typed) window.alert("That doesn't match – nothing was changed."); return null; }
  return { typed, steps: need };
}
