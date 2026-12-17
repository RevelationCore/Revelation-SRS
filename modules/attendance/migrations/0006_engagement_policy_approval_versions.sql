-- 0006_engagement_policy_approval_versions
--
-- BL-468: approving a draft engagement policy records a new version of the
-- same policy version (ADR-013), so a code and number are unique among the
-- current versions only, not across history.
DROP INDEX IF EXISTS attendance."engagement_policy_version_code_number_unique";
CREATE UNIQUE INDEX IF NOT EXISTS "engagement_policy_version_code_number_unique"
  ON attendance."engagement_policy_version" ("tenant_id", "policy_code", "version_number")
  WHERE "recorded_until" IS NULL;
