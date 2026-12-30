-- A client's agreement signed at /sign/... (api/_routes/contracts/pack.js) is signed after them by the company
-- (countersign.js). countersign: who signs for us, where, and who gets the copy. The PDF signed by both is a file of
-- its own; the client's (pdf_file_id) stays as it was.
ALTER TABLE sign.submissions
    ADD COLUMN IF NOT EXISTS countersign          jsonb,
    ADD COLUMN IF NOT EXISTS countersigned_at     timestamptz,
    ADD COLUMN IF NOT EXISTS countersigned_ip     text,
    ADD COLUMN IF NOT EXISTS countersigned_file_id uuid,
    ADD COLUMN IF NOT EXISTS countersigned_sha256 text;
