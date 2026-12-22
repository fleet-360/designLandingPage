// The missed calls email (api/_lib/sales-mail.js) and who may ask for it. No database, no network.
import test from "node:test";
import assert from "node:assert/strict";

process.env.CRM_LINK_SECRET = "test-secret-for-the-crm-link-0001";
const { missedCallsMail } = await import("../api/_lib/sales-mail.js");
const { default: handler } = await import("../api/_routes/crm/missed-calls.js");

const call = { time: "2026-12-22T12:05:00.000Z", phone: "0501234567", line: "0539462842", clientId: "c1", clientName: "דנה <b>, אלפא" };

test("one call: the client, a number to tap, Israel time, the line and the card", () => {
  const m = missedCallsMail([call]);
  assert.equal(m.subject, "שיחה שלא נענתה: דנה <b>, אלפא");
  assert.match(m.html, /דנה &lt;b&gt;, אלפא/);
  assert.doesNotMatch(m.html, /דנה <b>/);
  assert.match(m.html, /tel:0501234567/);
  assert.match(m.html, /14:05/);
  assert.match(m.html, /0539462842/);
  assert.match(m.html, /openClient=c1/);
});

test("a number that isn't in the CRM, a hidden number, several calls", () => {
  const unknown = missedCallsMail([{ ...call, clientId: "", clientName: "" }]);
  assert.equal(unknown.subject, "שיחה שלא נענתה: 0501234567");
  assert.match(unknown.html, /לא נמצא ב-CRM/);
  assert.doesNotMatch(unknown.html, /openClient/);
  assert.equal(missedCallsMail([{ ...call, phone: "", clientId: "", clientName: "" }]).subject, "שיחה שלא נענתה: מספר חסוי");
  const two = missedCallsMail([call, { ...call, clientId: "c2" }]);
  assert.equal(two.subject, "2 שיחות שלא נענו");
  assert.match(two.html, /openClient=c1/);
  assert.match(two.html, /openClient=c2/);
});

const ask = async (authorization, body) => {
  const res = { headers: {}, setHeader() {}, end(s) { this.body = JSON.parse(s); } };
  await handler({ method: "POST", url: "/api/crm/missed-calls", headers: { authorization }, body }, res);
  return [res.statusCode, res.body.error];
};

test("only the CRM's server, and only with calls", async () => {
  assert.deepEqual(await ask("Bearer wrong", { calls: [call] }), [401, "unauthorized"]);
  assert.deepEqual(await ask(`Bearer ${process.env.CRM_LINK_SECRET}`, { calls: [] }), [400, "no_calls"]);
  assert.deepEqual(await ask(`Bearer ${process.env.CRM_LINK_SECRET}`, { calls: [{ time: "x" }] }), [400, "no_calls"]);
});
