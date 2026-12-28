// POST /api/contracts/submit   (Base44 function submitSignature), public: the customer's sign page.
// { form_id, field_values: {blockId: value}, signatures: {signatureBlockId: "data:image/png;base64,..."},
//   form_version }  -> { ok, id, guid, document_hash }
//
// 404 form_not_found, 403 form_not_published, 409 form_changed (the signer had an older version
// open; the page reloads it), 429 too_many_submissions (30 per form in 10 minutes).
// The submission, its signature images, the audit log entry and the form's counter are written
// in one transaction, the signed PDF is made and the office is emailed (api/_lib/submission.js).
import { HttpError, json, readJson, route } from "../../_lib/http.js";
import { connectionString, query } from "../../_lib/db.js";
import { formVersion, parseDataUrl, uuidParam } from "../../_lib/sign.js";
import { saveSubmission } from "../../_lib/submission.js";

const RATE_LIMIT_MAX = 30;
const RATE_LIMIT_WINDOW = "10 minutes";
const MAX_SIGNATURE = 1024 * 1024;

export default route(["POST"], async (req, res) => {
  if (!connectionString()) throw new HttpError(503, "not_configured");
  const body = await readJson(req, 4 * 1024 * 1024);
  const formId = uuidParam(body.form_id, "missing_form_id");

  const { rows } = await query("SELECT * FROM sign.forms WHERE id = $1 AND kind = 'form'", [formId]);
  const form = rows[0];
  if (!form) throw new HttpError(404, "form_not_found");
  if (!form.is_published) throw new HttpError(403, "form_not_published");
  if (body.form_version && body.form_version !== formVersion(form)) throw new HttpError(409, "form_changed");

  const recent = await query(
    `SELECT count(*)::int AS n FROM sign.submissions WHERE form_id = $1 AND created_date > now() - interval '${RATE_LIMIT_WINDOW}'`,
    [formId]);
  if (recent.rows[0].n >= RATE_LIMIT_MAX) throw new HttpError(429, "too_many_submissions");

  // Only fields and signature blocks that exist in this form are kept
  const blocks = form.blocks || [];
  const fieldIds = new Set(blocks.filter((b) => b.type === "field").map((b) => b.id));
  const sigIds = new Set(blocks.filter((b) => b.type === "signature").map((b) => b.id));
  const fieldValues = {};
  for (const [k, v] of Object.entries(body.field_values || {})) {
    if (fieldIds.has(k) && v !== undefined && v !== null) fieldValues[k] = String(v).slice(0, 5000);
  }
  const images = [];
  for (const [k, v] of Object.entries(body.signatures || {})) {
    if (!sigIds.has(k) || typeof v !== "string" || !v) continue;
    images.push([k, parseDataUrl(v, { allowed: ["image/png"], maxBytes: MAX_SIGNATURE })]);
  }

  const submission = await saveSubmission(req, form, fieldValues, images);
  json(res, 200, { ok: true, id: submission.id, guid: submission.guid, document_hash: submission.documentHash });
});
