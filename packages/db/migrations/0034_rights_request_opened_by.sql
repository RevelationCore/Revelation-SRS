-- 0034_rights_request_opened_by
--
-- BL-481 (BP-08 delegate review N-3, condition C6): who opened an
-- individual-rights request, so a refusal, a partial grant, an erasure or a
-- restriction is decided by someone else. Null for requests opened before
-- this migration, which no rule then compares.

ALTER TABLE "individual_rights_request"
  ADD COLUMN "opened_by" text;
