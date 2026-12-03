// /api/sales/deal-film?id=      the demo film on a deal's order page (admin). See api/_lib/demo-film.js.
// /api/sales/deal-film?draft=   the same for a deal not created yet (the new-deal form): sales.film_drafts.
//                               ?draft=new: the first POST creates the draft; every answer carries its id
//                               (`draft`), which the form sends when it creates the deal (deals.js filmDraft).
// /api/sales/deal-film?client=  GET only: where the film of a client in the CRM is (clientFilm in _lib/sales.js)
//                               -> { configured, film, id, draft }: go on with ?id= or ?draft=, or, when both are
//                               null, with ?draft=new and crmClientId in the body.
//   GET                                            -> { configured, film }
//   POST { action: "demo_part", index, total, size, name, data }
//                                                  the demo HTML, gzipped in the browser, in parts of DEMO_PART bytes
//                                                  (base64) sent in order, up to DEMO_MAX in all
//   POST { action: "demo", name, gz }              the same in one part (up to 3.2MB gzipped), for an open old page
//   POST { action: "logo", fileId }                the client's logo, uploaded first through sales/upload
//   POST { action: "generate", failures?, notes?, script? }
//                                                  Claude writes the script, or corrects `script` after the actions
//                                                  that failed when it played and/or sales' notes on what to change;
//                                                  for a draft also { project, summary }, from the form
//   POST { action: "video_part", index, total, size, name, type, data }
//                                                  a ready video (MP4/WebM/MOV) instead of the film, in parts of
//                                                  VIDEO_PART bytes (base64) sent in order; it replaces the film on
//                                                  the page once the last part arrives, shown to the client at once
//   POST { action: "save", script?, published? }    sales edits the captions / shows or hides the film
//   POST { action: "remove", what: "demo"|"video"|"logo" }
// Each answers { configured, film } (and { draft } for a draft).
import { gunzipSync } from "node:zlib";
import { HttpError, json, readJson, route } from "../../_lib/http.js";
import { query } from "../../_lib/db.js";
import { requireSales } from "../../_lib/auth.js";
import { uuidParam } from "../../_lib/sign.js";
import { clientFilm, logEvent, str } from "../../_lib/sales.js";
import { cleanScript, DEMO_MAX, DEMO_PART, demoHtml, filmConfigured, VIDEO_MAX, VIDEO_PART, VIDEO_TYPES, writeFilm } from "../../_lib/demo-film.js";

const MAX_GZ = 3.2 * 1024 * 1024;

// the parts of a replaced or abandoned video are deleted: nothing else points at them
const dropParts = async (ids) => {
  const list = (ids || []).filter(Boolean);
  if (list.length) await query("DELETE FROM sign.files WHERE id = ANY($1::uuid[])", [list]);
};

// the demo's files: its parts in order (a demo from before parts is one file)
export const demoParts = (film) => film?.demoParts || (film?.demoFileId ? [film.demoFileId] : []);

// the demo's HTML, from all its parts
export async function readDemo(film) {
  const ids = demoParts(film);
  if (!ids.length) return null;
  const rows = (await query("SELECT id, data FROM sign.files WHERE id = ANY($1::uuid[])", [ids])).rows;
  const by = new Map(rows.map((r) => [r.id, r.data]));
  if (ids.some((x) => !by.has(x))) return null;
  return demoHtml(Buffer.concat(ids.map((x) => by.get(x))));
}

// every file a film points at
const filmFiles = (film) => [...demoParts(film), ...(film?.demoUpload?.parts || []), film?.logoFileId, ...(film?.video?.parts || []), ...(film?.videoUpload?.parts || [])];

// drafts of forms that were closed without creating the deal, with their files. A draft made for a client in the
// CRM waits for their deal however long it takes.
async function dropOldDrafts() {
  const old = await query("DELETE FROM sales.film_drafts WHERE updated_at < now() - interval '14 days' AND film->>'crmClientId' IS NULL RETURNING film");
  await dropParts(old.rows.flatMap((r) => filmFiles(r.film)));
}

const out = (film) => film && {
  hasDemo: Boolean(film.demoFileId),
  // in the file addresses, so the preview reloads when a file is replaced
  demoV: film.demoFileId ? film.demoFileId.slice(0, 8) : null,
  logoV: film.logoFileId ? film.logoFileId.slice(0, 8) : null,
  demoName: film.demoName || null,
  demoSize: film.demoSize || null,
  // more than one: the page puts the demo together from its parts (DemoFilm parts=)
  demoParts: demoParts(film).length,
  hasLogo: Boolean(film.logoFileId),
  hasVideo: Boolean(film.video),
  videoV: film.video ? film.video.parts[0].slice(0, 8) : null,
  videoName: film.video?.name || null,
  videoSize: film.video?.size || null,
  script: film.script || null,
  scriptAt: film.scriptAt || null,
  // what Claude was paid for this deal's scripts, one row per request
  usage: film.usage || [],
  published: Boolean(film.published),
};

