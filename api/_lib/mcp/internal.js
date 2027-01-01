// Calls one of our own API routes in this process, as the person who connected. The tools go through the
// routes, so the checks, the roles and the history are the ones the screens have, and not a second copy.
import { baseUrl } from "./config.js";
import { headersFor } from "./identity.js";
import { ToolError } from "./errors.js";

/** -> the route's JSON answer. Throws ToolError with the route's own error code. */
export async function callRoute(ctx, method, path, { query: q = {}, body } = {}) {
  const { ROUTES } = await import("../../router.js");
  if (!Object.hasOwn(ROUTES, path)) throw new Error(`no such route: ${path}`);
  const url = new URL(`/api/${path}`, baseUrl(ctx.req));
  for (const [k, v] of Object.entries(q)) for (const x of [].concat(v ?? [])) url.searchParams.append(k, String(x));
  const req = {
    method, url: url.pathname + url.search, body: body === undefined ? undefined : body, socket: {},
    headers: { ...headersFor(ctx.grant), host: url.host, "x-forwarded-host": url.host, "x-forwarded-proto": url.protocol.slice(0, -1), "content-type": "application/json", accept: "application/json" },
  };
  const res = {
    statusCode: 200, headers: {}, body: "",
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, getHeader(k) { return this.headers[k.toLowerCase()]; },
    end(data) { this.body = data ?? ""; },
  };
  await (await ROUTES[path]()).default(req, res);
  let answer = null;
  try { answer = JSON.parse(String(res.body)); } catch { /* not JSON */ }
  if (res.statusCode >= 400 || !answer) throw new ToolError(answer?.error || "server_error", res.statusCode);
  return answer;
}
