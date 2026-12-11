-- BL-191: separate verifying condition evidence from deciding the condition
-- (BP-01-004; BP-01 pre-review F1, delegate review C1).
--
-- Staff-recorded evidence is now always recorded unverified and verified by a
-- separate action, which records who verified it and when; a trusted feed
-- (UCAS results) records itself as the verifier. A condition is decided met
-- only on evidence someone other than the decider verified. Evidence already
-- marked verified was verified by whoever recorded it, so it keeps that
-- person as its verifier.

ALTER TABLE "condition_evidence"
  ADD COLUMN "verified_by" text,
  ADD COLUMN "verified_at" timestamptz;

UPDATE "condition_evidence" SET "verified_by" = "received_by", "verified_at" = "received_at" WHERE "verified";

ALTER TABLE "condition_evidence"
  ADD CONSTRAINT "condition_evidence_verification_ck"
  CHECK ("verified" = ("verified_by" IS NOT NULL) AND ("verified_by" IS NULL) = ("verified_at" IS NULL));
