// /api/contracts/countersign   the company's signature, after the client's (countersign.js). Only for whoever has the
// link from the email.
//   GET ?link=         -> { title, client, email, signer, signedAt, company, countersignedAt, preview }
//   GET ?link=&pdf=1   -> the client's signed copy, or the one signed by both
//   POST { link, signature: PNG data URL, accept: true } -> { ok, mailed: { client, company } }; 409 already_signed
import { HttpError, json, readJson, route } from "../../_lib/http.js";
import { connectionString } from "../../_lib/db.js";
import { countersign, countersignFor, currentCopy } from "../../_lib/countersign.js";
import { parseDataUrl } from "../../_lib/sign.js";
import { writePdf } from "../../_lib/signed-pdf-route.js";

const isPreview = () => process.env.VERCEL_ENV === "preview";

export default route(["GET", "POST"], async (req, res) => {
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  if (!connectionString()) throw new HttpError(503, "not_configured");
  if (req.method === "GET") {
    const q = new URL(req.url, "http://x").searchParams;
    const s = await countersignFor(q.get("link"));
    if (q.get("pdf")) {
      const copy = await currentCopy(s);
      return writePdf(res, copy.data, copy.name, "inline");
    }
    return json(res, 200, {
      title: s.form_title,
      client: s.countersign.client,
      email: s.field_values.email,
      signer: `${s.signer_name}, ${s.field_values.signerRole}`,
      signedAt: new Date(s.signed_at).toISOString(),
      company: s.countersign.company,
      countersignedAt: s.countersigned_at ? new Date(s.countersigned_at).toISOString() : null,
      preview: isPreview(),
    });
  }
  if (isPreview()) throw new HttpError(403, "preview");
  const b = await readJson(req, 2 * 1024 * 1024);
  const s = await countersignFor(b.link);
  if (b.accept !== true) throw new HttpError(400, "not_accepted");
  const png = parseDataUrl(b.signature, { allowed: ["image/png"], maxBytes: 1024 * 1024 }).bytes;
  json(res, 200, { ok: true, ...(await countersign(req, s, png)) });
});
