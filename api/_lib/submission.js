// Keeps one signature: the submission, its signature images and the audit log entry in one transaction, then
// the signed PDF (sign-pdf.js; if that fails it is made on first download) and the office's email. Used by a
// form's sign page (contracts/submit.js) and the general agreement (contracts/general.js).
import { clientIp } from "./http.js";
import { transaction } from "./db.js";
import { extractSignerInfo, formVersion, sha256 } from "./sign.js";
import { ensureSignedPdf } from "./sign-pdf.js";

const NOTIFY_URL = "https://api.fleet360.co.il/contracts/notifySigned";

/** form: { id, title, blocks } as the signer saw it. images: [[signature block id, { contentType, bytes }]].
 *  consent: the sentence the signer ticked, when the page has one. before(db): more to write in the same
 *  transaction, first. pdf(submission): makes the signed PDF in place of the plain one. countersign: the
 *  company signs after the client (countersign.js), with these details.
 *  -> { id, guid, documentHash } */
export async function saveSubmission(req, form, fieldValues, images, { consent = null, before, pdf, countersign = null } = {}) {
  const formSnapshot = { title: form.title, blocks: form.blocks || [] };
  const signer = extractSignerInfo(form, fieldValues);
  const ip = clientIp(req);
  const ua = String(req.headers["user-agent"] || "").slice(0, 500);
  const signedAt = new Date();
  const guid = crypto.randomUUID();

  // Integrity hash of what was signed: form, values, the signature images themselves, and time
  const sortKeys = (o) => Object.keys(o).sort().reduce((acc, k) => ({ ...acc, [k]: o[k] }), {});
  const documentHash = sha256(JSON.stringify({
    form_id: form.id,
    form_title: form.title,
    form_version: formVersion(form),
    field_values: sortKeys(fieldValues),
    signatures: sortKeys(Object.fromEntries(images.map(([k, img]) => [k, sha256(img.bytes)]))),
    signed_at: signedAt.toISOString(),
  }));

  const id = await transaction(async (db) => {
    if (before) await before(db);
    const signatures = {};
    for (const [blockId, img] of images) {
      const f = await db.query(
        "INSERT INTO sign.files (is_public, name, content_type, size, data) VALUES (false, $1, $2, $3, $4) RETURNING id",
        [`signature-${blockId}.png`, img.contentType, img.bytes.length, img.bytes]);
      signatures[blockId] = f.rows[0].id;
    }
    const s = await db.query(
      `INSERT INTO sign.submissions (form_id, form_title, form_snapshot, field_values, signatures, signer_name,
         signer_id_number, signer_email, signer_ip, signer_user_agent, signed_at, document_hash, guid, consent_text, consent_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
      [form.id, form.title, JSON.stringify(formSnapshot), JSON.stringify(fieldValues), JSON.stringify(signatures),
        signer.signer_name, signer.signer_id_number, signer.signer_email, ip, ua, signedAt, documentHash, guid,
        consent, consent ? signedAt : null]);
    await db.query(
      `INSERT INTO sign.audit_log (submission_id, form_id, signer_name, signer_email, signer_ip, signer_user_agent,
         signed_at_utc, guid, document_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [s.rows[0].id, form.id, signer.signer_name, signer.signer_email, ip, ua, signedAt, guid, documentHash]);
    if (countersign) await db.query("UPDATE sign.submissions SET countersign = $2 WHERE id = $1", [s.rows[0].id, JSON.stringify(countersign)]);
    await db.query("UPDATE sign.forms SET submission_count = submission_count + 1 WHERE id = $1", [form.id]);
    return s.rows[0].id;
  });

  try {
    await ensureSignedPdf(id, pdf);
  } catch (err) {
    console.error("[contracts/submission] signed PDF failed:", err);
  }
  await notifyOffice(guid);
  return { id, guid, documentHash };
}

// Toro emails the office (sales@pro-algo.com). It is only told the signature's guid and
// reads the details back from api/contracts/notice.js, which answers once per signature, so this
// call cannot be used to send it made-up content. Never fails the signature. Off outside Vercel
// unless CONTRACTS_NOTIFY_URL is set, so local testing does not email the office.
async function notifyOffice(guid) {
  const url = process.env.CONTRACTS_NOTIFY_URL || (process.env.VERCEL ? NOTIFY_URL : "");
  if (!url || url === "off") return;
  try {
    // only the guid: Toro reads the details from its own fixed address of this site
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ guid }),
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    console.warn("[contracts/submission] notify failed:", err.message);
  }
}
