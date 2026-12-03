// GET /api/sales/deal-file?token=&kind=signed|spec|demo|logo|video     the client's own files (the token is the key)
// GET /api/sales/deal-file?id=&kind=signed|spec|demo|logo|video        the same for the signed-in admin
// GET /api/sales/deal-file?draft=&kind=demo|logo|video                 the film of a deal not created yet (admin)
// demo: the demo film's HTML with its driver (api/_lib/demo-film.js), sandboxed: it runs without an origin,
// so it can reach neither the page that frames it nor anyone's cookies. Gzipped, so a demo of many MB still
// fits in one answer. A demo stored in more than one part comes to the page part by part instead:
//   &part=0..n-1  the stored gzip, one part per answer;  &part=scripts  the shim and the driver (JSON)
// and the page puts it together in a sandboxed frame (contracts/src/client/DemoFilm.jsx).
import { gzipSync } from "node:zlib";
import { HttpError, route } from "../../_lib/http.js";
import { query } from "../../_lib/db.js";
import { salesIdentity } from "../../_lib/session.js";
import { uuidParam } from "../../_lib/sign.js";
import { stampedSpecPdf } from "../../_lib/spec-pdf.js";
import { FILM_SCRIPTS, VIDEO_PART, withDriver } from "../../_lib/demo-film.js";
import { demoParts, readDemo } from "./deal-film.js";

// as for /contracts in vercel.json
const FRAMED_BY = "frame-ancestors 'self' https://*.base44.app https://*.base44.com";

// the ready video, one part per answer: the browser asks again for the next range
async function sendVideo(req, res, v) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ""));
  let start = m && m[1] !== "" ? Number(m[1]) : 0;
  let end = m && m[2] !== "" ? Number(m[2]) : v.size - 1;
  if (m && m[1] === "" && m[2] !== "") { start = Math.max(0, v.size - Number(m[2])); end = v.size - 1; }
  if (start >= v.size || start > end) {
    res.statusCode = 416;
    res.setHeader("Content-Range", `bytes */${v.size}`);
    return res.end();
  }
  const part = Math.floor(start / VIDEO_PART);
  end = Math.min(end, v.size - 1, (part + 1) * VIDEO_PART - 1);
  const f = (await query("SELECT data FROM sign.files WHERE id = $1", [v.parts[part]])).rows[0];
  if (!f) throw new HttpError(404, "not_found");
  const body = f.data.subarray(start - part * VIDEO_PART, end - part * VIDEO_PART + 1);
  // always partial, also without a Range header: the whole file never fits in one answer
  res.statusCode = 206;
  res.setHeader("Content-Type", v.type);
  res.setHeader("Accept-Ranges", "bytes");
  res.setHeader("Content-Range", `bytes ${start}-${end}/${v.size}`);
  res.setHeader("Content-Length", body.length);
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(body);
}


export default route(["GET"], async (req, res) => {
  const q = new URL(req.url, "http://x").searchParams;
  let d;
  if (q.get("draft")) {
    if (!salesIdentity(req)) throw new HttpError(401, "signed_out");
    d = (await query("SELECT film FROM sales.film_drafts WHERE id = $1", [uuidParam(q.get("draft"))])).rows[0];
    if (d) d.data = {};
  } else if (q.get("id")) {
    if (!salesIdentity(req)) throw new HttpError(401, "signed_out");
    d = (await query("SELECT * FROM sales.deals WHERE id = $1", [uuidParam(q.get("id"))])).rows[0];
  } else if (/^[A-Za-z0-9_-]{20,40}$/.test(String(q.get("token") || ""))) {
    d = (await query("SELECT * FROM sales.deals WHERE token = $1", [q.get("token")])).rows[0];
  }
  if (!d) throw new HttpError(404, "not_found");
  const kind = q.get("kind");
  // these files show in a frame of a page that the CRM itself frames: vercel.json's X-Frame-Options: SAMEORIGIN
  // on /api would refuse them there, as browsers check every frame above. frame-ancestors takes its place.
  res.setHeader("Content-Security-Policy", FRAMED_BY);
  if (kind === "video") {
    if (!d.film?.video) throw new HttpError(404, "not_found");
    return sendVideo(req, res, d.film.video);
  }
  if (kind === "demo") {
    const parts = demoParts(d.film);
    if (!parts.length) throw new HttpError(404, "not_found");
    const part = q.get("part");
    res.setHeader("X-Content-Type-Options", "nosniff");
    // the address changes with the file (?v=), so a short private cache is safe
    res.setHeader("Cache-Control", "private, max-age=600");
    if (part === "scripts") {
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      return res.end(JSON.stringify(FILM_SCRIPTS));
    }
    if (part !== null) {
      const i = Number(part);
      if (!Number.isInteger(i) || i < 0 || i >= parts.length) throw new HttpError(404, "not_found");
      const f = (await query("SELECT data FROM sign.files WHERE id = $1", [parts[i]])).rows[0];
      if (!f) throw new HttpError(404, "not_found");
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/octet-stream");
      res.setHeader("X-Demo-Parts", String(parts.length));
      res.setHeader("Content-Length", f.data.length);
      return res.end(f.data);
    }
    const html = await readDemo(d.film);
    if (!html) throw new HttpError(404, "not_found");
    const plain = Buffer.from(withDriver(html), "utf8");
    const gz = /\bgzip\b/.test(String(req.headers["accept-encoding"] || ""));
    const body = gz ? gzipSync(plain, { level: 6 }) : plain;
    res.statusCode = 200;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    if (gz) res.setHeader("Content-Encoding", "gzip");
    res.setHeader("Vary", "Accept-Encoding");
    res.setHeader("Content-Length", body.length);
    res.setHeader("Content-Security-Policy", `sandbox allow-scripts; ${FRAMED_BY}`);
    return res.end(body);
  }
  // the spec as it was approved and signed, once it was; before that, the one in the deal
  const specId = d.snapshot?.spec?.fileId || d.snapshot?.order?.project?.specFileId || d.data.project?.specFileId;
  const fileId = { signed: d.signed_pdf_file_id, spec: specId, logo: d.film?.logoFileId }[kind];
  if (!fileId) throw new HttpError(404, "not_found");
  const f = (await query("SELECT name, content_type, data FROM sign.files WHERE id = $1", [fileId])).rows[0];
  if (!f) throw new HttpError(404, "not_found");
  if (kind === "logo") {
    res.statusCode = 200;
    res.setHeader("Content-Type", f.content_type);
    res.setHeader("Content-Length", f.data.length);
    // the address changes with the file (?v=), so a short private cache is safe
    res.setHeader("Cache-Control", "private, max-age=600");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.end(f.data);
  }
  // the spec opens as Appendix B: each page with the strip that says the hours in it are estimates
  if (kind === "spec" && f.content_type === "application/pdf") {
    try {
      const pr = d.snapshot?.spec || { pages: (d.snapshot?.order?.project || d.data.project)?.specPages, pageCount: (d.snapshot?.order?.project || d.data.project)?.specPageCount };
      f.data = await stampedSpecPdf(f.data, { number: d.number, pages: pr.pages, pageCount: pr.pageCount });
    } catch (e) { console.error("[deal-file] spec stamp failed:", e?.message); }
  }
  res.statusCode = 200;
  res.setHeader("Content-Type", f.content_type);
  res.setHeader("Content-Length", f.data.length);
  res.setHeader("Content-Disposition", `${kind === "signed" ? "attachment" : "inline"}; filename="document.pdf"; filename*=UTF-8''${encodeURIComponent(f.name || "document.pdf")}`);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(f.data);
});
