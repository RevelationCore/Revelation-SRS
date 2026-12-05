-- 0026_event_outbox
--
-- ADR-038 decision 1 (BL-570): one generic transactional outbox for domain
-- events. workflow_event_outbox becomes event_outbox, with the ordering and
-- envelope columns the relay needs:
--   seq             publish order (identity)
--   partition_key   the catalogue's ordering key, for example the personId;
--                   the tenant id when the catalogue gives none
--   occurred_at     when the fact occurred
--   valid_at        the fact's valid time (ADR-037)
--   causation_id    the event or command that caused this one
--   subject_suffix  the final subject token for a consumer-addressed event
-- The row id stays the event id. RLS and its policy move with the table.

ALTER TABLE "workflow_event_outbox" RENAME TO "event_outbox";

ALTER TABLE "event_outbox"
  ADD COLUMN "seq" bigint GENERATED ALWAYS AS IDENTITY,
  ADD COLUMN "partition_key" text,
  ADD COLUMN "occurred_at" timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN "valid_at" timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN "causation_id" text,
  ADD COLUMN "subject_suffix" text;

-- Rows already saved keep their creation time and order by tenant. RLS is
-- forced, so lift it for the owner's backfill only.
ALTER TABLE "event_outbox" NO FORCE ROW LEVEL SECURITY;
UPDATE "event_outbox" SET "partition_key" = "tenant_id"::text, "occurred_at" = "created_at", "valid_at" = "created_at";
ALTER TABLE "event_outbox" FORCE ROW LEVEL SECURITY;

ALTER TABLE "event_outbox" ALTER COLUMN "partition_key" SET NOT NULL;
ALTER TABLE "event_outbox" ADD CONSTRAINT "event_outbox_seq_key" UNIQUE ("seq");
ALTER TABLE "event_outbox" ADD CONSTRAINT "event_outbox_subject_suffix_token"
  CHECK ("subject_suffix" IS NULL OR "subject_suffix" ~ '^[a-z0-9][a-z0-9-]*$');

DROP INDEX IF EXISTS "workflow_event_outbox_unpublished_idx";
CREATE INDEX "event_outbox_unpublished_idx" ON "event_outbox" ("tenant_id", "seq") WHERE "published_at" IS NULL;
-- Published rows are purged after EVENT_OUTBOX_RETENTION_DAYS (ADR-038 decision 3).
CREATE INDEX "event_outbox_published_idx" ON "event_outbox" ("published_at") WHERE "published_at" IS NOT NULL;
