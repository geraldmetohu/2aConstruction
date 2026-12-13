-- Trader & subcontractor accounts: a worker can sign in to their own area (linked sign-in account), and keeps a
-- profile. Additive only: new columns with defaults, nothing removed or changed. Safe to run twice.
ALTER TABLE "TakeoffWorker" ADD COLUMN IF NOT EXISTS "accountId" UUID;
CREATE UNIQUE INDEX IF NOT EXISTS "TakeoffWorker_accountId_key" ON "TakeoffWorker"("accountId");
-- Company name and the trades they do (comma list), shown to the office.
ALTER TABLE "TakeoffWorker" ADD COLUMN IF NOT EXISTS "company" TEXT NOT NULL DEFAULT '';
ALTER TABLE "TakeoffWorker" ADD COLUMN IF NOT EXISTS "trades" TEXT NOT NULL DEFAULT '';
-- Everything sensitive (address, tax references, insurance policy, cards, bank details, emergency contact,
-- uploaded certificates) in one encrypted text (AES-256-GCM, same key as the company details).
ALTER TABLE "TakeoffWorker" ADD COLUMN IF NOT EXISTS "profileEnc" TEXT NOT NULL DEFAULT '';
-- Not secret, kept apart so the office can be warned before insurance runs out.
ALTER TABLE "TakeoffWorker" ADD COLUMN IF NOT EXISTS "insuranceExpiry" DATE;
ALTER TABLE "TakeoffWorker" ADD COLUMN IF NOT EXISTS "profileCompletedAt" TIMESTAMPTZ(6);
ALTER TABLE "TakeoffWorker" ADD COLUMN IF NOT EXISTS "invitedAt" TIMESTAMPTZ(6);
-- 'OFFICE' (added by us) or 'JOIN' (signed up from the join link and waiting for the office to approve).
ALTER TABLE "TakeoffWorker" ADD COLUMN IF NOT EXISTS "joinedVia" TEXT NOT NULL DEFAULT 'OFFICE';
