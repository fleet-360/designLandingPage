// Shared by api/_routes/sales/* and billing/*: settings, tokens, the event log, the email outbox and
// the spec request's payment. See sales/README.md.
import { randomBytes } from "node:crypto";
import { query } from "./db.js";
import { callToro } from "./toro.js";
import { clientIp, HttpError } from "./http.js";
import { salesIdentity } from "./session.js";
import { crmEventName, postCrmEvent } from "./crm.js";

export const newToken = () => randomBytes(18).toString("base64url");

// ---- Settings (sales.settings, edited on /contracts/settings) ----

export const DEFAULT_SETTINGS = {
  company: {
    name: 'פרו אלגוריתם בע"מ',
    taxId: "517124608",
    address: "הרברט סמואל 51, חדרה",
    phone: "053-9462842",
    website: "pro-algo.com",
  },
  // copies of the spec request emails (payment, meeting)
  officeEmail: "sales@pro-algo.com",
  // copies of the deal emails (the payment schedule, the signed agreement, the order confirmation)
  // and of the standing order emails
  dealsEmail: "office@pro-algorithm.co.il",
  accountingContact: { name: "", phone: "053-9462842", email: "sales@pro-algo.com" },
  bank: { beneficiary: 'פרו אלגוריתם בע"מ', bank: "", branch: "", account: "" },
  checks: { payee: 'פרו אלגוריתם בע"מ', pickupDays: 7 },
  signer: { name: "", role: "", signatureFileId: null },
  // our contact in Appendix A of every deal
  companyContact: { name: "ליאת", role: "", phone: "053-946-2842", email: "accounts@pro-algo.com" },
  // hourly rates by role (Appendix A; clauses 8 and 9.2), before VAT; each deal starts from these
  hourlyRates: [{ role: "מתכנת", rate: 360 }, { role: "ראש צוות", rate: 450 }],
  vatRate: 18,
  depositPercent: 30,
  // a new deal's payment schedule starts as the deposit and this many monthly payments (Deals.jsx)
  installments: 3,
  discovery: {
    title: "ספרינט תכנון ומיפוי",
    defaultPrice: 999,
    defaultListPrice: 4500,         // "price before discount", struck through; empty = not shown
    meetingMinutes: 60,
    // shown to the client in the booking confirmation; filled into each new request, editable there
    contacts: {
      sales: { name: "שרון הראל", phone: "053-9539802" },
      lead: { name: "יריב פרוינד", phone: "050-7215225" },
      office: { name: "", phone: "053-9462842" },   // מנהלת משרד
    },
  },
  calendar: {
    user: "office@pro-algo.com",
    // the calendars whose busy times block meeting slots (empty = the calendar user above)
    availability: ["yariv@pro-algo.com"],
    // our team on every spec meeting invitation, next to the client, the client's guests and the calendar user
    invitees: ["sharon@pro-algo.com", "yariv@pro-algo.com", "sales@pro-algo.com"],
    days: [0, 1, 2, 3, 4],          // Sunday..Thursday
    from: "09:00",
    to: "17:00",
    daysAhead: 14,
    minNoticeHours: 24,
    slotsToOffer: 8,
    bufferMinutes: 15,
  },
  service: {
    // the options sales picks from for each deal's monthly service
    includes: ["תמיכה ומענה", "הדרכות", "תיקון תקלות", "אירוח ועדכוני אבטחה", "סקירת AI רבעונית ללא עלות"],
    // (firstChargeMonths, the months to a new deal's first charge, is gone: sales picks the date in each
    // deal. A settings row saved with it still loads, and the value is not used.)
  },
};

const merge = (base, over) => {
  if (!over || typeof over !== "object" || Array.isArray(over)) return over ?? base;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) {
    out[k] = base && typeof base[k] === "object" && !Array.isArray(base[k]) ? merge(base[k], v) : v;
  }
  return out;
};

// settings.agreement: the agreement's text as a manager changed it ({ text, updatedAt, updatedBy }), or null
// for the text as written (api/_lib/deal.js). Kept in its own row, saved by saveAgreementText only.
// older: { v3: { text, updatedAt, updatedBy } }, the edits of earlier versions, for deals sent with them.
export async function getSettings() {
  const { rows } = await query("SELECT key, value FROM sales.settings WHERE key IN ('main', 'agreement')");
  return settingsFrom(rows);
}

