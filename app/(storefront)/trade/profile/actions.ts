"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/app/lib/takeoff/jobs.server";
import { saveProfile } from "@/app/lib/takeoff/trader-store";
import { traderCrypt, traderCryptReady, traderForSession } from "@/app/lib/takeoff/trader.server";
import { StoreError } from "@/app/lib/takeoff/store";

/** A trader saves their own details. Everything is stored encrypted; nothing is saved if encryption isn't set up. */
export async function saveTraderProfileAction(raw: unknown): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const s = await traderForSession();
    if (!s) throw new StoreError("Please sign in again.");
    if (!traderCryptReady()) throw new StoreError("Your details can't be stored securely right now – please tell the office (the data key is missing).");
    await saveProfile(db(), s.trader.id, raw, traderCrypt);
    revalidatePath("/trade"); revalidatePath("/trade/profile"); revalidatePath("/dashboard/team");
    return { ok: true };
  } catch (e) {
    if (e instanceof z.ZodError) return { ok: false, message: e.issues.map(i => i.message).join(" ") };
    if (e instanceof StoreError) return { ok: false, message: e.message };
    console.error("[trader profile]", e);
    return { ok: false, message: "Could not save – please try again." };
  }
}
