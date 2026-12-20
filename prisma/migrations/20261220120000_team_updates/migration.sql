-- What each booked person was last told about a job, so the daily email can say when their dates change and send a
-- "today on site" note once a day. New columns only; nothing existing changes. Safe to run twice.
ALTER TABLE "TakeoffJobAssignment" ADD COLUMN IF NOT EXISTS "notifiedPlan" TEXT NOT NULL DEFAULT '';
ALTER TABLE "TakeoffJobAssignment" ADD COLUMN IF NOT EXISTS "notifiedDay" DATE;
