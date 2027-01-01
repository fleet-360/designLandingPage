// The MCP server end to end, as Claude uses it: registration, the approval page, tokens, every kind of tool.
// It starts the API itself, with a stand-in for Toro (mail, charges) and for the CRM, on a LOCAL database only,
// and every client in it is made up.
// Run: DATABASE_URL=postgres://...@127.0.0.1/some_empty_db node tools/migrate.mjs && the same with tests/e2e-mcp.mjs
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import http from "node:http";
import { pathToFileURL } from "node:url";

const db = new URL(process.env.DATABASE_URL || "postgres://none");
if (!["127.0.0.1", "localhost"].includes(db.hostname)) throw new Error("This test runs on a local database only (DATABASE_URL).");

const listen = (fn) => new Promise((ok) => { const srv = http.createServer(fn).listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${srv.address().port}`)); });
const bodyOf = async (req) => { let s = ""; for await (const c of req) s += c; return s; };

// stand-ins: what would have been mailed or charged, and the CRM's two sign-in functions
const toro = [];
process.env.TORO_URL = await listen(async (req, res) => { toro.push({ path: req.url, body: JSON.parse(await bodyOf(req) || "{}") }); res.end('{"ok":true}'); });
const CRM = "test-crm-secret-0123456789";
const crm = [];
const crmUrl = await listen(async (req, res) => {
  const b = JSON.parse(await bodyOf(req) || "{}");
  crm.push({ path: req.url, b });
  const answer = (status, o) => { res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(o)); };
  if (req.url.endsWith("/backofficeSession")) return b.password === "right-crm-password" ? answer(200, { token: `t-${b.username}` }) : answer(401, {});
  if (req.url.endsWith("/salesLink")) {
    const t = Buffer.from(JSON.stringify({ u: "dana", n: "דנה", e: "dana@example.com", exp: Date.now() + 1e6 })).toString("base64url");
    return answer(200, { ticket: `${t}.${createHmac("sha256", CRM).update(t).digest("base64url")}` });
  }
  answer(200, {});
});
Object.assign(process.env, {
  MCP_ENABLED: "1", PAY_ADMIN_USER: "test-admin", PAY_ADMIN_PASSWORD: "test-password-1", PAY_LINK_SECRET: "test-link-secret", CRM_LINK_SECRET: CRM, CRM_EVENTS_URL: `${crmUrl}/functions/salesEvent`, MCP_CRM_LOGIN: "1",
});
delete process.env.VERCEL_ENV; delete process.env.VERCEL; delete process.env.PAY_SESSION_SECRET; delete process.env.INFORU_TOKEN;

const router = (await import(pathToFileURL(new URL("../api/router.js", import.meta.url).pathname).href)).default;
const BASE = await listen((req, res) => {
  const known = /^\/\.well-known\/oauth-(protected-resource|authorization-server)(\/|$)/.exec(req.url);
  if (known) req.url = `/api/router?__route=mcp/metadata&doc=${known[1] === "protected-resource" ? "resource" : "server"}`;
  return router(req, res);
});
const { query } = await import("../api/_lib/db.js");
await query("DELETE FROM pay.login_failures");
const MCP = `${BASE}/api/mcp`;
const RUN = randomBytes(3).toString("hex");
let passed = 0;
const ok = (name) => { passed++; console.log(`ok  ${name}`); };

// ---- connecting ----

const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const post = (path, form) => fetch(`${BASE}${path}`, { method: "POST", body: new URLSearchParams(form), redirect: "manual" });
const jsonPost = (path, body) => fetch(`${BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const r401 = await fetch(MCP, { method: "POST", body: "{}" });
assert.equal(r401.status, 401);
const meta = await (await fetch(/resource_metadata="([^"]+)"/.exec(r401.headers.get("www-authenticate"))[1])).json();
assert.equal(meta.resource, MCP);
const as = await (await fetch(`${meta.authorization_servers[0]}/.well-known/oauth-authorization-server`)).json();
assert.equal(as.issuer, BASE);
assert.deepEqual(as.code_challenge_methods_supported, ["S256"]);
assert.equal((await fetch(MCP)).status, 405);
ok("an unknown caller is told where to sign in");

for (const uri of ["https://evil.example/cb", "http://claude.ai/api/mcp/auth_callback", "https://claude.ai.evil.example/api/mcp/auth_callback", "https://claude.ai/other"]) {
  assert.equal((await jsonPost("/api/mcp/register", { redirect_uris: [uri] })).status, 400, uri);
}
const client = await (await jsonPost("/api/mcp/register", { client_name: "Claude", redirect_uris: [CALLBACK] })).json();
assert.ok(client.client_id);
ok("only Claude's own return addresses can register");

function request(c = client.client_id, redirect = CALLBACK) {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, p: { client_id: c, redirect_uri: redirect, response_type: "code", state: "st&1", code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", resource: MCP, scope: "read write" } };
}
const login = { user: "test-admin", password: "test-password-1", name: "בדיקה", decision: "approve", can_write: "1" };

const q1 = request();
const pageHtml = await (await fetch(`${as.authorization_endpoint}?${new URLSearchParams(q1.p)}`)).text();
assert.match(pageHtml, /claude\.ai/);
assert.equal((await fetch(`${as.authorization_endpoint}?${new URLSearchParams({ ...q1.p, redirect_uri: "https://evil.example/" })}`)).status, 400);
assert.equal((await fetch(`${as.authorization_endpoint}?${new URLSearchParams({ ...q1.p, client_id: `${client.client_id}x` })}`)).status, 400);
const noPkce = await fetch(`${as.authorization_endpoint}?${new URLSearchParams({ ...q1.p, code_challenge_method: "plain" })}`, { redirect: "manual" });
assert.equal(new URL(noPkce.headers.get("location")).searchParams.get("error"), "invalid_request");
const xss = await (await fetch(`${as.authorization_endpoint}?${new URLSearchParams({ ...q1.p, state: '"><script>x</script>' })}`)).text();
assert.ok(!xss.includes("<script>"));
const denied = await post("/api/mcp/authorize", { ...q1.p, decision: "deny" });
assert.equal(new URL(denied.headers.get("location")).searchParams.get("error"), "access_denied");
const wrong = await post("/api/mcp/authorize", { ...q1.p, ...login, password: "nope" });
assert.equal(wrong.status, 401);
assert.ok(!(await wrong.text()).includes("nope"));
assert.equal((await post("/api/mcp/authorize", { ...q1.p, ...login, name: "" })).status, 400);
ok("the approval page refuses what it should");

async function connect(extra = {}, req = request()) {
  const a = await post("/api/mcp/authorize", { ...req.p, ...login, ...extra });
  assert.equal(a.status, 303, await a.text());
  const u = new URL(a.headers.get("location"));
  assert.equal(u.searchParams.get("state"), "st&1");
  const ask = { grant_type: "authorization_code", client_id: req.p.client_id, redirect_uri: req.p.redirect_uri, code: u.searchParams.get("code"), code_verifier: req.verifier, resource: MCP };
  return { ask, tokens: () => post("/api/mcp/token", ask).then((r) => r.json()) };
}
const one = await connect();
assert.equal((await post("/api/mcp/token", { ...one.ask, code_verifier: "x".repeat(43) })).status, 400);
const t1 = await one.tokens();
assert.ok(t1.access_token && t1.refresh_token);
const call0 = (token, m) => fetch(MCP, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(m) });
assert.equal((await call0(t1.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 200);
assert.equal((await post("/api/mcp/token", one.ask)).status, 400);
assert.equal((await call0(t1.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 401);
ok("a code works once, and a stolen one ends the connection");

const t2 = await (await connect()).tokens();
const refresh = (token) => post("/api/mcp/token", { grant_type: "refresh_token", client_id: client.client_id, refresh_token: token });
const t3 = await (await refresh(t2.refresh_token)).json();
assert.ok(t3.access_token && t3.refresh_token !== t2.refresh_token);
assert.equal((await refresh(t2.refresh_token)).status, 200);      // the answer got lost: once more within a minute
await query("UPDATE mcp.tokens SET used_at = now() - interval '5 minutes' WHERE used_at IS NOT NULL");
assert.equal((await refresh(t2.refresh_token)).status, 400);
assert.equal((await refresh(t3.refresh_token)).status, 400);
ok("refresh tokens rotate, and an old one ends the connection");

const t4 = await (await connect()).tokens();
process.env.PAY_ADMIN_PASSWORD = "changed";
assert.equal((await call0(t4.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 401);
process.env.PAY_ADMIN_PASSWORD = "test-password-1";
await post("/api/mcp/revoke", { token: t4.refresh_token });
assert.equal((await call0(t4.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 401);
const cc = await (await jsonPost("/api/mcp/register", { client_name: "Claude Code", redirect_uris: ["http://localhost:1111/callback"] })).json();
const local = await (await connect({}, request(cc.client_id, "http://localhost:2222/callback"))).tokens();
assert.ok(local.access_token);
ok("a new password or a revocation ends connections; Claude Code may use any port");

// ---- the protocol ----

let rpc = 0;
const maker = (token) => {
  const send = async (method, params, headers = {}) => {
    const r = await fetch(MCP, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rpc, method, params }) });
    return { status: r.status, body: await r.json() };
  };
  const tool = async (name, args = {}) => {
    const { body } = await send("tools/call", { name, arguments: args });
    const text = body.result.content[0].text;
    if (body.result.isError) throw new Error(text);
    return JSON.parse(text);
  };
  const confirmed = async (name, args) => {
    const p = await tool(name, args);
    assert.ok(p.needs_confirmation && p.confirm_token, name);
    return tool(name, { ...args, confirm_token: p.confirm_token });
  };
  return { send, tool, confirmed };
};
const full = await (await connect()).tokens();
const A = maker(full.access_token);
const init = await A.send("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
assert.equal(init.body.result.protocolVersion, "2025-06-18");
assert.equal((await A.send("initialize", { protocolVersion: "1999-01-01" })).body.result.protocolVersion, "2025-11-25");
assert.equal((await call0(full.access_token, { jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
const tools = (await A.send("tools/list")).body.result.tools;
assert.equal(new Set(tools.map((t) => t.name)).size, tools.length);
for (const t of tools) {
  assert.match(t.name, /^[a-z_]{1,64}$/);
  assert.match(t.description, t.annotations.readOnlyHint ? /^READ ONLY/ : t.annotations.destructiveHint ? /^NEEDS CONFIRMATION/ : /^CHANGES DATA/);
  assert.ok(t.annotations.destructiveHint === Boolean(t.inputSchema.properties.confirm_token), t.name);
}
assert.ok(!tools.some((t) => t.name === "charge_card_now"));
const M = "io.modelcontextprotocol/protocolVersion";
const modern = (method, extra = {}, v = "2026-07-28", h = {}) => A.send(method, { ...extra, _meta: { [M]: v } }, { "MCP-Protocol-Version": v, "Mcp-Method": method, ...(extra.name && { "Mcp-Name": extra.name }), ...h });
const disc = await modern("server/discover");
assert.ok(disc.body.result.supportedVersions.includes("2026-07-28") && disc.body.result.resultType === "complete");
assert.equal((await modern("tools/call", { name: "whoami", arguments: {} })).body.result.isError, false);
assert.deepEqual([(await modern("ping", {}, "2030-01-01")).body.error.code, (await modern("tools/list", {}, undefined, { "Mcp-Method": "ping" })).body.error.code], [-32022, -32020]);
assert.equal((await modern("nope/nope")).status, 404);
assert.equal((await fetch(MCP, { method: "POST", headers: { Authorization: `Bearer ${full.access_token}`, Origin: "https://evil.example" }, body: "{}" })).status, 403);
assert.equal((await fetch(MCP, { method: "POST", headers: { Authorization: `Bearer ${full.access_token}` }, body: "{" })).status, 400);
ok(`both protocol generations answer; ${tools.length} tools`);

// ---- spec requests and deals ----

const CO = `חברת בדיקה ${RUN}`;
const TAX = String(510000000 + (parseInt(RUN, 16) % 9000000));   // collections finds a customer by it
const mail = `client-${RUN}@example.com`;
const spec = (await A.tool("create_spec_request", { client_name: "ישראל ישראלי", company: CO, email: mail, phone: "0501234567", price_before_vat: 1200, crm_client_id: `crm-${RUN}` })).created;
assert.equal(spec.price_before_vat, 1200);
assert.equal(toro.length, 0);
assert.ok(crm.some((c) => c.b.event === "discovery_sent" && c.b.crmClientId === `crm-${RUN}`));
const again = await A.tool("create_spec_request", { client_name: "ישראל ישראלי", company: CO, email: mail, phone: "0501234567", price_before_vat: 1200, crm_client_id: `crm-${RUN}` });
assert.ok(again.repeated_call);
assert.equal((await A.tool("list_spec_requests", { search: CO })).total, 1);
await A.tool("update_spec_request", { id: spec.id, price_before_vat: 1500, note: "הערה" });
const met = await A.tool("record_spec_meeting", { id: spec.id, start: "2027-02-01T10:00", minutes: 45 });
assert.equal(met.updated.meeting, "2027-02-01 10:00");
assert.equal(toro.length, 0);
ok("a spec request is made, changed and given a meeting, and nobody is mailed");

const p1 = await A.tool("send_spec_request", { id: spec.id });
assert.deepEqual(p1.preview.email_to, [mail]);
assert.equal(toro.length, 0);
await assert.rejects(A.tool("send_spec_request", { id: spec.id, confirm_token: 5 }), /bad_input/);
assert.match((await A.tool("send_spec_request", { id: spec.id, cc: ["other@example.com"], confirm_token: p1.confirm_token })).why, /not the ones/);
assert.match((await A.tool("send_spec_request", { id: spec.id, confirm_token: p1.confirm_token })).why, /not valid/);
const p2 = await A.tool("send_spec_request", { id: spec.id });
await A.tool("update_spec_request", { id: spec.id, price_before_vat: 1600 });
assert.match((await A.tool("send_spec_request", { id: spec.id, confirm_token: p2.confirm_token })).why, /changed/);
assert.equal(toro.length, 0);
const sent = await A.confirmed("send_spec_request", { id: spec.id });
assert.equal(sent.email.sent, true);
assert.equal(toro.length, 1);
ok("sending takes a fresh yes to exactly what was shown");

const dealArgs = { project: { name: `פרויקט ${RUN}`, summary: "מערכת לדוגמה" }, price_before_vat: 50000, client: { company: CO, signer_name: "ישראל ישראלי", email: mail, tax_id: TAX }, service: { enabled: true, monthly_before_vat: 900, first_charge_date: "2027-06-01" } };
const pv = await A.tool("preview_deal", dealArgs);
assert.equal(pv.payments.reduce((t, x) => t + x.before_vat, 0), 50000);
assert.equal((await A.tool("list_deals", { search: CO })).total, 0);
const deal = (await A.tool("create_deal", dealArgs)).created;
assert.equal(deal.stage, "sent");
await assert.rejects(A.tool("update_deal", { id: deal.id, price_before_vat: 40000 }), /add up/);
await A.tool("update_deal", { number: deal.number, price_before_vat: 40000, payments: [{ date: "2027-02-01", amount_before_vat: 15000, method: "transfer" }, { date: "2027-03-01", amount_before_vat: 25000, method: "check" }] });
const full1 = await A.tool("get_deal", { number: deal.number });
assert.equal(full1.price_before_vat, 40000);
assert.equal(full1.payments, undefined);
assert.equal(full1.order.payments.length, 2);
assert.ok(!/beneficiary|"account"/.test(JSON.stringify(full1)));
await A.tool("update_deal_progress", { id: deal.id, step: "payment_note", note: "ישלם בהעברה" });
const n0 = toro.length;
const sendDeal = await A.tool("send_deal", { id: deal.id, cc: ["boss@example.com"] });
assert.deepEqual([sendDeal.preview.email_to, sendDeal.preview.copies_to], [[mail], ["boss@example.com"]]);
await A.tool("send_deal", { id: deal.id, cc: ["boss@example.com"], confirm_token: sendDeal.confirm_token });
assert.equal(toro.length, n0 + 1);
await assert.rejects(A.tool("send_order_confirmation", { id: deal.id }), /not_signed/);
const closed = await A.confirmed("close_deal_signed_elsewhere", { id: deal.id, signed_on: "2026-12-30" });
assert.equal(closed.updated.stage, "signed");
await A.tool("update_deal_progress", { id: deal.id, step: "deposit_received", reference: "123" });
await assert.rejects(A.tool("cancel_deal", { id: deal.id }), /already_signed/);
await assert.rejects(A.tool("update_deal", { id: deal.id, project: { name: "אחר" } }), /already_signed/);
const d2 = (await A.tool("create_deal", { ...dealArgs, project: { name: `לביטול ${RUN}` }, service: { enabled: false } })).created;
assert.equal((await A.confirmed("cancel_deal", { id: d2.id })).updated.stage, "canceled");
ok("a deal goes from a preview to signed, and a signed one cannot be changed");

// ---- collections ----

const cust = await A.tool("get_collections_customer", { customer: CO });
assert.equal(cust.payments.length, 2);
assert.equal(cust.payments[0].status, "paid");
assert.equal(cust.payments[1].amount_with_vat, 29500);
const add = (await A.tool("add_payment", { customer: CO, amount: 1000, vat_included: false, due_date: "2026-12-01", description: "תוספת" })).added;
assert.equal(add.amount_with_vat, 1180);
assert.equal(add.overdue, true);
await assert.rejects(A.tool("add_payment", { customer: CO, amount: 1, vat_included: true, due_date: "2027-02-30" }), /calendar/);
await assert.rejects(A.tool("add_payment", { customer: `אין ${RUN}`, amount: 1, vat_included: true }), /not_found/);
const up = (await A.tool("update_payment", { id: add.id, doc_number: `T${RUN}`, due_date: "" })).updated;
assert.deepEqual([up.doc_number, up.due_date, up.description], [`T${RUN}`, undefined, "תוספת"]);
assert.equal((await A.tool("set_payment_status", { id: add.id, status: "paid" })).updated.status, "paid");
const hist = (await A.tool("collections_history", { search: CO })).changes;
assert.equal(hist[0].by, "בדיקה (Claude)");
await A.confirmed("undo_collections_change", { change_id: hist[0].id });
assert.equal((await A.tool("list_payments", { search: `T${RUN}` })).payments[0].status, "pending");
await A.confirmed("delete_payment", { id: add.id });
assert.equal((await A.tool("list_payments", { search: `T${RUN}` })).total, 0);
const saved = (await A.tool("save_collections_customer", { customer_id: cust.customer.id, phone: "031234567" })).saved;
assert.deepEqual([saved.phone, saved.name], ["031234567", CO]);
const pick = await A.tool("save_check_pickup", { customer: CO, date: "2027-02-10", address: "רחוב הבדיקה 1" });
assert.equal(pick.checks_added, 1);
assert.equal((await A.tool("set_check_pickup_status", { id: pick.check_pickups[0].id, status: "collected" })).updated.status, "collected");
const sumUp = await A.tool("collections_summary");
assert.ok(sumUp.open >= 29500);
assert.ok((await A.tool("list_payments", { status: "pending", due_from: "2027-01-01", due_to: "2027-12-31" })).total >= 1);
ok("collections: add, change, mark paid, undo, delete, pickups, all under the person's name");

// ---- standing orders, links, pages ----

const orders = await A.tool("list_standing_orders", { search: CO });
assert.equal(orders.standing_orders[0].status, "pending_card");
const so = (await A.tool("create_standing_order", { customer: { company: CO, email: mail }, description: "אחסון", schedule: [{ amount_before_vat: 300 }], first_charge_date: "2027-03-01" })).created;
await A.tool("update_standing_order_details", { id: so.id, notes: "הערה", customer: { phone: "0500000000" } });
assert.equal((await A.tool("get_standing_order", { id: so.id })).client, CO);
await assert.rejects(A.tool("change_standing_order_billing", { id: so.id, next_charge_date: "2026-01-01" }), /after today/);
const ch = await A.confirmed("change_standing_order_billing", { id: so.id, schedule: [{ amount_before_vat: 350 }] });
assert.equal(ch.updated.schedule_before_vat[0].amount, 350);
await A.tool("pause_standing_order", { id: so.id });
await A.confirmed("resume_standing_order", { id: so.id });
const n1 = toro.length;
await A.confirmed("send_card_link", { id: so.id });
assert.equal(toro.length, n1 + 1);
await assert.rejects(A.tool("charge_card_now", { id: so.id }), /no_such_tool/);
process.env.MCP_ALLOW_CHARGES = "1";
await assert.rejects(A.tool("charge_card_now", { id: so.id }), /no_card/);
await query("UPDATE billing.subscriptions SET card_token = 'fake', card = '{\"suffix\":\"0000\"}', status = 'active' WHERE id = $1", [so.id]);
const chargeP = await A.tool("charge_card_now", { id: so.id });
assert.equal(chargeP.preview.amount_with_vat, 413);
assert.ok(!toro.some((t) => t.path.includes("billing/run")));
await A.tool("charge_card_now", { id: so.id, confirm_token: chargeP.confirm_token });
assert.ok(toro.some((t) => t.path.includes("billing/run")));
delete process.env.MCP_ALLOW_CHARGES;
await A.confirmed("cancel_standing_order", { id: so.id });
const link = (await A.tool("create_payment_link", { amount_with_vat: 590, description: `ייעוץ ${RUN}`, client_name: CO })).created;
assert.match(link.link, /\/pay\?d=/);
assert.equal((await A.tool("list_payment_links", { search: RUN })).total_links, 1);
const html = `<!DOCTYPE html><html><body><p>שלום ${RUN}</p></body></html>`;
const pg = (await A.tool("create_page", { title: `תוכנית ${RUN}`, address: `test-${RUN}-2027`, html })).created;
assert.equal(pg.published, false);
await A.tool("update_page", { id: pg.id, title: `תוכנית ב ${RUN}` });
assert.equal((await fetch(`${BASE}/api/contracts/page?slug=test-${RUN}-2027`)).status, 404);
await A.confirmed("publish_page", { id: pg.id, published: true });
assert.equal((await fetch(`${BASE}/api/contracts/page?slug=test-${RUN}-2027`)).status, 200);
await assert.rejects(A.tool("update_page", { id: pg.id, html }), /published/);
await A.confirmed("update_published_page", { id: pg.id, html: html.replace("שלום", "היי") });
assert.match((await A.tool("get_contract", { id: pg.id })).html, /היי/);
assert.ok((await A.tool("list_contracts", { search: RUN })).total === 1);
await A.tool("list_signatures", {});
ok("standing orders, payment links and pages; charging a card exists only when switched on");

// ---- the whole picture ----

const story = await A.tool("get_client_story", { search: CO });
assert.ok(story.deals.length === 2 && story.spec_requests.length === 1 && story.collections.length === 1 && story.timeline.length > 5);
assert.ok(!JSON.stringify(story).includes("fake"));
const who = await A.tool("who_did_what", { person: "בדיקה" });
assert.ok(who.by_person["בדיקה (Claude)"].total > 8);
assert.ok(who.by_person["בדיקה (Claude)"]["sales: deal.created"] >= 2);
const over = await A.tool("business_overview");
assert.ok(over.deals.made >= 2 && over.deals.signed >= 1 && over.collections_with_vat.open > 0);
await A.tool("business_overview", { from: "2026-01-01", to: "2026-12-31" });
await A.tool("find_client", { search: "0501234567" });
await A.tool("get_sales_settings").then((x) => assert.ok(!("bank" in x)));
await A.tool("known_client_details", { emails: [mail] }).then((x) => assert.equal(x.client.companyName, CO));
const log = await A.tool("claude_changes", { person: "בדיקה" });
assert.ok(log.total > 20 && log.changes.some((c) => c.outcome === "failed" && /add up/.test(c.error)));
assert.ok(!JSON.stringify(log).includes("<body>"));
ok("overview, a client's story, who did what, and a record of every change");

// ---- who may do what ----

const R = maker((await (await connect({ can_write: "0" })).tokens()).access_token);
const ro = (await R.send("tools/list")).body.result.tools;
assert.ok(ro.length > 15 && ro.every((t) => t.annotations.readOnlyHint));
await assert.rejects(R.tool("set_payment_status", { id: add.id, status: "paid" }), /no_such_tool/);
process.env.MCP_READ_ONLY = "1";
await assert.rejects(A.tool("create_payment_link", { amount_with_vat: 5, description: "x" }), /no_such_tool/);
delete process.env.MCP_READ_ONLY;
assert.equal((await post("/api/mcp/authorize", { ...request().p, ...login, as: "crm", user: "dana", password: "x" })).status, 401);
const S = maker((await (await connect({ as: "crm", user: "dana", password: "right-crm-password", name: "" })).tokens()).access_token);
const sales = (await S.send("tools/list")).body.result.tools.map((t) => t.name);
assert.ok(sales.includes("create_deal") && !sales.includes("list_payments") && !sales.includes("business_overview") && !sales.includes("disconnect"));
await assert.rejects(S.tool("list_payments"), /no_such_tool/);
const sd = (await S.tool("create_spec_request", { client_name: `לקוח של דנה ${RUN}` })).created;
assert.equal(sd.by, "דנה (Claude)");
const sStory = await S.tool("find_client", { search: CO });
assert.ok(sStory.deals.length && !("collections" in sStory));
assert.ok(!("collections: create customer" in ((await S.tool("who_did_what")).by_person["דנה (Claude)"] || {})));
const conns = (await A.tool("list_connections")).connections;
const dana = conns.find((c) => c.person === "דנה");
await A.confirmed("disconnect", { id: dana.id });
await assert.rejects(S.tool("whoami"));
ok("view only, sales only, and ending a connection");

for (let i = 0; i < 9; i++) await post("/api/mcp/authorize", { ...q1.p, ...login, password: "nope" });
assert.equal((await post("/api/mcp/authorize", { ...q1.p, ...login })).status, 429);
await query("DELETE FROM pay.login_failures");
process.env.VERCEL_ENV = "preview";
assert.equal((await call0(full.access_token, { jsonrpc: "2.0", id: 1, method: "ping" })).status, 404);
delete process.env.VERCEL_ENV;
process.env.MCP_ENABLED = "0";
assert.equal((await fetch(`${BASE}/.well-known/oauth-protected-resource`)).status, 404);
ok("guessing a password is stopped, and it is off when it should be");
console.log(`\n${passed} groups passed`);
process.exit(0);