async function save(id, film, draft) {
  await query(`UPDATE ${draft ? "sales.film_drafts" : "sales.deals"} SET film = $2, updated_at = now() WHERE id = $1`, [id, JSON.stringify(film)]);
  return film;
}

export default route(["GET", "POST"], async (req, res) => {
  const user = requireSales(req).user;
  const q = new URL(req.url, "http://x").searchParams;
  if (q.has("client")) {
    if (req.method !== "GET") throw new HttpError(400, "bad_action");
    const c = await clientFilm(str(q.get("client"), 80));
    return json(res, 200, { configured: filmConfigured(), film: out(c.film), id: c.deal, draft: c.draft });
  }
  const isDraft = q.has("draft");
  let d;
  if (isDraft && q.get("draft") === "new") {
    if (req.method === "GET") return json(res, 200, { configured: filmConfigured(), film: null, draft: null });
    d = { id: null, film: null, data: {} };
  } else if (isDraft) {
    d = (await query("SELECT id, film FROM sales.film_drafts WHERE id = $1", [uuidParam(q.get("draft"))])).rows[0];
    if (d) d.data = {};
  } else {
    d = (await query("SELECT id, data, client, film FROM sales.deals WHERE id = $1", [uuidParam(q.get("id"))])).rows[0];
  }
  if (!d) throw new HttpError(404, "not_found");
  let film = d.film || {};
  const reply = () => json(res, 200, { configured: filmConfigured(), film: out(d.film && film), ...(isDraft && { draft: d.id }) });
  if (req.method === "GET") return reply();

  const b = await readJson(req, 4.4 * 1024 * 1024);
  // a draft's project comes from the form, which has not saved it anywhere yet
  if (isDraft) d.data = { project: { name: str(b.project, 200), summary: str(b.summary, 2000) } };
  if (isDraft && !d.id) {
    await dropOldDrafts();
    const crmClientId = str(b.crmClientId, 80);
    const kept = crmClientId ? await clientFilm(crmClientId) : null;
    if (kept?.draft) { d.id = kept.draft; film = kept.film; }
    else {
      if (crmClientId) film = { crmClientId };
      d.id = (await query("INSERT INTO sales.film_drafts (created_by, film) VALUES ($1, $2) RETURNING id", [user, JSON.stringify(film)])).rows[0].id;
    }
  }
  const id = d.id;
  // the demo, complete: checked, and in place of the old one
  const newDemo = async (parts, gz, name) => {
    let html;
    try { html = gunzipSync(gz).toString("utf8"); } catch { await dropParts(parts); throw new HttpError(400, "bad_demo"); }
    if (!/<(html|body|script)\b/i.test(html)) { await dropParts(parts); throw new HttpError(400, "bad_demo"); }
    await dropParts(demoParts(film));
    // a new demo: the old script points at elements that may be gone
    film = { ...film, demoFileId: parts[0], demoParts: parts, demoUpload: null, demoName: name, demoSize: html.length, script: null, scriptAt: null, published: Boolean(film.video && film.published) };
  };
  switch (b.action) {
    case "demo": {
      const gz = Buffer.from(String(b.gz || ""), "base64");
      if (!gz.length || gz.length > MAX_GZ) throw new HttpError(413, "too_large");
      const name = str(b.name, 200) || "demo.html";
      const f = await query(
        "INSERT INTO sign.files (is_public, name, content_type, size, data) VALUES (false, $1, 'application/gzip', $2, $3) RETURNING id",
        [name, gz.length, gz]);
      await newDemo([f.rows[0].id], gz, name);
      break;
    }
    case "demo_part": {
      const size = Math.trunc(Number(b.size));
      const total = Math.ceil(size / DEMO_PART);
      const index = Math.trunc(Number(b.index));
      if (!(size > 0) || size > DEMO_MAX) throw new HttpError(413, "too_large");
      if (Number(b.total) !== total || !(index >= 0 && index < total)) throw new HttpError(400, "bad_part");
      const bytes = Buffer.from(String(b.data || ""), "base64");
      if (bytes.length !== (index < total - 1 ? DEMO_PART : size - DEMO_PART * (total - 1))) throw new HttpError(400, "bad_part");
      let up = film.demoUpload;
      if (index === 0) { await dropParts(up?.parts); up = { name: str(b.name, 200) || "demo.html", size, parts: [] }; }
      else if (!up || up.size !== size || up.parts.length !== index) throw new HttpError(409, "bad_part");
      const f = await query(
        "INSERT INTO sign.files (is_public, name, content_type, size, data) VALUES (false, $1, 'application/gzip', $2, $3) RETURNING id",
        [total > 1 ? `${up.name} (${index + 1}/${total})` : up.name, bytes.length, bytes]);
      up = { ...up, parts: [...up.parts, f.rows[0].id] };
      if (up.parts.length < total) { film = { ...film, demoUpload: up }; break; }
      let gz = bytes;
      if (total > 1) {
        const rows = (await query("SELECT id, data FROM sign.files WHERE id = ANY($1::uuid[])", [up.parts])).rows;
        const by = new Map(rows.map((r) => [r.id, r.data]));
        gz = Buffer.concat(up.parts.map((x) => by.get(x) || Buffer.alloc(0)));
        if (gz.length !== size) { await dropParts(up.parts); film = { ...film, demoUpload: null }; await save(id, film, isDraft); throw new HttpError(409, "bad_part"); }
      }
      await newDemo(up.parts, gz, up.name);
      break;
    }
    case "logo": {
      const fid = uuidParam(b.fileId);
      const f = (await query("SELECT content_type FROM sign.files WHERE id = $1", [fid])).rows[0];
      if (!f || !/^image\//.test(f.content_type)) throw new HttpError(400, "bad_file");
      film = { ...film, logoFileId: fid };
      break;
    }
    case "generate": {
      const html = await readDemo(film);
      if (!html) throw new HttpError(400, "no_demo");
      const failures = Array.isArray(b.failures) ? b.failures.map((x) => str(x, 300)).filter(Boolean) : [];
      const notes = str(b.notes, 3000);
      const fix = (failures.length || notes) && b.script ? { script: cleanScript(b.script), failures, notes } : null;
      const { script, usage } = await writeFilm(html, { project: d.data.project?.name, summary: d.data.project?.summary, fix });
      const at = new Date().toISOString();
      // made with the deal, the first film is shown to the client from the start (sales can switch it off)
      const first = isDraft && !film.script && !film.video;
      film = { ...film, script, scriptAt: at, ...(first && { published: true }), usage: [...(film.usage || []), { at, fix: Boolean(fix), ...usage }].slice(-30) };
      if (!isDraft) await logEvent("deal", id, fix ? "film_fixed" : "film_written", { by: user, scenes: script.scenes.length, usage, ...(fix?.notes && { notes: fix.notes }) });
      break;
    }
    case "save": {
      if (b.script !== undefined) film = { ...film, script: cleanScript(b.script) };
      if (b.published !== undefined) {
        if (b.published && !film.video && !(film.demoFileId && film.script)) throw new HttpError(400, "no_script");
        film = { ...film, published: Boolean(b.published) };
      }
      break;
    }
    case "video_part": {
      const size = Math.trunc(Number(b.size));
      const total = Math.ceil(size / VIDEO_PART);
      const index = Math.trunc(Number(b.index));
      if (!VIDEO_TYPES.includes(b.type)) throw new HttpError(400, "unsupported_file_type");
      if (!(size > 0) || size > VIDEO_MAX) throw new HttpError(413, "too_large");
      if (Number(b.total) !== total || !(index >= 0 && index < total)) throw new HttpError(400, "bad_part");
      const bytes = Buffer.from(String(b.data || ""), "base64");
      if (bytes.length !== (index < total - 1 ? VIDEO_PART : size - VIDEO_PART * (total - 1))) throw new HttpError(400, "bad_part");
      let up = film.videoUpload;
      if (index === 0) { await dropParts(up?.parts); up = { name: str(b.name, 200) || "video.mp4", type: b.type, size, parts: [] }; }
      else if (!up || up.size !== size || up.parts.length !== index) throw new HttpError(409, "bad_part");
      const f = await query(
        "INSERT INTO sign.files (is_public, name, content_type, size, data) VALUES (false, $1, $2, $3, $4) RETURNING id",
        [`${up.name} (${index + 1}/${total})`, b.type, bytes.length, bytes]);
      up = { ...up, parts: [...up.parts, f.rows[0].id] };
      if (up.parts.length < total) { film = { ...film, videoUpload: up }; break; }
      await dropParts(film.video?.parts);
      // a ready video is meant to be seen: it shows at once (sales can switch it off)
      film = { ...film, video: up, videoUpload: null, published: true };
      if (!isDraft) await logEvent("deal", id, "film_video", { by: user, size });
      break;
    }
    case "remove": {
      if (b.what === "logo") film = { ...film, logoFileId: null };
      else if (b.what === "video") { await dropParts(film.video?.parts); film = { ...film, video: null }; }
      else { await dropParts(demoParts(film)); film = { ...film, demoFileId: null, demoParts: null, demoName: null, demoSize: null, script: null, scriptAt: null }; }
      // nothing left to show
      if (!film.video && !(film.demoFileId && film.script)) film.published = false;
      break;
    }
    default:
      throw new HttpError(400, "bad_action");
  }
  d.film = await save(id, film, isDraft);
  film = d.film;
  return reply();
});
