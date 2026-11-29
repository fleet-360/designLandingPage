// /api/conferences/list   admin only (the conference registrants hold phone numbers and emails)
//   GET ?event=industry   -> { registrations: [...] } newest first ("" = every conference)
import { json, route } from "../../_lib/http.js";
import { requireAdmin } from "../../_lib/auth.js";
import { listRegistrations } from "../../_lib/conferences.js";

export default route(["GET"], async (req, res) => {
  requireAdmin(req);
  const event = String(new URL(req.url, "http://x").searchParams.get("event") || "").slice(0, 40);
  json(res, 200, { registrations: await listRegistrations(event) });
});
