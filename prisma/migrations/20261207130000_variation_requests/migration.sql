-- Variations (priced changes the client approves in the portal) are stored as job requests of kind VARIATION.
-- The original check did not list VARIATION, so sending one was refused by the database.
-- Additive: no rows are changed or removed. The kind check is widened (every old value stays allowed).
ALTER TABLE "TakeoffJobAction" DROP CONSTRAINT IF EXISTS "TakeoffJobAction_kind_check";
ALTER TABLE "TakeoffJobAction" ADD CONSTRAINT "TakeoffJobAction_kind_check" CHECK ("kind" IN ('QUESTION', 'DECISION', 'ORDER', 'DOCUMENT', 'ACCESS', 'OTHER', 'VARIATION'));
