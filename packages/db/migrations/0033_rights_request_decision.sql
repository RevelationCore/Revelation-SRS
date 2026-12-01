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
