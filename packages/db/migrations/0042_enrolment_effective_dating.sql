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
