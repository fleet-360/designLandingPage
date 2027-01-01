// GET /.well-known/oauth-protected-resource[/api/mcp] and /.well-known/oauth-authorization-server (vercel.json
// and tools/dev.mjs send them here with ?doc=): where Claude learns how to sign in to /api/mcp.
import { HttpError, json, route } from "../../_lib/http.js";
import { baseUrl, requireEnabled, resourceUrl } from "../../_lib/mcp/config.js";

export default route(["GET"], async (req, res) => {
  requireEnabled();
  const base = baseUrl(req);
  const doc = new URL(req.url, "http://x").searchParams.get("doc");
  const docs = {
    resource: { resource: resourceUrl(req), authorization_servers: [base], scopes_supported: ["read", "write"], bearer_methods_supported: ["header"], resource_name: "Pro Algorithm" },
    server: {
      issuer: base, authorization_endpoint: `${base}/api/mcp/authorize`, token_endpoint: `${base}/api/mcp/token`, registration_endpoint: `${base}/api/mcp/register`, revocation_endpoint: `${base}/api/mcp/revoke`,
      response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"], scopes_supported: ["read", "write"], authorization_response_iss_parameter_supported: true,
    },
  };
  if (!Object.hasOwn(docs, doc || "")) throw new HttpError(404, "not_found");
  json(res, 200, docs[doc], { "Access-Control-Allow-Origin": "*" });
});
