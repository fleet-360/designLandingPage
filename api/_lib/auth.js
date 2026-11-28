// The site admin: one user for every module (PAY_ADMIN_USER / PAY_ADMIN_PASSWORD, the names
// the payment links started with). See api/auth/*.js and api/_lib/session.js.
import { connectionString } from "./db.js";
import { HttpError } from "./http.js";
import { requireUser, salesIdentity } from "./session.js";

export function requireAdminConfigured() {
  if (!process.env.PAY_ADMIN_USER || !process.env.PAY_ADMIN_PASSWORD || !connectionString()) {
    throw new HttpError(503, "not_configured");
  }
}

// The signed-in admin, or 401 / 503
export function requireAdmin(req) {
  requireAdminConfigured();
  return requireUser(req);
}

// The sales screens (spec requests, deals) also open from the CRM, for a sales person holding a ticket
// the CRM signed. The other modules (payment links, collections, forms) stay with the admin sign-in.
// -> { user, username, email, manager, crm }
export function requireSales(req) {
  requireAdminConfigured();
  const who = salesIdentity(req);
  if (!who) throw new HttpError(401, "signed_out");
  return who;
}

// Things only a manager changes (the agreement's text, the settings): the admin, or a manager's ticket
export function requireManager(req) {
  const who = requireSales(req);
  if (!who.manager) throw new HttpError(403, "managers_only");
  return who;
}
