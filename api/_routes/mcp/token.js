// POST /api/mcp/token   a code or a refresh token -> an access token for an hour and the next refresh token
import { HttpError, json, route } from "../../_lib/http.js";
import { readForm } from "../../_lib/mcp/body.js";
import { requireEnabled } from "../../_lib/mcp/config.js";
import { exchange } from "../../_lib/mcp/oauth.js";

export default route(["POST"], async (req, res) => {
  requireEnabled();
  json(res, 200, await exchange(await readForm(req).catch(() => { throw new HttpError(400, "invalid_request"); })), { Pragma: "no-cache" });
});
