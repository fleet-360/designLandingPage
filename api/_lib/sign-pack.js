// A client's own agreement with its Appendix A, signed at /sign/<name>-<key>: one link, both documents, one
// signature on each. The documents are the Word/PDF files the office made; the page shows their text and the
// signed copy is those same PDF pages with the client's details and signatures printed on their lines.
//
// This repo is public, so a client's documents are never here in the open: each pack is kept encrypted
// (sign-packs.js, made by tools/sales/make_pack.mjs) and only the key in the client's link opens it. The key is
// nowhere in the repo. A pack that opens is one we made: AES-GCM refuses a changed one.
import { createDecipheriv, scryptSync } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { jsPDF } from "jspdf";
import { PDFDocument } from "pdf-lib";
import { HttpError } from "./http.js";
import { isEmail, str, taxIdIL } from "./sales.js";
import { sha256 } from "./sign.js";
import { generateSignedPdf, HEBREW_RE, loadFonts, RTL_OPTIONS, rtlText } from "./sign-pdf.js";
import { PACKS } from "./sign-packs.js";

// the key is what follows the last dash of the address; the name before it is only for the eye. No 0, 1, i, l, o.
export const KEY_CHARS = "23456789abcdefghjkmnpqrstuvwxyz";
const KEY_RE = new RegExp(`(?:^|-)([${KEY_CHARS}]{16})$`);
// the packs are public, so a guess has to be slow: scrypt, for the pack's name in PACKS as for its secret
export function packKeys(key) {
  const d = scryptSync(key, "pro-algo sign-pack", 44);
  return { id: d.subarray(0, 12).toString("hex"), secret: d.subarray(12) };
}

/** The pack behind a link's key, or null: { formId, client, company, copies, agreement, annex, files,
 *  stamps, companyStamps } */
