-- Conference registrations (api/_lib/conferences.js). The conference landing pages
-- (fleet-360/Pro-Conferences-Landing-Page) send every RSVP here; the admin sees them at /contracts/conferences.
-- The landing page's server also ticks what it sent (confirmation email, the three reminders).
CREATE SCHEMA IF NOT EXISTS conf;

CREATE TABLE IF NOT EXISTS conf.registrations (
    id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at       timestamptz NOT NULL DEFAULT now(),
    event            text        NOT NULL,              -- the landing page's key, e.g. "industry"
    event_name       text        NOT NULL,              -- "המפעל בעידן ה-AI"
    attending        boolean     NOT NULL,
    name             text        NOT NULL,
    company          text        NOT NULL DEFAULT '',
    role             text        NOT NULL DEFAULT '',
    size             text        NOT NULL DEFAULT '',   -- number of employees, as chosen on the form
    count            text        NOT NULL DEFAULT '',   -- how many people are coming
    phone            text        NOT NULL,
    email            text        NOT NULL,
    updates          boolean     NOT NULL DEFAULT false,
    source           text        NOT NULL DEFAULT '',   -- which form on the page
    confirmation_at  timestamptz,
    reminder1_at     timestamptz,
    reminder2_at     timestamptz,
    reminder3_at     timestamptz,
    crm_at           timestamptz,                       -- the CRM accepted the "conference_registered" event
    crm_error        text
);
CREATE INDEX IF NOT EXISTS registrations_event_idx ON conf.registrations (event, created_at DESC);
