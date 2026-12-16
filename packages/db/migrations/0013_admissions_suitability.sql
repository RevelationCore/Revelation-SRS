-- SME-75 (BL-200): conviction, safeguarding and fitness-to-practise answers
-- in admissions are restricted to admissions suitability officers.

-- The role that reads and records suitability assessments. Nobody holds it until assigned.
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", 'admissions-suitability-officer', 'Admissions suitability officer (convictions, safeguarding, fitness to practise)', 370, NULL, NULL
FROM "value_set" vs WHERE vs."set_code" = 'srs-role-code'
ON CONFLICT DO NOTHING;

-- One type covers all three checks, so the code itself reveals nothing to a reader of a redacted row.
UPDATE "value_set_member" m
SET "display_label" = 'Safeguarding and suitability',
    "description"   = 'Criminal-conviction, safeguarding and fitness-to-practise checks. Restricted (SME-75)'
FROM "value_set" vs
WHERE m."value_set_id" = vs."id" AND vs."set_code" = 'application-assessment-type-code'
  AND m."code" = 'safeguarding' AND m."tenant_id" IS NULL;

-- A Clearing call's stored payload keeps only that the fast-path checks were
-- confirmed, never the declaration flags (convictionDeclared and the rest are
-- criminal offence data under the ICO's reading). The text is built exactly
-- as the service's JSON.stringify writes it, so payload_hash stays the
-- sha256 of that text. The table is append-only; this one rewrite, of a
-- payload the SRS composed itself (not a received external message), lifts
-- the trigger inside this migration's transaction only.
ALTER TABLE "application_received_payload" DISABLE TRIGGER application_received_payload_append_only;

WITH rewritten AS (
  SELECT p."id",
         '{"callReference":' || to_json(p."payload"->>'callReference')::text
           || ',"fastPathChecksConfirmed":true'
           || COALESCE(',"ucasPersonalId":' || to_json(p."payload"->>'ucasPersonalId')::text, '')
           || '}' AS body
  FROM "application_received_payload" p
  WHERE p."channel_code" = 'clearing' AND p."payload" ? 'declarations'
)
UPDATE "application_received_payload" p
SET "payload" = r.body::jsonb,
    "payload_hash" = encode(sha256(convert_to(r.body, 'UTF8')), 'hex')
FROM rewritten r
WHERE p."id" = r."id";

ALTER TABLE "application_received_payload" ENABLE TRIGGER application_received_payload_append_only;
