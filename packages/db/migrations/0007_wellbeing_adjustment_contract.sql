-- BL-399 (SME-7, ADR-033): before go-live a tenant must have some route to
-- record an approved adjustment. The wellbeing route is declared by an enabled
-- registration of this contract for the tenant (the hand-off ADR-029 secures
-- with the srs-wellbeing-svc-<tenant> client); core never asks Keycloak.
INSERT INTO "integration_contract" ("contract_id", "display_name", "owner_module_code", "direction_code", "pattern_type", "current_contract_version", "data_classification_code")
VALUES ('wellbeing-adjustment-handoff.v1', 'Wellbeing adjustment hand-off', 'wellbeing', 'inbound', 'api', '1.0.0', 'sensitive')
ON CONFLICT ("contract_id") DO NOTHING;
