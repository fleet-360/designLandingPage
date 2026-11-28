// What a new spec request or deal starts with, besides the CRM card (embed.js crmPrefill): the client's details
// from their earlier documents here (/api/sales/known), so sales does not type again what is already known.
// Only empty fields are filled: what sales already typed, or what came from the card, stays.
import { api } from "./lib.js";

/** -> { client, pitch, from } or null (nothing to look up by, or the lookup failed: the form just stays as it is) */
export async function knownClient(pre = {}) {
  const emails = [...new Set([pre.email, ...(pre.emails || [])].filter(Boolean))];
  if (!pre.crmClientId && !emails.length) return null;
  const q = new URLSearchParams();
  if (pre.crmClientId) q.set("crm", pre.crmClientId);
  for (const e of emails) q.append("email", e);
  try { return await api(`sales/known?${q}`); } catch { return null; }
}

/** The card's contact person whose role says they handle the accounts (הנהלת חשבונות, כספים, CFO...) */
export function accountingContact(contacts = []) {
  return (contacts || []).find((c) => c && /חשבונות|הנה"ח|כספים|כספי|חשב|גזבר|accounting|accounts|finance|bookkeep|cfo/i.test(c.role || "") && (c.email || c.name)) || null;
}

/** obj with each empty string field filled from more (one level, plus nested plain objects) */
export function fillEmpty(obj, more) {
  if (!more) return obj;
  const out = { ...obj };
  for (const [k, v] of Object.entries(more)) {
    if (v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object") out[k] = fillEmpty(out[k], v);
    else if (typeof v === "string" && v && !String(out[k] ?? "").trim()) out[k] = v;
  }
  return out;
}
