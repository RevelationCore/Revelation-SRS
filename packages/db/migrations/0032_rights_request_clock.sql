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
