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
