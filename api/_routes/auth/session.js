// GET /api/auth/session -> 200 { user, email, manager, crm } | 401 signed_out | 503 not_configured
// user: the admin, or the sales person who opened the sales screens from the CRM (crm: true), with the
// email the CRM has for them (where "send to myself" goes).
import { json, route } from "../../_lib/http.js";
import { requireSales } from "../../_lib/auth.js";

export default route(["GET"], async (req, res) => {
  const who = requireSales(req);
  json(res, 200, { user: who.user, email: who.email, manager: who.manager, crm: who.crm });
});
