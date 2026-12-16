// The monthly service from the introductory price on: no free period, an introductory price until a switch
// date (by the charge's due date), then the regular price with no end. Deals and standing orders made
// before (periods counted in months) must price and read exactly as they did.
// node --test tests/service-pricing.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { chargeAmountAt, chargeAmountFor, scheduleError, servicePeriods } from "../api/_lib/sales-calc.js";
import { createDealSubscription, nextChargeAmount, scheduleFromService } from "../api/_lib/billing.js";
import { buildAgreement, cleanDealData, serviceNote } from "../api/_lib/deal.js";
import { DEFAULT_SETTINGS, settingsFrom } from "../api/_lib/sales.js";
import { cleanSchedule } from "../api/_routes/billing/subscriptions.js";
import { introFromLegacy, introProblem, introSlots, previewService } from "../contracts/src/sales/service.js";

const DATED = [{ until: "2027-09-01", amount: 500 }, { months: null, amount: 800 }];

test("a charge due before the switch date is at the introductory price, on it and after at the regular price", () => {
  assert.equal(chargeAmountFor(DATED, 0, "2027-01-01"), 500);
  assert.equal(chargeAmountFor(DATED, 7, "2027-08-31"), 500);
  assert.equal(chargeAmountFor(DATED, 8, "2027-09-01"), 800); // on the switch date
  assert.equal(chargeAmountFor(DATED, 9, "2027-10-01"), 800);
  assert.equal(chargeAmountFor(DATED, 600, "2077-10-01"), 800); // no end
  // the index does not matter, only the date: a late first charge after the switch is at the regular price
  assert.equal(chargeAmountFor(DATED, 0, "2027-09-15"), 800);
  // a date not known yet counts as the first charge
  assert.equal(chargeAmountFor(DATED, 0, null), 500);
});

test("without an introductory price the regular price applies from the first charge", () => {
  const regular = scheduleFromService({ enabled: true, v: 2, periods: [{ months: null, price: 800 }] });
  assert.deepEqual(regular, [{ months: null, amount: 800 }]);
  for (const [k, due] of [[0, "2027-01-01"], [1, "2027-02-01"], [40, "2030-05-01"]]) assert.equal(chargeAmountFor(regular, k, due), 800);
});

test("legacy schedules (counted in months) price exactly as chargeAmountAt, k = 0..60, whatever the date", () => {
  const legacy = [
    [{ months: null, amount: 800 }],
    [{ months: 6, amount: 500 }, { months: null, amount: 800 }],
    [{ months: 12, amount: 1200 }, { months: null, amount: 1500 }],
    [{ months: 3, amount: 100 }, { months: 9, amount: 200 }, { months: null, amount: 300 }],
    [{ months: 2, amount: 100 }],                         // ends after two charges
    [{ months: 4, amount: 100 }, { months: 2, amount: 50 }], // ends after six
    [],
  ];
  const dates = [null, "2020-01-01", "2027-09-01", "2099-12-31"];
  for (const s of legacy) {
    for (let k = 0; k <= 60; k++) {
      for (const due of dates) assert.equal(chargeAmountFor(s, k, due), chargeAmountAt(s, k), `${JSON.stringify(s)} k=${k} due=${due}`);
    }
  }
});

test("a retried charge keeps the price of its original due date", async () => {
  // charge 8 first failed on 2027-08-01 (before the switch); a new card moved next_charge_date to after it
  const calls = [];
  const db = { query: async (sql, params) => { calls.push(params); return { rows: [{ due_date: "2027-08-01" }] }; } };
  const s = { id: "sub", schedule: DATED, charges_done: 8, next_charge_date: "2027-09-20" };
  assert.deepEqual(await nextChargeAmount(db, s), { before: 500, priceDate: "2027-08-01" });
  assert.deepEqual(calls, [["sub", 8]]);
  // no earlier attempt at this charge: its own due date
  const none = { query: async () => ({ rows: [] }) };
  assert.deepEqual(await nextChargeAmount(none, s), { before: 800, priceDate: "2027-09-20" });
  assert.deepEqual(await nextChargeAmount(none, { ...s, next_charge_date: "2027-08-01" }), { before: 500, priceDate: "2027-08-01" });
  // a legacy schedule does not look at charges at all, as before
  const untouched = { query: async () => { throw new Error("no query for a legacy schedule"); } };
  const legacy = { id: "old", schedule: [{ months: 6, amount: 500 }, { months: null, amount: 800 }], charges_done: 6, next_charge_date: "2027-01-01" };
  assert.equal((await nextChargeAmount(untouched, legacy)).before, 800);
  assert.equal((await nextChargeAmount(untouched, { ...legacy, charges_done: 5 })).before, 500);
});

