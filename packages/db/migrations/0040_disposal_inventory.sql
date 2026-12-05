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
