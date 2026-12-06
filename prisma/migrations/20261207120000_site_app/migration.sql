-- Site app: the team signs the site induction (RAMS) before checking in, asks the office for materials from site,
-- and the office sends purchase orders to suppliers. Additive only: three new tables. Nothing existing is changed or removed.
CREATE TABLE IF NOT EXISTS "TakeoffSiteInduction" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "quoteId" UUID NOT NULL,
  "workerId" UUID NOT NULL,
  "ramsHash" TEXT NOT NULL,
  "signedName" TEXT NOT NULL,
  "signedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "TakeoffSiteInduction_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "TakeoffSiteInduction_quoteId_workerId_ramsHash_key" ON "TakeoffSiteInduction" ("quoteId", "workerId", "ramsHash");

CREATE TABLE IF NOT EXISTS "TakeoffMaterialRequest" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "quoteId" UUID NOT NULL,
  "workerId" UUID,
  "item" TEXT NOT NULL,
  "quantity" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "unit" TEXT NOT NULL DEFAULT '',
  "neededBy" DATE,
  "note" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "poId" UUID,
  "requestedBy" TEXT NOT NULL DEFAULT '',
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "TakeoffMaterialRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TakeoffMaterialRequest_status_check" CHECK ("status" IN ('OPEN', 'ORDERED', 'DELIVERED', 'CANCELLED'))
);
CREATE INDEX IF NOT EXISTS "TakeoffMaterialRequest_quoteId_status_idx" ON "TakeoffMaterialRequest" ("quoteId", "status");

CREATE TABLE IF NOT EXISTS "TakeoffPurchaseOrder" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "number" TEXT NOT NULL,
  "quoteId" UUID NOT NULL,
  "supplier" TEXT NOT NULL,
  "supplierEmail" TEXT NOT NULL DEFAULT '',
  "deliverTo" TEXT NOT NULL DEFAULT '',
  "neededBy" DATE,
  "lines" JSONB NOT NULL DEFAULT '[]',
  "note" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "total" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "sentAt" TIMESTAMPTZ(6),
  "deliveredAt" TIMESTAMPTZ(6),
  "createdBy" TEXT NOT NULL DEFAULT '',
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "TakeoffPurchaseOrder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TakeoffPurchaseOrder_status_check" CHECK ("status" IN ('DRAFT', 'SENT', 'DELIVERED', 'CANCELLED'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "TakeoffPurchaseOrder_number_key" ON "TakeoffPurchaseOrder" ("number");
CREATE INDEX IF NOT EXISTS "TakeoffPurchaseOrder_quoteId_idx" ON "TakeoffPurchaseOrder" ("quoteId");
