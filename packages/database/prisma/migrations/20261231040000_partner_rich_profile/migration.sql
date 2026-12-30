-- Expand partners table with rich business, identity, contact, location, and notes fields.
-- All columns are nullable (additive, zero risk to existing rows).

ALTER TABLE "partners"
    ADD COLUMN "secondary_phone" TEXT,
    ADD COLUMN "company_name" TEXT,
    ADD COLUMN "owner_name" TEXT,
    ADD COLUMN "identity_number" TEXT,
    ADD COLUMN "tax_number" TEXT,
    ADD COLUMN "city" TEXT,
    ADD COLUMN "address" TEXT,
    ADD COLUMN "notes" TEXT;
