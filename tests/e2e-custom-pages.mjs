// Custom contracts (HTML pages kept in the database) through the real router, against the local database
// in .env. Refuses any database that is not on this computer. Run: node --test tests/e2e-custom-pages.mjs
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { loadDotEnv } from "../api/_lib/env.js";
import handler from "../api/router.js";
import { query } from "../api/_lib/db.js";

loadDotEnv(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(process.env.DATABASE_URL || "")) throw new Error("local database only");

const SLUG = `e2e-custom-${Date.now()}-2027`;
const HTML = "<!DOCTYPE html><html lang=\"he\"><head><title>בדיקה</title></head><body>שלום</body></html>";
let site, base, cookie, id;

before(async () => {
  site = http.createServer(handler);
  base = await new Promise((r) => site.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${site.address().port}`)));
  const r = await fetch(`${base}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user: process.env.PAY_ADMIN_USER, password: process.env.PAY_ADMIN_PASSWORD }),
  });
  assert.equal(r.status, 200);
  cookie = r.headers.get("set-cookie").split(";")[0];
});
after(async () => {
  await query("DELETE FROM sign.forms WHERE slug LIKE 'e2e-custom-%'");
  site.close();
  await globalThis.__proAlgoPool?.end();
});

const forms = (method, body, q = "", admin = true) => fetch(`${base}/api/contracts/forms${q}`, {
  method, headers: { "Content-Type": "application/json", ...(admin ? { Cookie: cookie } : {}) },
  body: body && JSON.stringify(body),
});
const page = (slug = SLUG, admin = false) => fetch(`${base}/api/router?__route=contracts/page&slug=${slug}`, { headers: admin ? { Cookie: cookie } : {} });

test("only the admin uploads, and only a whole page at an address ending in a year", async () => {
  const good = { kind: "custom", slug: SLUG, html: HTML, title: "בדיקה" };
  assert.equal((await forms("POST", good, "", false)).status, 401);
  assert.equal((await forms("POST", { ...good, slug: "pricing" })).status, 400);
  assert.equal((await forms("POST", { ...good, html: "just text" })).status, 400);
  const r = await forms("POST", good);
  assert.equal(r.status, 201);
  const { item } = await r.json();
  id = item.id;
  assert.equal(item.kind, "custom");
  assert.equal(item.is_published, false);
  assert.equal("html" in item, false);
  assert.equal((await forms("POST", good)).status, 409);
});

test("a draft is only the admin's; published, anyone with the link gets the exact page, unindexed", async () => {
  assert.equal((await page()).status, 404);
  assert.equal((await page(SLUG, true)).status, 200);
  assert.equal((await forms("PATCH", { is_published: true }, `?id=${id}`)).status, 200);
  const r = await page();
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type"), /text\/html/);
  assert.match(r.headers.get("x-robots-tag"), /noindex/);
  assert.equal(await r.text(), HTML);
  assert.equal((await page("no-such-page-2027")).status, 404);
});

test("replacing the file keeps the address; the list never carries the html", async () => {
  assert.equal((await forms("PATCH", { html: HTML.replace("שלום", "חדש") }, `?id=${id}`)).status, 200);
  assert.match(await (await page()).text(), /חדש/);
  const { items } = await (await forms("GET")).json();
  const row = items.find((f) => f.id === id);
  assert.equal(row.slug, SLUG);
  assert.equal("html" in row, false);
});

test("ordinary forms work as before and take no html; a custom page takes no signatures", async () => {
  const { item } = await (await forms("POST", { title: "e2e", blocks: [] })).json();
  assert.equal(item.kind, "form");
  assert.equal((await forms("PATCH", { html: HTML }, `?id=${item.id}`)).status, 400);
  assert.equal((await forms("DELETE", null, `?id=${item.id}`)).status, 200);
  const r = await fetch(`${base}/api/contracts/submit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ form_id: id }) });
  assert.equal(r.status, 404);
});
