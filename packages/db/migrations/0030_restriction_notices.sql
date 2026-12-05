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
