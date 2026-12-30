// The CRM link (api/_lib/crm.js), the agreement's editable text (api/_lib/deal.js), the live tool's links
// (api/_lib/live.js) and text message recipients (api/_lib/sms.js). No database, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

process.env.CRM_LINK_SECRET = "test-secret-for-the-crm-link-0001";
const { crmEventName, requestTicket, requireCrmServer, ticketIdentity } = await import("../api/_lib/crm.js");
const { AGREEMENTS, agreementBase, buildAgreement, cleanAgreementEdits, cleanAgreementText, SPECIAL_TITLE, CURRENT_AGREEMENT } = await import("../api/_lib/deal.js");
const { liveSessionId } = await import("../api/_lib/live.js");
const { inforuAuth, phonesOf } = await import("../api/_lib/sms.js");
const { DEFAULT_SETTINGS } = await import("../api/_lib/sales.js");

const ticket = (p, secret = process.env.CRM_LINK_SECRET) => {
  const body = Buffer.from(JSON.stringify(p)).toString("base64url");
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
};
const soon = () => Date.now() + 60_000;

test("a ticket the CRM signed names the sales person", () => {
  const who = ticketIdentity(ticket({ u: "dana", n: "דנה לוי", e: "Dana@Example.test", exp: soon() }));
  assert.deepEqual(who, { user: "דנה לוי", username: "dana", email: "dana@example.test", manager: false, crm: true });
  assert.equal(ticketIdentity(ticket({ u: "boss", n: "", e: "", exp: soon(), a: 1 })).manager, true);
  assert.equal(ticketIdentity(ticket({ u: "boss", exp: soon() })).user, "boss", "no name: the username");
  assert.equal(ticketIdentity(ticket({ u: "dana", e: "not an email", exp: soon() })).email, "");
});

test("a ticket that is expired, changed or signed with another secret is refused", () => {
  assert.equal(ticketIdentity(ticket({ u: "dana", exp: Date.now() - 1 })), null);
  assert.equal(ticketIdentity(ticket({ u: "dana", exp: soon() }, "another-secret-another-secret")), null);
  const good = ticket({ u: "dana", exp: soon() });
  const [body, sig] = good.split(".");
  const forged = `${Buffer.from(JSON.stringify({ u: "dana", exp: soon(), a: 1 })).toString("base64url")}.${sig}`;
  assert.equal(ticketIdentity(forged), null, "a manager flag added after signing");
  assert.equal(ticketIdentity(`${body}.${sig}.x`), null);
  assert.equal(ticketIdentity(body), null);
  assert.equal(ticketIdentity(""), null);
  assert.equal(ticketIdentity(null), null);
  assert.equal(ticketIdentity(ticket({ exp: soon() })), null, "no user");
});

test("the ticket comes in a header; in the address only on a GET", () => {
  assert.equal(requestTicket({ method: "POST", url: "/api/x?ct=abc", headers: { "x-crm-ticket": "hdr" } }), "hdr");
  assert.equal(requestTicket({ method: "GET", url: "/api/x?ct=abc", headers: {} }), "abc");
  assert.equal(requestTicket({ method: "POST", url: "/api/x?ct=abc", headers: {} }), null);
});

test("server to server calls need the secret as a Bearer token", () => {
  assert.doesNotThrow(() => requireCrmServer({ headers: { authorization: `Bearer ${process.env.CRM_LINK_SECRET}` } }));
  assert.throws(() => requireCrmServer({ headers: { authorization: "Bearer wrong" } }), { status: 401 });
  assert.throws(() => requireCrmServer({ headers: {} }), { status: 401 });
});

test("only the steps that move a client's stage are reported", () => {
  assert.equal(crmEventName("discovery", "created"), "discovery_sent");
  assert.equal(crmEventName("discovery", "paid"), "discovery_paid");
  assert.equal(crmEventName("deal", "signed_manual"), "deal_signed");
  assert.equal(crmEventName("deal", "email_sent"), null);
  assert.equal(crmEventName("subscription", "created"), null);
});

const deal = (agreement) => ({
  number: 2700,
  client: { companyName: "חברת בדיקה", signerName: "ישראל ישראלי" },
  data: { price: { amount: 1000, payments: [{ date: "2027-01-01", amount: 1000, method: "transfer" }] }, standingOrder: { startDate: "2027-06-01" }, appendix: {}, ...(agreement && { agreement }) },
});

test("one deal's changes: clause texts replaced, special clauses in a section of their own", () => {
  const edits = cleanAgreementEdits({ overrides: { "6.1": " נוסח אחר ", "5.4.א": "שיקים אחרת", "99.9": "אין סעיף כזה", "1.1": "" }, extra: ["סעיף מיוחד", "  "], prevail: true });
  assert.deepEqual(Object.keys(edits.overrides).sort(), ["5.4.א", "6.1", "99.9"]);
  assert.deepEqual(edits.extra, ["סעיף מיוחד"]);
  const a = buildAgreement(deal(edits), DEFAULT_SETTINGS);
  const base = buildAgreement(deal(null), DEFAULT_SETTINGS);
  assert.equal(a.sections[5].clauses[0].text, "נוסח אחר");
  assert.equal(a.sections[4].clauses[3].sub[0].text, "שיקים אחרת");
  assert.equal(a.sections[4].clauses[3].sub[1].text, base.sections[4].clauses[3].sub[1].text, "untouched clauses follow the general text");
  assert.equal(a.sections.length, base.sections.length + 1);
  const special = a.sections.at(-1);
  assert.equal(special.title, SPECIAL_TITLE);
  assert.deepEqual(special.clauses.map((c) => c.n), ["15.1", "15.2"]);
  assert.ok(a.revision.includes("מותאם"));
  assert.equal(base.revision, undefined);
  // the text as written is never changed in place
  assert.notEqual(AGREEMENTS.v3.sections[5].clauses[0].text, "נוסח אחר");
});

