// /api/contact   the public contact form on every domain of the site
//   POST { name, phone, email } -> { ok: true }
// Handed on to Toro (/contact/buildings) from the server: Toro's CORS list does not include every domain
// the site is served on (www.pro-algorithm.co.il was refused), and a server call is not subject to it.
import { HttpError, json, readJson, route } from "../_lib/http.js";
import { callToro } from "../_lib/toro.js";

const text = (v) => (typeof v === "string" ? v.trim() : "");

// Toro accepts exactly these three fields, within these limits
export function cleanLead(b) {
  const lead = { name: text(b.name), phone: text(b.phone), email: text(b.email) };
  if (lead.name.length < 2 || lead.name.length > 200) throw new HttpError(400, "bad_name");
  if (lead.phone.length > 20 || lead.phone.replace(/\D/g, "").length < 9) throw new HttpError(400, "bad_phone");
  if (lead.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lead.email)) throw new HttpError(400, "bad_email");
  return lead;
}

export default route(["POST"], async (req, res) => {
  const sent = await callToro("/contact/buildings", cleanLead(await readJson(req)));
  if (!sent.ok) {
    console.error(`[contact] Toro did not take the lead: ${sent.error}`);
    throw new HttpError(502, "not_sent");
  }
  json(res, 200, { ok: true });
});
