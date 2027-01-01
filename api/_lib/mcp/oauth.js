// OAuth 2.1 for the MCP server: what Claude needs to connect (registration, PKCE, rotating refresh tokens),
// on top of the site's own sign-in. Codes and tokens are random and kept only as hashes.
// Claude registers itself and we keep nothing for it: its client_id is its name and return addresses, signed.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { query, transaction } from "../db.js";
import { HttpError, sameSecret } from "../http.js";
import { crmConfigured } from "../crm.js";

export const ACCESS_SECONDS = 60 * 60;
const REFRESH_DAYS = 30;
const CODE_SECONDS = 120;
const GRANT_DAYS = { admin: 90, crm: 30 };
const REUSE_GRACE_SECONDS = 60;       // the answer with the new token got lost and the app asks again

export const sha256 = (v) => createHash("sha256").update(String(v)).digest("hex");
const random = (prefix) => `${prefix}${randomBytes(32).toString("base64url")}`;

function key(purpose) {
  const base = process.env.PAY_SESSION_SECRET || process.env.PAY_LINK_SECRET || "";
  if (!base) throw new HttpError(503, "not_configured");
  return createHash("sha256").update(`mcp:${purpose}:${base}`).digest();
}
const sign = (purpose, text) => createHmac("sha256", key(purpose)).update(text).digest("base64url");

// What a connection was made with. Changing the admin's password (or the CRM's shared secret) changes it,
// and every connection made before stops working.
export const fingerprintOf = (kind) => sign("grant", kind === "admin"
  ? `admin:${process.env.PAY_ADMIN_USER}:${process.env.PAY_ADMIN_PASSWORD}` : `crm:${process.env.CRM_LINK_SECRET}`);

// ---- Return addresses: Claude's own, and this computer's (Claude Code, the MCP inspector) ----

const HOSTED = ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback"];

export function parseRedirect(uri) {
  try {
    const u = new URL(String(uri));
    if (u.hash || u.username || u.password) return null;
    if (HOSTED.includes(u.href)) return u;
    if (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) return u;
  } catch { /* not an address */ }
  return null;
}

// the same address; for this computer the port is free, as the app picks one at each sign-in (RFC 8252)
function sameRedirect(registered, given) {
  if (registered === given) return true;
  const a = parseRedirect(registered);
  const b = parseRedirect(given);
  if (!a || !b || a.protocol !== "http:" || b.protocol !== "http:") return false;
  return a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search;
}

// ---- Registration (RFC 7591) ----

export function registerClient(body) {
  const uris = Array.isArray(body?.redirect_uris) ? body.redirect_uris.map(String) : [];
  if (!uris.length || uris.length > 5 || uris.some((u) => u.length > 300 || !parseRedirect(u))) throw new HttpError(400, "invalid_redirect_uri");
  const name = String(body.client_name || "Claude").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60) || "Claude";
  const text = Buffer.from(JSON.stringify({ n: name, r: uris })).toString("base64url");
  return {
    client_id: `${text}.${sign("client", text)}`,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: name,
    redirect_uris: uris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

// -> { name, redirects } or null for an id we did not give out
export function readClient(clientId) {
  const [text, sig, more] = String(clientId || "").split(".");
  if (!text || !sig || more !== undefined || text.length > 4000) return null;
  const expected = Buffer.from(sign("client", text));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const c = JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
    return { name: c.n, redirects: c.r };
  } catch { return null; }
}

// ---- The authorization request ----

export const AUTHORIZE_FIELDS = ["client_id", "redirect_uri", "response_type", "state", "code_challenge", "code_challenge_method", "scope", "resource"];

// Checks the request. Throws only while the return address is not known to be the app's own; any later
// problem is returned as { error } so the page can send it back there.
export function checkAuthorize(p, resource) {
  const client = readClient(p.client_id);
  if (!client) throw new HttpError(400, "invalid_client");
  const redirect = parseRedirect(p.redirect_uri);
  if (!redirect || !client.redirects.some((r) => sameRedirect(r, String(p.redirect_uri)))) throw new HttpError(400, "invalid_redirect_uri");
  let error = null;
  if (p.response_type !== "code") error = "unsupported_response_type";
  else if (p.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(String(p.code_challenge || ""))) error = "invalid_request";
  else if (p.resource && String(p.resource).replace(/\/+$/, "") !== resource) error = "invalid_target";
  return { client, redirect, error, local: redirect.protocol === "http:" };
}

export function backTo(redirectUri, params) {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v) u.searchParams.set(k, v);
  return u.href;
}

// The person signed in and approved -> the code the app exchanges for tokens
export async function approve(p, client, who, canWrite, resource) {
  const code = random("pac_");
  await transaction(async (db) => {
    const g = await db.query(
      `INSERT INTO mcp.grants (client_name, client_hash, kind, user_name, username, email, manager, can_write, resource, fingerprint, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now() + make_interval(days => $11)) RETURNING id`,
      [client.name, sha256(p.client_id), who.kind, who.name, who.username, who.email || "", Boolean(who.manager), Boolean(canWrite), resource,
        fingerprintOf(who.kind), GRANT_DAYS[who.kind]]);
    await db.query(
      `INSERT INTO mcp.codes (hash, grant_id, redirect_uri, code_challenge, expires_at)
       VALUES ($1,$2,$3,$4, now() + make_interval(secs => $5))`,
      [sha256(code), g.rows[0].id, String(p.redirect_uri), String(p.code_challenge), CODE_SECONDS]);
  });
  return code;
}

