// Which agreement text a deal gets: its own version, and the manager's edit of that version.
import test from "node:test";
import assert from "node:assert/strict";
import { AGREEMENTS, agreementBase, agreementEdit, agreementVersionFor, buildAgreement, CURRENT_AGREEMENT } from "../api/_lib/deal.js";
import { olderEdits } from "../api/_lib/sales.js";

const clone = (x) => JSON.parse(JSON.stringify(x));
const clause = (text, n) => text.sections.flatMap((s) => s.clauses).find((c) => c.n === n);
const deal = (data = {}) => ({
  client: { companyName: "לקוח", signerName: "שם" },
  data: { price: { payments: [{}] }, appendix: {}, service: {}, standingOrder: {}, ...data },
});
const settings = (agreement = null) => ({ company: {}, bank: {}, signer: {}, service: { includes: [] }, agreement });
const editedV3 = () => {
  const text = clone(AGREEMENTS.v3);
  clause(text, "4.4").text = "סעיף שמנהל ערך";
  return { text, updatedAt: "2026-12-20T00:00:00Z", updatedBy: "m" };
};

const signed = (data) => ({ ...deal(data), signed_at: new Date() });

test("new and unsigned deals get v5, signed ones keep theirs, the oldest keep v2", () => {
  assert.equal(CURRENT_AGREEMENT, "v5");
  assert.equal(agreementVersionFor(deal({ agreementVersion: "v5" })), "v5");
  assert.equal(agreementVersionFor(deal({ agreementVersion: "v4" })), "v5");
  assert.equal(agreementVersionFor(deal()), "v5");
  assert.equal(agreementVersionFor(signed({ agreementVersion: "v5" })), "v5");
  assert.equal(agreementVersionFor(signed()), "v3");
  assert.equal(agreementVersionFor(signed({ agreementVersion: "v4" })), "v4");
  assert.equal(agreementVersionFor(deal({ agreement: { overrides: { "12.3": "x" } } })), "v3");
  assert.equal(agreementVersionFor(deal({ agreement: { overrides: { "6.2": "x" } } })), "v5");
  assert.equal(agreementVersionFor(deal({ price: {} })), "v2");
});

test("v4 changes 12.1 and adds 12.5, nothing else", () => {
  const { v3, v4 } = AGREEMENTS;
  assert.equal(clause(v4, "12.1").sub.length, 2);
  assert.match(clause(v4, "12.5").text, /תביעה של צד שלישי/);
  const rest = clone(v4);
  rest.version = "v3";
  const s = rest.sections.find((x) => Number(x.n) === 12);
  s.clauses[0] = clause(v3, "12.1");
  s.clauses.pop();
  assert.deepEqual(rest, clone(v3));
});

test("v5 takes the wrong reference out of 12.4, nothing else", () => {
  const { v4, v5 } = AGREEMENTS;
  assert.equal(clause(v5, "12.4").text, clause(v4, "12.4").text.replace(" מעבר לאמור בסעיף 6.5(ב)", ""));
  assert.doesNotMatch(clause(v5, "12.4").text, /6\.5/);
  const rest = clone(v5);
  rest.version = "v4";
  clause(rest, "12.4").text = clause(v4, "12.4").text;
  assert.deepEqual(rest, clone(v4));
});

test("a manager's v3 or v4 edit carries over to v5 without the wrong reference", () => {
  const s = settings(editedV3());
  const v5 = agreementBase(s, "v5");
  assert.equal(v5.version, "v5");
  assert.equal(clause(v5, "4.4").text, "סעיף שמנהל ערך");
  assert.deepEqual(clause(v5, "12.4"), clause(AGREEMENTS.v5, "12.4"));
  assert.deepEqual(clause(v5, "12.5"), clause(AGREEMENTS.v5, "12.5"));
  const text = clone(AGREEMENTS.v4);
  clause(text, "4.4").text = "סעיף שמנהל ערך";
  const on4 = settings({ text });
  assert.equal(clause(agreementBase(on4, "v5"), "4.4").text, "סעיף שמנהל ערך");
  assert.deepEqual(clause(agreementBase(on4, "v5"), "12.4"), clause(AGREEMENTS.v5, "12.4"));
  assert.match(clause(agreementBase(on4, "v4"), "12.4").text, /6\.5\(ב\)/);
  // saving v5 keeps what deals signed on v4 read; resetting v5 goes back to v5 as written
  const saved = settings({ text: v5, older: olderEdits(s.agreement, "v5") });
  assert.deepEqual(agreementBase(saved, "v4"), agreementBase(s, "v4"));
  assert.equal(agreementBase(settings({ older: olderEdits(on4.agreement, "v5") }), "v5"), AGREEMENTS.v5);
});

test("the built agreement of a deal signed earlier is the same as before", () => {
  const old = buildAgreement(signed(), settings());
  assert.equal(old.version, "v3");
  assert.equal(clause(old, "12.1").text, clause(AGREEMENTS.v3, "12.1").text);
  assert.equal(clause(old, "12.5"), undefined);
  assert.match(clause(buildAgreement(deal(), settings()), "12.5").text, /לא תישא באחריות/);
});

test("a manager's v3 edit stays on v3 deals and carries over to v4 with the new clauses", () => {
  const s = settings(editedV3());
  assert.equal(agreementEdit(s, "v3"), s.agreement);
  assert.equal(clause(agreementBase(s, "v3"), "12.5"), undefined);
  const v4 = agreementBase(s, "v4");
  assert.equal(v4.version, "v4");
  assert.equal(clause(v4, "4.4").text, "סעיף שמנהל ערך");
  assert.deepEqual(clause(v4, "12.1"), clause(AGREEMENTS.v4, "12.1"));
  assert.deepEqual(clause(v4, "12.5"), clause(AGREEMENTS.v4, "12.5"));
});

test("saving or resetting v4 keeps the v3 edit for deals sent with it", () => {
  const row = editedV3();
  const older = olderEdits(row, "v4");
  assert.deepEqual(older.v3, row);
  const reset = settings({ older });
  assert.equal(agreementBase(reset, "v4"), AGREEMENTS.v4);
  assert.equal(clause(agreementBase(reset, "v3"), "4.4").text, "סעיף שמנהל ערך");
  assert.equal(olderEdits({ text: { version: "v4" } }, "v4"), null);
  assert.equal(olderEdits(undefined, "v4"), null);
});
