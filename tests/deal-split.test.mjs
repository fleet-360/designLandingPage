// The quick split of a deal's payments: reading it back from a table gives the same table.
import assert from "node:assert/strict";
import test from "node:test";
import { blankSplit, isTier, paymentsReady, paymentsSig, splitFrom, splitPayments, splitReady, tierFor } from "../contracts/src/sales/split.js";

const base = { ...blankSplit(), depositPercent: 30, count: 3, depositDate: "2026-12-06", firstDate: "2027-01-31" };

test("a table made by the split reads back as the same split", () => {
  for (const [amount, s] of [
    [50000, base],
    [33333, { ...base, depositPercent: 25, count: 7, method: "check" }],
    [10000, { ...base, count: 0 }],
    [47000, { ...base, depositUnit: "amount", depositAmount: 12345 }],
  ]) {
    const rows = splitPayments(amount, s);
    assert.equal(rows.reduce((a, p) => a + p.amount, 0), amount);
    assert.equal(paymentsSig(splitPayments(amount, splitFrom(rows, amount))), paymentsSig(rows));
  }
});

test("not ready without a price, a date or the deposit's amount", () => {
  assert.equal(splitReady("", base), false);
  assert.equal(splitReady(100, { ...base, depositDate: "" }), false);
  assert.equal(splitReady(100, { ...base, depositUnit: "amount" }), false);
  assert.equal(splitReady(100, base), true);
});

test("saved by itself only when the payments are complete and add up", () => {
  const payments = splitPayments(50000, base);
  assert.equal(paymentsReady({ amount: "50000", payments }), true);
  assert.equal(paymentsReady({ amount: "50001", payments }), false);
  assert.equal(paymentsReady({ amount: "50000", payments: [] }), false);
  for (const bad of [{ date: "" }, { method: "" }]) assert.equal(paymentsReady({ amount: "50000", payments: [{ ...payments[0], ...bad }, ...payments.slice(1)] }), false);
});

test("the default terms follow the price before VAT", () => {
  const pct = (amount) => splitPayments(amount, { ...base, ...tierFor(amount) }).map((p) => Math.round((p.amount / amount) * 100));
  assert.deepEqual(pct(70000), [100]);
  assert.deepEqual(pct(70001), [50, 50]);
  assert.deepEqual(pct(100000), [50, 50]);
  assert.deepEqual(pct(120000), [40, 30, 30]);
  assert.deepEqual(pct(150000), [40, 30, 30]);
  assert.deepEqual(pct(180000), [40, 20, 20, 20]);
  assert.deepEqual(pct(250000), [40, 20, 20, 20]);
  assert.deepEqual(blankSplit({ amount: "120000" }).count, 2);
  assert.equal(isTier({ ...base, ...tierFor(90000) }, 90000), true);
  assert.equal(isTier({ ...base, ...tierFor(90000), depositPercent: 30 }, 90000), false);
});
