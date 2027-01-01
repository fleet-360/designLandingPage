// POST /api/mcp/revoke   the app gives up its token (RFC 7009): the connection ends
import { json, route } from "../../_lib/http.js";
import { readForm } from "../../_lib/mcp/body.js";
import { requireEnabled } from "../../_lib/mcp/config.js";
import { revokeToken } from "../../_lib/mcp/oauth.js";

export default route(["POST"], async (req, res) => {
  requireEnabled();
  await revokeToken((await readForm(req)).token);
  json(res, 200, {});
});
