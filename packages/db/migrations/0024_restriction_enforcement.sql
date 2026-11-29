-- 0024_restriction_enforcement
--
-- BL-285 (BP-08 review R08-3; decided in SME-33): a processing-paused
-- restriction (UK GDPR Art. 18) stops every outbound flow about the person by
-- default. The data is still stored; a hand-off made while restricted is kept
-- as 'held' and goes out only when the restriction is lifted or the DPO
-- releases that flow for that restriction by recording an Art. 18(2) ground.

CREATE TABLE "processing_restriction_release" (
  "id"             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"      uuid NOT NULL REFERENCES "tenant"("id"),
  "restriction_id" uuid NOT NULL REFERENCES "processing_restriction"("id"),
  -- An outbound flow code (a delivery-ledger flow, or another outbound
  -- mechanism listed in the restriction guard).
  "flow_code"      text NOT NULL,
  -- restriction-release-ground: the Art. 18(2) ground for processing anyway.
  "ground_code"    text NOT NULL,
  "released_by"    text NOT NULL,
  "released_at"    timestamptz NOT NULL DEFAULT now(),
  "withdrawn_by"   text,
  "withdrawn_at"   timestamptz,
  CONSTRAINT "processing_restriction_release_withdrawn" CHECK (("withdrawn_at" IS NULL) = ("withdrawn_by" IS NULL))
);

CREATE UNIQUE INDEX "processing_restriction_release_active_idx"
  ON "processing_restriction_release" ("restriction_id", "flow_code") WHERE "withdrawn_at" IS NULL;

ALTER TABLE "processing_restriction_release" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "processing_restriction_release" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "processing_restriction_release"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
-- A release is withdrawn, never deleted: the record of why data was processed stays.
REVOKE DELETE, TRUNCATE ON "processing_restriction_release" FROM srs_app;

CREATE INDEX "processing_restriction_active_person_idx"
  ON "processing_restriction" ("tenant_id", "person_id") WHERE "lifted_at" IS NULL;

-- A delivery item made, or still waiting, while the person's processing is
-- paused: kept, not sent, until the restriction is lifted or the flow released.
ALTER TABLE "delivery_item" ADD COLUMN "held_by_restriction_id" uuid REFERENCES "processing_restriction"("id");
CREATE INDEX "delivery_item_held_idx" ON "delivery_item" ("tenant_id", "held_by_restriction_id") WHERE "status_code" = 'held';

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", 'held', 'Held: the person''s processing is restricted', 50, NULL, NULL
FROM "value_set" vs WHERE vs."set_code" = 'delivery-item-status-code'
ON CONFLICT DO NOTHING;

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('restriction-release-ground', 'Restriction Release Ground', 'srs-internal', 'The UK GDPR Art. 18(2) ground on which restricted data is processed for one flow', false)
ON CONFLICT DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs,
(VALUES
  ('restriction-release-ground', 'consent',                   'The person consents (Art. 18(2))',                                          10),
  ('restriction-release-ground', 'legal-claims',              'Establishing, exercising or defending legal claims (Art. 18(2))',           20),
  ('restriction-release-ground', 'protect-another-person',    'Protecting the rights of another natural or legal person (Art. 18(2))',     30),
  ('restriction-release-ground', 'important-public-interest', 'Important public interest, for example a statutory duty (Art. 18(2))',      40)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('processing_restriction_release', 'ground_code', 'restriction-release-ground')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;