test("special clauses without the prevail line; no changes at all is null", () => {
  const a = buildAgreement(deal(cleanAgreementEdits({ extra: ["רק זה"], prevail: false })), DEFAULT_SETTINGS);
  assert.equal(a.sections.at(-1).clauses.length, 1);
  assert.equal(cleanAgreementEdits({ overrides: {}, extra: [] }), null);
  assert.equal(cleanAgreementEdits(null), null);
});

test("the general text: numbers follow the order, empty clauses are dropped", () => {
  const src = JSON.parse(JSON.stringify(AGREEMENTS.v3));
  src.sections[0].clauses.splice(0, 1);                       // the first clause removed
  src.sections[1].clauses.push({ n: "whatever", text: "סעיף חדש", sub: [{ text: "תת ראשון" }, { text: "" }] });
  src.sections.push({ title: "פרק חדש", clauses: [{ text: "" }, { text: "תוכן" }] });
  const t = cleanAgreementText(src);
  assert.equal(t.sections[0].clauses[0].n, "1.1");
  assert.equal(t.sections[0].clauses.length, AGREEMENTS.v3.sections[0].clauses.length - 1);
  const added = t.sections[1].clauses.at(-1);
  assert.equal(added.n, `2.${AGREEMENTS.v3.sections[1].clauses.length + 1}`);
  assert.deepEqual(added.sub, [{ n: "א", text: "תת ראשון" }]);
  assert.equal(t.sections.at(-1).n, String(AGREEMENTS.v3.sections.length + 1));
  assert.deepEqual(t.sections.at(-1).clauses.map((c) => c.n), [`${AGREEMENTS.v3.sections.length + 1}.1`]);
  assert.throws(() => cleanAgreementText({ title: "x", sections: [] }), { status: 400 });
  assert.throws(() => cleanAgreementText(null), { status: 400 });
});

test("a manager's general text reaches new deals of the current version only", () => {
  const text = cleanAgreementText({ ...AGREEMENTS.v3, sections: [{ title: "פרק יחיד", clauses: [{ text: "החיוב יתחיל ב-{{firstChargeDate}}." }] }] });
  const settings = { ...DEFAULT_SETTINGS, agreement: { text, updatedAt: "2026-11-28T10:00:00.000Z", updatedBy: "מנהל" } };
  assert.equal(agreementBase(settings), text);
  assert.equal(agreementBase(settings, "v2"), AGREEMENTS.v2);
  const now = { ...deal(null), data: { ...deal(null).data, agreementVersion: CURRENT_AGREEMENT } };
  const a = buildAgreement(now, settings);
  assert.equal(a.sections.length, 1);
  assert.equal(a.sections[0].clauses[0].text, "החיוב יתחיל ב-01/06/2027.");
  assert.equal(a.revision, "2026-11-28");
  // a deal signed on v3 keeps v3
  const signed = { ...deal(null), signed_at: new Date() };
  assert.equal(buildAgreement(signed, settings).version, "v3");
  assert.equal(buildAgreement(signed, settings).sections.length, 14);
  // a deal made before payments were set one by one keeps agreement v2 as written
  const old = { ...deal(null), data: { ...deal(null).data, price: { amount: 1000 } } };
  assert.equal(buildAgreement(old, settings).version, "v2");
  assert.ok(buildAgreement(old, settings).sections.length > 1);
});

test("the ROI plan's session id is read only from the live tool's own address", () => {
  assert.equal(liveSessionId("https://proalgo-live.vercel.app/live/AbC_123-xyz"), "AbC_123-xyz");
  assert.equal(liveSessionId("https://proalgo-live.vercel.app/live/AbC_123-xyz/"), "AbC_123-xyz");
  assert.equal(liveSessionId("https://evil.example/live/AbC_123-xyz"), null);
  assert.equal(liveSessionId("https://proalgo-live.vercel.app/edit/AbC_123-xyz"), null);
  assert.equal(liveSessionId("not a url"), null);
});

test("text messages go to Israeli mobiles only, each once", () => {
  assert.deepEqual(phonesOf(["050-1234567", "+972501234567", "03-5551234", "", "0527654321"]), ["0501234567", "0527654321"]);
  assert.deepEqual(phonesOf(null), []);
});

test("the InforU token is accepted in the forms it gets copied in", () => {
  const b64 = Buffer.from("myuser:abc-123").toString("base64");
  assert.deepEqual(inforuAuth({ INFORU_TOKEN: `Basic ${b64}` }), { value: `Basic ${b64}`, form: "basic" });
  assert.deepEqual(inforuAuth({ INFORU_TOKEN: ` "basic  ${b64}" ` }), { value: `Basic ${b64}`, form: "basic" });
  assert.deepEqual(inforuAuth({ INFORU_TOKEN: `INFORU_TOKEN=${b64}` }), { value: `Basic ${b64}`, form: "base64" });
  assert.deepEqual(inforuAuth({ INFORU_TOKEN: "abc-123", INFORU_USER: "myuser" }), { value: `Basic ${b64}`, form: "user+token" });
  assert.deepEqual(inforuAuth({ INFORU_TOKEN: "abc-123" }), { value: "abc-123", form: "token only" });
});
