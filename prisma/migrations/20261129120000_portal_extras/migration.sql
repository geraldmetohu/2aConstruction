-- Client portal extras. Additive only: two new tables, nothing existing is changed or removed.
--  * TakeoffProfessional: the client's architect, structural engineer, building control, party wall surveyor …
--    entered by the client (or the office) on the job; each one is also kept in our Contacts list.
--  * TakeoffDocumentShare: which of the quote's documents the client can see, and when each was sent.

CREATE TABLE IF NOT EXISTS "TakeoffProfessional" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "quoteId" UUID NOT NULL,
  "role" TEXT NOT NULL,
  "company" TEXT NOT NULL DEFAULT '',
  "name" TEXT NOT NULL DEFAULT '',
  "phone" TEXT NOT NULL DEFAULT '',
  "email" TEXT NOT NULL DEFAULT '',
  "reference" TEXT NOT NULL DEFAULT '',
  "notes" TEXT NOT NULL DEFAULT '',
  -- Our Contacts row for this person (text, so it matches however the Contact id column was created).
  "contactId" TEXT,
  "addedByKind" TEXT NOT NULL DEFAULT 'CLIENT',
  "removedAt" TIMESTAMPTZ(6),
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "TakeoffProfessional_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TakeoffProfessional_role_check" CHECK ("role" IN ('ARCHITECT', 'STRUCTURAL_ENGINEER', 'BUILDING_CONTROL', 'PARTY_WALL_SURVEYOR', 'PLANNING_CONSULTANT', 'KITCHEN_SUPPLIER', 'OTHER')),
  CONSTRAINT "TakeoffProfessional_addedBy_check" CHECK ("addedByKind" IN ('CLIENT', 'ADMIN')),
  CONSTRAINT "TakeoffProfessional_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "TakeoffQuote"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "TakeoffProfessional_quoteId_idx" ON "TakeoffProfessional"("quoteId");

CREATE TABLE IF NOT EXISTS "TakeoffDocumentShare" (
  "quoteId" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "shared" BOOLEAN NOT NULL DEFAULT true,
  "sharedAt" TIMESTAMPTZ(6),
  "sentAt" TIMESTAMPTZ(6),
  "updatedBy" TEXT NOT NULL DEFAULT '',
  "updatedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  CONSTRAINT "TakeoffDocumentShare_pkey" PRIMARY KEY ("quoteId", "kind"),
  CONSTRAINT "TakeoffDocumentShare_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "TakeoffQuote"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
