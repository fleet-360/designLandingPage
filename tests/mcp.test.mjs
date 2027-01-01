// The MCP server's parts that need no database. The rest: tests/e2e-mcp.mjs.
import assert from "node:assert/strict";
import test from "node:test";

process.env.PAY_LINK_SECRET = "test-link-secret";
const { parseRedirect, readClient, registerClient, checkAuthorize } = await import("../api/_lib/mcp/oauth.js");
const { TOOLS, describe } = await import("../api/_lib/mcp/server.js");
const { check, s } = await import("../api/_lib/mcp/schema.js");
const { matches, tidy } = await import("../api/_lib/mcp/shape.js");

test("only Claude's addresses and this computer may receive a code", () => {
  for (const u of ["https://claude.ai/api/mcp/auth_callback", "https://claude.com/api/mcp/auth_callback", "http://localhost:3118/callback", "http://127.0.0.1:1/callback"]) assert.ok(parseRedirect(u), u);
  for (const u of ["https://claude.ai.example.com/api/mcp/auth_callback", "https://claude.ai/api/mcp/auth_callback?x=1", "https://localhost/callback", "http://localhost.example.com/callback", "javascript:alert(1)", "http://a@localhost/", ""]) assert.equal(parseRedirect(u), null, u);
});

test("a client_id is what we signed, and carries its own addresses", () => {
  const c = registerClient({ client_name: "Claude <b>", redirect_uris: ["http://localhost:1/callback"] });
  assert.deepEqual(readClient(c.client_id), { name: "Claude b", redirects: ["http://localhost:1/callback"] });
  assert.equal(readClient(`${c.client_id.slice(0, -1)}A`.replace(/AA$/, "BA")), null);
  const p = { client_id: c.client_id, response_type: "code", code_challenge_method: "S256", code_challenge: "a".repeat(43) };
  assert.equal(checkAuthorize({ ...p, redirect_uri: "http://localhost:999/callback" }, "x").error, null);
  assert.throws(() => checkAuthorize({ ...p, redirect_uri: "http://localhost:999/other" }, "x"), /invalid_redirect_uri/);
  assert.equal(checkAuthorize({ ...p, redirect_uri: "http://localhost:999/callback", resource: "https://other.example/mcp" }, "x").error, "invalid_target");
});

test("every tool is described, and what mails, charges, cancels or deletes asks first", () => {
  for (const t of TOOLS) {
    const d = describe(t);
    assert.ok(d.description.length < 1000 && d.title.length < 65, t.name);
    assert.ok(["admin", "sales"].includes(t.who) && ["read", "write", "confirm"].includes(t.access), t.name);
    for (const r of t.required || []) assert.ok(t.input[r], `${t.name}.${r}`);
    if (t.access === "confirm") assert.equal(typeof t.preview, "function", t.name);
    if (/^(send|delete|cancel|charge|resume|publish|undo|settle)_/.test(t.name)) assert.equal(t.access, "confirm", t.name);
  }
});

test("arguments are checked before anything runs", () => {
  const schema = s.object({ d: s.date("x"), n: s.int("x", 1, 3), l: s.list(s.email("x"), "x", 2) }, ["n"]);
  check(schema, { n: 2, d: "2027-02-28", l: ["a@b.co"] });
  for (const bad of [{}, { n: 4 }, { n: 1.5 }, { n: 1, d: "2027-02-30" }, { n: 1, l: ["x"] }, { n: 1, more: 1 }, { n: "1" }]) assert.throws(() => check(schema, bad), /bad_input/);
});

test("answers carry no bank account, and times are Israel's", () => {
  assert.deepEqual(tidy({ at: "2027-01-01T10:00:00.000Z", bank: { account: "1" }, payInfo: { transfer: { account: "1" }, card: true }, none: null }), { at: "2027-01-01 12:00", payInfo: { card: true } });
  assert.ok(matches("חברת דוגמה", 'חברת דוגמה בע"מ') && matches("050-123-4567", "+972501234567") && !matches("אחר", "חברת דוגמה"));
});
