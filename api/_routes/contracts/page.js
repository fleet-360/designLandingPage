// GET /api/contracts/page?slug=<slug>   A custom contract: the HTML page stored in sign.forms.
// vercel.json (and tools/dev.mjs) sends /<slug> here, for addresses that end in a year (-2027).
// Anyone with the link reads a published page; a draft only the admin. Never indexed.
import { HttpError, route } from "../../_lib/http.js";
import { connectionString, query } from "../../_lib/db.js";
import { sessionUser } from "../../_lib/session.js";
import { SLUG_RE } from "../../_lib/sign.js";

const NOT_FOUND = `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>העמוד לא נמצא</title></head><body style="font-family:sans-serif;text-align:center;padding:20vh 20px"><h1>העמוד לא נמצא</h1><p>בדקו שהקישור הועתק במלואו.</p><p><a href="/">לעמוד הבית</a></p></body></html>`;

function html(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.end(body);
}

export default route(["GET", "HEAD"], async (req, res) => {
  if (!connectionString()) throw new HttpError(503, "not_configured");
  const slug = String(new URL(req.url, "http://x").searchParams.get("slug") || "").toLowerCase();
  if (!SLUG_RE.test(slug)) return html(res, 404, NOT_FOUND);
  const { rows } = await query("SELECT html, is_published FROM sign.forms WHERE slug = $1 AND kind = 'custom'", [slug]);
  const page = rows[0];
  if (!page || (!page.is_published && !sessionUser(req))) return html(res, 404, NOT_FOUND);
  html(res, 200, page.html);
});
