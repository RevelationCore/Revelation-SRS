-- Data-subject rights, retention and disposal, workflow rows read-only, enrolment effective dating, status cases, resit caps.
-- Migrations 0032–0044 squashed on 2026-12-06 (BL-631).
-- Each original is headed with an "-- Originally NNNN_name.sql" line.

-- Originally 0032_rights_request_clock.sql

-- 0032_rights_request_clock
--
-- BL-288 and BL-583 (ADR-039): an individual-rights request's statutory
-- deadline is computed, not typed: one calendar month from receipt (UK GDPR
-- Art. 12(3)), on the next working day when that falls on a non-working day,
-- plus any days the clock was stopped (waiting for proof of identity or for
-- clarification), plus an extension of up to two further months for a
-- complex or numerous request, which the person must be told of within the
-- first month. The deadline is a case_deadline for the DPO, set when the
-- request opens and met by the decision.

ALTER TABLE "individual_rights_request"
  ADD COLUMN "clock_paused_at" timestamptz,
  ADD COLUMN "clock_pause_reason_code" text,
  ADD COLUMN "paused_days" integer NOT NULL DEFAULT 0,
  ADD COLUMN "extension_months" integer NOT NULL DEFAULT 0,
  ADD COLUMN "extension_reason_code" text,
  ADD COLUMN "extension_person_informed_at" timestamptz,
  ADD CONSTRAINT "individual_rights_request_pause" CHECK (("clock_paused_at" IS NULL) = ("clock_pause_reason_code" IS NULL)),
  ADD CONSTRAINT "individual_rights_request_extension" CHECK (
    "extension_months" BETWEEN 0 AND 2
    AND ("extension_months" = 0) = ("extension_reason_code" IS NULL)
    AND ("extension_months" = 0) = ("extension_person_informed_at" IS NULL));

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('rights-request-clock-pause-reason', 'Rights Request Clock Pause Reason', 'srs-internal', 'Why the statutory clock on an individual-rights request is stopped (ICO guidance)', false),
  ('rights-request-extension-reason', 'Rights Request Extension Reason', 'srs-internal', 'Why an individual-rights request is extended by up to two months (UK GDPR Art. 12(3))', false)
ON CONFLICT DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs,
(VALUES
  ('rights-request-clock-pause-reason', 'awaiting-identity',      'Waiting for proof of the requester''s identity',          10),
  ('rights-request-clock-pause-reason', 'awaiting-clarification', 'Waiting for the requester to clarify a large request',      20),
  ('rights-request-extension-reason',   'complex',                'The request is complex',                                    10),
  ('rights-request-extension-reason',   'numerous',               'The person has made a number of requests',                  20)
) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('individual_rights_request', 'clock_pause_reason_code', 'rights-request-clock-pause-reason'),
  ('individual_rights_request', 'extension_reason_code', 'rights-request-extension-reason')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;

