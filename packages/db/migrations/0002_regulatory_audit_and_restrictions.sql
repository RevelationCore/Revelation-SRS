-- Regulatory returns and checks, audit hardening, restriction enforcement, event outbox, case deadlines, automated outcome gate.
-- Migrations 0016–0031 squashed on 2026-12-06 (BL-631).
-- Each original is headed with an "-- Originally NNNN_name.sql" line.

-- Originally 0016_hesa_mode_crosswalk.sql

-- 0016_hesa_mode_crosswalk
--
-- Four-nation pre-review F-05 (BL-307): HESA mode codes were hard-coded, and
-- wrong against the platform's own hesa-mode-of-study set (part-time sent as
-- 02, not 31; distance and sandwich sent as 03 and 04, which are not codes).
-- Each SRS mode of study now names its HESA code in source_metadata, and the
-- HESA service reads the crosswalk from here. The whole field model is still
-- the legacy Student Record, not Data Futures (BL-293).

UPDATE "value_set_member" m
SET "source_metadata" = COALESCE(m."source_metadata", '{}'::jsonb) || jsonb_build_object('hesaModeOfStudy', v.hesa)
FROM "value_set" vs, (VALUES
  ('full-time', '01'),
  ('part-time', '31'),
  ('sandwich',  '02'),
  ('distance',  '63')
) AS v(code, hesa)
WHERE vs."id" = m."value_set_id" AND vs."set_code" = 'mode-of-study-code' AND m."code" = v.code AND m."tenant_id" IS NULL;

-- Originally 0017_right_to_study_exempt_nationalities.sql

-- 0017_right_to_study_exempt_nationalities
--
-- Institution-confirmations pre-review F-5 (BL-182): with scope 'sponsored'
-- the right-to-study check skipped every unsponsored entrant, including the
-- non-UK, non-Irish entrants UKVI expects a sponsor to check (Doc 2, 2.17).
-- British and Irish citizens need no check; the exemption is data on their
-- nationality members, not a list in code.

UPDATE "value_set_member" m
SET "source_metadata" = COALESCE(m."source_metadata", '{}'::jsonb) || '{"rightToStudyExempt": true}'::jsonb
FROM "value_set" vs
WHERE vs."id" = m."value_set_id" AND vs."set_code" = 'hesa-nationality-code' AND m."code" IN ('GBR', 'IRL') AND m."tenant_id" IS NULL;

-- Originally 0018_cas_mandatory_checks.sql

-- 0018_cas_mandatory_checks
--
-- BP-01 pre-review F8 (BL-198): a CAS could be prepared once the latest
-- check of each *recorded* type had passed, with no required set, and on a
-- conditional offer. UKVI expects a CAS only after an unconditional offer is
-- accepted, and the requirements to be confirmed first (Doc 2, 3.22 and 5.10).
-- The required check types are now data (source_metadata.casMandatory), and a
-- check can be recorded as exempt only with a reason.

