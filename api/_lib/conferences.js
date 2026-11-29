// Conference registrations (db/migrations/017_conferences.sql).
// The conference landing page's server (fleet-360/Pro-Conferences-Landing-Page) is the only writer:
// it calls api/_routes/conferences/intake.js with CONF_INTAKE_SECRET as a Bearer token (it also reads
// them back there for the reminders). The team sees registrants in the CRM ("נרשמים לכנסים").
// Each new registration is also reported to the CRM (api/_lib/crm.js), so the person appears there
// in the "נרשם לכנס" stage. A report that failed is kept on the row (crm_error); it never fails the RSVP.
import { HttpError, sameSecret } from "./http.js";
import { query } from "./db.js";
import { postCrmEvent } from "./crm.js";

const secret = () => String(process.env.CONF_INTAKE_SECRET || "");

export function requireConfServer(req) {
  if (secret().length < 16) throw new HttpError(503, "not_configured");
  const m = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization || ""));
  if (!m || !sameSecret(m[1].trim(), secret())) throw new HttpError(401, "unauthorized");
}

const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const EVENT = /^[a-z0-9-]{1,40}$/;

// The landing page's row -> the columns, or an HttpError(400)
export function cleanRegistration(row = {}) {
  const r = {
    event: str(row.event, 40),
    eventName: str(row.eventName, 120),
    attending: row.attending === true,
    name: str(row.name, 100),
    company: str(row.company, 150),
    role: str(row.role, 50),
    size: str(row.size, 20),
    count: str(row.count, 10),
    phone: str(row.phone, 30),
    email: str(row.email, 200).toLowerCase(),
    updates: row.updates === true,
    source: str(row.source, 20),
  };
  if (!EVENT.test(r.event) || !r.eventName) throw new HttpError(400, "bad_event");
  if (r.name.length < 2) throw new HttpError(400, "bad_name");
  if (!EMAIL.test(r.email)) throw new HttpError(400, "bad_email");
  const digits = r.phone.replace(/\D/g, "");
  if (digits.length < 9 || digits.length > 12) throw new HttpError(400, "bad_phone");
  return r;
}

// What the landing page may tick, and the column each one sets
export const MARKS = {
  confirmation: "confirmation_at",
  reminder1: "reminder1_at",
  reminder2: "reminder2_at",
  reminder3: "reminder3_at",
};

const toJson = (x) => ({
  id: x.id,
  createdAt: x.created_at,
  event: x.event,
  eventName: x.event_name,
  attending: x.attending,
  name: x.name,
  company: x.company,
  role: x.role,
  size: x.size,
  count: x.count,
  phone: x.phone,
  email: x.email,
  updates: x.updates,
  source: x.source,
  confirmationAt: x.confirmation_at,
  reminder1At: x.reminder1_at,
  reminder2At: x.reminder2_at,
  reminder3At: x.reminder3_at,
  crmAt: x.crm_at,
  crmError: x.crm_error,
});

export async function addRegistration(r) {
  const { rows } = await query(
    `INSERT INTO conf.registrations (event, event_name, attending, name, company, role, size, count, phone, email, updates, source)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
    [r.event, r.eventName, r.attending, r.name, r.company, r.role, r.size, r.count, r.phone, r.email, r.updates, r.source]);
  return toJson(rows[0]);
}

export async function markRegistration(id, mark) {
  const col = MARKS[mark];
  if (!col) throw new HttpError(400, "bad_mark");
  const { rowCount } = await query(`UPDATE conf.registrations SET ${col} = now() WHERE id = $1`, [id]);
  if (!rowCount) throw new HttpError(404, "not_found");
}

// Newest first. event: one conference only ("" = all).
export async function listRegistrations(event = "") {
  const { rows } = event
    ? await query("SELECT * FROM conf.registrations WHERE event = $1 ORDER BY created_at DESC", [event])
    : await query("SELECT * FROM conf.registrations ORDER BY created_at DESC LIMIT 5000");
  return rows.map(toJson);
}

// Tell the CRM, the same way spec requests and deals do (api/_lib/sales.js tellCrm)
export async function tellCrm(reg) {
  const sent = await postCrmEvent({
    event: "conference_registered",
    kind: "conference",
    docId: reg.id,
    crmClientId: null,
    email: reg.email,
    phone: reg.phone,
    clientName: reg.name,
    companyName: reg.company,
    conference: reg.eventName,
    attending: reg.attending,
    role: reg.role,
    companySize: reg.size,
    attendees: reg.count,
    at: new Date().toISOString(),
  });
  await query("UPDATE conf.registrations SET crm_at = $2, crm_error = $3 WHERE id = $1",
    [reg.id, sent.ok ? new Date() : null, sent.ok ? null : String(sent.error || "").slice(0, 200)]);
  if (!sent.ok) console.warn(`[conferences] CRM not told about ${reg.id}: ${sent.error}`);
  return sent;
}
