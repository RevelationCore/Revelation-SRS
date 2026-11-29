-- 0023_audit_hash_chain
--
-- BL-286 (BP-08 review R08-7, condition C9): the audit trail's tamper evidence
-- was partial. The hash covered six fields, so before and after values,
-- reasons and correlation could be changed undetected; the chain head was read
-- without a lock, so concurrent writes forked the chain; nothing verified it;
-- and a seal took the last row after its start with no upper bound.
--
-- From here the database builds the chain itself, so no insert path can skip
-- or forge it:
--   - every row has a chain_seq, gap-free within its chain (one chain per
--     tenant, and the platform chain for NULL-tenant rows);
--   - a BEFORE INSERT trigger takes a per-chain advisory lock, links the
--     previous row's hash and hashes the canonical full row (hash_version 2);
--   - audit_verify_chain and audit_verify_seals report gaps, broken links,
--     altered rows and seals that no longer match.
-- Rows written before this migration keep their version-1 hashes (or none):
-- they are numbered in time order and checked for gaps only, a sealed legacy
-- range. Anchoring outside the database is the worker's job: it logs each
-- chain head and each seal to the log stack.
--
-- A new audit_record column must be added to audit_record_canonical under a
-- new hash_version; apps/api/test/audit-hash-chain.int.test.ts fails until it is.

ALTER TABLE "audit_record"
  ADD COLUMN "chain_seq" bigint,
  ADD COLUMN "hash_version" smallint;

-- The owner numbers the existing rows of every chain: RLS is forced on this
-- table, so lift it for the backfill only.
ALTER TABLE "audit_record" NO FORCE ROW LEVEL SECURITY;
WITH ordered AS (
  SELECT "id", row_number() OVER (PARTITION BY "tenant_id" ORDER BY "occurred_at", "id") AS seq
  FROM "audit_record"
)
UPDATE "audit_record" a
SET "chain_seq" = o.seq,
    "hash_version" = CASE WHEN a."record_hash" IS NULL THEN NULL ELSE 1 END
FROM ordered o
WHERE a."id" = o."id";
ALTER TABLE "audit_record" FORCE ROW LEVEL SECURITY;

ALTER TABLE "audit_record" ALTER COLUMN "chain_seq" SET NOT NULL;

CREATE UNIQUE INDEX "audit_record_chain_seq_idx"
  ON "audit_record" ((COALESCE("tenant_id", '00000000-0000-0000-0000-000000000000'::uuid)), "chain_seq");

-- The canonical text of a row (hash_version 2): every column but record_hash,
-- with the time in UTC to the microsecond, so the text does not depend on the
-- session's time zone. jsonb's text form is deterministic (keys in a fixed
-- order), including the nested before and after values.
CREATE OR REPLACE FUNCTION audit_record_canonical(r "audit_record") RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'hashVersion',        2,
    'id',                 r."id",
    'tenantId',           r."tenant_id",
    'chainSeq',           r."chain_seq",
    'previousRecordHash', r."previous_record_hash",
    'entityType',         r."entity_type",
    'entityId',           r."entity_id",
    'fieldName',          r."field_name",
    'beforeValue',        r."before_value",
    'afterValue',         r."after_value",
    'actionType',         r."action_type",
    'actorType',          r."actor_type",
    'actorId',            r."actor_id",
    'actorDisplayName',   r."actor_display_name",
    'occurredAt',         to_char(r."occurred_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'correlationId',      r."correlation_id",
    'workflowInstanceId', r."workflow_instance_id",
    'reasonCode',         r."reason_code",
    'reasonText',         r."reason_text",
    'sourceEntityType',   r."source_entity_type",
    'sourceEntityId',     r."source_entity_id"
  )::text
$$;

CREATE OR REPLACE FUNCTION audit_record_hash(r "audit_record") RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT encode(sha256(convert_to(audit_record_canonical(r), 'UTF8')), 'hex')
$$;

-- Serialised per chain: the lock is held to the end of the transaction, so the
-- next writer of the same chain reads this row as the head. Runs as the
-- inserting role, so it sees the chain the RLS policies let that role write.
-- Whatever the caller supplied for the chain columns is overwritten.
CREATE OR REPLACE FUNCTION audit_record_chain() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  chain uuid := COALESCE(NEW."tenant_id", '00000000-0000-0000-0000-000000000000'::uuid);
  head_seq bigint;
  head_hash text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('audit_record_chain:' || chain::text, 0));
  SELECT "chain_seq", "record_hash" INTO head_seq, head_hash
  FROM "audit_record"
  WHERE COALESCE("tenant_id", '00000000-0000-0000-0000-000000000000'::uuid) = chain
  ORDER BY "chain_seq" DESC
  LIMIT 1;
  NEW."chain_seq" := COALESCE(head_seq, 0) + 1;
  NEW."previous_record_hash" := head_hash;
  NEW."hash_version" := 2;
  NEW."record_hash" := audit_record_hash(NEW);
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS "audit_record_chain" ON "audit_record";
CREATE TRIGGER "audit_record_chain" BEFORE INSERT ON "audit_record"
  FOR EACH ROW EXECUTE FUNCTION audit_record_chain();

