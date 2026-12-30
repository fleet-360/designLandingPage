// The general agreement (/agreement): its clause numbers hold, and what the client typed is checked.
import assert from "node:assert/strict";
import test from "node:test";
import { GENERAL_AGREEMENT, generalDocument } from "../api/_lib/agreement-general.js";
import { extractSignerInfo } from "../api/_lib/sign.js";
import { cleanValues } from "../api/_routes/contracts/general.js";

const company = { name: "חברה", taxId: "0", address: "כתובת" };
const page = { companyName: "לקוח לדוגמה", taxId: "123456782", address: "הדוגמה 1", signerName: "ישראלה ישראלי", phone: "050-0000000", email: "a@example.com", how: "page", project: "פרויקט", pageDate: "2027-01-03" };
const words = { ...page, how: "words", pageDate: "", scope: "תוסף", price: "12,500", payments: "מקדמה ויתרה" };
const code = (v) => { try { cleanValues(v); return "ok"; } catch (e) { return e.code; } };

test("clauses are numbered in order and every reference leads to a clause", () => {
  const known = new Set();
  GENERAL_AGREEMENT.sections.forEach((s, i) => {
    assert.equal(s.n, i + 1);
    known.add(String(s.n));
    s.clauses.forEach((x, j) => {
      assert.equal(x.n, `${s.n}.${j + 1}`);
      known.add(x.n);
      x.sub.forEach((y) => known.add(`${x.n}(${y.n})`));
    });
  });
  const refs = JSON.stringify(GENERAL_AGREEMENT).match(/סעי(?:ף|פים) [\d.]+(?:\([א-ת]\))?/g).map((r) => r.split(" ")[1].replace(/\.$/, ""));
  assert.ok(refs.length >= 10);
  assert.deepEqual(refs.filter((r) => !known.has(r)), []);
  assert.ok(!/\{\{|נספח|undefined/.test(JSON.stringify(GENERAL_AGREEMENT)));
});

test("the license is not permanent: it holds while the monthly fee is paid", () => {
  const all = JSON.stringify(GENERAL_AGREEMENT);
  assert.doesNotMatch(all, /לצמיתות|בכל עת/);
  assert.match(GENERAL_AGREEMENT.sections[4].clauses[0].text, /אין תקופת התחייבות/);
  assert.match(GENERAL_AGREEMENT.sections[6].clauses[1].text, /רק כל עוד משולמים דמי השירות/);
});

test("what the client typed", () => {
  assert.equal(code(page), "ok");
  assert.equal(code(words), "ok");
  assert.equal(cleanValues(words).price, 12500);
  assert.equal(cleanValues({ ...page, price: "5" }).price, undefined);
  for (const [bad, c] of [[{ taxId: "123" }, "bad_tax_id"], [{ phone: "03-1234567" }, "bad_phone"], [{ email: "x" }, "bad_email"], [{ how: "toString" }, "bad_how"], [{ pageDate: "" }, "bad_page_date"]]) assert.equal(code({ ...page, ...bad }), c);
  for (const [bad, c] of [[{ price: "abc" }, "bad_price"], [{ price: "-5" }, "bad_price"], [{ scope: " " }, "bad_scope"], [{ payments: "" }, "bad_payments"]]) assert.equal(code({ ...words, ...bad }), c);
});

test("the signed document names the signer and holds only what was filled in", () => {
  const doc = generalDocument(cleanValues(page), company);
  assert.deepEqual(extractSignerInfo(doc, doc.fieldValues), { signer_name: "ישראלה ישראלי", signer_id_number: "123456782", signer_email: "a@example.com" });
  assert.ok(!doc.blocks.some((b) => b.id === "price"));
  assert.ok(generalDocument(cleanValues(words), company).fieldValues.price.includes("12,500"));
});
