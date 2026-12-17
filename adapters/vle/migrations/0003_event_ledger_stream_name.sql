-- 0003_event_ledger_stream_name
--
-- ADR-042 (BL-605): the connector reads VLE_EVENTS, not SRS_EVENTS. A stream
-- sequence number means something only in its own stream, so the ledger
-- records which stream it came from, and resuming reads only that stream's
-- rows. Rows from before have no stream name and are ignored for resuming;
-- a replay is absorbed by event id.

ALTER TABLE vle_connector.vle_event_ledger ADD COLUMN IF NOT EXISTS stream_name text;
