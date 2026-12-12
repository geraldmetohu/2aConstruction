-- Signatures: which document was signed (the quotation and the contract are signed separately) and how
-- (drawn on the pad, typed name, or an uploaded image). Additive only: earlier rows keep the defaults.
ALTER TABLE "TakeoffAcceptanceSignature" ADD COLUMN IF NOT EXISTS "document" TEXT NOT NULL DEFAULT 'QUOTE_AND_CONTRACT';
ALTER TABLE "TakeoffAcceptanceSignature" ADD COLUMN IF NOT EXISTS "method" TEXT NOT NULL DEFAULT 'DRAWN';
DO $$ BEGIN
  ALTER TABLE "TakeoffAcceptanceSignature" ADD CONSTRAINT "TakeoffAcceptanceSignature_document_check" CHECK ("document" IN ('QUOTE_AND_CONTRACT', 'QUOTE', 'CONTRACT'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE "TakeoffAcceptanceSignature" ADD CONSTRAINT "TakeoffAcceptanceSignature_method_check" CHECK ("method" IN ('DRAWN', 'TYPED', 'UPLOADED'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
