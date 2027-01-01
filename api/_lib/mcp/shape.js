// How answers look: short rows, Israel time, and nothing a chat has no use for.
import { israelDate } from "../sales-calc.js";

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|\+00:00)$/;
// never shown: our bank account (orders and settings carry it), and keys of other systems
const DROP = new Set(["bank", "transfer", "calendarEventId", "signature_url", "signatures", "card_token", "token", "signer_ip", "signer_user_agent", "ip", "userAgent", "snapshotHash"]);

export const il = (v) => (v ? new Date(v).toLocaleString("sv-SE", { timeZone: "Asia/Jerusalem", hour12: false }).slice(0, 16) : null);

/** Any answer -> the same without the dropped keys, nulls and empty strings, and with times in Israel time */
export function tidy(v) {
  if (v instanceof Date) return il(v);
  if (typeof v === "string") return ISO.test(v) ? il(v) : v;
  if (Array.isArray(v)) return v.map(tidy);
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v)
    .filter(([k, x]) => !DROP.has(k) && x !== null && x !== undefined && x !== "")
    .map(([k, x]) => [k, tidy(x)]));
}

// rows by a date range (Israel days, both included), newest first as they came, and cut to a page
export function page(rows, { from, to, limit = 50, offset = 0 }, dateOf) {
  const day = (r) => { const d = dateOf(r); return d ? (/^\d{4}-\d{2}-\d{2}$/.test(d) ? d : israelDate(new Date(d))) : ""; };
  const found = rows.filter((r) => (!from || day(r) >= from) && (!to || (day(r) && day(r) <= to)));
  return { total: found.length, rows: found.slice(offset, offset + limit), ...(found.length > offset + limit && { more: `pass offset ${offset + limit} for the next ones` }) };
}

const plain = (v) => String(v || "").toLowerCase().replace(/["״'׳.,()\-\s]/g, "");
/** words as people type them: every word somewhere in the fields, or a phone number by its digits */
export function matches(text, ...fields) {
  const words = String(text || "").split(/\s+/).map(plain).filter(Boolean);
  const hay = fields.map(plain).join("|");
  if (words.length && words.every((w) => hay.includes(w))) return true;
  const digits = String(text || "").replace(/\D/g, "").replace(/^972/, "0");
  return digits.length >= 6 && fields.some((f) => String(f || "").replace(/\D/g, "").replace(/^972/, "0").includes(digits));
}

export const round = (n) => Math.round(Number(n || 0) * 100) / 100;
