// The signed PDF for whoever just signed: the guid is only in the answer to the signature and in the document
// itself. For a day; after that the office sends it. (contracts/general.js, contracts/pack.js)
import { HttpError } from "./http.js";
import { query } from "./db.js";
import { uuidParam } from "./sign.js";
import { ensureSignedPdf } from "./sign-pdf.js";

export function writePdf(res, data, name, disposition = "attachment") {
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Length", data.length);
  res.setHeader("Content-Disposition", `${disposition}; filename="agreement.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.end(data);
}

export async function sendSignedPdf(res, guid, formId) {
  const { rows } = await query(
    "SELECT id FROM sign.submissions WHERE guid = $1 AND form_id = $2 AND created_date > now() - interval '1 day'",
    [uuidParam(guid, "bad_guid"), formId]);
  const pdf = rows[0] && await ensureSignedPdf(rows[0].id);
  if (!pdf) throw new HttpError(404, "not_found");
  const { data } = (await query("SELECT data FROM sign.files WHERE id = $1", [pdf.fileId])).rows[0];
  writePdf(res, data, pdf.name);
}
