-- BL-732 (SME-80): the UKVI report clock runs from the date the sponsor knew
-- of the change (Doc 2 v10/2026 table 7.5 rows g and i) or agreed to it
-- (row f), never from the effective date. The alert records that date.
ALTER TABLE "ukvi_compliance_alert" ADD COLUMN "sponsor_aware_on" date;

-- BL-728 (SME-76, ADR-041 item 7): a missed restriction-statutory-release
-- deadline escalates to regulatory-officer, which owns the regulator
-- relationship, instead of tenant-administrator. Only the platform row is
-- changed, and only while it still holds the seeded value, so a tenant's own
-- choice is kept. (Migration 0002's comment describes the original seed.)
UPDATE "value_set_member" m
SET "source_metadata" = jsonb_set(m."source_metadata", '{escalateToRoleCode}', '"regulatory-officer"')
FROM "value_set" vs
WHERE vs."id" = m."value_set_id" AND vs."set_code" = 'case-deadline-type-code'
  AND m."code" = 'restriction-statutory-release' AND m."tenant_id" IS NULL
  AND m."source_metadata" ->> 'escalateToRoleCode' = 'tenant-administrator';
