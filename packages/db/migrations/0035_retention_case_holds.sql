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