test("the deal's service becomes the standing order's schedule", () => {
  assert.deepEqual(scheduleFromService({ v: 2, periods: [{ until: "2027-09-01", price: 500 }, { months: null, price: 800 }] }), DATED);
  // legacy: unchanged
  assert.deepEqual(scheduleFromService({ periods: [{ months: 12, price: 500 }, { months: null, price: 800 }] }),
    [{ months: 12, amount: 500 }, { months: null, amount: 800 }]);
});

test("admin schedules: invalid shapes are refused", () => {
  assert.equal(scheduleError([{ months: null, amount: 800 }]), null);
  assert.equal(scheduleError([{ months: 6, amount: 500 }, { months: null, amount: 800 }]), null);
  assert.equal(scheduleError([{ months: 2, amount: 100 }]), null); // ends: allowed, as before
  assert.equal(scheduleError(DATED), null);
  assert.equal(scheduleError([{ months: 6, amount: 500 }, { until: "2027-09-01", amount: 800 }]), "bad_schedule_until"); // until not first
  assert.equal(scheduleError([{ until: "2027-09-01", amount: 500 }, { months: 3, amount: 600 }, { months: null, amount: 800 }]), "bad_schedule_until");
  assert.equal(scheduleError([{ until: "2027-09-01", amount: 500 }]), "bad_schedule_until"); // nothing after it
  assert.equal(scheduleError([{ until: "01/09/2027", amount: 500 }, { months: null, amount: 800 }]), "bad_schedule_until");
  assert.equal(scheduleError([{ months: null, amount: 500 }, { months: null, amount: 800 }]), "bad_schedule_open"); // two open-ended
  assert.equal(scheduleError([{ months: null, amount: 500 }, { months: 3, amount: 800 }]), "bad_schedule_open"); // open-ended not last
  assert.equal(scheduleError([{ months: 3, amount: 0 }]), "bad_schedule");
  assert.equal(scheduleError([]), "bad_schedule");

  // the admin route's cleaning keeps the dated shape and refuses the rest with the reason
  assert.deepEqual(cleanSchedule([{ until: "2027-09-01", amount: "500" }, { months: "", amount: "800" }]), DATED);
  assert.deepEqual(cleanSchedule([{ months: "6", amount: "500" }, { months: null, amount: "800" }]), [{ months: 6, amount: 500 }, { months: null, amount: 800 }]);
  assert.throws(() => cleanSchedule([{ months: 6, amount: 500 }, { until: "2027-09-01", amount: 800 }]), { status: 400, message: "bad_schedule_until" });
  assert.throws(() => cleanSchedule([{ months: null, amount: 500 }, { months: null, amount: 800 }]), { status: 400, message: "bad_schedule_open" });
});

// ---- the deal ----

const PAY = { amount: 10000, vatRate: 18, payments: [{ date: "2027-01-01", amount: 10000, method: "transfer" }] };
const deal = (service, standingOrder) => ({ project: { name: "פרויקט" }, price: PAY, appendix: {}, service, standingOrder });
const clean = (service, standingOrder = { enabled: true, startDate: "2027-01-01" }) => cleanDealData(deal(service, standingOrder), DEFAULT_SETTINGS);
const code = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };

test("the deal keeps both prices and the switch date; without an introductory price only the regular one", () => {
  const both = clean({ enabled: true, v: 2, periods: [{ until: "2027-09-01", price: "500" }, { months: null, price: "800" }] });
  assert.deepEqual(both.service, { enabled: true, v: 2, includedMonths: null, periods: [{ until: "2027-09-01", price: 500 }, { months: null, price: 800 }] });
  const regular = clean({ enabled: true, v: 2, periods: [{ until: "2027-09-01", price: "" }, { months: null, price: "800" }] });
  assert.deepEqual(regular.service.periods, [{ months: null, price: 800 }]);
  // what the order page shows: the prices with VAT and their dates, no row included in the project price
  const rows = servicePeriods(both.service, 18, "2027-01-01");
  assert.deepEqual(rows.map((r) => [r.kind, r.from, r.to, r.price, r.priceWithVat]), [["intro", "2027-01-01", "2027-08-31", 500, 590], ["regular", "2027-09-01", null, 800, 944]]);
  assert.ok(rows.every((r) => r.price > 0));
  assert.deepEqual(servicePeriods(regular.service, 18, "2027-01-01").map((r) => [r.kind, r.from, r.when]), [["regular", "2027-01-01", "מ-01/01/2027"]]);
});