ALTER TABLE "cas_eligibility_check" ADD COLUMN IF NOT EXISTS "exemption_reason" text;
ALTER TABLE "cas_eligibility_check" ADD CONSTRAINT "cas_eligibility_check_exemption_ck" CHECK (
  ("result_code" = 'exempt') = ("exemption_reason" IS NOT NULL)
  AND ("exemption_reason" IS NULL OR char_length("exemption_reason") BETWEEN 1 AND 500)
);

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs,
(VALUES
  ('cas-eligibility-check-type-code', 'identity',         'Identity and nationality',                 5),
  ('cas-eligibility-check-type-code', 'english-language', 'English language',                         25),
  ('cas-eligibility-check-type-code', 'atas',             'ATAS certificate (where the course needs one)', 50),
  ('cas-eligibility-result-code',     'exempt',           'Exempt (with a recorded reason)',          40)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

UPDATE "value_set_member" m
SET "source_metadata" = COALESCE(m."source_metadata", '{}'::jsonb) || '{"casMandatory": true}'::jsonb
FROM "value_set" vs
WHERE vs."id" = m."value_set_id" AND vs."set_code" = 'cas-eligibility-check-type-code' AND m."tenant_id" IS NULL
  AND m."code" IN ('identity', 'immigration-history', 'academic-progress', 'english-language', 'financial-requirement', 'genuine-student');

-- Originally 0019_progression_defer.sql

-- 0019_progression_defer
--
-- BP-06 pre-review G1 (BL-277): a progression decision on missing or
-- deferred results is deferred, not a resit; and no result at all is never a
-- repeat year (E1.1).

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", 'defer', 'Deferred until results are complete', 25, NULL, NULL
FROM "value_set" vs WHERE vs."set_code" = 'decision-code'
ON CONFLICT DO NOTHING;

-- Originally 0020_slc_change_of_circumstances.sql

-- 0020_slc_change_of_circumstances
--
-- BP-02 pre-review F3 (BL-214): the seeded configured rule told SLC only of
-- withdrawal and interruption. It now also covers suspension and a return
-- from either. A tenant that changed the rule's condition keeps its own.

UPDATE "workflow_trigger_rule"
SET "condition_expression" = 'slcReference.present-and-status.change-of-circumstances'
WHERE "trigger_key" = 'enrolment-status-slc-confirmation'
  AND "condition_expression" = 'slcReference.present-and-status.withdrawn-or-intermitting';

-- Originally 0021_restriction_lift_audit.sql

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

-- Originally 0022_audit_no_free_text.sql

-- 0022_audit_no_free_text
--
-- BL-489 (evidence-boundary review E-C3, EB-N2): free text a person typed is
-- never copied into audit_record. The application role cannot update or
-- delete audit rows, so a narrative written there outlives the source
-- record's retention and every disposal. An audit row now carries a reason
-- code and, where the reason lives on another row, a reference to that row;
-- the text stays on the source row, where retention and disposal reach it.

ALTER TABLE "audit_record"
  ADD COLUMN "source_entity_type" text,
  ADD COLUMN "source_entity_id" uuid;

ALTER TABLE "audit_record"
  ADD CONSTRAINT "audit_record_source_reference_pair"
  CHECK (("source_entity_type" IS NULL) = ("source_entity_id" IS NULL));

-- A mark correction's reason was kept only in the audit row and on the
-- mark-updated event. It is now a code, with an optional short note, on the
-- mark version the correction made.
ALTER TABLE "mark"
  ADD COLUMN "change_reason_code" text,
  ADD COLUMN "change_note" text;

ALTER TABLE "mark"
  ADD CONSTRAINT "mark_change_note_length"
  CHECK ("change_note" IS NULL OR char_length("change_note") <= 500);

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('mark-change-reason', 'Mark Change Reason', 'srs-internal', 'Why a recorded mark was corrected', true)
ON CONFLICT DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs,
(VALUES
  ('mark-change-reason', 'entry-error',        'The mark was entered or transcribed wrongly',            10),
  ('mark-change-reason', 'marking-error',      'A marking or totalling error was found',                 20),
  ('mark-change-reason', 'moderation',         'Changed after internal moderation or second marking',    30),
  ('mark-change-reason', 'external-examiner',  'Changed on the external examiner''s recommendation',     40),
  ('mark-change-reason', 'penalty-review',     'A late or other penalty was reviewed',                   50),
  ('mark-change-reason', 'appeal-outcome',     'Changed as the outcome of an academic appeal',           60),
  ('mark-change-reason', 'board-decision',     'Changed by decision of the examination board',           70),
  ('mark-change-reason', 'other',              'Another reason (state it in the note)',                  80)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('mark', 'change_reason_code', 'mark-change-reason')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;

-- Originally 0023_audit_hash_chain.sql

-- 0023_audit_hash_chain
--
-- BL-286 (BP-08 review R08-7, condition C9): the audit trail's tamper evidence
-- was partial. The hash covered six fields, so before and after values,
-- reasons and correlation could be changed undetected; the chain head was read
-- without a lock, so concurrent writes forked the chain; nothing verified it;
-- and a seal took the last row after its start with no upper bound.
--
-- From here the database builds the chain itself, so no insert path can skip
-- or forge it:
--   - every row has a chain_seq, gap-free within its chain (one chain per
--     tenant, and the platform chain for NULL-tenant rows);
--   - a BEFORE INSERT trigger takes a per-chain advisory lock, links the
--     previous row's hash and hashes the canonical full row (hash_version 2);
--   - audit_verify_chain and audit_verify_seals report gaps, broken links,
--     altered rows and seals that no longer match.
-- Rows written before this migration keep their version-1 hashes (or none):
-- they are numbered in time order and checked for gaps only, a sealed legacy
-- range. Anchoring outside the database is the worker's job: it logs each
-- chain head and each seal to the log stack.
--
-- A new audit_record column must be added to audit_record_canonical under a
-- new hash_version; apps/api/test/audit-hash-chain.int.test.ts fails until it is.

ALTER TABLE "audit_record"
  ADD COLUMN "chain_seq" bigint,
  ADD COLUMN "hash_version" smallint;

-- The owner numbers the existing rows of every chain: RLS is forced on this
-- table, so lift it for the backfill only.
ALTER TABLE "audit_record" NO FORCE ROW LEVEL SECURITY;
WITH ordered AS (
  SELECT "id", row_number() OVER (PARTITION BY "tenant_id" ORDER BY "occurred_at", "id") AS seq
  FROM "audit_record"
)
UPDATE "audit_record" a
SET "chain_seq" = o.seq,
    "hash_version" = CASE WHEN a."record_hash" IS NULL THEN NULL ELSE 1 END
FROM ordered o
WHERE a."id" = o."id";
ALTER TABLE "audit_record" FORCE ROW LEVEL SECURITY;

ALTER TABLE "audit_record" ALTER COLUMN "chain_seq" SET NOT NULL;

CREATE UNIQUE INDEX "audit_record_chain_seq_idx"
  ON "audit_record" ((COALESCE("tenant_id", '00000000-0000-0000-0000-000000000000'::uuid)), "chain_seq");

-- The canonical text of a row (hash_version 2): every column but record_hash,
-- with the time in UTC to the microsecond, so the text does not depend on the
-- session's time zone. jsonb's text form is deterministic (keys in a fixed
-- order), including the nested before and after values.
CREATE OR REPLACE FUNCTION audit_record_canonical(r "audit_record") RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'hashVersion',        2,
    'id',                 r."id",
    'tenantId',           r."tenant_id",
    'chainSeq',           r."chain_seq",
    'previousRecordHash', r."previous_record_hash",
    'entityType',         r."entity_type",
    'entityId',           r."entity_id",
    'fieldName',          r."field_name",
    'beforeValue',        r."before_value",
    'afterValue',         r."after_value",
    'actionType',         r."action_type",
    'actorType',          r."actor_type",
    'actorId',            r."actor_id",
    'actorDisplayName',   r."actor_display_name",
    'occurredAt',         to_char(r."occurred_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'correlationId',      r."correlation_id",
    'workflowInstanceId', r."workflow_instance_id",
    'reasonCode',         r."reason_code",
    'reasonText',         r."reason_text",
    'sourceEntityType',   r."source_entity_type",
    'sourceEntityId',     r."source_entity_id"
  )::text
$$;

CREATE OR REPLACE FUNCTION audit_record_hash(r "audit_record") RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT encode(sha256(convert_to(audit_record_canonical(r), 'UTF8')), 'hex')
$$;

-- Serialised per chain: the lock is held to the end of the transaction, so the
-- next writer of the same chain reads this row as the head. Runs as the
-- inserting role, so it sees the chain the RLS policies let that role write.
-- Whatever the caller supplied for the chain columns is overwritten.
CREATE OR REPLACE FUNCTION audit_record_chain() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  chain uuid := COALESCE(NEW."tenant_id", '00000000-0000-0000-0000-000000000000'::uuid);
  head_seq bigint;
  head_hash text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('audit_record_chain:' || chain::text, 0));
  SELECT "chain_seq", "record_hash" INTO head_seq, head_hash
  FROM "audit_record"
  WHERE COALESCE("tenant_id", '00000000-0000-0000-0000-000000000000'::uuid) = chain
  ORDER BY "chain_seq" DESC
  LIMIT 1;
  NEW."chain_seq" := COALESCE(head_seq, 0) + 1;
  NEW."previous_record_hash" := head_hash;
  NEW."hash_version" := 2;
  NEW."record_hash" := audit_record_hash(NEW);
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS "audit_record_chain" ON "audit_record";
CREATE TRIGGER "audit_record_chain" BEFORE INSERT ON "audit_record"
  FOR EACH ROW EXECUTE FUNCTION audit_record_chain();

-- Every problem in one chain, in order: a missing row (a gap in chain_seq), a
-- row whose previous hash is not the row before's hash, a row whose content no
-- longer matches its hash, or a legacy row after version-2 rows. NULL is the
-- platform chain. Reads through RLS, so run it in the chain's context.
CREATE OR REPLACE FUNCTION audit_verify_chain(p_tenant uuid) RETURNS TABLE (chain_seq bigint, problem text)
LANGUAGE sql STABLE AS $$
  WITH c AS (
    SELECT a AS rec, a."chain_seq" AS seq, a."hash_version" AS version, a."previous_record_hash" AS previous, a."record_hash" AS hash,
           lag(a."chain_seq")    OVER w AS prev_seq,
           lag(a."record_hash")  OVER w AS prev_hash,
           lag(a."hash_version") OVER w AS prev_version
    FROM "audit_record" a
    WHERE COALESCE(a."tenant_id", '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE(p_tenant, '00000000-0000-0000-0000-000000000000'::uuid)
    WINDOW w AS (ORDER BY a."chain_seq")
  )
  SELECT seq, problem FROM (
    SELECT seq, CASE
      WHEN seq <> COALESCE(prev_seq, 0) + 1                                    THEN 'gap'
      WHEN version = 2 AND previous IS DISTINCT FROM prev_hash                 THEN 'link'
      WHEN version = 2 AND hash IS DISTINCT FROM audit_record_hash(rec)        THEN 'altered'
      WHEN version IS DISTINCT FROM 2 AND prev_version = 2                     THEN 'legacy-after-chain'
    END AS problem
    FROM c
  ) x
  WHERE problem IS NOT NULL
  ORDER BY seq
$$;

-- A seal attests the chain head at its range end: the last row (by chain_seq)
-- that occurred before range_end, and that row's hash.
ALTER TABLE "audit_partition_seal"
  ADD COLUMN "last_chain_seq" bigint,
  ADD COLUMN "last_record_hash" text;

CREATE OR REPLACE FUNCTION audit_seal_hash(p_tenant uuid, p_start timestamptz, p_end timestamptz, p_seq bigint, p_hash text) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT encode(sha256(convert_to(jsonb_build_object(
    'tenantId',       p_tenant,
    'rangeStart',     to_char(p_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'rangeEnd',       to_char(p_end   AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'lastChainSeq',   p_seq,
    'lastRecordHash', p_hash
  )::text, 'UTF8')), 'hex')
$$;

-- Every seal of a tenant that no longer matches: its row is gone or changed,
-- or its own hash does not recompute. Seals made before this migration
-- (last_chain_seq NULL) are legacy and not checked.
CREATE OR REPLACE FUNCTION audit_verify_seals(p_tenant uuid) RETURNS TABLE (seal_id uuid, problem text)
LANGUAGE sql STABLE AS $$
  SELECT id, problem FROM (
    SELECT s."id", s."range_end", CASE
      WHEN s."seal_hash" IS DISTINCT FROM audit_seal_hash(s."tenant_id", s."range_start", s."range_end", s."last_chain_seq", s."last_record_hash") THEN 'seal-altered'
      WHEN s."last_chain_seq" = 0                                                                                                              THEN NULL
      WHEN a."id" IS NULL                                                                                                                      THEN 'row-missing'
      -- The stored hash, and for a version-2 row the hash recomputed from its content.
      WHEN a."record_hash" IS DISTINCT FROM s."last_record_hash"
        OR (a."hash_version" = 2 AND audit_record_hash(a) IS DISTINCT FROM s."last_record_hash")                                              THEN 'row-altered'
    END AS problem
    FROM "audit_partition_seal" s
    LEFT JOIN "audit_record" a ON a."tenant_id" = s."tenant_id" AND a."chain_seq" = s."last_chain_seq"
    WHERE s."tenant_id" = p_tenant AND s."last_chain_seq" IS NOT NULL
  ) x
  WHERE problem IS NOT NULL
  ORDER BY range_end
$$;

-- Seals are append-only too, like the rows they attest.
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_partition_seal" FROM srs_app;

-- Originally 0024_restriction_enforcement.sql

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

-- Originally 0025_adjustment_distribution_held.sql

-- 0025_adjustment_distribution_held
--
-- BL-285 (SME-33): an adjustment instruction to an external system (the VLE)
-- about a person whose processing is paused (UK GDPR Art. 18) is kept, not
-- sent, until the restriction is lifted or the DPO releases that flow. As in
-- the delivery ledger (migration 0024). Withdrawal instructions still go:
-- they reduce what the target holds.

ALTER TABLE "adjustment_distribution" ADD COLUMN "held_by_restriction_id" uuid REFERENCES "processing_restriction"("id");
CREATE INDEX "adjustment_distribution_held_idx" ON "adjustment_distribution" ("tenant_id", "held_by_restriction_id") WHERE "status_code" = 'held';

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", 'held', 'Held: the person''s processing is restricted', 70, NULL, NULL
FROM "value_set" vs WHERE vs."set_code" = 'distribution-status-code'
ON CONFLICT DO NOTHING;

-- Originally 0026_event_outbox.sql

-- 0026_event_outbox
--
-- ADR-038 decision 1 (BL-570): one generic transactional outbox for domain
-- events. workflow_event_outbox becomes event_outbox, with the ordering and
-- envelope columns the relay needs:
--   seq             publish order (identity)
--   partition_key   the catalogue's ordering key, for example the personId;
--                   the tenant id when the catalogue gives none
--   occurred_at     when the fact occurred
--   valid_at        the fact's valid time (ADR-037)
--   causation_id    the event or command that caused this one
--   subject_suffix  the final subject token for a consumer-addressed event
-- The row id stays the event id. RLS and its policy move with the table.

ALTER TABLE "workflow_event_outbox" RENAME TO "event_outbox";

ALTER TABLE "event_outbox"
  ADD COLUMN "seq" bigint GENERATED ALWAYS AS IDENTITY,
  ADD COLUMN "partition_key" text,
  ADD COLUMN "occurred_at" timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN "valid_at" timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN "causation_id" text,
  ADD COLUMN "subject_suffix" text;

-- Rows already saved keep their creation time and order by tenant. RLS is
-- forced, so lift it for the owner's backfill only.
ALTER TABLE "event_outbox" NO FORCE ROW LEVEL SECURITY;
UPDATE "event_outbox" SET "partition_key" = "tenant_id"::text, "occurred_at" = "created_at", "valid_at" = "created_at";
ALTER TABLE "event_outbox" FORCE ROW LEVEL SECURITY;

ALTER TABLE "event_outbox" ALTER COLUMN "partition_key" SET NOT NULL;
ALTER TABLE "event_outbox" ADD CONSTRAINT "event_outbox_seq_key" UNIQUE ("seq");
ALTER TABLE "event_outbox" ADD CONSTRAINT "event_outbox_subject_suffix_token"
  CHECK ("subject_suffix" IS NULL OR "subject_suffix" ~ '^[a-z0-9][a-z0-9-]*$');

DROP INDEX IF EXISTS "workflow_event_outbox_unpublished_idx";
CREATE INDEX "event_outbox_unpublished_idx" ON "event_outbox" ("tenant_id", "seq") WHERE "published_at" IS NULL;
-- Published rows are purged after EVENT_OUTBOX_RETENTION_DAYS (ADR-038 decision 3).
CREATE INDEX "event_outbox_published_idx" ON "event_outbox" ("published_at") WHERE "published_at" IS NOT NULL;

-- Originally 0027_case_deadline.sql

-- 0027_case_deadline
--
-- ADR-039 decision 3, as amended by ADR-041 (BL-581): every stored deadline
-- that must act is a case_deadline row, written, moved or closed by its
-- domain service in the case change's transaction, and swept by one worker
-- job: warned at warn_at, missed at due_at (srs.case.deadline-missed through
-- the event outbox). The rows are the staff role queue (ADR-041): no
-- notification, task or email rows. Not bitemporal: a deadline's history is
-- in the audit trail.

CREATE TABLE "case_deadline" (
  "id"                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"              uuid NOT NULL REFERENCES "tenant"("id"),
  "business_case_id"       uuid,
  "subject_type"           text NOT NULL,
  "subject_id"             uuid NOT NULL,
  -- The business process reference, for example BP-08-004.
  "process_id"             text NOT NULL,
  -- case-deadline-type-code; its member metadata holds statutory,
  -- escalateToRoleCode and warnBeforeWorkingDays.
  "deadline_type_code"     text NOT NULL,
  "due_at"                 timestamptz NOT NULL,
  "warn_at"                timestamptz,
  "owner_role_code"        text NOT NULL,
  -- A Keycloak sub, as workflow_task.assignee_actor_id (ADR-041).
  "owner_actor_id"         text,
  "status_code"            text NOT NULL DEFAULT 'open',
  "warned_at"              timestamptz,
  "missed_at"              timestamptz,
  -- The role told of the miss, as it was then (ADR-041 decision 3).
  "escalated_to_role_code" text,
  "closed_at"              timestamptz,
  "closed_by"              text,
  "created_at"             timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "case_deadline_status" CHECK ("status_code" IN ('open', 'met', 'missed', 'cancelled')),
  CONSTRAINT "case_deadline_closed" CHECK (("status_code" IN ('met', 'cancelled')) = ("closed_at" IS NOT NULL)),
  CONSTRAINT "case_deadline_missed" CHECK ("status_code" <> 'missed' OR "missed_at" IS NOT NULL),
  CONSTRAINT "case_deadline_warn_before_due" CHECK ("warn_at" IS NULL OR "warn_at" <= "due_at")
);

-- One open deadline of a type per subject.
CREATE UNIQUE INDEX "case_deadline_open_subject_idx"
  ON "case_deadline" ("tenant_id", "subject_type", "subject_id", "deadline_type_code") WHERE "status_code" IN ('open', 'missed');
-- The sweep (ADR-041 decision 3, P-13).
CREATE INDEX "case_deadline_warn_idx" ON "case_deadline" ("tenant_id", "warn_at") WHERE "status_code" = 'open' AND "warned_at" IS NULL;
CREATE INDEX "case_deadline_due_idx" ON "case_deadline" ("tenant_id", "due_at") WHERE "status_code" = 'open';
-- The queues.
CREATE INDEX "case_deadline_owner_idx" ON "case_deadline" ("tenant_id", "owner_role_code", "due_at") WHERE "status_code" IN ('open', 'missed');
CREATE INDEX "case_deadline_escalated_idx" ON "case_deadline" ("tenant_id", "escalated_to_role_code", "due_at") WHERE "status_code" = 'missed';

ALTER TABLE "case_deadline" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "case_deadline" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "case_deadline"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
-- A deadline is closed, never deleted.
REVOKE DELETE, TRUNCATE ON "case_deadline" FROM srs_app;

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('case-deadline-type-code', 'Case Deadline Type', 'srs-internal',
   'A kind of case deadline the sweep acts on (ADR-039). Metadata: statutory, escalateToRoleCode, warnBeforeWorkingDays', true)
ON CONFLICT DO NOTHING;

-- restriction-statutory-release (ADR-040 2.1, ADR-041 decision 7): a
-- restricted person's regulator line is held; the DPO must release it, or
-- decide not to, by the exchange's statutory date. Escalation to
-- tenant-administrator is the product default (BL-612 to confirm).
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", 'restriction-statutory-release', 'Release a held regulator line by its statutory date', 10, NULL,
       '{"statutory": true, "escalateToRoleCode": "tenant-administrator", "warnBeforeWorkingDays": 2}'::jsonb
FROM "value_set" vs WHERE vs."set_code" = 'case-deadline-type-code'
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('case_deadline', 'deadline_type_code', 'case-deadline-type-code'),
  ('case_deadline', 'owner_role_code', 'srs-role-code'),
  ('case_deadline', 'escalated_to_role_code', 'srs-role-code')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;

-- Originally 0028_regulatory_line_holds.sql

-- 0028_regulatory_line_holds
--
-- ADR-040 decision 2.1 (BL-599): per-person regulator exchanges (UKVI, CAS,
-- SLC, UCAS) hold a processing-paused person's line. The line is still
-- created and stored, as an integration_exchange with status 'held' and the
-- restriction that holds it, and is left out of the file or call. A DPO
-- case deadline (restriction-statutory-release) runs while it is held. On
-- release or lift it becomes 'released' and goes in the next file or call.

ALTER TABLE "integration_exchange"
  ADD COLUMN "person_id" uuid,
  ADD COLUMN "held_by_restriction_id" uuid REFERENCES "processing_restriction"("id");

CREATE INDEX "integration_exchange_held_idx"
  ON "integration_exchange" ("tenant_id", "person_id") WHERE "status_code" IN ('held', 'released');

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs."id", v.code, v.display_label, v.sort_order
FROM "value_set" vs,
(VALUES
  ('integration-exchange-status', 'held',     'Held: processing restricted', 95),
  ('integration-exchange-status', 'released', 'Released: goes in the next file or call', 96)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

-- ADR-040 decision 2: a regulator disclosure the law requires.
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", 'required-by-enactment', 'Disclosure required by an enactment, rule of law or court order (DPA 2018 Sch. 2 para 5(2))', 50, NULL, NULL
FROM "value_set" vs WHERE vs."set_code" = 'restriction-release-ground'
ON CONFLICT DO NOTHING;

-- Originally 0029_return_restriction_held.sql

-- 0029_return_restriction_held
--
-- ADR-040 decision 2.2 (BL-600): a whole-population return (the HESA
-- student return, a regulatory collection) is prepared as now, but a record
-- for a person whose processing is paused on its flow (F-SIS-HESA-01,
-- F-SIS-REGCOL-01) is flagged with the restriction that holds it. The
-- return is not submitted while any record is flagged; the record is never
-- left out or altered. Release or lift clears the flag.

ALTER TABLE "hesa_student_return_record" ADD COLUMN "restriction_held_by" uuid REFERENCES "processing_restriction"("id");
CREATE INDEX "hesa_student_return_record_held_idx" ON "hesa_student_return_record" ("hesa_student_return_id") WHERE "restriction_held_by" IS NOT NULL;

ALTER TABLE "regulatory_record" ADD COLUMN "restriction_held_by" uuid REFERENCES "processing_restriction"("id");
CREATE INDEX "regulatory_record_held_idx" ON "regulatory_record" ("collection_snapshot_id") WHERE "restriction_held_by" IS NOT NULL;

-- Originally 0030_restriction_notices.sql

-- 0030_restriction_notices
--
-- ADR-040 decision 3 (BL-602): when a restriction is applied (and, by
-- default, lifted), every recipient the person's data was sent to is told
-- (UK GDPR Art. 19), by a delivery item on the flow the data went by
-- (subject_type processing-restriction-notice). A notice the DPO decides
-- not to send, for impossible or disproportionate effort, is closed as an
-- ADR-019 accepted exception: a coded reason and a source reference, never
-- typed free text (BL-489).

ALTER TABLE "delivery_item"
  ADD COLUMN "exception_reason_code" text,
  ADD COLUMN "exception_source_type" text,
  ADD COLUMN "exception_source_id" uuid,
  ADD COLUMN "exception_by" text,
  ADD COLUMN "exception_at" timestamptz,
  ADD CONSTRAINT "delivery_item_exception_complete" CHECK (
    ("exception_at" IS NULL) = ("exception_reason_code" IS NULL)
    AND ("exception_at" IS NULL) = ("exception_by" IS NULL)
    AND ("exception_source_type" IS NULL) = ("exception_source_id" IS NULL));

CREATE INDEX "delivery_item_notice_idx" ON "delivery_item" ("tenant_id", "subject_id") WHERE "subject_type" = 'processing-restriction-notice';

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", 'accepted-exception', 'Accepted exception: not sent, by a recorded decision', 60, NULL, NULL
FROM "value_set" vs WHERE vs."set_code" = 'delivery-item-status-code'
ON CONFLICT DO NOTHING;

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('restriction-notice-exception-reason', 'Restriction Notice Exception Reason', 'srs-internal',
   'Why the DPO decided a recipient is not told of a restriction (UK GDPR Art. 19: impossible or disproportionate effort)', false)
ON CONFLICT DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs,
(VALUES
  ('restriction-notice-exception-reason', 'recipient-no-longer-exists',       'The recipient no longer exists',                                        10),
  ('restriction-notice-exception-reason', 'disproportionate-effort',          'Telling the recipient would involve disproportionate effort (Art. 19)', 20),
  ('restriction-notice-exception-reason', 'recipient-is-regulator-statutory', 'The recipient is a regulator receiving under a statutory duty',          30)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('delivery_item', 'exception_reason_code', 'restriction-notice-exception-reason')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;

-- Originally 0031_automated_outcome_gate.sql

-- 0031_automated_outcome_gate
--
-- ADR-040 decision 4 (BL-603): an outcome set without a person deciding it
-- passes through one gate where it would take effect. A no-automated-decision
-- restriction refers it to a person (a governed review); a processing-paused
-- restriction holds it. Either way the proposed outcome is kept here, never
-- applied on its own: a held outcome becomes a review when the restriction
-- is lifted or its family released, because it may be stale.

CREATE TABLE "automated_outcome" (
  "id"                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"            uuid NOT NULL REFERENCES "tenant"("id"),
  "person_id"            uuid NOT NULL,
  -- The registered site (automated-outcome-register.ts), its family and kind.
  "site_code"            text NOT NULL,
  "family_code"          text NOT NULL,
  "subject_type"         text NOT NULL,
  "subject_id"           uuid NOT NULL,
  -- What the rule, calculation or timer would have done, and its trace.
  "proposed"             jsonb NOT NULL,
  -- held: processing paused; referred: waiting for its review to start;
  -- in-review; applied or rejected by the reviewer.
  "status_code"          text NOT NULL,
  "restriction_id"       uuid REFERENCES "processing_restriction"("id"),
  "decision_role_code"   text NOT NULL,
  "workflow_instance_id" uuid,
  "decided_by"           text,
  "decided_at"           timestamptz,
  "created_at"           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "automated_outcome_status" CHECK ("status_code" IN ('held', 'referred', 'in-review', 'applied', 'rejected')),
  CONSTRAINT "automated_outcome_decided" CHECK (("status_code" IN ('applied', 'rejected')) = ("decided_at" IS NOT NULL))
);

CREATE INDEX "automated_outcome_person_idx" ON "automated_outcome" ("tenant_id", "person_id") WHERE "status_code" IN ('held', 'referred');
CREATE INDEX "automated_outcome_open_idx" ON "automated_outcome" ("tenant_id", "status_code") WHERE "status_code" IN ('held', 'referred', 'in-review');

ALTER TABLE "automated_outcome" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "automated_outcome" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "automated_outcome"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
REVOKE DELETE, TRUNCATE ON "automated_outcome" FROM srs_app;

-- The review a referred or held outcome goes to (ADR-039 item 2: a governed review).
INSERT INTO "workflow_definition" ("definition_code", "display_name", "owner_module_code", "status_code", "current_version_number", "description", "created_by")
VALUES ('automated-outcome-review', 'Review of an automated outcome', 'privacy', 'active', 1,
  'A person decides an outcome a rule, calculation or timer would have set, because the student''s processing is restricted (UK GDPR Art. 18, 22; ADR-040 decision 4).', 'system')
ON CONFLICT DO NOTHING;

INSERT INTO "workflow_definition_version" ("workflow_definition_id", "version_number", "status_code", "definition_json", "effective_from", "created_by")
SELECT wd."id", 1, 'active', jsonb_build_object('decisionStepKey', 'decide-automated-outcome', 'decisionGatewayAuditTable', 'workflow_decision_audit'),
  '2026-11-30T00:00:00Z'::timestamptz, 'system'
FROM "workflow_definition" wd WHERE wd."definition_code" = 'automated-outcome-review'
ON CONFLICT ("workflow_definition_id", "version_number") DO NOTHING;

INSERT INTO "workflow_step" ("workflow_definition_version_id", "step_key", "step_type_code", "display_name", "owner_role_code", "sort_order", "configuration")
SELECT wdv."id", s."step_key", s."step_type_code", s."display_name", s."owner_role_code", s."sort_order", s."configuration"::jsonb
FROM "workflow_definition_version" wdv
JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
JOIN (VALUES
  ('outcome-proposed', 'start', 'An automated outcome was proposed', null, 10, '{}'),
  ('decide-automated-outcome', 'human-task', 'Apply or reject the proposed outcome', null, 20, '{"assignmentRulesRequired": false}'),
  ('decision-gateway', 'decision', 'Automated outcome decision gateway', null, 30, '{"auditTable": "workflow_decision_audit"}'),
  ('review-closed', 'end', 'Automated outcome review closed', null, 40, '{}')
) AS s("step_key", "step_type_code", "display_name", "owner_role_code", "sort_order", "configuration") ON true
WHERE wd."definition_code" = 'automated-outcome-review' AND wdv."version_number" = 1
ON CONFLICT ("workflow_definition_version_id", "step_key") DO NOTHING;

INSERT INTO "workflow_decision_gateway" ("workflow_definition_version_id", "gateway_key", "display_name", "decision_type_code", "source_reference", "configuration")
SELECT wdv."id", 'G01', 'Apply or reject the proposed outcome?', 'exclusive', 'packages/db/migrations/0031_automated_outcome_gate.sql',
  jsonb_build_object('ownerRole', 'The site''s decision role (automated-outcome-register.ts)', 'policySource', 'ADR-040 decision 4')
FROM "workflow_definition_version" wdv
JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
WHERE wd."definition_code" = 'automated-outcome-review' AND wdv."version_number" = 1
ON CONFLICT ("workflow_definition_version_id", "gateway_key") DO NOTHING;
