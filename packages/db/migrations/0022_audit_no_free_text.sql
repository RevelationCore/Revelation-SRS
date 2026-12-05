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
