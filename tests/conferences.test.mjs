// Conference registrations (api/_lib/conferences.js): what the landing page may send, and who may send it.
// No database, no network.
import test from "node:test";
import assert from "node:assert/strict";

process.env.CONF_INTAKE_SECRET = "test-secret-for-conferences-0001";
const { cleanRegistration, requireConfServer, MARKS } = await import("../api/_lib/conferences.js");

const good = {
  event: "industry", eventName: "המפעל בעידן ה-AI", attending: true, name: "ישראל ישראלי", company: "חברה",
  role: "מנכ״ל", size: "20–50", count: "2", phone: "050-1234567", email: "Test@Example.com", updates: true, source: "form",
};

test("a registration from the landing page is kept, trimmed and its email lower-cased", () => {
  const r = cleanRegistration({ ...good, name: "  ישראל ישראלי  " });
  assert.equal(r.name, "ישראל ישראלי");
  assert.equal(r.email, "test@example.com");
  assert.equal(r.attending, true);
  assert.equal(cleanRegistration({ ...good, attending: "yes" }).attending, false, "only true is attending");
});

test("a registration without a name, a valid email, a phone or a conference is refused", () => {
  for (const bad of [{ name: "x" }, { email: "nope" }, { phone: "12" }, { event: "Bad Event!" }, { eventName: "" }]) {
    assert.throws(() => cleanRegistration({ ...good, ...bad }), (e) => e.status === 400, JSON.stringify(bad));
  }
});

test("only the landing page's server, holding the secret, may send registrations", () => {
  const req = (auth) => ({ headers: auth ? { authorization: auth } : {} });
  assert.doesNotThrow(() => requireConfServer(req(`Bearer ${process.env.CONF_INTAKE_SECRET}`)));
  assert.throws(() => requireConfServer(req("Bearer wrong-secret-wrong-secret")), (e) => e.status === 401);
  assert.throws(() => requireConfServer(req()), (e) => e.status === 401);
});

test("only the four sent-marks can be ticked", () => {
  assert.deepEqual(Object.keys(MARKS), ["confirmation", "reminder1", "reminder2", "reminder3"]);
});