// the settings from their rows ({ key, value }): the defaults with what was saved over them
export function settingsFrom(rows) {
  const of = (k) => rows.find((r) => r.key === k)?.value;
  return { ...merge(DEFAULT_SETTINGS, of("main") || {}), agreement: of("agreement") || null };
}

export async function saveSettings(value) {
  const { agreement: _text, ...main } = value;
  await query(
    `INSERT INTO sales.settings (key, value) VALUES ('main', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(main)]);
}

// text: the cleaned text, or null to go back to the text as written. keep: { v5: edit | null }, the edits deals of
// earlier versions read now, so that they read the same after this save
export async function saveAgreementText(text, user, version, keep) {
  const now = (await query("SELECT value FROM sales.settings WHERE key = 'agreement'")).rows[0]?.value;
  const older = olderEdits(now, version, keep);
  if (!text && !older) return query("DELETE FROM sales.settings WHERE key = 'agreement'");
  await query(
    `INSERT INTO sales.settings (key, value) VALUES ('agreement', $1)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [JSON.stringify({ ...(text && { text, updatedAt: new Date().toISOString(), updatedBy: user }), ...(older && { older }) })]);
}

// the saved edits of versions other than the one being saved, or null when there are none
export function olderEdits(row, version, keep = {}) {
  const older = { ...row?.older };
  for (const [v, edit] of Object.entries(keep)) if (edit?.text) older[v] = { text: edit.text, updatedAt: edit.updatedAt, updatedBy: edit.updatedBy };
  const on = row?.text ? row.text.version || "v3" : null;
  if (on && on !== version) older[on] = { text: row.text, updatedAt: row.updatedAt, updatedBy: row.updatedBy };
  delete older[version];
  return Object.keys(older).length ? older : null;
}

// ---- Event log ----

export async function logEvent(entity, entityId, type, detail = null, db = { query }) {
  await db.query("INSERT INTO sales.events (entity, entity_id, type, detail) VALUES ($1, $2, $3, $4)",
    [entity, entityId, type, detail ? JSON.stringify(detail) : null]);
  // outside a transaction only: the CRM is told about what is already saved
  if (db.query === query) await tellCrm(entity, entityId, type, detail);
}

// The address the client's links are built on when there is no request to take it from
export const siteUrl = () => (process.env.SALES_PUBLIC_URL || "https://www.pro-algo.com").replace(/\/$/, "");

// The steps of a spec request and of a deal that move the client's stage in the CRM (api/_lib/crm.js).
// A report that did not arrive is kept in the document's history; it never fails the step itself.
async function tellCrm(entity, id, type, detail) {
  const event = crmEventName(entity, type);
  if (!event || !process.env.CRM_EVENTS_URL) return;
  try {
    const deal = entity === "deal";
    const r = (await query(`SELECT * FROM ${deal ? "sales.deals" : "sales.discovery"} WHERE id = $1`, [id])).rows[0];
    if (!r) return;
    const c = r.client || {};
    const sent = await postCrmEvent({
      event,
      kind: deal ? "deal" : "discovery",
      docId: r.id,
      crmClientId: r.crm_client_id || null,
      email: (deal ? c.email : r.email) || null,
      phone: (deal ? c.phone : r.phone) || null,
      clientName: (deal ? c.signerName : r.client_name) || "",
      companyName: (deal ? c.companyName : r.company_name) || "",
      url: `${siteUrl()}/${deal ? "deal" : "discovery"}/${r.token}`,
      number: deal ? r.number : null,
      at: new Date().toISOString(),
      by: detail?.by || null,
      meetingStart: !deal && r.meeting_start && r.booking_status !== "held" ? new Date(r.meeting_start).toISOString() : null,
    }, type === "viewed" ? 2500 : 5000);   // the client is waiting for the page on "viewed"
    if (!sent.ok) {
      console.warn(`[sales] CRM not told about ${event} ${id}: ${sent.error}`);
      await query("INSERT INTO sales.events (entity, entity_id, type, detail) VALUES ($1, $2, 'crm_failed', $3)",
        [entity, id, JSON.stringify({ event, error: String(sent.error || "").slice(0, 200) })]);
    }
  } catch (err) {
    console.warn(`[sales] CRM report failed: ${err.message}`);
  }
}