-- Case deadline types (ADR-039; product defaults from BL-583: 5 working
-- days' warning for rights requests and FOI, ratifiable by the DPO).
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, v.meta::jsonb
FROM "value_set" vs,
(VALUES
  ('rights-request-response', 'Respond to an individual-rights request',            20, '{"statutory": true, "escalateToRoleCode": "tenant-administrator", "warnBeforeWorkingDays": 5}'),
  ('foi-response',            'Respond to a freedom of information request',       30, '{"statutory": true, "escalateToRoleCode": "tenant-administrator", "warnBeforeWorkingDays": 5}'),
  ('re-registration-reminder','Remind continuing students to re-register',         40, '{"statutory": false, "escalateToRoleCode": "registry-administrator", "warnBeforeWorkingDays": 0}'),
  ('re-registration-close',   'Close the re-registration period',                  50, '{"statutory": false, "escalateToRoleCode": "registry-administrator", "warnBeforeWorkingDays": 2}'),
  ('thesis-corrections',      'Thesis corrections due',                            60, '{"statutory": false, "escalateToRoleCode": "pgr-director", "warnBeforeWorkingDays": 10}'),
  ('status-case-condition',   'A return condition is due',                         70, '{"statutory": false, "escalateToRoleCode": "registry-administrator", "warnBeforeWorkingDays": 5}'),
  ('reassessment-due',        'A reassessment is due',                             80, '{"statutory": false, "escalateToRoleCode": "registry-administrator", "warnBeforeWorkingDays": 5}')
) AS v(code, display_label, sort_order, meta)
WHERE vs."set_code" = 'case-deadline-type-code'
ON CONFLICT DO NOTHING;

-- Originally 0033_rights_request_decision.sql

-- 0033_rights_request_decision
--
-- BL-623 (remainder of BL-288; pre-review BP-08 R08-5, R08-6, R08-14).
--
-- A refused or partly granted rights decision gives its reason (UK GDPR Art.
-- 12(4)): a coded decision reason, valid for the request's type, and, when the
-- reason is an exemption, the DPA 2018 Schedule 2 to 4 exemptions relied on.
-- A granted decision has neither.
--
-- A data-protection complaint (DPA 2018 s.164A, inserted by the Data (Use and
-- Access) Act 2025, in force 2026-06-19) is a request type of its own: it is
-- acknowledged within 30 days of receipt, and decided upheld, partly upheld
-- or not upheld. acknowledged_at records the acknowledgement.

ALTER TABLE "individual_rights_request"
  ADD COLUMN "acknowledged_at" timestamptz;

ALTER TABLE "rights_decision"
  ADD COLUMN "decision_reason_code" text,
  ADD COLUMN "exemption_codes" text[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT "rights_decision_reason" CHECK (
    ("decision_type_code" IN ('refused', 'partially-granted')) = ("decision_reason_code" IS NOT NULL)),
  ADD CONSTRAINT "rights_decision_exemptions" CHECK (
    (cardinality("exemption_codes") > 0) = ("decision_reason_code" IS NOT DISTINCT FROM 'exemption-applies'));

-- One decision answers a request.
CREATE UNIQUE INDEX "rights_decision_one_per_request" ON "rights_decision" ("individual_rights_request_id");

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('rights-decision-reason', 'Rights Decision Reason', 'srs-internal',
   'Why an individual-rights request was refused or only partly granted (UK GDPR Art. 12(4)). Metadata: requestTypes the reason applies to', false),
  ('rights-exemption-code', 'Data Protection Exemption', 'srs-internal',
   'A DPA 2018 Schedule 2 to 4 exemption relied on to refuse or limit an individual-rights request', false)
ON CONFLICT DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, v.meta::jsonb
FROM "value_set" vs,
(VALUES
  ('rights-decision-reason', 'exemption-applies',            'An exemption applies (DPA 2018 Schedules 2 to 4)',                         10, '{"requestTypes": ["access", "rectification", "erasure", "restriction", "portability", "objection"]}'),
  ('rights-decision-reason', 'manifestly-unfounded',         'The request is manifestly unfounded (Art. 12(5))',                         20, '{"requestTypes": ["access", "rectification", "erasure", "restriction", "portability", "objection"]}'),
  ('rights-decision-reason', 'manifestly-excessive',         'The request is manifestly excessive (Art. 12(5))',                         30, '{"requestTypes": ["access", "rectification", "erasure", "restriction", "portability", "objection"]}'),
  ('rights-decision-reason', 'identity-not-verified',        'The requester''s identity could not be confirmed (Art. 12(6))',            40, '{"requestTypes": ["access", "rectification", "erasure", "restriction", "portability", "objection"]}'),
  ('rights-decision-reason', 'data-accurate',                'The data is accurate (Art. 16)',                                           50, '{"requestTypes": ["rectification"]}'),
  ('rights-decision-reason', 'erasure-ground-not-met',       'None of the grounds for erasure applies (Art. 17(1))',                     60, '{"requestTypes": ["erasure"]}'),
  ('rights-decision-reason', 'legal-obligation-to-retain',   'The data must be kept to meet a legal obligation (Art. 17(3)(b))',        70, '{"requestTypes": ["erasure"]}'),
  ('rights-decision-reason', 'archiving-research-statistics','Kept for archiving, research or statistics (Art. 17(3)(d))',               80, '{"requestTypes": ["erasure"]}'),
  ('rights-decision-reason', 'legal-claims',                 'Needed for legal claims (Art. 17(3)(e), Art. 21(1))',                      90, '{"requestTypes": ["erasure", "objection"]}'),
  ('rights-decision-reason', 'restriction-ground-not-met',   'None of the grounds for restriction applies (Art. 18(1))',                100, '{"requestTypes": ["restriction"]}'),
  ('rights-decision-reason', 'portability-not-applicable',   'The processing is not based on consent or contract, or is not automated (Art. 20(1))', 110, '{"requestTypes": ["portability"]}'),
  ('rights-decision-reason', 'adverse-effect-on-others',     'Providing the data would adversely affect others (Art. 20(4))',           120, '{"requestTypes": ["portability"]}'),
  ('rights-decision-reason', 'compelling-legitimate-grounds','Compelling legitimate grounds override the objection (Art. 21(1))',       130, '{"requestTypes": ["objection"]}'),
  ('rights-decision-reason', 'objection-not-applicable',     'The processing is not on public-task or legitimate-interest grounds (Art. 21(1))', 140, '{"requestTypes": ["objection"]}'),

  ('rights-exemption-code', 'sch2-para2-crime-taxation',        'Crime and taxation (DPA 2018 Sch. 2 para 2)',                               10, NULL),
  ('rights-exemption-code', 'sch2-para4-immigration',           'Immigration (DPA 2018 Sch. 2 para 4)',                                      20, NULL),
  ('rights-exemption-code', 'sch2-para5-legal-disclosure',      'Disclosure required by law or for legal proceedings (DPA 2018 Sch. 2 para 5)', 30, NULL),
  ('rights-exemption-code', 'sch2-para7-protection-of-public',  'Functions designed to protect the public (DPA 2018 Sch. 2 para 7)',         40, NULL),
  ('rights-exemption-code', 'sch2-para16-third-party',          'Protection of the rights of others: third-party data (DPA 2018 Sch. 2 para 16)', 50, NULL),
  ('rights-exemption-code', 'sch2-para19-legal-privilege',      'Legal professional privilege (DPA 2018 Sch. 2 para 19)',                    60, NULL),
  ('rights-exemption-code', 'sch2-para20-self-incrimination',   'Self-incrimination (DPA 2018 Sch. 2 para 20)',                              70, NULL),
  ('rights-exemption-code', 'sch2-para22-management-forecasts', 'Management forecasts (DPA 2018 Sch. 2 para 22)',                            80, NULL),
  ('rights-exemption-code', 'sch2-para23-negotiations',         'Negotiations with the requester (DPA 2018 Sch. 2 para 23)',                 90, NULL),
  ('rights-exemption-code', 'sch2-para24-confidential-references', 'Confidential references (DPA 2018 Sch. 2 para 24)',                     100, NULL),
  ('rights-exemption-code', 'sch2-para25-exam-scripts-marks',   'Exam scripts and exam marks (DPA 2018 Sch. 2 para 25)',                    110, NULL),
  ('rights-exemption-code', 'sch2-para27-research-statistics',  'Research and statistics (DPA 2018 Sch. 2 para 27)',                        120, NULL),
  ('rights-exemption-code', 'sch2-para28-archiving',            'Archiving in the public interest (DPA 2018 Sch. 2 para 28)',               130, NULL),
  ('rights-exemption-code', 'sch3-health-serious-harm',         'Health data: serious harm (DPA 2018 Sch. 3 Part 2)',                       140, NULL),
  ('rights-exemption-code', 'sch3-social-work-serious-harm',    'Social work data: serious harm (DPA 2018 Sch. 3 Part 3)',                  150, NULL),
  ('rights-exemption-code', 'sch3-education-serious-harm',      'Education data: serious harm (DPA 2018 Sch. 3 Part 4)',                    160, NULL),
  ('rights-exemption-code', 'sch4-enactment-prohibits',         'Disclosure prohibited or restricted by an enactment (DPA 2018 Sch. 4)',    170, NULL),

  ('rights-request-type-code',  'complaint',        'Data protection complaint (DPA 2018 s.164A)', 70, NULL),
  ('rights-decision-type-code', 'upheld',           'Complaint upheld',                            40, NULL),
  ('rights-decision-type-code', 'partially-upheld', 'Complaint partly upheld',                     50, NULL),
  ('rights-decision-type-code', 'not-upheld',       'Complaint not upheld',                        60, NULL),

  -- ADR-039 case deadline for the complaint's acknowledgement (s.164A(3)).
  ('case-deadline-type-code', 'rights-complaint-acknowledgement', 'Acknowledge a data protection complaint', 25,
   '{"statutory": true, "escalateToRoleCode": "tenant-administrator", "warnBeforeWorkingDays": 5}')
) AS v(set_code, code, display_label, sort_order, meta)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('rights_decision', 'decision_reason_code', 'rights-decision-reason'),
  ('rights_decision', 'exemption_codes', 'rights-exemption-code')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;

-- Originally 0034_rights_request_opened_by.sql

-- 0034_rights_request_opened_by
--
-- BL-481 (BP-08 delegate review N-3, condition C6): who opened an
-- individual-rights request, so a refusal, a partial grant, an erasure or a
-- restriction is decided by someone else. Null for requests opened before
-- this migration, which no rule then compares.

ALTER TABLE "individual_rights_request"
  ADD COLUMN "opened_by" text;

-- Originally 0035_retention_case_holds.sql

-- 0035_retention_case_holds
--
-- BL-464 (BP-02-011/012 delegate review, N1 and condition C4): hold reasons
-- for an academic appeal, a student complaint and an ombudsman case (OIA,
-- SPSO or NIPSO). An appeal or complaint open as a case in the SRS already
-- stops the disposal sweep; these let the records manager hold a record for
-- a case the SRS does not hold, such as an OIA complaint, which can arrive
-- up to 12 months after the Completion of Procedures letter.

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs.id, member.code, member.label, member.sort_order
FROM "value_set" vs
JOIN (VALUES
  ('record-hold-reason-code', 'academic-appeal', 'Academic appeal', 50),
  ('record-hold-reason-code', 'complaint', 'Student complaint', 60),
  ('record-hold-reason-code', 'ombudsman-case', 'Ombudsman case (OIA, SPSO or NIPSO)', 70)
) AS member(set_code, code, label, sort_order)
  ON member.set_code = vs.set_code
ON CONFLICT DO NOTHING;

-- Originally 0036_retention_record_classes.sql

-- 0036_retention_record_classes
--
-- BL-478 (BP-08 delegate review N-1, condition C1): retention is set per
-- record class. retention_schedule.entity_type names the class; its values
-- come from a value set, so the schedule screen offers them as a picklist.
-- The two classes BL-464 read as entity type 'person' get their class codes.

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('retention-record-class', 'Retention Record Class', 'srs-internal', 'Class of record a retention schedule governs; each class has one trigger event', false)
ON CONFLICT ("set_code") DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs.id, member.code, member.label, member.sort_order
FROM "value_set" vs
JOIN (VALUES
  ('retention-record-class', 'student-record', 'Student record (from end of study)', 10),
  ('retention-record-class', 'finance-record', 'Finance record (from end of study)', 20),
  ('retention-record-class', 'research-record', 'Research degree record (from end of study)', 30),
  ('retention-record-class', 'award-record', 'Award record (from conferral)', 40),
  ('retention-record-class', 'rights-request', 'Rights-request case (from closure)', 50)
) AS member(set_code, code, label, sort_order)
  ON member.set_code = vs.set_code
ON CONFLICT DO NOTHING;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('retention_schedule', 'entity_type', 'retention-record-class')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;

UPDATE "retention_schedule" SET "entity_type" = 'student-record'
 WHERE "entity_type" = 'person' AND "trigger_event_code" = 'end-of-study';
UPDATE "retention_schedule" SET "entity_type" = 'award-record'
 WHERE "entity_type" = 'person' AND "trigger_event_code" = 'award-conferred';

-- Originally 0037_retention_class_disposal.sql

-- 0037_retention_class_disposal
--
-- BL-551 (SME-35, A-40): a record class can be disposed of on its own, not
-- only by anonymising the person. A disposal plan item and a disposition now
-- name the record class and the entity disposed of; person-level items keep
-- entity_type 'person'. A rights-request case is deleted 6 years after
-- closure, held while an ICO complaint or a claim is open.

ALTER TABLE "retention_disposal_plan_item"
  ADD COLUMN "record_class_code" text NOT NULL DEFAULT 'student-record',
  ADD COLUMN "entity_type" text NOT NULL DEFAULT 'person',
  ADD COLUMN "entity_id" uuid;
UPDATE "retention_disposal_plan_item" SET "entity_id" = "person_id" WHERE "entity_id" IS NULL;
ALTER TABLE "retention_disposal_plan_item" ALTER COLUMN "entity_id" SET NOT NULL;
-- A plan can anonymise a person and delete one of their cases: unique per entity.
ALTER TABLE "retention_disposal_plan_item" DROP CONSTRAINT "retention_disposal_plan_item_plan_id_person_id_key";
ALTER TABLE "retention_disposal_plan_item"
  ADD CONSTRAINT "retention_disposal_plan_item_entity_unique" UNIQUE ("plan_id", "entity_type", "entity_id");

ALTER TABLE "record_disposition"
  ADD COLUMN "record_class_code" text,
  ADD COLUMN "entity_type" text,
  ADD COLUMN "entity_id" uuid;
UPDATE "record_disposition" SET "record_class_code" = 'student-record', "entity_type" = 'person', "entity_id" = "person_id"
 WHERE "disposal_plan_id" IS NOT NULL;

INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('retention_disposal_plan_item', 'record_class_code', 'retention-record-class'),
  ('record_disposition', 'record_class_code', 'retention-record-class')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order")
SELECT vs.id, 'ico-complaint', 'ICO complaint', 80
FROM "value_set" vs WHERE vs.set_code = 'record-hold-reason-code'
ON CONFLICT DO NOTHING;

-- Originally 0038_records_manager_role.sql

-- 0038_records_manager_role
--
-- SME-34 (BL-550): a records-manager role approves retention disposal plans,
-- so an institution with one DPO can still dispose with two people. Which
-- people hold it is the institution's to say (adoption checklist A-41).

INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", v.code, v.display_label, v.sort_order, NULL, NULL
FROM "value_set" vs, (VALUES ('srs-role-code', 'records-manager', 'Records manager', 350)) AS v(set_code, code, display_label, sort_order)
WHERE vs."set_code" = v.set_code
ON CONFLICT DO NOTHING;

-- Originally 0039_record_hold_lifted_by.sql

-- 0039_record_hold_lifted_by
--
-- BL-186: a hold can now be lifted through the API (an appeal, complaint or
-- ombudsman case closing, an ICO complaint ending), so who lifted it is kept
-- with when.

ALTER TABLE "record_hold" ADD COLUMN "lifted_by" text;

-- Originally 0040_disposal_inventory.sql

-- 0040_disposal_inventory
--
-- BL-291 (BP-08 pre-review R08-2, R08-4; delegate review C3): anonymising a
-- person reaches every core store, by DISPOSAL_INVENTORY.
--
-- 1. The certificate says what was done to each store: record class, store,
--    action and row count, never the content; and which targets outside core
--    were told (modules by event, external systems through the delivery
--    ledger, whose items carry their acknowledgements).
-- 2. Append-only stores holding personal data (inbound application payloads,
--    admissions assessments, UKVI evidence snapshots) let an UPDATE through
--    in a disposal transaction only: one that has set srs.retention_disposal
--    to 'on' for itself (set_config(..., true)). Deletes stay refused, and
--    every other update still raises.

ALTER TABLE "record_disposition"
  ADD COLUMN "targets" jsonb,
  ADD COLUMN "notified" jsonb;

CREATE OR REPLACE FUNCTION admissions_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND current_setting('srs.retention_disposal', true) = 'on' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$;

CREATE OR REPLACE FUNCTION ukvi_protect_governed_evidence() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'ukvi_engagement_evidence_snapshot'
     AND current_setting('srs.retention_disposal', true) = 'on' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'UKVI governed evidence and decisions are append-only';
END;
$$;

-- Originally 0041_platform_workflow_rows_read_only.sql

-- BL-653 (ADR-043): product (platform) workflow definitions, their versions,
-- steps, transitions, gateways and trigger rules, and platform flag
-- assignments, have tenant_id NULL and are shared by every tenant. Each
-- tenant may read them, but writes only its own rows. Before this, the
-- policies had USING and no WITH CHECK, so a tenant context could update a
-- platform row: one tenant's "Disable" switched a product workflow off for
-- every tenant. Workflow assignment rules also checked only their parent
-- definition, never their own tenant, so one tenant could read and write
-- another tenant's rules on a product workflow.
--
-- Platform rows are seeded by migrations, which run as the owner outside
-- any tenant context (and with BYPASSRLS in deployments).

DROP POLICY IF EXISTS tenant_or_platform_visibility ON "workflow_definition";
CREATE POLICY tenant_or_platform_visibility ON "workflow_definition"
  USING (tenant_id IS NULL OR tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);

DROP POLICY IF EXISTS tenant_or_platform_visibility ON "workflow_definition_version";
CREATE POLICY tenant_or_platform_visibility ON "workflow_definition_version"
  USING (EXISTS (
    SELECT 1 FROM "workflow_definition" wd
    WHERE wd."id" = "workflow_definition_version"."workflow_definition_id"
      AND (wd."tenant_id" IS NULL OR wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "workflow_definition" wd
    WHERE wd."id" = "workflow_definition_version"."workflow_definition_id"
      AND wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid));

DROP POLICY IF EXISTS tenant_or_platform_visibility ON "workflow_step";
CREATE POLICY tenant_or_platform_visibility ON "workflow_step"
  USING (EXISTS (
    SELECT 1 FROM "workflow_definition_version" wdv JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
    WHERE wdv."id" = "workflow_step"."workflow_definition_version_id"
      AND (wd."tenant_id" IS NULL OR wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "workflow_definition_version" wdv JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
    WHERE wdv."id" = "workflow_step"."workflow_definition_version_id"
      AND wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid));

DROP POLICY IF EXISTS tenant_or_platform_visibility ON "workflow_transition";
CREATE POLICY tenant_or_platform_visibility ON "workflow_transition"
  USING (EXISTS (
    SELECT 1 FROM "workflow_definition_version" wdv JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
    WHERE wdv."id" = "workflow_transition"."workflow_definition_version_id"
      AND (wd."tenant_id" IS NULL OR wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "workflow_definition_version" wdv JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
    WHERE wdv."id" = "workflow_transition"."workflow_definition_version_id"
      AND wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid));

DROP POLICY IF EXISTS tenant_or_platform_visibility ON "workflow_decision_gateway";
CREATE POLICY tenant_or_platform_visibility ON "workflow_decision_gateway"
  USING (EXISTS (
    SELECT 1 FROM "workflow_definition_version" wdv JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
    WHERE wdv."id" = "workflow_decision_gateway"."workflow_definition_version_id"
      AND (wd."tenant_id" IS NULL OR wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)))
  WITH CHECK (EXISTS (
    SELECT 1 FROM "workflow_definition_version" wdv JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
    WHERE wdv."id" = "workflow_decision_gateway"."workflow_definition_version_id"
      AND wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid));

-- A tenant's assignment rule may route a step of a product workflow (the
-- definition is platform) or of its own workflow; the rule itself is the
-- tenant's. Platform default rules (tenant_id NULL) are read-only.
DROP POLICY IF EXISTS tenant_or_platform_visibility ON "workflow_assignment_rule";
CREATE POLICY tenant_or_platform_visibility ON "workflow_assignment_rule"
  USING (
    ("workflow_assignment_rule"."tenant_id" IS NULL OR "workflow_assignment_rule"."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
    AND EXISTS (
      SELECT 1 FROM "workflow_definition_version" wdv JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
      WHERE wdv."id" = "workflow_assignment_rule"."workflow_definition_version_id"
        AND (wd."tenant_id" IS NULL OR wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)))
  WITH CHECK (
    "workflow_assignment_rule"."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid
    AND EXISTS (
      SELECT 1 FROM "workflow_definition_version" wdv JOIN "workflow_definition" wd ON wd."id" = wdv."workflow_definition_id"
      WHERE wdv."id" = "workflow_assignment_rule"."workflow_definition_version_id"
        AND (wd."tenant_id" IS NULL OR wd."tenant_id" = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)));

DROP POLICY IF EXISTS tenant_or_platform_visibility ON "workflow_trigger_rule";
CREATE POLICY tenant_or_platform_visibility ON "workflow_trigger_rule"
  USING (tenant_id IS NULL OR tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);

DROP POLICY IF EXISTS tenant_or_platform_visibility ON "feature_flag_assignment";
CREATE POLICY tenant_or_platform_visibility ON "feature_flag_assignment"
  USING (tenant_id IS NULL OR tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);

DROP POLICY IF EXISTS tenant_or_platform_visibility ON "feature_flag_evaluation_log";
CREATE POLICY tenant_or_platform_visibility ON "feature_flag_evaluation_log"
  USING (tenant_id IS NULL OR tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);

-- Originally 0042_enrolment_effective_dating.sql

-- ADR-037 (BL-561, BL-562, BL-564, BL-212): effective-dated changes as
-- valid-time-split versions, read as at a valid time, with their side
-- effects applied on the day they take effect.
--
-- A bitemporal table that accepts effective-dated changes may hold several
-- transaction-current rows for one logical id, provided their valid periods
-- do not overlap. A change closes rows in transaction time only and
-- re-inserts the split periods (bitemporalChange in packages/db/src/temporal.ts);
-- no other column of a row is ever updated. Enrolment adopts this first; the
-- other bitemporal tables follow table by table (BL-567).

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- One shared trigger function for every split-enabled table: an UPDATE may
-- only close a transaction-current row (set recorded_until), nothing else.
-- Retention disposal (ADR-019, BL-291) scrubs content inside its own
-- transaction with srs.retention_disposal set, as the append-only stores do.
CREATE OR REPLACE FUNCTION srs_bitemporal_no_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('srs.retention_disposal', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF OLD.recorded_until IS NULL
     AND NEW.recorded_until IS NOT NULL
     AND (to_jsonb(NEW) - 'recorded_until') = (to_jsonb(OLD) - 'recorded_until') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% is bitemporal: a version may only be closed in transaction time (set recorded_until); record a change as a new version (ADR-037)', TG_TABLE_NAME
    USING ERRCODE = 'check_violation';
END;
$$;

-- ── enrolment ────────────────────────────────────────────────────────────────

DROP INDEX IF EXISTS "enrolment_current_version_unique";
ALTER TABLE "enrolment"
  ADD CONSTRAINT "enrolment_current_no_overlap"
  EXCLUDE USING gist ("tenant_id" WITH =, "id" WITH =, tstzrange("valid_from", "valid_to", '[)') WITH &&)
  WHERE ("recorded_until" IS NULL);

-- One change inserts several versions with the same recorded_at.
DROP INDEX IF EXISTS "enrolment_unique_logical_transaction";
CREATE UNIQUE INDEX "enrolment_unique_logical_transaction"
  ON "enrolment" ("tenant_id", "id", "recorded_at", "valid_from");

-- As-at reads (P-13): current rows by person and by valid period.
CREATE INDEX IF NOT EXISTS "enrolment_current_valid_idx"
  ON "enrolment" ("tenant_id", "id", "valid_from") WHERE "recorded_until" IS NULL;

CREATE TRIGGER "enrolment_bitemporal_no_update"
  BEFORE UPDATE ON "enrolment"
  FOR EACH ROW EXECUTE FUNCTION srs_bitemporal_no_update();

-- ── scheduled_effect ─────────────────────────────────────────────────────────
-- Side effects of an effective-dated change (person status, downstream
-- triggers, delivery flows, terminal listeners, the status event) happen when
-- the change takes effect. Written in the change's transaction; applied at
-- once when effective_at <= now, otherwise by the worker's reconcile sweep.

CREATE TABLE "scheduled_effect" (
  "id"            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  "tenant_id"     uuid        NOT NULL REFERENCES "tenant"("id"),
  "entity_type"   text        NOT NULL,
  "entity_id"     uuid        NOT NULL,
  "version_id"    uuid,
  "change_kind"   text        NOT NULL,
  "change_key"    text        NOT NULL,
  "effective_at"  timestamptz NOT NULL,
  "payload"       jsonb       NOT NULL DEFAULT '{}'::jsonb,
  "applied_at"    timestamptz,
  "cancelled_at"  timestamptz,
  "cancelled_by"  text,
  "cancel_reason" text,
  "attempts"      integer     NOT NULL DEFAULT 0,
  "last_error"    text,
  "created_at"    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "scheduled_effect_not_both" CHECK ("applied_at" IS NULL OR "cancelled_at" IS NULL)
);

CREATE UNIQUE INDEX "scheduled_effect_change_key_idx" ON "scheduled_effect" ("tenant_id", "change_key");
-- The sweep (P-13).
CREATE INDEX "scheduled_effect_due_idx" ON "scheduled_effect" ("tenant_id", "effective_at")
  WHERE "applied_at" IS NULL AND "cancelled_at" IS NULL;
CREATE INDEX "scheduled_effect_entity_idx" ON "scheduled_effect" ("tenant_id", "entity_type", "entity_id");

ALTER TABLE "scheduled_effect" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "scheduled_effect" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "scheduled_effect"
  USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
  WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);
-- An effect is applied or cancelled, never deleted.
REVOKE DELETE, TRUNCATE ON "scheduled_effect" FROM srs_app;

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('scheduled-effect-kind', 'Scheduled Effect Kind', 'srs-internal',
   'What an effective-dated change does when it takes effect (ADR-037)', false)
ON CONFLICT DO NOTHING;
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from")
SELECT vs."id", m.code, m.label, m.sort, NULL
FROM "value_set" vs, (VALUES
  ('status', 'Status change', 10),
  ('arrangement', 'Programme, mode or intensity change', 20),
  ('fee-status', 'Fee status change', 30)
) AS m(code, label, sort)
WHERE vs."set_code" = 'scheduled-effect-kind'
ON CONFLICT DO NOTHING;
INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('scheduled_effect', 'change_kind', 'scheduled-effect-kind')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;

-- ── Rescinding a pending future-dated status change (ADR-037 item 6, BL-565) ──
ALTER TABLE "student_status_case" DROP CONSTRAINT IF EXISTS "student_status_case_status_check";
ALTER TABLE "student_status_case" ADD CONSTRAINT "student_status_case_status_check"
  CHECK ("status_code" IN ('requested', 'approved', 'rejected', 'withdrawn', 'rescinded'));
ALTER TABLE "student_status_case"
  ADD COLUMN "rescinded_at"   timestamptz,
  ADD COLUMN "rescinded_by"   text,
  ADD COLUMN "rescind_reason" text;
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from")
SELECT vs."id", 'rescinded', 'Rescinded before it took effect', 50, NULL
FROM "value_set" vs WHERE vs."set_code" = 'student-status-case-status-code'
ON CONFLICT DO NOTHING;

-- Originally 0043_status_case_retrospective_limit.sql

-- BL-216 (SME-30, A-81): a status change dated further back than
-- statusCase.retrospectiveLimitDays (default 30) needs a reason code and a
-- second status-case:decide holder. The first decider's approval is held here
-- as a proposal, with the funding effect they were shown, until a second
-- person confirms it; only then is the enrolment changed.

ALTER TABLE "student_status_case"
  ADD COLUMN "retrospective_reason_code"  text,
  ADD COLUMN "retrospective_proposed_by"  text,
  ADD COLUMN "retrospective_proposed_at"  timestamptz,
  ADD COLUMN "retrospective_proposal"     jsonb,
  ADD COLUMN "retrospective_confirmed_by" text,
  ADD COLUMN "retrospective_confirmed_at" timestamptz,
  ADD CONSTRAINT "student_status_case_retrospective_second_person"
    CHECK ("retrospective_confirmed_by" IS NULL OR "retrospective_confirmed_by" <> "retrospective_proposed_by");

INSERT INTO "value_set" ("set_code", "display_name", "source", "description", "is_extensible") VALUES
  ('retrospective-change-reason-code', 'Retrospective Change Reason', 'srs-internal',
   'Why a status change is dated further back than the institution''s limit (SME-30). Institutions may add their own reasons.', true)
ON CONFLICT DO NOTHING;
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "description", "sort_order", "active_from")
SELECT vs."id", m.code, m.label, m.description, m.sort, NULL
FROM "value_set" vs, (VALUES
  ('late-notification', 'Told late', 'The student or a department told the registry after the change happened', 10),
  ('attendance-evidence', 'Attendance evidence', 'Engagement or attendance records show the student stopped studying earlier', 20),
  ('administrative-error', 'Administrative error', 'The change was decided on time but not recorded', 30),
  ('appeal-or-complaint-outcome', 'Appeal or complaint outcome', 'An appeal, complaint or OIA outcome requires an earlier date', 40),
  ('regulation-permits', 'Regulations allow it', 'The institution''s regulations allow this date in this case', 50)
) AS m(code, label, description, sort)
WHERE vs."set_code" = 'retrospective-change-reason-code'
ON CONFLICT DO NOTHING;
INSERT INTO "field_value_set" ("entity_name", "field_name", "value_set_code") VALUES
  ('student_status_case', 'retrospective_reason_code', 'retrospective-change-reason-code')
ON CONFLICT ("entity_name", "field_name") DO NOTHING;

-- Originally 0044_repeat_stage_mark_cap.sql

-- SME-59 (BL-180): a repeated stage takes its mark cap from its own academic
-- rule, not the resit cap. Value { cap: number | null }; null = uncapped by
-- decision (the SME-21 starter value).
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "sort_order", "active_from", "source_metadata")
SELECT vs."id", 'repeat-stage-mark-cap', 'Repeat stage mark cap', 250, '2000-01-01T00:00:00Z', jsonb_build_object('domain', 'assessment')
FROM "value_set" vs
WHERE vs."set_code" = 'academic-rule-type-code'
ON CONFLICT DO NOTHING;