// ---- Tokens ----

async function issue(db, grant) {
  const access = random("pat_");
  const refresh = random("par_");
  await db.query(
    `INSERT INTO mcp.tokens (hash, grant_id, kind, expires_at) VALUES
       ($1, $3, 'access', now() + make_interval(secs => $4)),
       ($2, $3, 'refresh', LEAST(now() + make_interval(days => $5), $6))`,
    [sha256(access), sha256(refresh), grant.id, ACCESS_SECONDS, REFRESH_DAYS, grant.expires_at]);
  await db.query("DELETE FROM mcp.tokens WHERE grant_id = $1 AND expires_at < now() - interval '1 day'", [grant.id]);
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_SECONDS, refresh_token: refresh, scope: grant.can_write ? "read write" : "read" };
}

const live = (g) => g && !g.revoked_at && new Date(g.expires_at) > new Date()
  && (g.kind !== "crm" || crmConfigured()) && sameSecret(g.fingerprint, fingerprintOf(g.kind));
const revoke = (db, id, by) => db.query("UPDATE mcp.grants SET revoked_at = COALESCE(revoked_at, now()), revoked_by = COALESCE(revoked_by, $2) WHERE id = $1", [id, by]);
const bad = () => new HttpError(400, "invalid_grant");

/** POST token: a code or a refresh token -> new tokens. Throws HttpError(400, <OAuth error code>). */
export async function exchange(p) {
  if (!readClient(p.client_id)) throw new HttpError(401, "invalid_client");
  const clientHash = sha256(p.client_id);
  const out = await transaction(async (db) => {
    if (p.grant_type === "authorization_code") {
      const c = (await db.query("SELECT * FROM mcp.codes WHERE hash = $1 FOR UPDATE", [sha256(p.code || "")])).rows[0];
      if (!c) return null;
      const g = (await db.query("SELECT * FROM mcp.grants WHERE id = $1", [c.grant_id])).rows[0];
      // a code used twice may have been stolen: whatever it gave stops working
      if (c.used_at) { await revoke(db, c.grant_id, "code reused"); return null; }
      const verifier = createHash("sha256").update(String(p.code_verifier || "")).digest("base64url");
      if (new Date(c.expires_at) < new Date() || g.client_hash !== clientHash || c.redirect_uri !== String(p.redirect_uri || "")
        || !sameSecret(verifier, c.code_challenge) || !live(g) || !targets(p, g)) return null;
      await db.query("UPDATE mcp.codes SET used_at = now() WHERE hash = $1", [c.hash]);
      return issue(db, g);
    }
    if (p.grant_type === "refresh_token") {
      const t = (await db.query("SELECT *, used_at < now() - make_interval(secs => $2) AS reused FROM mcp.tokens WHERE hash = $1 AND kind = 'refresh' FOR UPDATE",
        [sha256(p.refresh_token || ""), REUSE_GRACE_SECONDS])).rows[0];
      if (!t) return null;
      const g = (await db.query("SELECT * FROM mcp.grants WHERE id = $1", [t.grant_id])).rows[0];
      if (t.reused) { await revoke(db, g.id, "refresh token reused"); return null; }
      if (new Date(t.expires_at) < new Date() || g.client_hash !== clientHash || !live(g) || !targets(p, g)) return null;
      await db.query("UPDATE mcp.tokens SET used_at = COALESCE(used_at, now()) WHERE hash = $1", [t.hash]);
      return issue(db, g);
    }
    throw new HttpError(400, "unsupported_grant_type");
  });
  if (!out) throw bad();     // after the commit, so that a revocation above is kept
  return out;
}

const targets = (p, g) => !p.resource || String(p.resource).replace(/\/+$/, "") === g.resource;

// RFC 7009: whatever token it is, its connection ends. Unknown tokens are fine too.
export async function revokeToken(token) {
  await query(`UPDATE mcp.grants SET revoked_at = COALESCE(revoked_at, now()), revoked_by = COALESCE(revoked_by, 'the app')
                WHERE id = (SELECT grant_id FROM mcp.tokens WHERE hash = $1)`, [sha256(token || "")]);
}

// The bearer token of a call -> its grant, or null
export async function grantOf(req, resource) {
  const m = /^Bearer\s+(pat_[A-Za-z0-9_-]{20,})$/i.exec(String(req.headers.authorization || ""));
  if (!m) return null;
  const g = (await query(
    `SELECT g.* FROM mcp.tokens t JOIN mcp.grants g ON g.id = t.grant_id
      WHERE t.hash = $1 AND t.kind = 'access' AND t.expires_at > now()`, [sha256(m[1])])).rows[0];
  if (!live(g) || g.resource !== resource) return null;
  if (!g.last_used_at || Date.now() - new Date(g.last_used_at) > 60_000) await query("UPDATE mcp.grants SET last_used_at = now() WHERE id = $1", [g.id]);
  return g;
}
