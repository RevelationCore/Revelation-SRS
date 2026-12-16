-- SME-45, SME-56, SME-57 (BL-555): the Beta scope guard on provisioning a
-- production tenant. Every tenant created through POST /tenants (demo tenants
-- come from the demo-data CLI) declares its nation, OfS registration category,
-- provider type and the A-93 facts. The declaration is kept as made and is
-- never changed (BL-642 migrates production tenants from it). Another nation,
-- or provision under a second UK regulator, is refused outright; the other
-- exclusions within England need a recorded product-owner decision.
CREATE TABLE "tenant_jurisdiction_declaration" (
  "id"                                    uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"                             uuid        NOT NULL REFERENCES "tenant"("id"),
  "nation_code"                           text        NOT NULL,
  "ofs_registration_category_code"        text        NOT NULL,
  "provider_type_code"                    text        NOT NULL,
  "franchised_or_subcontracted_provision" boolean     NOT NULL,
  "apprenticeship_provision"              boolean     NOT NULL,
  "second_regulator_provision"            boolean     NOT NULL,
  -- A-93: [{ "name": text, "nationCode": uk-nation-code }]
  "teaching_locations_outside_nation"     jsonb       NOT NULL DEFAULT '[]'::jsonb,
  "partners_outside_nation"               jsonb       NOT NULL DEFAULT '[]'::jsonb,
  "product_owner_decision_ref"            text,
  "declared_by"                           text        NOT NULL,
  "declared_at"                           timestamptz NOT NULL DEFAULT now(),
  -- No override for nation (SME-57) or for a second regulator (SME-56).
  CONSTRAINT "tenant_jurisdiction_declaration_beta_nation_ck"
    CHECK ("nation_code" = 'england' AND NOT "second_regulator_provision"),
  -- The exclusions within England need a product-owner decision (SME-45).
  CONSTRAINT "tenant_jurisdiction_declaration_beta_scope_ck" CHECK (
    "product_owner_decision_ref" IS NOT NULL OR (
      "ofs_registration_category_code" IN ('approved', 'approved-fee-cap')
      AND "provider_type_code" <> 'further-education-college'
      AND NOT "franchised_or_subcontracted_provision"
      AND NOT "apprenticeship_provision")),
  CONSTRAINT "tenant_jurisdiction_declaration_lists_ck" CHECK (
    jsonb_typeof("teaching_locations_outside_nation") = 'array' AND jsonb_typeof("partners_outside_nation") = 'array')
);
CREATE INDEX "tenant_jurisdiction_declaration_tenant_idx" ON "tenant_jurisdiction_declaration" ("tenant_id", "declared_at");

ALTER TABLE "tenant_jurisdiction_declaration" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_jurisdiction_declaration" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "tenant_jurisdiction_declaration"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
-- Append-only: a later declaration is a new row.
REVOKE UPDATE, DELETE, TRUNCATE ON "tenant_jurisdiction_declaration" FROM srs_app;

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('uk-nation-code', 'UK Nation', 'srs-internal', 'The UK nation of a provider''s registration, a teaching location or a partner', false),
  ('ofs-registration-category-code', 'OfS Registration Category', 'srs-internal', 'A provider''s category on the Office for Students register', false),
  ('provider-type-code', 'Provider Type', 'srs-internal', 'The kind of higher education provider a tenant is', false)
ON CONFLICT DO NOTHING;
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs."id", v.code, v.display_label, v.sort_order
FROM "value_set" vs,
(VALUES
  ('uk-nation-code', 'england', 'England', 10),
  ('uk-nation-code', 'scotland', 'Scotland', 20),
  ('uk-nation-code', 'wales', 'Wales', 30),
  ('uk-nation-code', 'northern-ireland', 'Northern Ireland', 40),
  ('ofs-registration-category-code', 'approved-fee-cap', 'Approved (fee cap)', 10),
  ('ofs-registration-category-code', 'approved', 'Approved', 20),
  ('ofs-registration-category-code', 'not-registered', 'Not registered with the OfS', 30),
  ('provider-type-code', 'university', 'University or other higher education institution', 10),
  ('provider-type-code', 'alternative-provider', 'Alternative (independent) provider', 20),
  ('provider-type-code', 'further-education-college', 'Further education college with higher education', 30)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;
INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code", "description") VALUES
  ('tenant_jurisdiction_declaration', 'nation_code', 'uk-nation-code', NULL),
  ('tenant_jurisdiction_declaration', 'ofs_registration_category_code', 'ofs-registration-category-code', NULL),
  ('tenant_jurisdiction_declaration', 'provider_type_code', 'provider-type-code', NULL)
ON CONFLICT DO NOTHING;
