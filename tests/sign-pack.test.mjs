// A client's agreement and Appendix A at /sign/<name>-<key>. Everything here is made up.
import assert from "node:assert/strict";
import test from "node:test";
import { jsPDF } from "jspdf";
import { PDFDocument } from "pdf-lib";
import { cleanPackValues, countersignedPdf, countersignOf, openPack, packDocument, packKeys, signedPackPdf } from "../api/_lib/sign-pack.js";
import { extractSignerInfo } from "../api/_lib/sign.js";
import { encryptPack } from "../tools/sales/make_pack.mjs";

const KEY = "abcdefgh23456789";
const blank = () => { const d = new jsPDF({ unit: "pt", format: "a4" }); d.text("sample", 40, 40); return Buffer.from(d.output("arraybuffer")).toString("base64"); };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const pack = {
  title: "הסכם לדוגמה", client: "לקוח לדוגמה", company: { name: "דוגמה דוגמאית", role: "מנכ\"ל", email: "b@example.com" }, copies: ["b@example.com"], formId: "00000000-0000-4000-8000-000000000001",
  agreement: { title: "הסכם", parties: [["בין:", "חברה"], ["לבין:", "לקוח"]], recital: "הואיל", clauses: [{ n: "1", text: "ראשון. טקסט." }] },
  annex: { title: "נספח א'", intro: "לבין לקוח, ח.פ. ______________, מיום ____ / ____ / ________.", parts: [{ title: "מחיר", head: true, rows: [["תשלום", "תאריך"], ["ראשון", "1.1.2030"]] }] },
  files: [{ id: "agreement", name: "הסכם", pdf: blank() }, { id: "annex", name: "נספח", pdf: blank() }],
  stamps: [{ file: "agreement", key: "companyName", right: 300, base: 80, w: 100 }, { file: "annex", image: "signatureAnnex", right: 200, y: 600, w: 90, h: 25 }],
  companyStamps: [{ file: "annex", image: "company", right: 400, y: 600, w: 90, h: 25 }, { file: "agreement", key: "companyDate", right: 400, base: 700, w: 60 }],
};
const values = { companyName: "דוגמה בע\"מ", taxId: "123456782", address: "הדוגמה 1", email: "a@example.com", signerName: "ישראלה ישראלי", signerRole: "בעלים", approver: "דוגמה דוגמאי" };

test("only the link's key opens a pack, whatever name is before it", () => {
  const packs = { [packKeys(KEY).id]: encryptPack(pack, KEY) };
  assert.equal(openPack(`any-name-${KEY}`, packs).title, pack.title);
  assert.equal(openPack(KEY, packs).title, pack.title);
  for (const bad of ["", null, "constructor", `${KEY.slice(1)}2`, `x${KEY}`, KEY.slice(1)]) assert.equal(openPack(bad, packs), null);
  const raw = Buffer.from(packs[packKeys(KEY).id], "base64");
  raw[raw.length - 1] ^= 1;
  assert.equal(openPack(KEY, { [packKeys(KEY).id]: raw.toString("base64") }), null);
});

test("what the client typed", () => {
  const code = (v) => { try { cleanPackValues({ ...values, ...v }); return "ok"; } catch (e) { return e.code; } };
  assert.equal(code({}), "ok");
  for (const [bad, c] of [[{ taxId: "123456789" }, "bad_tax_id"], [{ address: "" }, "bad_address"], [{ email: "a@" }, "bad_email"], [{ signerRole: " " }, "bad_role"], [{ approver: "" }, "bad_approver"]]) assert.equal(code(bad), c);
});

test("details the documents already print are the pack's own", () => {
  const v = cleanPackValues({ ...values, companyName: "אחר", taxId: "1", address: "" }, { companyName: values.companyName, taxId: values.taxId, address: values.address, email: "printed@example.com" });
  assert.deepEqual(v, values);
});

test("the document names the signer, fills the blanks and holds two signatures", () => {
  const doc = packDocument(pack, cleanPackValues(values), new Date("2030-01-01T23:30:00Z"));
  assert.deepEqual(extractSignerInfo(doc, doc.fieldValues), { signer_name: "ישראלה ישראלי", signer_id_number: "123456782", signer_email: "a@example.com" });
  assert.equal(doc.blocks.filter((b) => b.type === "signature").length, 2);
  assert.equal(doc.blocks.find((b) => b.id === "annexIntro").content, "לבין לקוח, ח.פ. 123456782, מיום 02 / 01 / 2030.");
});

test("the signed copy is the files' own pages and the signature's record", async () => {
  const doc = packDocument(pack, cleanPackValues(values));
  const pdf = await signedPackPdf(pack, { form_title: doc.title, form_snapshot: doc, field_values: doc.fieldValues, signed_at: new Date(), guid: "g", document_hash: "h" }, { signature: PNG, signatureAnnex: PNG });
  assert.equal((await PDFDocument.load(pdf)).getPageCount(), 3);
  // then the company signs that copy: the same pages, a different file
  const c = await countersignOf(pack);
  assert.deepEqual(c.stamps.map((s) => s.page), [1, 0]);
  const both = await countersignedPdf(pdf, c.stamps, c.company, PNG, { at: new Date(), ip: "127.0.0.1", sha256: "h" });
  assert.equal((await PDFDocument.load(both)).getPageCount(), 3);
  assert.ok(!both.equals(pdf));
});

test("the company's link is the record's own and cannot be made up", async () => {
  process.env.PAY_ADMIN_PASSWORD ||= "test";
  const { companyLink, countersignFor } = await import("../api/_lib/countersign.js");
  const [a, b] = ["00000000-0000-4000-8000-00000000000a", "00000000-0000-4000-8000-00000000000b"].map((g) => companyLink(g).split("/").pop());
  assert.match(a, /^[0-9a-f]{32}-[0-9a-f]{40}$/);
  for (const bad of [`${a.slice(0, 32)}${b.slice(32)}`, `${a.slice(0, 33)}${"0".repeat(40)}`, a.slice(1), "", null]) await assert.rejects(countersignFor(bad), { code: "not_found" });
});
