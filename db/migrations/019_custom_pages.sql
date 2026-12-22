-- Custom contracts: a whole HTML page kept with the forms and served at its own hidden address
-- (/<slug>, see api/_routes/contracts/page.js), instead of a file in the repo.

ALTER TABLE sign.forms
    ADD COLUMN kind text NOT NULL DEFAULT 'form' CHECK (kind IN ('form', 'custom')),
    ADD COLUMN slug text UNIQUE,
    ADD COLUMN html text,
    ADD CONSTRAINT forms_custom_check CHECK (
        CASE kind WHEN 'custom' THEN slug IS NOT NULL AND html IS NOT NULL ELSE slug IS NULL AND html IS NULL END);
