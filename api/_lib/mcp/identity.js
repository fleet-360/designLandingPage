// Who connects: the site's admin (everything), or, with MCP_CRM_LOGIN=1, a sales person with their CRM
// sign-in (the sales screens only, as from the CRM).
import { createHmac } from "node:crypto";
import { query } from "../db.js";
import { requireAdminConfigured } from "../auth.js";
import { clientIp, HttpError, sameSecret } from "../http.js";
import { ticketIdentity } from "../crm.js";
import { setSession } from "../session.js";
import { crmLoginAllowed } from "./config.js";

const MAX_FAILURES = 10;
const person = (v) => String(v || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60);

// The same limit and table as /api/auth/login: 10 failures from one address in 15 minutes
async function limited(ip) {
  const { rows } = await query("SELECT count(*)::int AS n FROM pay.login_failures WHERE ip = $1 AND at > now() - interval '15 minutes'", [ip]);
  if (rows[0].n >= MAX_FAILURES) throw new HttpError(429, "too_many_attempts");
}
async function refused(ip) {
  await query("INSERT INTO pay.login_failures (ip) VALUES ($1)", [ip]);
  await new Promise((r) => setTimeout(r, 600));
  throw new HttpError(401, "bad_credentials");
}

/** The approval form's sign-in -> { kind, name, username, email, manager } */
export async function signIn(req, { as, user, password, name }) {
  requireAdminConfigured();
  const ip = clientIp(req);
  await limited(ip);
  const username = String(user || "").trim().toLowerCase();
  if (as === "crm") {
    if (!crmLoginAllowed()) throw new HttpError(403, "crm_login_off");
    const who = await crmSignIn(username, String(password || ""));
    return who || refused(ip);
  }
  const ok = [sameSecret(username, String(process.env.PAY_ADMIN_USER).trim().toLowerCase()), sameSecret(String(password || ""), process.env.PAY_ADMIN_PASSWORD)];
  if (!ok[0] || !ok[1]) return refused(ip);
  // one admin account for several people: the name is what they typed, and it goes on every change
  if (person(name).length < 2) throw new HttpError(400, "name_missing");
  return { kind: "admin", name: person(name), username, email: "", manager: true };
}

// The CRM checks the password and signs who it is, as it does when a client's card opens our screens
async function crmSignIn(username, password) {
  if (!username || !password) return null;
  const fn = async (fnName, body) => {
    const r = await fetch(String(process.env.CRM_EVENTS_URL).replace(/[^/]+\/?$/, fnName), {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    if (!r || r.status >= 500) throw new HttpError(502, "crm_unavailable");
    return r.ok ? r.json().catch(() => ({})) : null;
  };
  const session = await fn("backofficeSession", { username, password });
  if (!session?.token) return null;
  const who = ticketIdentity((await fn("salesLink", { token: session.token, action: "ticket" }))?.ticket);
  return who && { kind: "crm", name: who.user, username: who.username, email: who.email, manager: who.manager };
}

/** The name every change is written under, in the same history the screens write */
export const authorOf = (grant) => `${grant.user_name} (Claude)`;

/** The headers that make a grant's call to our own routes the same as that person's from the screens */
export function headersFor(grant) {
  if (grant.kind === "admin") {
    let cookie = "";
    setSession({ setHeader: (_k, v) => { cookie = String(v).split(";")[0]; } }, authorOf(grant));
    return { cookie };
  }
  const body = Buffer.from(JSON.stringify({
    u: grant.username, n: authorOf(grant), e: grant.email, exp: Date.now() + 120_000, ...(grant.manager && { a: 1 }),
  })).toString("base64url");
  return { "x-crm-ticket": `${body}.${createHmac("sha256", process.env.CRM_LINK_SECRET).update(body).digest("base64url")}` };
}
