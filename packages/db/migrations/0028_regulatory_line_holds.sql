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
