// Makes a signing link for one client's agreement and Appendix A (api/_lib/sign-pack.js):
//   node tools/sales/make_pack.mjs <pack.json> [key]
// pack.json: { title, client, formId, company, copies, agreement, annex, files: [{ id, name, path }], stamps, companyStamps },
// and optionally given: { companyName, taxId, address, email } that the files already print, and schedule: { title, intro, rows }. Kept outside
// this public repo. The link is www.pro-algo.com/sign/<any-name>-<key>. Adds the encrypted pack to api/_lib/sign-packs.js and prints the link's key, which is written
// nowhere: keep it with the client's files. The same key again replaces that client's pack.
import { createCipheriv, randomBytes, randomInt } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { KEY_CHARS, openPack, packKeys } from "../../api/_lib/sign-pack.js";
import { PACKS } from "../../api/_lib/sign-packs.js";

export function encryptPack(pack, key) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", packKeys(key).secret, iv);
  const body = Buffer.concat([c.update(gzipSync(Buffer.from(JSON.stringify(pack), "utf8"), { level: 9 })), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64");
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const [file, given] = process.argv.slice(2);
  const src = JSON.parse(fs.readFileSync(file, "utf8"));
  const pack = { ...src, files: src.files.map(({ id, name, path: p }) => ({ id, name, pdf: fs.readFileSync(p).toString("base64") })) };
  const key = given || Array.from({ length: 16 }, () => KEY_CHARS[randomInt(KEY_CHARS.length)]).join("");
  const packs = { ...PACKS, [packKeys(key).id]: encryptPack(pack, key) };
  if (!openPack(key, packs)) throw new Error("the pack does not open");
  fs.writeFileSync(new URL("../../api/_lib/sign-packs.js", import.meta.url),
    `// Made by tools/sales/make_pack.mjs: clients' documents to sign, each encrypted with the key in its link.\nexport const PACKS = ${JSON.stringify(packs, null, 2)};\n`);
  console.log(key);
}