test("the deal refuses an incomplete service: first charge date, regular price, switch date after the first charge", () => {
  const intro = (until, regular = "800") => ({ enabled: true, v: 2, periods: [{ until, price: "500" }, { months: null, price: regular }] });
  assert.equal(code(() => clean(intro("2027-09-01"), { enabled: true, startDate: "" })), "bad_first_charge_date");
  assert.equal(code(() => clean(intro("2027-09-01", ""))), "bad_regular_price");
  assert.equal(code(() => clean(intro(""))), "bad_switch_date");
  assert.equal(code(() => clean(intro("2027-01-01"))), "bad_switch_date_order"); // on the first charge
  assert.equal(code(() => clean(intro("2026-12-01"))), "bad_switch_date_order");
  assert.equal(code(() => clean({ enabled: true, v: 2, periods: [{ until: "", price: "" }, { months: null, price: "" }] })), "bad_service_periods");
  assert.equal(code(() => clean(intro("2027-09-01"))), null);
});

test("service off: the standing order is off too, and no subscription is created", async () => {
  for (const service of [
    { enabled: false, v: 2, periods: [{ until: "", price: "" }, { months: null, price: "800" }] },
    { enabled: false, periods: [{ months: 12, price: 500 }, { months: null, price: 800 }] }, // a deal made before
  ]) {
    const d = clean(service, { enabled: true, startDate: "" });
    assert.equal(d.standingOrder.enabled, false);
  }
  // the server's own guard, for deals saved before (their standing order still says enabled)
  const signed = { id: "d", subscription_id: null, data: { service: { enabled: false }, standingOrder: { enabled: true, startDate: "2027-01-01" } } };
  assert.equal(await createDealSubscription(signed), signed); // returned as is: no query, no subscription
  const off = { ...signed, data: { ...signed.data, service: { enabled: true }, standingOrder: { enabled: false } } };
  assert.equal(await createDealSubscription(off), off);
});

test("a deal made before keeps its months, its included period and its agreement text word for word", () => {
  const old = clean({ enabled: true, periods: [{ months: 12, price: 500 }, { months: null, price: 800 }] }, { enabled: true, startDate: "2027-03-01" });
  assert.equal(old.service.v, undefined);
  assert.deepEqual(old.service.periods, [{ months: 12, price: 500 }, { months: null, price: 800 }]);
  assert.deepEqual(servicePeriods(old.service, 18, "2027-03-01").map((r) => [r.when, r.price]), [["עד 01/03/2027", 0], ["מ-01/03/2027", 500], ["מ-01/03/2028", 800]]);
  assert.equal(serviceNote({ service: { ...old.service, rows: servicePeriods(old.service, 18, "2027-03-01") }, standingOrder: old.standingOrder }), null);
  const a = buildAgreement({ client: {}, data: old }, DEFAULT_SETTINGS);
  const text = JSON.stringify(a);
  assert.ok(!text.includes("{{"));
  // the sentences of v3 as they were before this change, with the deal's date
  assert.ok(text.includes("החיוב החודשי יתחיל ב-01/03/2027, ועד אז השירות כלול במחיר הפרויקט. דמי השירות"));
  assert.ok(text.includes("בכל רבעון שבו ניתן שירות חודשי, לרבות בתקופה שעד תחילת החיוב החודשי, זכאי הלקוח"));
  assert.ok(text.includes("ששולמו ב-12 החודשים שקדמו לאירוע, ובתקופה שעד תחילת החיוב החודשי – על הסכום שנקבע לכך בנספח ההזמנה."));
});

