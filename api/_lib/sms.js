// Text messages through InforU, the same way Toro sends them (cars-server sms/services/accessSmsService.js):
// one POST to InforU's API v2 with the account's token as the Authorization header, and
// { Data: { Message, Recipients: [{ Phone }], Settings: { Sender } } }.
// Needs INFORU_TOKEN (Vercel: landing-page-build -> Settings -> Environment Variables; the value Toro's
// server has under the same name). The sender the client sees is "Toro Israel", the name the InforU account
// already sends under from Toro. Optional: INFORU_URL, and SMS_SENDER for another approved sender name.
import { query } from "./db.js";
import { mobileIL } from "./sales.js";

const URL_DEFAULT = "https://capi.inforu.co.il/api/v2/SMS/SendSms";
const SENDER_DEFAULT = "Toro Israel";

export const smsConfigured = () => Boolean(process.env.INFORU_TOKEN);

// InforU wants "Authorization: Basic <base64 of user:token>". Toro keeps that whole value in INFORU_TOKEN
// and sends it as it is. The same variable is accepted here in the forms it tends to be copied in:
// the whole value ("Basic ..."), its base64 part alone, or the account's API token alone next to
// INFORU_USER. -> { value, form } (form goes in the error when InforU refuses, never the value)
export function inforuAuth(env = process.env) {
  const t = String(env.INFORU_TOKEN || "").trim().replace(/^INFORU_TOKEN\s*=\s*/, "").replace(/^["']|["']$/g, "").trim();
  if (/^basic\s+/i.test(t)) return { value: `Basic ${t.replace(/^basic\s+/i, "")}`, form: "basic" };
  const user = String(env.INFORU_USER || "").trim();
  if (user) return { value: `Basic ${Buffer.from(`${user}:${t}`).toString("base64")}`, form: "user+token" };
  // the base64 part alone: it decodes to "user:token" and encodes back to itself
  const decoded = Buffer.from(t, "base64").toString("utf8");
  if (/^[!-~]+:[!-~]+$/.test(decoded) && Buffer.from(decoded).toString("base64").replace(/=+$/, "") === t.replace(/=+$/, "")) {
    return { value: `Basic ${t}`, form: "base64" };
  }
  return { value: t, form: "token only" };
}

// Israeli mobiles only, each once -> ["05XXXXXXXX"]
export const phonesOf = (list) => [...new Set([].concat(list || []).map(mobileIL).filter(Boolean))].slice(0, 10);

async function post(phones, message) {
  const auth = inforuAuth();
  try {
    const r = await fetch(process.env.INFORU_URL || URL_DEFAULT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: auth.value },
      body: JSON.stringify({
        Data: {
          Message: message,
          Recipients: phones.map((Phone) => ({ Phone })),
          Settings: { Sender: process.env.SMS_SENDER || SENDER_DEFAULT },
        },
      }),
      signal: AbortSignal.timeout(15000),
    });
    const data = await r.json().catch(() => ({}));
    // a refused sign-in says which form the token was read in: "token only" needs INFORU_USER next to it
    if (!r.ok) return `HTTP ${r.status} ${data.StatusDescription || data.Message || ""}${r.status === 401 ? ` (INFORU_TOKEN read as: ${auth.form})` : ""}`.trim();
    // InforU answers 200 with its own status: 1 is sent
    if (data.StatusId !== undefined && Number(data.StatusId) !== 1) return `InforU ${data.StatusId} ${data.StatusDescription || ""}`.trim();
    return null;
  } catch (err) {
    return err.message || "failed";
  }
}

// sms: { entity, entityId, kind, to: [phones], message } -> { sent: [phones], error }
// Never throws: a text message that did not go out does not undo the document it was about.
export async function sendSms(sms) {
  const phones = phonesOf(sms.to);
  if (!phones.length) return { sent: [], error: "no_recipient" };
  const error = smsConfigured() ? await post(phones, sms.message) : "sms_not_configured";
  for (const phone of phones) {
    await query(
      "INSERT INTO sales.sms (entity, entity_id, kind, phone, body, status, error) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [sms.entity || null, sms.entityId || null, sms.kind, phone, sms.message, error ? "failed" : "sent", error]);
  }
  if (error) console.warn(`[sales] sms ${sms.kind} not sent: ${error}`);
  return { sent: error ? [] : phones, error };
}

export async function smsFor(entity, entityId) {
  const { rows } = await query(
    "SELECT id, created_at, kind, phone, status, error FROM sales.sms WHERE entity = $1 AND entity_id = $2 ORDER BY created_at", [entity, entityId]);
  return rows.map((r) => ({ id: r.id, at: r.created_at.toISOString(), kind: r.kind, phone: r.phone, status: r.status, error: r.error }));
}
