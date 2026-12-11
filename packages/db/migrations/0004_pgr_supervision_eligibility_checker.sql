-- BL-466: separation of duties on PGR supervision approval (BP-03-007).
--
-- Who recorded a nominee's eligibility check was not kept, so approval could
-- not refuse the person who checked. The checker's actor id is recorded with
-- the check; approval refuses a decider who nominated or checked any nominee.
-- Checks recorded before this column existed have no checker (NULL).

ALTER TABLE "pgr_supervisor_nomination"
  ADD COLUMN "eligibility_checked_by" text;
