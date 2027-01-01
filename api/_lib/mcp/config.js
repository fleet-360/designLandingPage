// The MCP server's switches. All of them are environment variables of the one Vercel project that serves it.
//   MCP_ENABLED=1         the server answers at all (without it every address of it is 404)
//   MCP_READ_ONLY=1       nobody can change anything through it, whatever they approved
//   MCP_ALLOW_CHARGES=1   the tool that charges a client's card now is offered (off: it does not exist)
//   MCP_CRM_LOGIN=1       sales people may connect with their CRM sign-in (off: the admin only)
//   MCP_PUBLIC_URL        the server's origin when it is not the host of the request, e.g. https://www.pro-algo.com
// A preview deployment shares the live database, so it never answers.
import { crmConfigured } from "../crm.js";
import { HttpError, origin } from "../http.js";

const on = (name) => process.env[name] === "1";

export const enabled = () => on("MCP_ENABLED") && process.env.VERCEL_ENV !== "preview";
export const readOnly = () => on("MCP_READ_ONLY");
export const chargesAllowed = () => on("MCP_ALLOW_CHARGES");
export const crmLoginAllowed = () => on("MCP_CRM_LOGIN") && crmConfigured() && Boolean(process.env.CRM_EVENTS_URL);

export function requireEnabled() {
  if (!enabled()) throw new HttpError(404, "not_found");
}

export const baseUrl = (req) => (process.env.MCP_PUBLIC_URL || origin(req)).replace(/\/+$/, "");
export const resourceUrl = (req) => `${baseUrl(req)}/api/mcp`;
export const metadataUrl = (req) => `${baseUrl(req)}/.well-known/oauth-protected-resource/api/mcp`;
