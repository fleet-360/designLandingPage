-- The link to the CRM (api/_lib/crm.js): a spec request or a deal made from a client's card in the CRM
-- carries that client's id, so the card shows its documents and the client's stage there moves by itself.
ALTER TABLE sales.discovery ADD COLUMN IF NOT EXISTS crm_client_id text;
ALTER TABLE sales.deals     ADD COLUMN IF NOT EXISTS crm_client_id text;
CREATE INDEX IF NOT EXISTS discovery_crm_client_idx ON sales.discovery (crm_client_id) WHERE crm_client_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS deals_crm_client_idx     ON sales.deals (crm_client_id)     WHERE crm_client_id IS NOT NULL;

-- The ROI plan written during the sales call (the live tool), attached to the spec request:
-- { url, name, show }. show: the client's page links to it; false keeps it for the key lines only.
ALTER TABLE sales.discovery ADD COLUMN IF NOT EXISTS roi jsonb;

-- Text messages (api/_lib/sms.js): the same record as the email outbox, for the history of each document.
CREATE TABLE IF NOT EXISTS sales.sms (
    id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at  timestamptz NOT NULL DEFAULT now(),
    entity      text,
    entity_id   uuid,
    kind        text        NOT NULL,
    phone       text        NOT NULL,
    body        text        NOT NULL,
    status      text        NOT NULL DEFAULT 'queued',   -- queued | sent | failed
    error       text
);
CREATE INDEX IF NOT EXISTS sms_entity_idx ON sales.sms (entity, entity_id);