test("a deal with the introductory price: the agreement has no free period, and 6.2 names only the first charge", () => {
  const d = clean({ enabled: true, v: 2, periods: [{ until: "2027-09-01", price: 500 }, { months: null, price: 800 }] });
  const text = JSON.stringify(buildAgreement({ client: {}, data: d }, DEFAULT_SETTINGS));
  assert.ok(!text.includes("{{"));
  assert.ok(!text.includes("כלול במחיר הפרויקט"));
  assert.ok(!text.includes("בתקופה שעד תחילת החיוב החודשי"));
  assert.ok(text.includes("ברכיבים ובמחירים שבנספח ההזמנה. החיוב החודשי יתחיל ב-01/01/2027. דמי השירות"));
  assert.ok(!text.includes("מחיר ההיכרות")); // the prices and the switch date are in the order details only
  const regular = clean({ enabled: true, v: 2, periods: [{ months: null, price: 800 }] });
  const t2 = JSON.stringify(buildAgreement({ client: {}, data: regular }, DEFAULT_SETTINGS));
  assert.ok(t2.includes("החיוב החודשי יתחיל ב-01/01/2027. דמי השירות"));
  // the order's note for the PDF and the emails
  const order = { service: { ...d.service, rows: servicePeriods(d.service, 18, "2027-01-01") }, standingOrder: d.standingOrder };
  assert.equal(serviceNote(order), "החיוב החודשי הראשון: 01/01/2027, בהוראת קבע בכרטיס אשראי. חיוב שמועדו לפני 01/09/2027 הוא במחיר ההיכרות, וחיוב שמועדו ב-01/09/2027 או אחריו במחיר הקבוע, ללא הגבלת זמן.");
});

test("settings saved with firstChargeMonths still load", () => {
  const s = settingsFrom([{ key: "main", value: { service: { firstChargeMonths: 3, includes: ["תמיכה"] }, vatRate: 18 } }]);
  assert.deepEqual(s.service.includes, ["תמיכה"]);
  assert.equal(s.vatRate, 18);
  assert.equal(DEFAULT_SETTINGS.service.firstChargeMonths, undefined);
});

// ---- the form (contracts/src/sales/service.js) ----

test("the form re-enters a deal made before only as its prices allow, and drops nothing by itself", () => {
  const one = introFromLegacy({ enabled: true, periods: [{ months: null, price: 800 }] });
  assert.deepEqual(one, { service: { enabled: true, v: 2, periods: [{ until: "", price: "" }, { months: null, price: "800" }] }, carried: true, months: null });
  const two = introFromLegacy({ enabled: true, periods: [{ months: 12, price: 500 }, { months: null, price: 800 }] });
  assert.deepEqual(two.service.periods, [{ until: "", price: "500" }, { months: null, price: "800" }]);
  assert.equal(two.months, 12);
  // three periods (or any other shape) do not fit two prices: sales re-enters them
  const three = introFromLegacy({ enabled: true, periods: [{ months: 3, price: 300 }, { months: 9, price: 500 }, { months: null, price: 800 }] });
  assert.deepEqual(three, { service: { enabled: true, v: 2, periods: [{ until: "", price: "" }, { months: null, price: "" }] }, carried: false, months: null });
  assert.deepEqual(introSlots([{ months: null, price: 800 }]), [{ until: "", price: "" }, { months: null, price: "800" }]);
});

test("the form's checks match the server's", () => {
  const sv = (intro, until, regular) => ({ enabled: true, v: 2, periods: [{ until, price: intro }, { months: null, price: regular }] });
  assert.equal(introProblem(sv("500", "2027-09-01", "800"), ""), "first_charge_date");
  assert.equal(introProblem(sv("500", "2027-09-01", ""), "2027-01-01"), "regular_price");
  assert.equal(introProblem(sv("500", "", "800"), "2027-01-01"), "switch_date");
  assert.equal(introProblem(sv("500", "2027-01-01", "800"), "2027-01-01"), "switch_date_order");
  assert.equal(introProblem(sv("", "", "800"), "2027-01-01"), null);
  assert.equal(introProblem(sv("500", "2027-09-01", "800"), "2027-01-01"), null);
  assert.equal(introProblem({ ...sv("", "", ""), enabled: false }, ""), null);
  // the live preview leaves out what the server would refuse
  assert.equal(previewService(sv("500", "2027-09-01", "800"), "").enabled, false);
  assert.deepEqual(previewService(sv("500", "", "800"), "2027-01-01").periods, [{ months: null, price: "800" }]);
});
