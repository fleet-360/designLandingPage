// The sales screens opened from a client's card in the CRM, in a frame there. The CRM puts two things after
// the # of the address (so they never reach a server log): ct, a ticket it signed for the sales person
// (api/_lib/crm.js), and p, the client's details to fill the form with. The ticket is sent with every
// request instead of the sign-in cookie, which a browser does not send from inside another site's frame.
const KEY = "pa.crm";

function decode(p) {
  if (!p) return null;
  try {
    const bin = atob(p.replace(/-/g, "+").replace(/_/g, "/"));
    return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  } catch {
    return null;
  }
}

function read() {
  if (typeof window === "undefined") return {};   // the tests load lib.js outside a browser
  let saved = {};
  try { saved = JSON.parse(sessionStorage.getItem(KEY) || "{}") || {}; } catch { /* no storage in this frame: memory only */ }
  const h = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const ct = h.get("ct");
  if (ct) {
    saved = { ticket: ct, prefill: decode(h.get("p")) };
    try { sessionStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* memory only */ }
    // the ticket does not stay in the address
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }
  return saved;
}

const state = read();

/** Opened from the CRM (with a ticket) */
export const inCrm = Boolean(state.ticket);
export const crmTicket = () => state.ticket || "";
export const authHeaders = () => (state.ticket ? { "X-Crm-Ticket": state.ticket } : {});

/** The client's details from their card: { crmClientId, clientName, companyName, email, phone, taxId, price,
 *  emails: [], phones: [], roi: { url, name } | null }, or {} outside the CRM */
export const crmPrefill = () => state.prefill || {};

/** A file the browser fetches by itself (an image, a PDF in a frame): the ticket goes in the address */
export const withTicket = (url) => (state.ticket && url ? `${url}${url.includes("?") ? "&" : "?"}ct=${encodeURIComponent(state.ticket)}` : url);

/** Tells the card in the CRM what happened here, so it refreshes its list: created | updated | sent | close */
export function tellCrm(type, kind, id) {
  if (!inCrm || window.parent === window) return;
  window.parent.postMessage({ source: "pa-sales", type, kind, id }, "*");
}
