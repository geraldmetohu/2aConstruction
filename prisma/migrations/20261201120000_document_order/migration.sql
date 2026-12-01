-- Plans and documents: the client can upload too, and the office can pin and put them in order.
-- Additive only: three new columns with defaults. Nothing existing is changed or removed.
ALTER TABLE "TakeoffJobDocument" ADD COLUMN IF NOT EXISTS "sortOrder" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "TakeoffJobDocument" ADD COLUMN IF NOT EXISTS "pinned" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TakeoffJobDocument" ADD COLUMN IF NOT EXISTS "uploadedByKind" TEXT NOT NULL DEFAULT 'ADMIN';