-- Every problem in one chain, in order: a missing row (a gap in chain_seq), a
-- row whose previous hash is not the row before's hash, a row whose content no
-- longer matches its hash, or a legacy row after version-2 rows. NULL is the
-- platform chain. Reads through RLS, so run it in the chain's context.
CREATE OR REPLACE FUNCTION audit_verify_chain(p_tenant uuid) RETURNS TABLE (chain_seq bigint, problem text)
LANGUAGE sql STABLE AS $$
  WITH c AS (
    SELECT a AS rec, a."chain_seq" AS seq, a."hash_version" AS version, a."previous_record_hash" AS previous, a."record_hash" AS hash,
           lag(a."chain_seq")    OVER w AS prev_seq,
           lag(a."record_hash")  OVER w AS prev_hash,
           lag(a."hash_version") OVER w AS prev_version
    FROM "audit_record" a
    WHERE COALESCE(a."tenant_id", '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE(p_tenant, '00000000-0000-0000-0000-000000000000'::uuid)
    WINDOW w AS (ORDER BY a."chain_seq")
  )
  SELECT seq, problem FROM (
    SELECT seq, CASE
      WHEN seq <> COALESCE(prev_seq, 0) + 1                                    THEN 'gap'
      WHEN version = 2 AND previous IS DISTINCT FROM prev_hash                 THEN 'link'
      WHEN version = 2 AND hash IS DISTINCT FROM audit_record_hash(rec)        THEN 'altered'
      WHEN version IS DISTINCT FROM 2 AND prev_version = 2                     THEN 'legacy-after-chain'
    END AS problem
    FROM c
  ) x
  WHERE problem IS NOT NULL
  ORDER BY seq
$$;

-- A seal attests the chain head at its range end: the last row (by chain_seq)
-- that occurred before range_end, and that row's hash.
ALTER TABLE "audit_partition_seal"
  ADD COLUMN "last_chain_seq" bigint,
  ADD COLUMN "last_record_hash" text;

CREATE OR REPLACE FUNCTION audit_seal_hash(p_tenant uuid, p_start timestamptz, p_end timestamptz, p_seq bigint, p_hash text) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT encode(sha256(convert_to(jsonb_build_object(
    'tenantId',       p_tenant,
    'rangeStart',     to_char(p_start AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'rangeEnd',       to_char(p_end   AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    'lastChainSeq',   p_seq,
    'lastRecordHash', p_hash
  )::text, 'UTF8')), 'hex')
$$;

-- Every seal of a tenant that no longer matches: its row is gone or changed,
-- or its own hash does not recompute. Seals made before this migration
-- (last_chain_seq NULL) are legacy and not checked.
CREATE OR REPLACE FUNCTION audit_verify_seals(p_tenant uuid) RETURNS TABLE (seal_id uuid, problem text)
LANGUAGE sql STABLE AS $$
  SELECT id, problem FROM (
    SELECT s."id", s."range_end", CASE
      WHEN s."seal_hash" IS DISTINCT FROM audit_seal_hash(s."tenant_id", s."range_start", s."range_end", s."last_chain_seq", s."last_record_hash") THEN 'seal-altered'
      WHEN s."last_chain_seq" = 0                                                                                                              THEN NULL
      WHEN a."id" IS NULL                                                                                                                      THEN 'row-missing'
      -- The stored hash, and for a version-2 row the hash recomputed from its content.
      WHEN a."record_hash" IS DISTINCT FROM s."last_record_hash"
        OR (a."hash_version" = 2 AND audit_record_hash(a) IS DISTINCT FROM s."last_record_hash")                                              THEN 'row-altered'
    END AS problem
    FROM "audit_partition_seal" s
    LEFT JOIN "audit_record" a ON a."tenant_id" = s."tenant_id" AND a."chain_seq" = s."last_chain_seq"
    WHERE s."tenant_id" = p_tenant AND s."last_chain_seq" IS NOT NULL
  ) x
  WHERE problem IS NOT NULL
  ORDER BY range_end
$$;

-- Seals are append-only too, like the rows they attest.
REVOKE UPDATE, DELETE, TRUNCATE ON "audit_partition_seal" FROM srs_app;
