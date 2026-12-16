-- BL-736 (ADR-044 Decision 6): under Data Futures the provider allocates each
-- student's SID: year of entry, UKPRN, a 6-digit reference and a check digit.
-- The reference comes from a sequence per institution and year of entry.
CREATE TABLE "hesa_sid_sequence" (
  "tenant_id"      uuid        NOT NULL REFERENCES "tenant"("id"),
  "entry_year"     char(2)     NOT NULL,
  "last_reference" integer     NOT NULL,
  "updated_at"     timestamptz NOT NULL DEFAULT now(),
  "updated_by"     text        NOT NULL,
  PRIMARY KEY ("tenant_id", "entry_year"),
  CONSTRAINT "hesa_sid_sequence_year_ck" CHECK ("entry_year" ~ '^[0-9]{2}$'),
  CONSTRAINT "hesa_sid_sequence_reference_ck" CHECK ("last_reference" BETWEEN 0 AND 999999)
);

ALTER TABLE "hesa_sid_sequence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "hesa_sid_sequence" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "hesa_sid_sequence"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
-- A sequence only moves forward; it is never deleted.
REVOKE DELETE, TRUNCATE ON "hesa_sid_sequence" FROM srs_app;

-- One person per SID within an institution, whether allocated here or loaded
-- from a previous system.
CREATE UNIQUE INDEX "person_tenant_hesa_id_uq" ON "person" ("tenant_id", "hesa_id") WHERE "hesa_id" IS NOT NULL;
