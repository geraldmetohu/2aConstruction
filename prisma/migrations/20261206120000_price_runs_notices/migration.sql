-- Supplier price updates run in the background, and the office gets an in-app notice when they reach 100%.
-- Additive only: two new tables. Nothing existing is changed or removed.
CREATE TABLE IF NOT EXISTS "TakeoffPriceRun" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "startedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "finishedAt" TIMESTAMPTZ(6),
  "status" TEXT NOT NULL DEFAULT 'RUNNING',
  "pass" INTEGER NOT NULL DEFAULT 0,
  "passLeft" INTEGER NOT NULL DEFAULT 0,
  "passStartedAt" TIMESTAMPTZ(6),
  "total" INTEGER NOT NULL DEFAULT 0,
  "done" INTEGER NOT NULL DEFAULT 0,
  "checked" INTEGER NOT NULL DEFAULT 0,
  "updated" INTEGER NOT NULL DEFAULT 0,
  "failed" INTEGER NOT NULL DEFAULT 0,
  "requestedBy" TEXT NOT NULL DEFAULT '',
  "leaseUntil" TIMESTAMPTZ(6),
  "lastStepAt" TIMESTAMPTZ(6),
  CONSTRAINT "TakeoffPriceRun_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "TakeoffPriceRun_status_startedAt_idx" ON "TakeoffPriceRun" ("status", "startedAt");

CREATE TABLE IF NOT EXISTS "AdminNotice" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "kind" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL DEFAULT '',
  "href" TEXT NOT NULL DEFAULT '',
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "readAt" TIMESTAMPTZ(6),
  CONSTRAINT "AdminNotice_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "AdminNotice_readAt_createdAt_idx" ON "AdminNotice" ("readAt", "createdAt");

-- Work plan: the office ticks each job (task) of a stage as it is done; with the materials bought this moves the
-- stage's percentage the client sees. Additive only: one new table.
CREATE TABLE IF NOT EXISTS "TakeoffJobTask" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "quoteId" UUID NOT NULL,
  "stage" TEXT NOT NULL,
  "task" TEXT NOT NULL,
  "done" BOOLEAN NOT NULL DEFAULT true,
  "doneBy" TEXT NOT NULL DEFAULT '',
  "doneAt" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "TakeoffJobTask_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "TakeoffJobTask_quoteId_stage_task_key" ON "TakeoffJobTask" ("quoteId", "stage", "task");
