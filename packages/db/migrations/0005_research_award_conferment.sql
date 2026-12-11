-- BL-436: a research award is conferred under the conferment authority, with
-- the checks of the taught path (ADR-023: "the same award-conferral
-- authority used for taught awards"). Its conferment is recorded in the same
-- immutable register, with the delegated authority it was made under: an
-- award_conferment names either the taught recommendation or the PGR
-- completion case it confers, never both.

ALTER TABLE "award_conferment"
  ALTER COLUMN "recommendation_id" DROP NOT NULL,
  ADD COLUMN "completion_case_id" uuid UNIQUE REFERENCES "pgr_completion_case" ("id"),
  ADD CONSTRAINT "award_conferment_one_source" CHECK (num_nonnulls("recommendation_id", "completion_case_id") = 1);
