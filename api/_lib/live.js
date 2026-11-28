// The live ROI tool (proalgo-live): during the sales call it writes the client's work plan (the "ROI spec")
// at a public link. Its server hands this system the plan with what was said in the call, so the key lines
// of a spec request are written from the call itself (api/_lib/ai-pitch.js).
// LIVE_URL: the tool's address (default below). The call is signed with CRM_LINK_SECRET (api/_lib/crm.js).
import { crmBearer, crmConfigured } from "./crm.js";

const liveUrl = () => (process.env.LIVE_URL || "https://proalgo-live.vercel.app").replace(/\/$/, "");

export const liveConfigured = () => crmConfigured();

// "https://proalgo-live.vercel.app/live/<id>" -> the id, only for a link on the tool's own address
export function liveSessionId(url) {
  try {
    const u = new URL(String(url));
    if (u.origin !== new URL(liveUrl()).origin) return null;
    return /^\/live\/([A-Za-z0-9_-]{6,40})\/?$/.exec(u.pathname)?.[1] || null;
  } catch {
    return null;
  }
}

// -> { clientName, plan, insights, transcript, notes } | null (not this tool's link, not configured, not reachable)
export async function liveBrief(url) {
  const id = liveSessionId(url);
  if (!id || !liveConfigured()) return null;
  try {
    const r = await fetch(`${liveUrl()}/api/sessions/${id}/brief`, { headers: crmBearer(), signal: AbortSignal.timeout(8000) });
    if (!r.ok) {
      console.warn(`[live] brief ${id}: HTTP ${r.status}`);
      return null;
    }
    const b = await r.json();
    return b && b.plan ? b : null;
  } catch (err) {
    console.warn(`[live] brief ${id}: ${err.message}`);
    return null;
  }
}
