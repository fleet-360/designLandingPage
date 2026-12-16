// End-to-end run of the monthly service with the introductory price, against a local server (npm run dev)
// and local database, Toro not configured (nothing is sent or charged; Toro's reports are posted from this
// machine, which the local server accepts like Toro's IP). Run: node tests/e2e-service-intro.mjs [http://localhost:5173]
// Reads PAY_ADMIN_USER / PAY_ADMIN_PASSWORD from .env. Leaves its test records in the database.
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadDotEnv } from "../api/_lib/env.js";
import { addDays, israelDate } from "../api/_lib/sales-calc.js";

loadDotEnv(new URL("..", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1"));
const BASE = process.argv[2] || "http://localhost:5173";
let cookie = "";

async function api(path, { method = "GET", body, expect } = {}) {
  const r = await fetch(`${BASE}/api/${path}`, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = r.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  const data = await r.json().catch(() => ({}));
  if (expect) assert.equal(r.status, expect, `${method} ${path} -> ${r.status} ${JSON.stringify(data)}`);
  else assert.ok(r.ok, `${method} ${path} -> ${r.status} ${JSON.stringify(data)}`);
  return data;
}
const step = (s) => console.log(`\n== ${s}`);
const tokenOf = (url) => url.split("/").pop();
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const today = israelDate();
// the first charge ten days ago and the regular price from five days ago: the first charge is due before
// the switch, its retry today is after it
const START = addDays(today, -10);
const SWITCH = addDays(today, -5);

const client = {
  companyName: "כהן מערכות בע\"מ", taxId: "515555555", address: "הרצל 1, חיפה", signerName: "דנה כהן", signerRole: "מנכ\"לית",
  email: "dana@example.com", phone: "0521234567", accountingEmail: "books@example.com",
  authorizedContact: { name: "דנה כהן", role: "מנכ\"לית", phone: "0521234567", email: "dana@example.com" },
};
const data = (service, standingOrder) => ({
  project: { name: "מערכת שירות חודשי", targetWeeks: 4 },
  price: { amount: 10000, vatRate: 18, payments: [{ date: addDays(today, 3), amount: 10000, method: "transfer" }] },
  service, standingOrder, appendix: { serviceComponents: ["תמיכה ומענה"] },
});
const intro = (until, introPrice = 500, regular = 800) => ({ enabled: true, v: 2, periods: [{ until, price: introPrice }, { months: null, price: regular }] });

async function signDeal(d) {
  const tok = tokenOf(d.url);
  await api(`sales/deal-public?token=${tok}`, { method: "POST", body: { action: "approve", approverName: "דנה כהן", accept: true, client: { accountingEmail: "books@example.com" } } });
  return api(`sales/deal-public?token=${tok}`, { method: "POST", body: { action: "sign", name: "דנה כהן", role: "מנכ\"לית", signature: PNG, accept: true } });
}

step("sign in");
await api("auth/login", { method: "POST", body: { user: process.env.PAY_ADMIN_USER, password: process.env.PAY_ADMIN_PASSWORD } });

step("the form's rules, on the server");
const refused = async (service, standingOrder, code) => {
  const r = await api("sales/deals?preview=1", { method: "POST", body: { data: data(service, standingOrder), client }, expect: 400 });
  assert.equal(r.error, code);
};
await refused(intro(SWITCH), { enabled: true, startDate: "" }, "bad_first_charge_date");       // no default date
await refused(intro(START), { enabled: true, startDate: START }, "bad_switch_date_order");     // switch on the first charge
await refused(intro(""), { enabled: true, startDate: START }, "bad_switch_date");
await refused(intro(SWITCH, 500, 0), { enabled: true, startDate: START }, "bad_regular_price");
console.log("refused: no first charge date, switch not after it, no switch date, no regular price");

step("deal with an introductory price: the client's page, the agreement");
const deal = (await api("sales/deals", { method: "POST", body: { data: data(intro(SWITCH), { enabled: true, startDate: START }), client } })).item;
let view = await api(`sales/deal-public?token=${tokenOf(deal.url)}`);
const rows = view.order.service.rows;
assert.deepEqual(rows.map((r) => [r.kind, r.from, r.to, r.price, r.priceWithVat]), [["intro", START, addDays(SWITCH, -1), 500, 590], ["regular", SWITCH, null, 800, 944]]);
const clauses = JSON.stringify(view.agreement);
assert.ok(!clauses.includes("כלול במחיר הפרויקט"), "no free period in the agreement");
assert.ok(clauses.includes(`החיוב החודשי יתחיל ב-${START.split("-").reverse().join("/")}. דמי השירות`));
assert.ok(!clauses.includes("מחיר ההיכרות"), "the agreement names only the first charge; the prices are in the order");
console.log("rows:", rows.map((r) => `${r.label} ${r.when} ${r.priceWithVat}`).join(" | "));

step("signing creates the standing order priced by date");
view = await signDeal(deal);
assert.equal(view.status.card, "pending");
const pdf = Buffer.from(await (await fetch(view.links.signedPdf)).arrayBuffer());
fs.mkdirSync("tests/out", { recursive: true });
fs.writeFileSync("tests/out/deal-intro-signed.pdf", pdf);
let admin = await api(`sales/deals?id=${deal.id}`);
const subId = admin.item.subscriptionId;
assert.deepEqual(admin.subscription.schedule, [{ until: SWITCH, amount: 500 }, { months: null, amount: 800 }]);
assert.equal(admin.subscription.nextChargeDate, START);
assert.equal(admin.subscription.nextAmount, 590);
await api("billing/card", { method: "POST", body: { subscriptionId: subId, token: "tok_intro_1", cardSuffix: "1111", cardBrand: "Visa", cardExp: "1229" } });

step("the first charge, due before the switch: introductory price; it fails");
let due = await api("billing/due");
let mine = due.charges.find((c) => c.cardToken === "tok_intro_1");
assert.equal(mine.sum, 590);
await api("billing/result", { method: "POST", body: { chargeId: mine.chargeId, ok: false, error: "declined" } });

step("retried after the switch (pause and resume move it to today): still the introductory price");
await api(`billing/subscriptions?id=${subId}`, { method: "PATCH", body: { action: "pause" } });
await api(`billing/subscriptions?id=${subId}`, { method: "PATCH", body: { action: "resume" } });
let s = await api(`billing/subscriptions?id=${subId}`);
assert.equal(s.item.nextChargeDate, today);
assert.equal(s.item.nextAmount, 590, "the admin screen shows the price of the original due date");
due = await api("billing/due");
mine = due.charges.find((c) => c.cardToken === "tok_intro_1");
assert.equal(mine.sum, 590);
await api("billing/result", { method: "POST", body: { chargeId: mine.chargeId, ok: true, transactionId: "T-INTRO-1" } });

step("the next charge, due after the switch: regular price");
await api(`billing/subscriptions?id=${subId}`, { method: "PATCH", body: { action: "charge_now" } });
due = await api("billing/due");
mine = due.charges.find((c) => c.cardToken === "tok_intro_1");
assert.equal(mine.sum, 944);
await api("billing/result", { method: "POST", body: { chargeId: mine.chargeId, ok: true, transactionId: "T-INTRO-2" } });
s = await api(`billing/subscriptions?id=${subId}`);
console.log("charges:", s.charges.map((c) => `#${c.chargeIndex} ${c.dueDate} ${c.status} ${c.amount}`).join(", "), "· status", s.item.status);
assert.equal(s.item.status, "active", "a schedule priced by date never ends");

step("no introductory price: the regular price from the first charge");
const plain = (await api("sales/deals", { method: "POST", body: { data: data({ enabled: true, v: 2, periods: [{ until: "", price: "" }, { months: null, price: 800 }] }, { enabled: true, startDate: START }), client } })).item;
view = await signDeal(plain);
admin = await api(`sales/deals?id=${plain.id}`);
assert.deepEqual(admin.subscription.schedule, [{ months: null, amount: 800 }]);
assert.equal(admin.subscription.nextAmount, 944);

step("service off: no standing order, no card step");
const off = (await api("sales/deals", { method: "POST", body: { data: data({ enabled: false, v: 2, periods: [] }, { enabled: true, startDate: "" }), client } })).item;
admin = await api(`sales/deals?id=${off.id}`);
assert.equal(admin.item.status.card, "not_required");
view = await signDeal(off);
assert.equal(view.subscription, null);
assert.equal(view.order.standingOrder.enabled, false);
await api(`sales/deal-public?token=${tokenOf(off.url)}`, { method: "POST", body: { action: "card" }, expect: 409 });

step("a deal made before: months, included period and its agreement text as they were");
const old = (await api("sales/deals", { method: "POST", body: { data: data({ enabled: true, periods: [{ months: 6, price: 500 }, { months: null, price: 800 }] }, { enabled: true, startDate: START }), client } })).item;
view = await api(`sales/deal-public?token=${tokenOf(old.url)}`);
assert.deepEqual(view.order.service.rows.map((r) => r.price), [0, 500, 800]);
assert.ok(JSON.stringify(view.agreement).includes("ועד אז השירות כלול במחיר הפרויקט"));
view = await signDeal(old);
admin = await api(`sales/deals?id=${old.id}`);
assert.deepEqual(admin.subscription.schedule, [{ months: 6, amount: 500 }, { months: null, amount: 800 }]);

console.log("\nSERVICE INTRO OK");
