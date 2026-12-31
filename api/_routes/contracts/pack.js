// /api/contracts/pack   a client's agreement and Appendix A, at /sign/<name>-<key> (sign-pack.js)
//   GET ?key=                 -> { title, client, given, agreement, annex, schedule, files: [{ id, name }], version, signed, preview }
//     given: the client's details the documents already print. schedule: a payments table to look at, not signed.
//   GET ?key=&file=<id>       -> the original PDF of one document
//   GET ?key=&pdf=<guid>      -> the signed PDF, for a day after the signature; after that the office sends it
//   POST { key, version, values, signatures: { signature, signatureAnnex }: PNG data URLs, accept: true } -> { ok, guid }
//     409 already_signed: a pack is signed once. 409 form_changed: the documents changed while the page was open.
//
// Nothing is signed on our behalf here: the company's lines stay empty, and whoever signs for us gets an email with
// a link of their own (countersign.js). The agreement is in force once they sign. A preview deployment shares the site's database, so it signs nothing.
import { HttpError, json, readJson, route } from "../../_lib/http.js";
import { connectionString, query } from "../../_lib/db.js";
import { formVersion, parseDataUrl } from "../../_lib/sign.js";
import { askCompany } from "../../_lib/countersign.js";
import { cleanPackValues, countersignOf, openPack, packConsent, packDocument, signedPackPdf } from "../../_lib/sign-pack.js";
import { sendSignedPdf, writePdf } from "../../_lib/signed-pdf-route.js";
import { saveSubmission } from "../../_lib/submission.js";

const isPreview = () => process.env.VERCEL_ENV === "preview";
const versionOf = (pack) => formVersion({ title: pack.title, blocks: [pack.agreement, pack.annex, pack.files.map((f) => f.pdf)] });

export default route(["GET", "POST"], async (req, res) => {
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  if (req.method === "GET") {
    const q = new URL(req.url, "http://x").searchParams;
    const pack = openPack(q.get("key"));
    if (!pack) throw new HttpError(404, "not_found");
    if (q.get("file")) {
      const f = pack.files.find((x) => x.id === q.get("file"));
      if (!f) throw new HttpError(404, "not_found");
      return writePdf(res, Buffer.from(f.pdf, "base64"), `${f.name}.pdf`, "inline");
    }
    if (!connectionString()) throw new HttpError(503, "not_configured");
    if (q.get("pdf")) return sendSignedPdf(res, q.get("pdf"), pack.formId);
    const { rows } = await query("SELECT 1 FROM sign.submissions WHERE form_id = $1 LIMIT 1", [pack.formId]);
    return json(res, 200, {
      title: pack.title,
      client: pack.client,
      given: pack.given,
      agreement: pack.agreement,
      annex: pack.annex,
      schedule: pack.schedule,
      files: pack.files.map(({ id, name }) => ({ id, name })),
      version: versionOf(pack),
      signed: rows.length > 0,
      preview: isPreview(),
    });
  }

  if (isPreview()) throw new HttpError(403, "preview");
  if (!connectionString()) throw new HttpError(503, "not_configured");
  const b = await readJson(req, 3 * 1024 * 1024);
  const pack = openPack(b.key);
  if (!pack) throw new HttpError(404, "not_found");
  if (b.accept !== true) throw new HttpError(400, "not_accepted");
  const v = cleanPackValues(b.values && typeof b.values === "object" ? b.values : {}, pack.given);
  const png = (k) => parseDataUrl(b.signatures?.[k], { allowed: ["image/png"], maxBytes: 1024 * 1024 });
  const images = { signature: png("signature"), signatureAnnex: png("signatureAnnex") };
  if (b.version !== versionOf(pack)) throw new HttpError(409, "form_changed");

  const doc = packDocument(pack, v);
  const saved = await saveSubmission(req, { id: pack.formId, title: doc.title, blocks: doc.blocks }, doc.fieldValues, Object.entries(images), {
    consent: packConsent(v.companyName),
    // its row in the forms list. Not published: the plain sign page would show it without this page's checks.
    before: async (db) => {
      await db.query(
        `INSERT INTO sign.forms (id, title, blocks, is_published, created_by) VALUES ($1, $2, '[]'::jsonb, false, 'system')
         ON CONFLICT (id) DO NOTHING`, [pack.formId, doc.title]);
      await db.query("SELECT 1 FROM sign.forms WHERE id = $1 FOR UPDATE", [pack.formId]);
      if ((await db.query("SELECT 1 FROM sign.submissions WHERE form_id = $1 LIMIT 1", [pack.formId])).rows[0]) throw new HttpError(409, "already_signed");
    },
    pdf: (submission) => signedPackPdf(pack, submission, { signature: images.signature.bytes, signatureAnnex: images.signatureAnnex.bytes }),
    countersign: await countersignOf(pack),
  });
  await askCompany(saved.id);
  json(res, 200, { ok: true, guid: saved.guid });
});
