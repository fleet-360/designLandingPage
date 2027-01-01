-- The MCP server (/api/mcp, api/_lib/mcp/): Claude works in this system for a person who signed in and
-- approved it. Nothing here is used until MCP_ENABLED=1 is set.
CREATE SCHEMA IF NOT EXISTS mcp;

-- One connection: who approved it, for which app, how far it may go, until when.
CREATE TABLE IF NOT EXISTS mcp.grants (
    id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at    timestamptz NOT NULL DEFAULT now(),
    client_name   text        NOT NULL,                 -- the app's name as it registered ("Claude")
    client_hash   text        NOT NULL,                 -- sha256 of its client_id
    kind          text        NOT NULL CHECK (kind IN ('admin', 'crm')),
    user_name     text        NOT NULL,                 -- shown in the history of every change
    username      text        NOT NULL,
    email         text        NOT NULL DEFAULT '',
    manager       boolean     NOT NULL DEFAULT false,
    can_write     boolean     NOT NULL DEFAULT false,
    resource      text        NOT NULL,                 -- the server address the connection is for
    fingerprint   text        NOT NULL,                 -- changes with the password / secret it was made with
    expires_at    timestamptz NOT NULL,
    last_used_at  timestamptz,
    revoked_at    timestamptz,
    revoked_by    text
);

-- Authorization codes and tokens: only their sha256 is kept.
CREATE TABLE IF NOT EXISTS mcp.codes (
    hash            text        PRIMARY KEY,
    grant_id        uuid        NOT NULL REFERENCES mcp.grants (id) ON DELETE CASCADE,
    redirect_uri    text        NOT NULL,
    code_challenge  text        NOT NULL,
    expires_at      timestamptz NOT NULL,
    used_at         timestamptz
);
CREATE TABLE IF NOT EXISTS mcp.tokens (
    hash        text        PRIMARY KEY,
    grant_id    uuid        NOT NULL REFERENCES mcp.grants (id) ON DELETE CASCADE,
    kind        text        NOT NULL CHECK (kind IN ('access', 'refresh')),
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz                             -- a refresh token is good once
);
CREATE INDEX IF NOT EXISTS tokens_grant_idx ON mcp.tokens (grant_id);

-- A step that mails, charges, cancels or deletes runs only with the token its preview returned.
CREATE TABLE IF NOT EXISTS mcp.confirmations (
    hash          text        PRIMARY KEY,
    grant_id      uuid        NOT NULL REFERENCES mcp.grants (id) ON DELETE CASCADE,
    tool          text        NOT NULL,
    args_hash     text        NOT NULL,
    preview_hash  text        NOT NULL,
    expires_at    timestamptz NOT NULL,
    used_at       timestamptz
);

-- Every change asked for through the MCP, written before it runs and finished with what came of it.
CREATE TABLE IF NOT EXISTS mcp.calls (
    id           bigserial   PRIMARY KEY,
    at           timestamptz NOT NULL DEFAULT now(),
    grant_id     uuid,
    user_name    text        NOT NULL,
    client_name  text        NOT NULL DEFAULT '',
    tool         text        NOT NULL,
    args         jsonb       NOT NULL DEFAULT '{}',
    args_hash    text        NOT NULL DEFAULT '',
    status       text        NOT NULL DEFAULT 'started' CHECK (status IN ('started', 'done', 'failed')),
    result       jsonb,
    error        text,
    finished_at  timestamptz
);
CREATE INDEX IF NOT EXISTS calls_at_idx ON mcp.calls (at DESC);
