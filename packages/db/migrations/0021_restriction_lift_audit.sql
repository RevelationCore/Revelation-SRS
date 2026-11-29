-- 0021_restriction_lift_audit
--
-- BP-08 delegate review N-2 (BL-480): a processing restriction could be lifted
-- silently, by anyone with identity:manage, with no record of who or why. A
-- lift now records who lifted it, a coded reason, and when the person was told
-- (Art. 18(3): the data subject is informed before a restriction is lifted).
-- The check is NOT VALID: restrictions lifted before this change keep their
-- rows as they were; every lift from now on must carry all three.

ALTER TABLE "processing_restriction"
  ADD COLUMN "lifted_by" text,
  ADD COLUMN "lift_reason_code" text,
  ADD COLUMN "subject_informed_at" timestamp with time zone;

ALTER TABLE "processing_restriction"
  ADD CONSTRAINT "processing_restriction_lift_recorded"
  CHECK ("lifted_at" IS NULL OR ("lifted_by" IS NOT NULL AND "lift_reason_code" IS NOT NULL AND "subject_informed_at" IS NOT NULL AND "subject_informed_at" <= "lifted_at"))
  NOT VALID;

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('restriction-lift-reason-code', 'Restriction Lift Reason', 'srs-internal', 'Why a processing restriction was lifted (UK GDPR Art. 18)', false)
ON CONFLICT DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs,
(VALUES
  ('restriction-lift-reason-code', 'accuracy-verified',      'The contested accuracy has been verified (Art. 18(1)(a))',                     10),
  ('restriction-lift-reason-code', 'objection-decided',      'The objection is decided: the institution''s grounds override (Art. 18(1)(d))', 20),
  ('restriction-lift-reason-code', 'legal-claims-concluded', 'The person no longer needs the data kept for legal claims (Art. 18(1)(c))',    30),
  ('restriction-lift-reason-code', 'person-withdrew',        'The person withdrew the request for restriction',                             40),
  ('restriction-lift-reason-code', 'applied-in-error',       'The restriction was applied in error',                                        50)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('processing_restriction', 'lift_reason_code', 'restriction-lift-reason-code')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;
