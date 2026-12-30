// /api/sales/agreement   the agreement's text for every deal from now on
//   GET                 -> { text, original, edited, updatedAt, updatedBy, canEdit }
//                          text: what a new deal gets now; original: the text as written (api/_lib/agreement-v6.js)
//   PUT { text }        a manager saves a changed text ({ title, subtitle, recitals, sections: [{ title,
//                          clauses: [{ text, sub: [{ text }] }] }] }); numbers follow the order
//   PUT { reset: true } back to the text as written
// A deal the client already signed keeps the text it was signed with (deal.js agreementVersionFor says which
// version every other deal gets). One deal's own changes are part of
// that deal (sales/deals, data.agreement).
import { HttpError, json, readJson, route } from "../../_lib/http.js";
import { requireManager, requireSales } from "../../_lib/auth.js";
import { getSettings, saveAgreementText } from "../../_lib/sales.js";
import { AGREEMENTS, CURRENT_AGREEMENT, agreementBase, agreementEdit, cleanAgreementText, SPECIAL_TITLE } from "../../_lib/deal.js";

const answer = (settings, who, edit = agreementEdit(settings)) => ({
  text: agreementBase(settings),
  original: AGREEMENTS[CURRENT_AGREEMENT],
  edited: Boolean(edit),
  updatedAt: edit?.updatedAt || null,
  updatedBy: edit?.updatedBy || null,
  canEdit: who.manager,
  specialTitle: SPECIAL_TITLE,
});

export default route(["GET", "PUT"], async (req, res) => {
  if (req.method === "GET") {
    const who = requireSales(req);
    return json(res, 200, answer(await getSettings(), who));
  }
  const who = requireManager(req);
  const b = await readJson(req, 512 * 1024);
  // deals sent on v5 go on reading what they read now
  const keep = { v5: agreementEdit(await getSettings(), "v5") };
  if (b.reset === true) await saveAgreementText(null, who.user, CURRENT_AGREEMENT, keep);
  else if (b.text) await saveAgreementText(cleanAgreementText(b.text), who.user, CURRENT_AGREEMENT, keep);
  else throw new HttpError(400, "bad_agreement");
  json(res, 200, answer(await getSettings(), who));
});
