-- 0005_disposal_revision_reason
--
-- BL-291: when core anonymises a person (srs.privacy.person-anonymised), the
-- staff's correction reasons on their attendance revisions are cleared. The
-- revision history stays append-only: only a disposal transaction, one that
-- has set srs.retention_disposal to 'on' for itself, may update it, and no
-- one may delete it.

CREATE OR REPLACE FUNCTION attendance.engagement_protect_revision_history() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND current_setting('srs.retention_disposal', true) = 'on' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'engagement observation revisions are append-only';
END;
$$;
