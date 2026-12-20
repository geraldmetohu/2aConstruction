// Sent and accepted quotes are protected: nothing about them changes without the office confirming it – twice for a
// sent quote, three times for an accepted one (the last step is always typing the quote reference). The browser asks;
// the server checks the confirmation again, so a change can never slip through by accident.

export interface ChangeConfirmation { typed: string; steps: number }

/** How many confirmations a change needs: 0 for a draft, 2 once sent, 3 once accepted. */
export function stepsNeeded(status: string): number {
  return status === "ACCEPTED" ? 3 : status === "SENT" || status === "DECLINED" ? 2 : 0;
}

/** Throws with a plain message unless the change to this quote has been confirmed enough times. */
export function checkConfirmed(q: { status: string; reference: string }, c: ChangeConfirmation | null | undefined, what = "change") {
  const need = stepsNeeded(q.status);
  if (!need) return;
  const ok = !!c && c.steps >= need && c.typed.trim().toUpperCase() === q.reference.trim().toUpperCase();
  if (!ok) throw new Error(q.status === "ACCEPTED"
    ? `${q.reference} has been accepted by the client. To ${what} it, confirm three times and type ${q.reference}.`
    : `${q.reference} has been sent to the client. To ${what} it, confirm twice and type ${q.reference}.`);
}
