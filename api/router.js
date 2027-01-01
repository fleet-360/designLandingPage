// The whole /api in one Vercel function (the Hobby plan allows 12 functions per deployment; one
// function also stays warm for every endpoint). vercel.json rewrites /api/<route> here with
// ?__route=<route>. Each endpoint is a module under api/_routes/, listed in ROUTES with a literal
// import so Vercel's bundler includes it: /api/pay/links -> api/_routes/pay/links.js.
// tools/check-api-routes.mjs fails the build when a file in api/_routes is missing here.
import { json } from "./_lib/http.js";

export const ROUTES = {
  "auth/login": () => import("./_routes/auth/login.js"),
  "auth/logout": () => import("./_routes/auth/logout.js"),
  "auth/session": () => import("./_routes/auth/session.js"),

  "billing/card": () => import("./_routes/billing/card.js"),
  "billing/card-link": () => import("./_routes/billing/card-link.js"),
  "billing/card-request": () => import("./_routes/billing/card-request.js"),
  "billing/due": () => import("./_routes/billing/due.js"),
  "billing/invoice": () => import("./_routes/billing/invoice.js"),
  "billing/result": () => import("./_routes/billing/result.js"),
  "billing/subscriptions": () => import("./_routes/billing/subscriptions.js"),

  "collections/activity": () => import("./_routes/collections/activity.js"),
  "collections/board": () => import("./_routes/collections/board.js"),
  "collections/customers": () => import("./_routes/collections/customers.js"),
  "collections/import": () => import("./_routes/collections/import.js"),
  "collections/invoice": () => import("./_routes/collections/invoice.js"),
  "collections/kaspit-cron": () => import("./_routes/collections/kaspit-cron.js"),
  "collections/kaspit-docs": () => import("./_routes/collections/kaspit-docs.js"),
  "collections/kaspit-sync": () => import("./_routes/collections/kaspit-sync.js"),
  "collections/payments": () => import("./_routes/collections/payments.js"),
  "collections/pickups": () => import("./_routes/collections/pickups.js"),

  "conferences/intake": () => import("./_routes/conferences/intake.js"),

  "contact": () => import("./_routes/contact.js"),

  "contracts/countersign": () => import("./_routes/contracts/countersign.js"),
  "contracts/files": () => import("./_routes/contracts/files.js"),
  "contracts/forms": () => import("./_routes/contracts/forms.js"),
  "contracts/general": () => import("./_routes/contracts/general.js"),
  "contracts/notice": () => import("./_routes/contracts/notice.js"),
  "contracts/pack": () => import("./_routes/contracts/pack.js"),
  "contracts/page": () => import("./_routes/contracts/page.js"),
  "contracts/pdf": () => import("./_routes/contracts/pdf.js"),
  "contracts/signature-urls": () => import("./_routes/contracts/signature-urls.js"),
  "contracts/submissions": () => import("./_routes/contracts/submissions.js"),
  "contracts/submit": () => import("./_routes/contracts/submit.js"),

  "crm/docs": () => import("./_routes/crm/docs.js"),
  "crm/missed-calls": () => import("./_routes/crm/missed-calls.js"),

  "mcp": () => import("./_routes/mcp.js"),
  "mcp/authorize": () => import("./_routes/mcp/authorize.js"),
  "mcp/metadata": () => import("./_routes/mcp/metadata.js"),
  "mcp/register": () => import("./_routes/mcp/register.js"),
  "mcp/revoke": () => import("./_routes/mcp/revoke.js"),
  "mcp/token": () => import("./_routes/mcp/token.js"),

  "outbox/item": () => import("./_routes/outbox/item.js"),
  "outbox/result": () => import("./_routes/outbox/result.js"),

  "pay/links": () => import("./_routes/pay/links.js"),
  "pay/login": () => import("./_routes/pay/login.js"),
  "pay/logout": () => import("./_routes/pay/logout.js"),
  "pay/paid": () => import("./_routes/pay/paid.js"),
  "pay/session": () => import("./_routes/pay/session.js"),

  "sales/agreement": () => import("./_routes/sales/agreement.js"),
  "sales/booking": () => import("./_routes/sales/booking.js"),
  "sales/booking-result": () => import("./_routes/sales/booking-result.js"),
  "sales/deal-file": () => import("./_routes/sales/deal-file.js"),
  "sales/deal-film": () => import("./_routes/sales/deal-film.js"),
  "sales/deal-public": () => import("./_routes/sales/deal-public.js"),
  "sales/deals": () => import("./_routes/sales/deals.js"),
  "sales/discovery": () => import("./_routes/sales/discovery.js"),
  "sales/discovery-public": () => import("./_routes/sales/discovery-public.js"),
  "sales/known": () => import("./_routes/sales/known.js"),
  "sales/pitch": () => import("./_routes/sales/pitch.js"),
  "sales/settings": () => import("./_routes/sales/settings.js"),
  "sales/spec-pages": () => import("./_routes/sales/spec-pages.js"),
  "sales/upload": () => import("./_routes/sales/upload.js"),
};

export default async function handler(req, res) {
  const url = new URL(req.url, "http://x");
  const path = (url.searchParams.get("__route") || url.pathname.replace(/^\/api\//, "")).replace(/^\/+|\/+$/g, "");
  const load = Object.hasOwn(ROUTES, path) ? ROUTES[path] : null;
  if (!load) return json(res, 404, { error: "not_found" });
  const mod = await load();
  return mod.default(req, res);
}
