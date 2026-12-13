-- Expiry reminders for traders' insurance and cards: which reminders have already gone out (one tag per line,
-- "<item>:<expiry date>:<30|7|EXPIRED>"), so each is sent once. Additive only; safe to run twice.
ALTER TABLE "TakeoffWorker" ADD COLUMN IF NOT EXISTS "remindersSent" TEXT NOT NULL DEFAULT '';
