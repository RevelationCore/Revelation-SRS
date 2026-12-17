-- SME-50 (BL-576): a continuing SLC-funded student's annual re-registration
-- queues one SLC attendance confirmation for the year. At most one per
-- enrolment per year, however often the registration is confirmed again.
CREATE UNIQUE INDEX "enrolment_downstream_trigger_slc_reregistration_uq"
  ON "enrolment_downstream_trigger" ("tenant_id", "enrolment_id", ("payload_summary"->>'academicYear'))
  WHERE "trigger_type_code" = 'slc-confirmation' AND "payload_summary"->>'reason' = 're-registration';
