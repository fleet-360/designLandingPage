// POST /api/mcp/register   Claude introduces itself (RFC 7591) -> its client_id. Nothing is stored, and it gives no
// access: that takes a person's sign-in at /api/mcp/authorize.
import { HttpError, json, readJson, route } from "../../_lib/http.js";
import { requireEnabled } from "../../_lib/mcp/config.js";
import { registerClient } from "../../_lib/mcp/oauth.js";

export default route(["POST"], async (req, res) => {
  requireEnabled();
  try {
    json(res, 201, registerClient(await readJson(req)));
  } catch (err) {
    if (!(err instanceof HttpError) || err.status !== 400) throw err;
    json(res, 400, { error: err.code === "invalid_redirect_uri" ? err.code : "invalid_client_metadata" });
  }
});
