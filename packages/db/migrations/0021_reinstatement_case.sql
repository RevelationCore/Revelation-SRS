-- BP-02 pre-review F11, delegate review R10 (BL-222): a withdrawal overturned
-- on appeal or by the OIA, or made in error, is reversed through a governed
-- reinstatement case from withdrawn: institution-only, referencing the
-- appeal or correction outcome, decided by a second person. The withdrawal
-- stays in the enrolment's history.
INSERT INTO "value_set_member" ("value_set_id", "code", "display_label", "description", "sort_order")
SELECT vs."id", 'reinstatement', 'Reinstatement after withdrawal', NULL, 70
FROM "value_set" vs WHERE vs."set_code" = 'student-status-case-type-code'
ON CONFLICT DO NOTHING;
