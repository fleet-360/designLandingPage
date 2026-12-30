// The company's signature on an agreement its client signed at /sign/... (contracts/pack.js, countersign.js).
// Whoever signs for us gets an email with a link only they have; the page behind it shows the client's signed copy.
// Once they sign, the copy signed by both goes to the address the client typed and to our own, kept with the agreement.
import { createHash } from "node:crypto";
import { clientIp, HttpError, sameSecret } from "./http.js";
import { query, transaction } from "./db.js";
import { countersignAskMail, countersignedMail } from "./sales-mail.js";
import { getSettings, sendMail, siteUrl } from "./sales.js";
import { actionToken } from "./session.js";
import { countersignedPdf } from "./sign-pack.js";
import { ensureSignedPdf, pdfFileName } from "./sign-pdf.js";

const PURPOSE = "countersign";
const LINK_RE = /^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})-([0-9a-f]{40})$/;
// always on the site's own address: the link must not follow a request's host
export const companyLink = (guid) => `${siteUrl()}/sign/${guid.replaceAll("-", "")}-${actionToken(PURPOSE, guid)}`;

/** The submission a company link is for, or 404 */
export async function countersignFor(link) {
  const m = LINK_RE.exec(String(link || ""));
  const guid = m && m.slice(1, 6).join("-");
  if (!guid || !sameSecret(m[6], actionToken(PURPOSE, guid))) throw new HttpError(404, "not_found");
  const { rows } = await query("SELECT * FROM sign.submissions WHERE guid = $1 AND countersign IS NOT NULL", [guid]);
  if (!rows[0]) throw new HttpError(404, "not_found");
  return rows[0];
}

const fileBytes = async (id) => (await query("SELECT data FROM sign.files WHERE id = $1", [id])).rows[0]?.data;

/** The newest copy: signed by both, or the client's */
export async function currentCopy(s) {
  if (s.countersigned_file_id) return { fileId: s.countersigned_file_id, name: pdfFileName(s), data: await fileBytes(s.countersigned_file_id) };
  const pdf = await ensureSignedPdf(s.id);
  return { fileId: pdf.fileId, name: pdf.name, data: await fileBytes(pdf.fileId) };
}

// one more try: without this email the agreement waits for a signature nobody was asked for
async function mail(m, s) {
  const full = { ...m, entity: "submission", entityId: s.id };
  const first = await sendMail(full);
  return first.sent ? first : sendMail(full);
}

/** The client signed: ask our signer. Never fails the client's signature. */
export async function askCompany(submissionId) {
  try {
    const s = (await query("SELECT * FROM sign.submissions WHERE id = $1", [submissionId])).rows[0];
    const pdf = await currentCopy(s);
    return await mail(countersignAskMail(s, companyLink(s.guid), pdf), s);
  } catch (err) {
    console.error("[contracts/countersign] the company was not asked:", err);
    return { sent: false };
  }
}

/** The company signs. -> { mailed } */
export async function countersign(req, s, png) {
  if (s.countersigned_at) throw new HttpError(409, "already_signed");
  const c = s.countersign;
  const client = await currentCopy(s);
  const at = new Date();
  const ip = clientIp(req);
  const bytes = await countersignedPdf(client.data, c.stamps, c.company, png, { at, ip, sha256: createHash("sha256").update(client.data).digest("hex") });
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const name = pdfFileName(s);
  const fileId = await transaction(async (db) => {
    const cur = (await db.query("SELECT countersigned_at FROM sign.submissions WHERE id = $1 FOR UPDATE", [s.id])).rows[0];
    if (cur.countersigned_at) throw new HttpError(409, "already_signed");
    await db.query("INSERT INTO sign.files (is_public, name, content_type, size, data) VALUES (false, $1, 'image/png', $2, $3)",
      ["signature-company.png", png.length, png]);
    const f = await db.query("INSERT INTO sign.files (is_public, name, content_type, size, data) VALUES (false, $1, 'application/pdf', $2, $3) RETURNING id",
      [name, bytes.length, bytes]);
    await db.query(`UPDATE sign.submissions SET countersigned_at = $2, countersigned_ip = $3, countersigned_file_id = $4, countersigned_sha256 = $5
                     WHERE id = $1`, [s.id, at, ip, f.rows[0].id, sha256]);
    return f.rows[0].id;
  });
  const settings = await getSettings();
  const sent = [];
  for (const [to, forClient] of [[[s.field_values.email], true], [c.copies, false]]) sent.push((await mail(countersignedMail(s, settings, { to, forClient, pdf: { name, fileId } }), s)).sent);
  return { mailed: { client: sent[0], company: sent[1] } };
}
