-- BL-195: record what pre-contract information an offer gave (BP-01-003;
-- BP-01 pre-review F5, delegate review C5; CMA182).
--
-- Each offer version records the terms and conditions version it was made
-- under and a reference to the offer letter sent; acceptance snapshots both,
-- so it is clear what the applicant accepted even after an authorised change
-- creates a new version. Offers made before this migration have none.

ALTER TABLE "admissions_offer"
  ADD COLUMN "terms_version" text,
  ADD COLUMN "offer_letter_ref" text,
  ADD COLUMN "accepted_terms_version" text,
  ADD COLUMN "accepted_offer_letter_ref" text;
