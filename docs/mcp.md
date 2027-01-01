# The MCP server: working in this system from Claude

`/api/mcp` lets Claude read and change what is in this system for a person who connected it: spec requests, deals,
collections, standing orders, payment links, contracts and proposal pages. It is part of the site's own API (one more
route), so there is no other server to run. The CRM, ProQuote, has its own connector.

**It is off until `MCP_ENABLED=1` is set**, and it never answers on a preview deployment, because previews share the live database.

## What it can do

| | Read | Change | Only after a yes to a preview |
| --- | --- | --- | --- |
| Everything | `business_overview`, `find_client`, `get_client_story`, `who_did_what`, `claude_changes`, `list_connections`, `whoami` | | `disconnect` |
| Spec requests | list, one | create, update, record a meeting | send, mark paid, cancel |
| Deals | list, one, `preview_deal`, known details, settings | create, update, deposit received, delivered, payment note | send, order confirmation, reopen an approved one, close one signed elsewhere, start the project, cancel |
| Collections | summary, payments, one customer, pickups, history, Kaspit documents | customer, payment, status, pickup, sync with Kaspit | undo, delete |
| Standing orders | list, one | create, details, pause | change amounts or dates, resume, send the card link, settle a stuck charge, cancel, charge now (off by default) |
| Links, contracts | list, one, signatures | payment link, draft page | publish or hide a page, change a live one |

Left out on purpose: signing for the company, deleting signed documents, the agreement's text and the system's settings. Our bank account is never in an answer.

## Who may do what, and the record

- A person connects with the admin's sign-in and types their name. The admin is one shared account, so the name is what they
  typed, not something the system checked. With `MCP_CRM_LOGIN=1` a sales person may connect with their CRM user, and gets
  the sales tools only, as in the CRM.
- At the approval they choose: see and change, or see only.
- The tools call the same routes as the screens (`api/_lib/mcp/internal.js`), so checks, roles and history are the same.
  Every change is in the usual history under "<name> (Claude)", and in `mcp.calls`, which is written before the change runs.
- A tool that mails, charges, cancels, publishes or deletes first returns a preview and a token. It runs only with that token,
  once, within 10 minutes, with the same arguments, and only while the preview is still true.
- A connection lasts 90 days (30 for a CRM user). Changing the admin's password ends all of them; `list_connections` and
  `disconnect` end one.

## Going live

1. Merge the branch. The deployment's build applies `db/migrations/021_mcp.sql`, which only adds the schema `mcp`.
2. In Vercel, in the project that serves www.pro-algo.com, for Production only, set `MCP_ENABLED` to `1` (and, to start
   carefully, `MCP_READ_ONLY` to `1`). Redeploy.
3. In Claude: Settings → Connectors → Add custom connector, with the address `https://www.pro-algo.com/api/mcp` exactly.
   Press Connect, sign in, and approve.
4. Ask Claude "who am I in the Pro Algorithm system?", then something to read, and only then a change.

To stop it: remove `MCP_ENABLED` and redeploy, or change the admin's password.

| Variable | |
| --- | --- |
| `MCP_ENABLED` | `1` turns it on |
| `MCP_READ_ONLY` | `1`: nobody can change anything |
| `MCP_ALLOW_CHARGES` | `1` adds the tool that charges a client's saved card |
| `MCP_CRM_LOGIN` | `1` lets sales people connect with their CRM user. Also needs `CRM_LINK_SECRET` and `CRM_EVENTS_URL` |
| `MCP_PUBLIC_URL` | only when the address people use is not the request's host |

It also uses `DATABASE_URL`, `PAY_ADMIN_USER`, `PAY_ADMIN_PASSWORD` and `PAY_LINK_SECRET`, which are already set.

## Working on it

- `api/_lib/mcp/tools/*.js`: the tools. `access` is `read`, `write` or `confirm`; `who` is `admin` or `sales`. A `confirm` tool has a `preview`.
- `api/_lib/mcp/oauth.js`, `identity.js`, `api/_routes/mcp/*`: connecting. `server.js`: the protocol, the confirmations and the record.
- Tests: `tests/mcp.test.mjs` (`npm test`), and `tests/e2e-mcp.mjs`, which connects as Claude does and uses the tools on a local database.
- The branch `mcp-server` is kept from deploying in `vercel.json` (`git.deploymentEnabled`), since a preview would run its migration on the live database.
