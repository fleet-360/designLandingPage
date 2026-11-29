// /api/conferences/intake   the conference landing page's server only (Bearer CONF_INTAKE_SECRET)
//   POST { action: "add", row }            -> { id, crm: true|false }   a new registration (+ the CRM is told)
//   POST { action: "mark", id, mark }      -> { ok }   mark: confirmation | reminder1 | reminder2 | reminder3
//   GET  ?event=industry                   -> { registrations: [...] }   for the reminders
import { HttpError, json, readJson, route } from "../../_lib/http.js";
import { addRegistration, cleanRegistration, listRegistrations, markRegistration, requireConfServer, tellCrm } from "../../_lib/conferences.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default route(["GET", "POST"], async (req, res) => {
  requireConfServer(req);
  if (req.method === "GET") {
    const event = String(new URL(req.url, "http://x").searchParams.get("event") || "").slice(0, 40);
    return json(res, 200, { registrations: await listRegistrations(event) });
  }
  const b = await readJson(req);
  if (b.action === "add") {
    const reg = await addRegistration(cleanRegistration(b.row));
    const crm = await tellCrm(reg);
    return json(res, 200, { id: reg.id, crm: crm.ok });
  }
  if (b.action === "mark") {
    if (!UUID.test(String(b.id || ""))) throw new HttpError(400, "bad_id");
    await markRegistration(b.id, b.mark);
    return json(res, 200, { ok: true });
  }
  throw new HttpError(400, "bad_action");
});
