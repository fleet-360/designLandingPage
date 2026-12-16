// The contact form endpoint against a stand-in Toro (nothing is sent anywhere).
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, test } from "node:test";
import handler from "../api/router.js";

const LEAD = { name: "ישראל ישראלי", phone: "+972501234567", email: "a@example.com" };
let toro, site, base, got, answer;
const listen = (s) => new Promise((r) => s.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${s.address().port}`)));

before(async () => {
  toro = http.createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    got = { url: req.url, origin: req.headers.origin, body: JSON.parse(body) };
    res.writeHead(answer, { "Content-Type": "application/json" }).end(JSON.stringify({ success: answer === 200 }));
  });
  process.env.TORO_URL = await listen(toro);
  site = http.createServer(handler);
  base = await listen(site);
});
after(() => { toro.close(); site.close(); });

const post = (body) => {
  got = null;
  return fetch(`${base}/api/contact`, {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "https://www.pro-algorithm.co.il" }, body: JSON.stringify(body),
  });
};

test("passes exactly the three fields on, without the browser's Origin", async () => {
  answer = 200;
  const r = await post({ ...LEAD, source: "home" });
  assert.equal(r.status, 200);
  assert.deepEqual(got, { url: "/contact/buildings", origin: undefined, body: LEAD });
});

test("a refusal by Toro reaches the visitor as a failure", async () => {
  answer = 500;
  assert.equal((await post(LEAD)).status, 502);
});

test("bad details are refused before Toro", async () => {
  for (const bad of [{ name: "x" }, { phone: "123" }, { email: "no" }]) {
    assert.equal((await post({ ...LEAD, ...bad })).status, 400);
    assert.equal(got, null);
  }
});