// Every time the client opens their link again (the first time is "viewed"). The page sends visit=1 on its
// first load only, so the data it fetches again while open (after a payment, the card check) is not a visit.
// Not logged when someone signed in to the system opens the link, nor twice within a minute (a quick refresh).
export async function logVisit(req, entity, entityId) {
  if (new URL(req.url, "http://x").searchParams.get("visit") !== "1" || salesIdentity(req)) return;
  const { rows } = await query(
    `SELECT 1 FROM sales.events WHERE entity = $1 AND entity_id = $2 AND type IN ('viewed', 'visit')
       AND at > now() - interval '1 minute' LIMIT 1`, [entity, entityId]);
  if (rows.length) return;
  await logEvent(entity, entityId, "visit", { ip: clientIp(req), userAgent: String(req.headers["user-agent"] || "").slice(0, 400) });
}

export async function events(entity, entityId) {
  const { rows } = await query(
    "SELECT at, type, detail FROM sales.events WHERE entity = $1 AND entity_id = $2 ORDER BY at, id", [entity, entityId]);
  return rows.map((r) => ({ at: r.at.toISOString(), type: r.type, detail: r.detail }));
}

// ---- Email: queued here, sent by Toro (cars-server proAlgoSales /mail) ----

const cleanList = (v) => [...new Set([].concat(v || []).map((s) => String(s || "").trim()).filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)))];

// the copies sales adds to an invite (more addresses, the sender), from the request body
export const ccOf = (b) => cleanList(b.cc).slice(0, 10);
// The film of a client in the CRM: the draft made for them (it moves into their next deal), else the film of
// their newest deal. -> { draft, deal, film }, draft / deal: an id or null. A draft knows its client by
// film.crmClientId.
export async function clientFilm(crmClientId) {
  const [draft] = (await query(
    "SELECT id, film FROM sales.film_drafts WHERE film->>'crmClientId' = $1 ORDER BY updated_at DESC LIMIT 1", [crmClientId])).rows;
  if (draft) return { draft: draft.id, deal: null, film: draft.film };
  // an open deal takes the film also when it has none yet; a signed one only shows the film it has
  const [deal] = (await query(
    `SELECT id, film FROM sales.deals
      WHERE crm_client_id = $1 AND canceled_at IS NULL AND (signed_at IS NULL OR film IS NOT NULL)
      ORDER BY (signed_at IS NULL) DESC, created_at DESC LIMIT 1`, [crmClientId])).rows;
  return { draft: null, deal: deal?.id || null, film: deal?.film || null };
}

// more of the client's addresses the invite goes to, next to the main one
export const toOf = (b) => cleanList(b.to).slice(0, 50);

