-- ADR-040 decision 1.6 (BL-597): the person's processing restrictions, as
-- core last told this module through srs.privacy.restriction-changed. Kept
-- current is storage, which a restriction allows; the module's automated
-- outcomes check it (restrictionEffect, @revelation-srs/domain). last_sequence
-- is the event's place in its person's order, so an older redelivery is ignored.

CREATE TABLE IF NOT EXISTS attendance."person_restriction" (
  "tenant_id"             uuid        NOT NULL,
  "restriction_id"        uuid        NOT NULL,
  "person_id"             uuid        NOT NULL,
  "restriction_type_code" text        NOT NULL,
  "state"                 text        NOT NULL CHECK ("state" IN ('applied', 'lifted')),
  "released_flow_codes"   text[]      NOT NULL DEFAULT '{}',
  "last_sequence"         bigint,
  "updated_at"            timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("tenant_id", "restriction_id")
);
CREATE INDEX IF NOT EXISTS "person_restriction_person_idx" ON attendance."person_restriction" ("tenant_id", "person_id") WHERE "state" = 'applied';

ALTER TABLE attendance."person_restriction" ENABLE ROW LEVEL SECURITY;
ALTER TABLE attendance."person_restriction" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON attendance."person_restriction";
CREATE POLICY tenant_isolation ON attendance."person_restriction"
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
