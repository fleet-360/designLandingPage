// POST /api/crm/missed-calls { calls: [{ time, phone, line, clientId, clientName }] }
//   the CRM's server (Bearer CRM_LINK_SECRET, api/_lib/crm.js) -> { id, sent, error }
// Emails the office about incoming calls nobody answered: one email for all the calls sent together.
// Who gets it is fixed here, so the secret can't be used to email anyone else.
import { HttpError, json, readJson, route } from "../../_lib/http.js";
import { requireCrmServer } from "../../_lib/crm.js";
import { sendMail, str } from "../../_lib/sales.js";
import { missedCallsMail } from "../../_lib/sales-mail.js";

const TO = ["office@pro-algo.com", "sharon@pro-algo.com"];

export default route(["POST"], async (req, res) => {
  requireCrmServer(req);
  const b = await readJson(req, 256 * 1024);
  const calls = [].concat(b.calls || []).slice(0, 200)
    .filter((c) => c && Number.isFinite(Date.parse(c.time)))
    .map((c) => ({
      time: new Date(c.time).toISOString(),
      phone: str(c.phone, 20).replace(/[^\d+]/g, ""),
      line: str(c.line, 20).replace(/[^\d+]/g, ""),
      clientId: str(c.clientId, 80),
      clientName: str(c.clientName, 200),
    }));
  if (!calls.length) throw new HttpError(400, "no_calls");
  json(res, 200, await sendMail({ ...missedCallsMail(calls), to: TO, kind: "missed_call" }));
});
