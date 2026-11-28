// The link to the CRM (Pro-Quote, a Base44 app). One secret, CRM_LINK_SECRET, shared with the CRM and the
// live ROI tool (proalgo-live), does three things:
// - a sales person working in the CRM opens this system's screens inside the client's card. The CRM signs
//   a ticket for them (ticketIdentity below), the page keeps it in memory and sends it with every request
//   (header X-Crm-Ticket), so no cookie and no second sign-in are needed inside the CRM's frame.
// - the CRM's server asks for a client's spec requests and deals (api/_routes/crm/docs.js), with the secret
//   as a Bearer token.
// - this system tells the CRM when something happens to a spec request or a deal (notifyCrm), so the
//   client's stage there moves by itself. CRM_EVENTS_URL is the address of the CRM's salesEvent function.
// Without CRM_LINK_SECRET none of this is on and the system works as before.
import { createHmac, timingSafeEqual } from "node:crypto";
import { HttpError, sameSecret } from "./http.js";

const secret = () => String(process.env.CRM_LINK_SECRET || "");
export const crmConfigured = () => secret().length >= 16;

const sign = (body) => createHmac("sha256", secret()).update(body).digest("base64url");
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

// ticket = base64url(JSON { u, n, e, exp, a? }) + "." + base64url(HMAC-SHA256(secret, the first part))
//   u: the CRM username, n: the person's name, e: their email, exp: ms, a: 1 for a manager
// -> { user, username, email, manager, crm: true } | null
export function ticketIdentity(raw) {
  if (!crmConfigured() || typeof raw !== "string" || raw.length > 2000) return null;
  const parts = raw.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expected = Buffer.from(sign(parts[0]));
  const given = Buffer.from(parts[1].replace(/=+$/, ""));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    if (typeof p.u !== "string" || !p.u.trim() || !(Date.now() < Number(p.exp))) return null;
    const email = typeof p.e === "string" && EMAIL.test(p.e.trim()) ? p.e.trim().toLowerCase() : "";
    return {
      user: String(p.n || p.u).trim().slice(0, 120),
      username: p.u.trim().slice(0, 80),
      email,
      manager: p.a === 1 || p.a === true,
      crm: true,
    };
  } catch {
    return null;
  }
}

// The ticket of a request: the header the pages send; on a GET also ?ct=, for files the browser fetches
// itself (an image, a PDF in a frame), where no header can be set.
export function requestTicket(req) {
  const h = req.headers["x-crm-ticket"];
  if (h) return String(h);
  if (req.method === "GET") return new URL(req.url, "http://x").searchParams.get("ct");
  return null;
}

// A call from the CRM's (or the live tool's) server: the shared secret as a Bearer token.
export function requireCrmServer(req) {
  if (!crmConfigured()) throw new HttpError(503, "not_configured");
  const m = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ""));
  if (!m || !sameSecret(m[1].trim(), secret())) throw new HttpError(401, "unauthorized");
}

export const crmBearer = () => ({ Authorization: `Bearer ${secret()}` });

// What the CRM is told about, by the event's name in sales.events.
const EVENTS = {
  discovery: { created: "discovery_sent", viewed: "discovery_viewed", paid: "discovery_paid", booked: "discovery_booked", canceled: "discovery_canceled" },
  deal: { created: "deal_sent", viewed: "deal_viewed", approved: "deal_approved", signed: "deal_signed", signed_manual: "deal_signed", canceled: "deal_canceled" },
};
export const crmEventName = (entity, type) => EVENTS[entity]?.[type] || null;

// POST one event to the CRM. Never throws and never holds the caller for long: the CRM's stage is a
// convenience, the spec request or the deal itself is already saved. -> { ok, error? }
export async function postCrmEvent(payload, timeoutMs = 5000) {
  const url = process.env.CRM_EVENTS_URL;
  if (!url || !crmConfigured()) return { ok: false, error: "not_configured" };
  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...crmBearer() },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return { ok: false, error: `crm_${r.status}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}
