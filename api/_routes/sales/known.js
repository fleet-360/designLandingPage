// GET /api/sales/known?crm=<CRM client id>&email=<address>[&email=...]   sales (admin or a CRM ticket)
//   -> { client, pitch, from }   what this system already knows about the client, for a new spec request or deal
//   client: { companyName, taxId, address, signerName, signerRole, email, phone, accountingName, accountingEmail,
//             authorizedContact: { name, role, phone, email } }, each "" when unknown
//   pitch: the key lines of their last spec request or deal ({ problem, headline, lines }) or null
//   from: { deal, discovery } the numbers / ids the details came from, or null
// The newest deal wins (the client confirmed its details when approving it), then the newest spec request
// (the client fills their details when paying it). A document belongs to the client when it was made from
// their card, or, made before the link, when it went to one of their addresses (as in /api/crm/docs).
import { json, route } from "../../_lib/http.js";
import { query } from "../../_lib/db.js";
import { requireSales } from "../../_lib/auth.js";
import { isEmail, str } from "../../_lib/sales.js";

const KEYS = ["companyName", "taxId", "address", "signerName", "signerRole", "email", "phone", "accountingName", "accountingEmail"];
const text = (v) => (typeof v === "string" ? v.trim() : "");

export default route(["GET"], async (req, res) => {
  requireSales(req);
  const q = new URL(req.url, "http://x").searchParams;
  const crm = str(q.get("crm"), 80) || null;
  const emails = [...new Set(q.getAll("email").map((e) => str(e, 160).toLowerCase()).filter(isEmail))].slice(0, 30);
  const client = Object.fromEntries(KEYS.map((k) => [k, ""]));
  client.authorizedContact = { name: "", role: "", phone: "", email: "" };
  if (!crm && !emails.length) return json(res, 200, { client, pitch: null, from: null });

  const [deal] = (await query(
    `SELECT id, number, client, pitch FROM sales.deals
      WHERE (crm_client_id = $1 OR lower(client->>'email') = ANY($2)) AND canceled_at IS NULL
      ORDER BY (signed_at IS NOT NULL) DESC, created_at DESC LIMIT 1`, [crm, emails])).rows;
  const [disc] = (await query(
    `SELECT id, client_name, company_name, email, phone, tax_id, pitch FROM sales.discovery
      WHERE (crm_client_id = $1 OR lower(email) = ANY($2)) AND canceled_at IS NULL
      ORDER BY (paid_at IS NOT NULL) DESC, created_at DESC LIMIT 1`, [crm, emails])).rows;

  const fill = (k, v) => { if (!client[k] && text(v)) client[k] = text(v); };
  if (deal) {
    const c = deal.client || {};
    for (const k of KEYS) fill(k, c[k]);
    const a = c.authorizedContact || {};
    for (const k of Object.keys(client.authorizedContact)) client.authorizedContact[k] = text(a[k]);
  }
  if (disc) {
    fill("companyName", disc.company_name);
    fill("signerName", disc.client_name);
    fill("email", disc.email);
    fill("phone", disc.phone);
    fill("taxId", disc.tax_id);
  }
  const pitch = [deal?.pitch, disc?.pitch].find((p) => p && (p.headline || p.lines?.length)) || null;
  json(res, 200, {
    client,
    pitch: pitch ? { problem: text(pitch.problem), headline: text(pitch.headline), lines: (pitch.lines || []).filter((l) => text(l)) } : null,
    from: deal || disc ? { deal: deal?.number ?? null, discovery: disc?.id ?? null } : null,
  });
});