// mail: { entity, entityId, kind, to, cc, replyTo, subject, html, attachments: [{ filename, fileId }] }
// -> { id, sent, error }
export async function sendMail(mail) {
  const to = cleanList(mail.to);
  if (!to.length) return { id: null, sent: false, error: "no_recipient" };
  const { rows } = await query(
    `INSERT INTO sales.outbox (entity, entity_id, kind, to_list, cc_list, reply_to, subject, html, attachments)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [mail.entity || null, mail.entityId || null, mail.kind, to, cleanList(mail.cc), mail.replyTo || null,
      mail.subject, mail.html, JSON.stringify((mail.attachments || []).map((a) => ({ filename: a.filename, file_id: a.fileId })))]);
  const id = rows[0].id;
  const r = await callToro("/proAlgoSales/mail", { id });
  if (!r.ok) {
    await query("UPDATE sales.outbox SET status = 'failed', error = $2 WHERE id = $1 AND status <> 'sent'", [id, r.error || "failed"]);
    console.warn(`[sales] mail ${mail.kind} ${id} not sent: ${r.error}`);
  }
  return { id, sent: r.ok, error: r.ok ? null : r.error };
}

export async function mailsFor(entity, entityId) {
  const { rows } = await query(
    `SELECT id, created_at, kind, to_list, subject, status, sent_at, error FROM sales.outbox
      WHERE entity = $1 AND entity_id = $2 ORDER BY created_at`, [entity, entityId]);
  return rows.map((r) => ({
    id: r.id, at: r.created_at.toISOString(), kind: r.kind, to: r.to_list, subject: r.subject,
    status: r.status, sentAt: r.sent_at ? r.sent_at.toISOString() : null, error: r.error,
  }));
}

// ---- Spec request payment (reported by Toro through /api/pay/paid, or marked by hand) ----

// payer: what the client typed in the payment form; fills the request's contact details when sales left them empty
// amount: what the client actually paid (VAT included), when the payment came through Grow. The browser
// sends the sum to Grow, so a payment below the price is reported to the office and not marked paid.
export async function markDiscoveryPaid(id, { via, ref, payer = {}, amount = null }) {
  if (amount !== null) {
    const cur = (await query("SELECT * FROM sales.discovery WHERE id = $1", [id])).rows[0];
    if (!cur) return null;
    const { withVat } = await import("./sales-calc.js");
    const due = withVat(cur.price, cur.vat_rate);
    if (!(Number(amount) + 0.01 >= due)) {
      await logEvent("discovery", id, "underpaid", { via, ref: ref || null, amount: Number(amount), due });
      const { discoveryUnderpaidMail } = await import("./sales-mail.js");
      await sendMail({ ...discoveryUnderpaidMail(cur, await getSettings(), Number(amount), due), entity: "discovery", entityId: id, kind: "discovery_underpaid_office" });
      return null;
    }
  }
  const email = isEmail(payer.email) ? str(payer.email, 160).toLowerCase() : null;
  const { rows } = await query(
    `UPDATE sales.discovery SET status = CASE WHEN status IN ('sent','viewed') THEN 'paid' ELSE status END,
            paid_at = COALESCE(paid_at, now()), paid_via = COALESCE(paid_via, $2), payment_ref = COALESCE(payment_ref, $3),
            email = COALESCE(email, $4), phone = COALESCE(phone, $5), updated_at = now()
      WHERE id = $1 AND canceled_at IS NULL AND paid_at IS NULL RETURNING *`, [id, via, ref || null, email, str(payer.phone, 30) || null]);
  if (!rows[0]) return null;
  await logEvent("discovery", id, "paid", { via, ref: ref || null });
  const settings = await getSettings();
  // the time the client picked before paying becomes a booking now, and the invites go out
  const { confirmHeld } = await import("./discovery-book.js");
  const booked = await confirmHeld(id, settings);
  const { discoveryPaidMail } = await import("./sales-mail.js");
  await sendMail({ ...discoveryPaidMail(booked || rows[0], settings, amount), entity: "discovery", entityId: id, kind: "discovery_paid_office" });
  return booked || rows[0];
}

// ---- Small helpers ----

export const str = (v, max = 300) => {
  if (v === null || v === undefined) return "";
  return cleanText(v).slice(0, max);
};

export const money = (v, field = "amount") => {
  const n = Math.round(Number(v) * 100) / 100;
  if (!Number.isFinite(n) || n < 0 || n > 10_000_000) throw new HttpError(400, `bad_${field}`);
  return n;
};

// Text pasted from WhatsApp, mail or a Hebrew document often carries invisible direction marks and
// zero-width characters (and no-break spaces). They look like nothing but fail every check below.
export const cleanText = (v) => String(v ?? "").replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u00AD]/g, "").replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, " ").trim();
export const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanText(s));

// What Grow accepts (the same checks as contracts/src/sales/lib.js): an Israeli mobile -> "05XXXXXXXX",
// an ID / company number with its check digit -> 9 digits; "" when not valid
export const mobileIL = (v) => {
  const d = cleanText(v).replace(/[^\d+]/g, "").replace(/^\+?972/, "0");
  return /^05\d{8}$/.test(d) ? d : "";
};
export const taxIdIL = (v) => {
  const s = cleanText(v).replace(/[\s\-./]/g, "");
  if (!/^\d{5,9}$/.test(s) || !Number(s)) return "";
  const p = s.padStart(9, "0");
  let sum = 0;
  for (let i = 0; i < 9; i++) { const x = Number(p[i]) * ((i % 2) + 1); sum += x > 9 ? x - 9 : x; }
  return sum % 10 === 0 ? p : "";
};
