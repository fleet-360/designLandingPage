// POST /api/crm/docs { clientId, emails: [] }   the CRM's server (Bearer CRM_LINK_SECRET, api/_lib/crm.js)
//   -> { discovery: [row], deals: [row], film }   a client's spec requests and deals, newest first, for their card
//   film: the demo film made for the client, { kind: "script" | "video" | "demo", published } or null
//   row: { id, kind, title, status, url, createdAt, createdBy, price, viewedAt, paidAt, meetingStart,
//          number, approvedAt, signedAt, canceled }
//   status: a spec request is sent | viewed | paid | booked | canceled; a deal is sent | viewed | approved | signed | canceled
// A document belongs to the client when it was made from their card (crm_client_id). Ones made before the
// link existed, or straight in this system, are matched by the client's email addresses.
import { json, readJson, route } from "../../_lib/http.js";
import { query } from "../../_lib/db.js";
import { requireCrmServer } from "../../_lib/crm.js";
import { clientFilm, getSettings, isEmail, siteUrl, str } from "../../_lib/sales.js";
import { noPayment } from "../../_lib/sales-mail.js";

const iso = (d) => (d ? new Date(d).toISOString() : null);

export default route(["POST"], async (req, res) => {
  requireCrmServer(req);
  const b = await readJson(req);
  const clientId = str(b.clientId, 80);
  const emails = [...new Set([].concat(b.emails || []).map((e) => str(e, 160).toLowerCase()).filter(isEmail))].slice(0, 30);
  if (!clientId && !emails.length) return json(res, 200, { discovery: [], deals: [], film: null });
  const settings = await getSettings();
  const base = siteUrl();

  const disc = await query(
    `SELECT * FROM sales.discovery
      WHERE crm_client_id = $1 OR (crm_client_id IS NULL AND lower(email) = ANY($2))
      ORDER BY created_at DESC LIMIT 50`, [clientId || null, emails]);
  const deals = await query(
    `SELECT * FROM sales.deals
      WHERE crm_client_id = $1 OR (crm_client_id IS NULL AND lower(client->>'email') = ANY($2))
      ORDER BY created_at DESC LIMIT 50`, [clientId || null, emails]);

  const film = clientId ? (await clientFilm(clientId)).film : null;
  const filmKind = film?.video ? "video" : film?.script && film.demoFileId ? "script" : film?.demoFileId ? "demo" : null;

  json(res, 200, {
    film: filmKind && { kind: filmKind, published: Boolean(film.published) },
    discovery: disc.rows.map((r) => ({
      id: r.id, kind: "discovery", title: settings.discovery.title,
      status: r.canceled_at ? "canceled" : r.status,
      url: `${base}/discovery/${r.token}`,
      createdAt: iso(r.created_at), createdBy: r.created_by, price: noPayment(r) ? null : Number(r.price),   // no price shown for "no payment"
      viewedAt: iso(r.viewed_at), paidAt: iso(r.paid_at),
      noPayment: noPayment(r),   // sales chose "no payment" (ללא תשלום): not paid, by choice
      meetingStart: r.meeting_start && r.booking_status !== "held" ? iso(r.meeting_start) : null,
      number: null, approvedAt: null, signedAt: null, canceled: Boolean(r.canceled_at),
    })),
    deals: deals.rows.map((r) => ({
      id: r.id, kind: "deal", title: r.data?.project?.name || "",
      status: r.canceled_at && !r.signed_at ? "canceled" : r.signed_at ? "signed" : r.approved_at ? "approved" : r.viewed_at ? "viewed" : "sent",
      url: `${base}/deal/${r.token}`,
      createdAt: iso(r.created_at), createdBy: r.created_by, price: Number(r.data?.price?.amount) || null,
      viewedAt: iso(r.viewed_at), paidAt: null, meetingStart: null,
      number: r.number, approvedAt: iso(r.approved_at), signedAt: iso(r.signed_at), canceled: Boolean(r.canceled_at),
    })),
  });
});
