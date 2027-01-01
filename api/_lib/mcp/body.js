// Request bodies the other routes never get: a form post and a JSON array. On Vercel the body may already be
// parsed (req.body, whose getter throws on broken JSON); locally it is a stream.
import { HttpError } from "../http.js";

export async function readBody(req, limit = 4 * 1024 * 1024) {
  let body;
  try { body = req.body; } catch { throw new HttpError(400, "bad_body"); }
  if (body !== undefined && body !== null) return Buffer.isBuffer(body) ? body.toString("utf8") : body;
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, "too_large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// -> any JSON value
export async function readAnyJson(req, limit) {
  const body = await readBody(req, limit);
  if (typeof body !== "string") return body;
  try { return JSON.parse(body); } catch { throw new HttpError(400, "bad_json"); }
}

// application/x-www-form-urlencoded (or JSON) -> { field: string }
export async function readForm(req) {
  const body = await readBody(req, 64 * 1024);
  if (typeof body !== "string") return body || {};
  if (/json/i.test(String(req.headers["content-type"] || ""))) {
    try { return JSON.parse(body) || {}; } catch { throw new HttpError(400, "bad_json"); }
  }
  return Object.fromEntries(new URLSearchParams(body));
}
