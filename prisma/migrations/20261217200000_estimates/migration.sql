-- Budget estimates ("assumption quotes") built from a previous job as a case study. New table only; nothing existing
-- is changed. Safe to run twice.
CREATE SEQUENCE IF NOT EXISTS "TakeoffEstimate_ref_seq" START 1;
CREATE TABLE IF NOT EXISTS "TakeoffEstimate" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "reference" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "clientName" TEXT NOT NULL,
  "clientEmail" TEXT NOT NULL DEFAULT '',
  "siteAddress" TEXT NOT NULL DEFAULT '',
  "projectType" TEXT NOT NULL DEFAULT 'OTHER',
  "data" JSONB NOT NULL,
  "gross" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "caseQuoteId" UUID,
  "linkedQuoteId" UUID,
  "sentAt" TIMESTAMPTZ(6),
  "viewedAt" TIMESTAMPTZ(6),
  "requestedAt" TIMESTAMPTZ(6),
  "withdrawnAt" TIMESTAMPTZ(6),
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "TakeoffEstimate_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TakeoffEstimate_status_check" CHECK ("status" IN ('DRAFT', 'SENT', 'WITHDRAWN'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "TakeoffEstimate_reference_key" ON "TakeoffEstimate"("reference");
CREATE INDEX IF NOT EXISTS "TakeoffEstimate_clientEmail_idx" ON "TakeoffEstimate"("clientEmail");
CREATE INDEX IF NOT EXISTS "TakeoffEstimate_updatedAt_idx" ON "TakeoffEstimate"("updatedAt");
