-- 0039_record_hold_lifted_by
--
-- BL-186: a hold can now be lifted through the API (an appeal, complaint or
-- ombudsman case closing, an ICO complaint ending), so who lifted it is kept
-- with when.

ALTER TABLE "record_hold" ADD COLUMN "lifted_by" text;
