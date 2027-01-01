// POST /api/mcp   the MCP server Claude connects to (api/_lib/mcp/, docs/mcp.md). Off unless MCP_ENABLED=1.
import { HttpError, json, route } from "../_lib/http.js";
import { requireAdminConfigured } from "../_lib/auth.js";
import { readAnyJson } from "../_lib/mcp/body.js";
import { baseUrl, metadataUrl, requireEnabled, resourceUrl } from "../_lib/mcp/config.js";
import { grantOf } from "../_lib/mcp/oauth.js";
import { checkOrigin, handleMessage } from "../_lib/mcp/server.js";

export default route(["POST"], async (req, res) => {
  requireEnabled();
  requireAdminConfigured();
  checkOrigin(req, baseUrl(req));
  const grant = await grantOf(req, resourceUrl(req));
  if (!grant) {
    const sent = Boolean(req.headers.authorization);
    return json(res, 401, { error: sent ? "invalid_token" : "sign_in_needed" },
      { "WWW-Authenticate": `Bearer resource_metadata="${metadataUrl(req)}"${sent ? ', error="invalid_token"' : ""}` });
  }
  let message;
  try { message = await readAnyJson(req); } catch (err) {
    if (!(err instanceof HttpError) || err.status === 413) throw err;
    return json(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
  }
  const { status, body } = await handleMessage(req, grant, message);
  if (body === null) { res.statusCode = status; return res.end(); }
  json(res, status, body);
});
