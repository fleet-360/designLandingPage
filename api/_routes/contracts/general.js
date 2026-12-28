// /api/contracts/general   the general agreement at /agreement (public, no sign-in, one address for everyone)
//   GET              -> { agreement, version, parties, how, company, preview }
//   GET ?pdf=<guid>  -> the signed PDF for whoever just signed: the guid is only in the answer to the signature
//                       and in the document itself. For a day; after that the office sends it.
//   POST { version, values, signature: PNG data URL, accept: true }  -> { ok, guid }
//     409 form_changed: the text changed while the page was open
//
// Nothing is signed on our behalf here. Anyone can open the address and type any price, so the agreement is in
// force only once the office confirms it in writing (clause 1.2). A preview deployment shares the site's
// database, so it shows the page and signs nothing.
import { clientIp, HttpError, json, readJson, route } from "../../_lib/http.js";
import { connectionString, query } from "../../_lib/db.js";
import { companyLine, consentText, GENERAL_AGREEMENT, GENERAL_FORM_ID, generalDocument, HOW } from "../../_lib/agreement-general.js";
import { getSettings, isEmail, mobileIL, str, taxIdIL } from "../../_lib/sales.js";
import { formVersion, parseDataUrl, uuidParam } from "../../_lib/sign.js";
import { ensureSignedPdf } from "../../_lib/sign-pdf.js";
import { saveSubmission } from "../../_lib/submission.js";

const LIST_TITLE = "הסכם כללי (הקישור pro-algo.com/agreement)";
const isPreview = () => process.env.VERCEL_ENV === "preview";

/** What the client typed -> clean values, or 400 with the code of the first problem */
export function cleanValues(b) {
  const v = {
    companyName: str(b.companyName, 160),
    taxId: taxIdIL(b.taxId),
    address: str(b.address, 200),
    signerName: str(b.signerName, 120),
    signerRole: str(b.signerRole, 80),
    phone: mobileIL(b.phone),
    email: str(b.email, 160),
    how: Object.hasOwn(HOW, String(b.how)) ? String(b.how) : "",
    project: str(b.project, 200),
  };
  if (v.companyName.length < 2) throw new HttpError(400, "bad_company");
  if (!v.taxId) throw new HttpError(400, "bad_tax_id");
  if (!v.address) throw new HttpError(400, "bad_address");
  if (v.signerName.length < 2) throw new HttpError(400, "bad_name");
  if (!v.phone) throw new HttpError(400, "bad_phone");
  if (!isEmail(v.email)) throw new HttpError(400, "bad_email");
  if (!v.how) throw new HttpError(400, "bad_how");
  if (!v.project) throw new HttpError(400, "bad_project_name");
  if (v.how === "page") {
    // the page they signed is the order (clause 1.1): it is named here, not copied
    v.pageDate = /^\d{4}-\d{2}-\d{2}$/.test(String(b.pageDate || "")) && !Number.isNaN(Date.parse(b.pageDate)) ? String(b.pageDate) : "";
    if (!v.pageDate) throw new HttpError(400, "bad_page_date");
  } else {
    v.scope = str(b.scope, 2000);
    v.price = Math.round(Number(String(b.price ?? "").replace(/[,\s₪]/g, "")) * 100) / 100;
    v.payments = str(b.payments, 1000);
    v.service = str(b.service, 500);
    if (!v.scope) throw new HttpError(400, "bad_scope");
    if (!(v.price > 0 && v.price < 1e9)) throw new HttpError(400, "bad_price");
    if (!v.payments) throw new HttpError(400, "bad_payments");
  }
  return v;
}

// the text's id, so that a page opened before a change cannot sign the new text unseen
const textVersion = (company) => formVersion({ title: companyLine(company), blocks: [GENERAL_AGREEMENT] });

async function sendPdf(res, guid) {
  const { rows } = await query(
    "SELECT id FROM sign.submissions WHERE guid = $1 AND form_id = $2 AND created_date > now() - interval '1 day'",
    [uuidParam(guid, "bad_guid"), GENERAL_FORM_ID]);
  const pdf = rows[0] && await ensureSignedPdf(rows[0].id);
  if (!pdf) throw new HttpError(404, "not_found");
  const { data } = (await query("SELECT data FROM sign.files WHERE id = $1", [pdf.fileId])).rows[0];
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Length", data.length);
  res.setHeader("Content-Disposition", `attachment; filename="agreement.pdf"; filename*=UTF-8''${encodeURIComponent(pdf.name)}`);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.end(data);
}

export default route(["GET", "POST"], async (req, res) => {
  if (!connectionString()) throw new HttpError(503, "not_configured");

  if (req.method === "GET") {
    const guid = new URL(req.url, "http://x").searchParams.get("pdf");
    if (guid) return sendPdf(res, guid);
    const { company } = await getSettings();
    return json(res, 200, {
      agreement: GENERAL_AGREEMENT,
      version: textVersion(company),
      companyLine: companyLine(company),
      how: HOW,
      company: { name: company.name, phone: company.phone },
      preview: isPreview(),
    });
  }

  if (isPreview()) throw new HttpError(403, "preview");
  const b = await readJson(req, 2 * 1024 * 1024);
  if (b.accept !== true) throw new HttpError(400, "not_accepted");
  const v = cleanValues(b.values && typeof b.values === "object" ? b.values : {});
  const img = parseDataUrl(b.signature, { allowed: ["image/png"], maxBytes: 1024 * 1024 });
  const { company } = await getSettings();
  if (b.version !== textVersion(company)) throw new HttpError(409, "form_changed");

  // every signature emails the office, and the address is public
  const recent = (await query(
    `SELECT count(*)::int AS n, count(*) FILTER (WHERE signer_ip = $2)::int AS mine FROM sign.submissions
      WHERE form_id = $1 AND created_date > now() - interval '10 minutes'`, [GENERAL_FORM_ID, clientIp(req)])).rows[0];
  if (recent.n >= 30 || recent.mine >= 5) throw new HttpError(429, "too_many_submissions");

  const doc = generalDocument(v, company);
  const form = { id: GENERAL_FORM_ID, title: doc.title, blocks: doc.blocks };
  const saved = await saveSubmission(req, form, doc.fieldValues, [["signature", img]], {
    consent: consentText(v.companyName),
    // its row in the forms list, made with the first signature. Not published: the plain sign page
    // (/contracts/sign) would show it without this page's fields and checks.
    before: (db) => db.query(
      `INSERT INTO sign.forms (id, title, blocks, is_published, created_by) VALUES ($1, $2, '[]'::jsonb, false, 'system')
       ON CONFLICT (id) DO NOTHING`, [GENERAL_FORM_ID, LIST_TITLE]),
  });
  json(res, 200, { ok: true, guid: saved.guid });
});