export function openPack(address, packs = PACKS) {
  const key = KEY_RE.exec(String(address || "").slice(0, 100))?.[1];
  if (!key) return null;
  const { id, secret } = packKeys(key);
  if (!Object.hasOwn(packs, id)) return null;
  try {
    const raw = Buffer.from(packs[id], "base64");
    const d = createDecipheriv("aes-256-gcm", secret, raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(gunzipSync(Buffer.concat([d.update(raw.subarray(28)), d.final()])).toString("utf8"));
  } catch {
    return null;
  }
}

/** What the client typed -> clean values, or 400 with the code of the first problem. given: details the documents
 *  already print, so they are the pack's own whatever was typed; only the email the signed copy goes to can differ. */
export function cleanPackValues(typed, given = {}) {
  const { email, ...printed } = given;
  const b = { ...typed, ...printed };
  const v = {
    companyName: str(b.companyName, 80),
    taxId: taxIdIL(b.taxId),
    address: str(b.address, 90),
    email: str(b.email, 100),
    signerName: str(b.signerName, 60),
    signerRole: str(b.signerRole, 40),
    approver: str(b.approver, 60),
  };
  if (v.companyName.length < 2) throw new HttpError(400, "bad_company");
  if (!v.taxId) throw new HttpError(400, "bad_tax_id");
  if (!v.address) throw new HttpError(400, "bad_address");
  if (!isEmail(v.email)) throw new HttpError(400, "bad_email");
  if (v.signerName.length < 2) throw new HttpError(400, "bad_name");
  if (!v.signerRole) throw new HttpError(400, "bad_role");
  if (!v.approver) throw new HttpError(400, "bad_approver");
  return v;
}

export const PACK_FIELDS = [
  ["companyName", "שם העסק המלא"],
  ["taxId", "ח.פ. / ע.מ."],
  ["address", "כתובת"],
  ["email", "אימייל"],
  ["signerName", "שם מלא של החותם"],
  ["signerRole", "תפקיד החותם"],
  ["approver", "בעל המקצוע המאשר מטעם הלקוח"],
];

export const packConsent = (name) =>
  `קראתי את ההסכם ואת נספח א', אני מסכים/ה לתנאיהם ומוסמך/ת לחתום בשם ${name}. ידוע לי שחתימה אלקטרונית זו מחייבת כחתימה בכתב יד.`;
export const APPROVAL_NOTE = "ההסכם נכנס לתוקף כשגם פרו אלגוריתם בע\"מ חותמת עליו, והעותק החתום משני הצדדים נשלח ללקוח במייל.";

const ilDate = (d) => {
  const [day, month, year] = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", day: "2-digit", month: "2-digit", year: "numeric" }).format(d).split("/");
  return { day, month, year, full: `${day}.${month}.${year}` };
};

/** Everything a stamp can print, by its key */
export function stampValues(v, signedAt) {
  const d = ilDate(signedAt);
  return { ...v, nameRole: `${v.signerName}, ${v.signerRole}`, date: d.full, day: d.day, month: d.month, year: d.year };
}

// the blanks in the appendix's opening line, as the file prints them
const fillIntro = (intro, v, d) => intro.replace(/_{10,}/, v.taxId).replace(/_{2,} ?\/ ?_{2,} ?\/ ?_{2,}/, `${d.day} / ${d.month} / ${d.year}`);

/** The document as form blocks: what the signed-documents screen shows and what the record's hash covers.
 *  The text is the files' own; the hash of each file is in it too. -> { title, blocks, fieldValues } */
export function packDocument(pack, v, now = new Date()) {
  const SMALL = { font_size: "13px" };
  const text = (id, content, more) => ({ id, type: "text", content, style: SMALL, ...more });
  const h = (id, content, level = "h3") => ({ id, type: "title", heading_level: level, content });
  const a = pack.agreement, x = pack.annex;
  const fieldValues = {};
  const fields = PACK_FIELDS.map(([k, label]) => { fieldValues[k] = v[k]; return { id: k, type: "field", label, input_type: k === "email" ? "email" : "text", display: "fill" }; });
  const signed = `${v.companyName}, ${v.signerName}, ${v.signerRole}`;
  const blocks = [
    h("title", a.title, "h1"),
    text("between", [...a.parties.map(([k, t]) => `${k} ${t}`), a.recital].join("\n")),
    ...fields,
    text("details", PACK_FIELDS.map(([k, label]) => `${label}: ${v[k]}`).join("\n"), { display: "pdf" }),
    ...a.clauses.map((c, i) => text(`c${i}`, `${c.n}  ${c.text}`)),
    { id: "signature", type: "signature", label: `חתימת הלקוח על ההסכם: ${signed}`, required: true },
    { id: "line", type: "separator" },
    h("annex", x.title, "h1"),
    text("annexIntro", fillIntro(x.intro, v, ilDate(now))),
    ...x.parts.flatMap((p, i) => [
      ...(p.title ? [h(`p${i}`, p.title)] : []),
      text(`t${i}`, p.rows.map((r) => r.filter(Boolean).join(p.head ? " | " : ": ")).join("\n")),
    ]),
    { id: "signatureAnnex", type: "signature", label: `חתימת הלקוח על נספח א': ${signed}`, required: true },
    text("consent", packConsent(v.companyName), { style: { ...SMALL, bold: true } }),
    text("company", APPROVAL_NOTE),
    text("files", pack.files.map((f) => `${f.name}, SHA-256:\n${sha256(Buffer.from(f.pdf, "base64"))}`).join("\n")),
  ];
  return { title: pack.title, blocks, fieldValues };
}

/** Prints details and signatures on a PDF's pages. stamps: [{ page, right, base | y, w, h, key | image, ... }] in
 *  points from the top right. values: what a key prints. images: PNG bytes by name. */
async function stampPages(doc, stamps, values, images) {
  for (const [i, page] of doc.getPages().entries()) {
    const own = stamps.filter((s) => s.page === i);
    if (!own.length) continue;
    const { width, height } = page.getSize();
    // jsPDF lays out the Hebrew (as in sign-pdf.js); its page is then laid over the original one
    const o = new jsPDF({ orientation: "p", unit: "pt", format: [width, height], compress: true });
    const { regular, bold } = loadFonts();
    o.addFileToVFS("Heebo-Regular.ttf", regular); o.addFont("Heebo-Regular.ttf", "Heebo", "normal");
    o.addFileToVFS("Heebo-Bold.ttf", bold); o.addFont("Heebo-Bold.ttf", "Heebo", "bold");
    for (const s of own) {
      if (s.image) {
        const png = `data:image/png;base64,${Buffer.from(images[s.image]).toString("base64")}`;
        const p = o.getImageProperties(png);
        const k = Math.min(s.w / p.width, s.h / p.height);
        o.addImage(png, "PNG", s.right - p.width * k, s.y + (s.h - p.height * k) / 2, p.width * k, p.height * k, undefined, "FAST");
        continue;
      }
      const t = s.text ?? String(values[s.key] ?? "");
      if (!t || (s.skip && t === s.skip)) continue;
      let size = s.size || 9;
      o.setFont("Heebo", s.bold ? "bold" : "normal");
      o.setTextColor(...(s.color || [20, 40, 120]));
      o.setFontSize(size);
      while (o.getTextWidth(t) > s.w && size > 5) { size -= 0.25; o.setFontSize(size); }
      const rtl = HEBREW_RE.test(t);
      const align = s.center ? "center" : "right";
      o.text(rtl ? rtlText(t) : t, s.center ? s.right - s.w / 2 : s.right, s.base, rtl ? { align, ...RTL_OPTIONS } : { align });
    }
    const [over] = await doc.embedPdf(Buffer.from(o.output("arraybuffer")));
    page.drawPage(over, { x: 0, y: 0, width, height });
  }
}

// a pack's stamps name a file and a page in it; the signed copy is one PDF, the files one after the other
async function placed(pack, stamps) {
  const first = {};
  let n = 0;
  for (const f of pack.files) { first[f.id] = n; n += (await PDFDocument.load(Buffer.from(f.pdf, "base64"))).getPageCount(); }
  return stamps.map(({ file, page = 0, ...s }) => ({ ...s, page: first[file] + page }));
}

/** What the company's signature needs later, when the pack is closed again (its key is only the client's) */
export const countersignOf = async (pack) => ({
  client: pack.client, company: pack.company, copies: pack.copies, stamps: await placed(pack, pack.companyStamps),
});

/** The client's signed copy: the files' own pages with the details, the dates and the signatures on their lines,
 *  then a page with the consent and the signature's record. images: { signature, signatureAnnex } PNG bytes. */
export async function signedPackPdf(pack, submission, images) {
  const out = await PDFDocument.create();
  const append = async (bytes) => { const d = await PDFDocument.load(bytes); (await out.copyPages(d, d.getPageIndices())).forEach((p) => out.addPage(p)); };
  for (const f of pack.files) await append(Buffer.from(f.pdf, "base64"));
  await append(await generateSignedPdf({
    ...submission,
    signatures: {},
    form_snapshot: {
      title: submission.form_title,
      blocks: (submission.form_snapshot.blocks || []).filter((b) => ["consent", "company", "files"].includes(b.id)),
    },
  }));
  await stampPages(out, await placed(pack, pack.stamps), stampValues(submission.field_values, new Date(submission.signed_at)), images);
  out.setTitle(submission.form_title);
  out.setCreator("Pro Algorithm");
  return Buffer.from(await out.save());
}

/** The copy signed by both: the company's signature and date on its lines of the client's signed copy, and its
 *  record under the client's on the last page. by: { name, role }, info: { at, ip, sha256 of the client's copy } */
export async function countersignedPdf(clientPdf, stamps, by, png, info) {
  const doc = await PDFDocument.load(clientPdf);
  const page = doc.getPageCount() - 1;
  const at = info.at.toLocaleString("en-GB", { timeZone: "Asia/Jerusalem", hour12: false }).replaceAll("/", ".").replace(",", "");
  const right = doc.getPage(page).getWidth() - 40;
  const grey = [120, 113, 108];
  const record = [
    { text: "חתימת החברה", bold: true, size: 10, color: [87, 83, 78] },
    ...[`פרו אלגוריתם בע"מ: ${by.name}, ${by.role}`, `נחתם, שעון ישראל: ${at}`, `כתובת IP: ${info.ip}`].map((text) => ({ text })),
    { text: "גיבוב העותק שהלקוח חתם עליו, SHA-256:" }, { text: info.sha256 },
  ].map((r, i) => ({ size: 8, color: grey, ...r, page, right, w: 510, base: 560 + i * 13 }));
  await stampPages(doc, [...stamps, ...record], { companyDate: stampValues({}, info.at).date }, { company: png });
  return Buffer.from(await doc.save());
}
