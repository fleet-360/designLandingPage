// Across the whole system: the state of the business, one client's whole story, who did what, and the connections.
import { query } from "../../db.js";
import { callRoute } from "../internal.js";
import { ToolError } from "../errors.js";
import { israelDate } from "../../sales-calc.js";
import { chargesAllowed, readOnly } from "../config.js";
import { s } from "../schema.js";
import { il, matches, round } from "../shape.js";
import { dealRow, specRow } from "./sales.js";
import { totals } from "./collections.js";

const admin = (ctx) => ctx.grant.kind === "admin";
const inDays = (c) => `(${c} AT TIME ZONE 'Asia/Jerusalem')::date BETWEEN $1 AND $2`;
const first = (v) => v.rows[0];
const daysAgo = (n) => israelDate(new Date(Date.now() - n * 86400e3));

// every recorded act, in one shape. What a client or the system did has no name; it is named as such.
// $1 and $2: the first and last day
const ACTS_SALES = `
  SELECT e.at, 'sales' AS area, e.entity || '.' || e.type AS act,
         COALESCE(e.detail->>'by', CASE WHEN e.detail->>'ref' LIKE 'by %' THEN substr(e.detail->>'ref', 4)
                  WHEN e.type IN ('viewed','visit','approved','signed','booked','paid','card_page_opened','card_set') THEN 'the client'
                  WHEN e.type IN ('email_sent','sms_sent') THEN 'sent, by whom is not recorded' ELSE 'the system' END) AS who,
         COALESCE(NULLIF(d.client->>'companyName',''), d.client->>'signerName', NULLIF(x.company_name,''), x.client_name, sb.customer->>'company', sb.customer->>'name') AS client,
         CASE WHEN d.number IS NOT NULL THEN 'deal ' || d.number WHEN x.id IS NOT NULL THEN 'spec request' ELSE sb.description END AS subject
    FROM sales.events e
    LEFT JOIN sales.deals d ON e.entity = 'deal' AND d.id = e.entity_id
    LEFT JOIN sales.discovery x ON e.entity = 'discovery' AND x.id = e.entity_id
    LEFT JOIN billing.subscriptions sb ON e.entity = 'subscription' AND sb.id = e.entity_id
   WHERE ${inDays("e.at")} AND e.type <> 'crm_failed'`;
const ACTS_ADMIN = `
  UNION ALL SELECT created_at, 'collections', action || ' ' || entity, COALESCE(NULLIF(user_name,''), 'the system'), customer_name, title || COALESCE(' · ' || NULLIF(details,''), '')
    FROM collections.activity WHERE ${inDays("created_at")}
  UNION ALL SELECT created_at, 'payment links', 'link made', created_by, customer_name, description FROM pay.links WHERE ${inDays("created_at")}
  UNION ALL SELECT received_at, 'payment links', 'paid by card', 'the client', payer_name, description FROM pay.payments WHERE ${inDays("received_at")}
  UNION ALL SELECT created_date, 'contracts', CASE kind WHEN 'custom' THEN 'page made' ELSE 'form made' END, COALESCE(created_by, 'the system'), NULL, title FROM sign.forms WHERE ${inDays("created_date")}
  UNION ALL SELECT signed_at, 'contracts', 'signed', 'the client', signer_name, form_title FROM sign.submissions WHERE ${inDays("signed_at")}
  UNION ALL SELECT processed_at, 'standing orders', 'charge ' || c.status, 'the system', COALESCE(NULLIF(b.customer->>'company',''), b.customer->>'name'), b.description FROM billing.charges c JOIN billing.subscriptions b ON b.id = c.subscription_id
    WHERE processed_at IS NOT NULL AND ${inDays("processed_at")}`;
const acts = async (ctx, from, to) => (await query(`SELECT * FROM (${ACTS_SALES}${admin(ctx) ? ACTS_ADMIN : " AND e.entity <> 'subscription'"}) a ORDER BY at DESC LIMIT 5000`, [from, to])).rows;

const count = (rows, key) => {
  const n = {};
  for (const r of rows) n[key(r)] = (n[key(r)] || 0) + 1;
  return Object.fromEntries(Object.entries(n).sort((a, b) => b[1] - a[1]));
};

export const overviewTools = [
  {
    name: "whoami", title: "This connection", access: "read", who: "sales",
    description: "Who this connection works as, what it may do, and today's date.",
    input: {},
    run: async (ctx) => ({
      name: ctx.grant.user_name, role: admin(ctx) ? "admin: everything" : ctx.grant.manager ? "sales manager: spec requests and deals" : "sales: spec requests and deals",
      may_change_things: ctx.grant.can_write && !readOnly(), may_charge_cards: admin(ctx) && chargesAllowed(), today: israelDate(), connection_ends: ctx.grant.expires_at,
      changes_are_recorded_as: `${ctx.grant.user_name} (Claude)`,
    }),
  },
  {
    name: "business_overview", title: "How things stand", access: "read", who: "admin",
    description: "The whole picture for a period: spec requests, deals and their sums, money to collect, standing orders, signatures, and what waits for someone.",
    input: { from: s.date("From (30 days ago when left out)"), to: s.date("Until (today when left out)") },
    async run(ctx, a) {
      const p = [a.from || daysAgo(30), a.to || israelDate()];
      const [d, x, open, subs, sign, links, board] = await Promise.all([
        query(`SELECT count(*) FILTER (WHERE ${inDays("created_at")})::int AS made, COALESCE(sum((data->'price'->>'amount')::numeric) FILTER (WHERE ${inDays("created_at")}),0) AS made_sum,
                 count(*) FILTER (WHERE ${inDays("approved_at")})::int AS approved, count(*) FILTER (WHERE ${inDays("signed_at")})::int AS signed,
                 COALESCE(sum((data->'price'->>'amount')::numeric) FILTER (WHERE ${inDays("signed_at")}),0) AS signed_sum FROM sales.deals`, p),
        query(`SELECT count(*) FILTER (WHERE ${inDays("created_at")})::int AS made, count(*) FILTER (WHERE ${inDays("paid_at")})::int AS paid, count(*) FILTER (WHERE ${inDays("booked_at")} OR (booking_status = 'manual' AND ${inDays("meeting_start")}))::int AS meetings FROM sales.discovery`, p),
        query(`SELECT number, COALESCE(NULLIF(client->>'companyName',''), client->>'signerName') AS client, data->'project'->>'name' AS project, (data->'price'->>'amount')::numeric AS price, created_at, viewed_at, approved_at
                 FROM sales.deals WHERE signed_at IS NULL AND canceled_at IS NULL AND created_at > now() - interval '180 days' ORDER BY approved_at IS NULL, created_at DESC LIMIT 40`),
        callRoute(ctx, "GET", "billing/subscriptions"),
        query(`SELECT count(*) FILTER (WHERE ${inDays("signed_at")})::int AS signed, count(*) FILTER (WHERE countersign IS NOT NULL AND countersigned_at IS NULL)::int AS waiting FROM sign.submissions`, p),
        query(`SELECT count(*)::int AS n, COALESCE(sum(sum),0) AS total FROM pay.payments WHERE ${inDays("received_at")}`, p),
        callRoute(ctx, "GET", "collections/board"),
      ]);
      const pays = board.customers.flatMap((c) => c.payments);
      const paid = pays.filter((v) => v.status === "paid" && v.paid_date >= p[0] && v.paid_date <= p[1]);
      const active = subs.items.filter((i) => i.status === "active");
      return {
        period: { from: p[0], to: p[1] },
        deals: { made: first(d).made, sum_before_vat: Number(first(d).made_sum), approved: first(d).approved, signed: first(d).signed, signed_sum_before_vat: Number(first(d).signed_sum) },
        spec_requests: { made: first(x).made, paid: first(x).paid, meetings: first(x).meetings },
        collections_with_vat: { ...totals(pays), collected_in_period: round(paid.reduce((t, v) => t + (v.vat_included ? v.amount : v.amount * 1.18), 0)) },
        standing_orders: { active: active.length, monthly_with_vat: round(active.reduce((t, i) => t + Number(i.nextAmount || 0), 0)), waiting_for_card: subs.items.filter((i) => i.status === "pending_card").length, failed: subs.items.filter((i) => i.status === "failed").map((i) => i.customer?.company || i.customer?.name) },
        card_payments_by_link: { count: first(links).n, sum: Number(first(links).total) },
        signatures: { in_period: first(sign).signed, waiting_for_our_signature: first(sign).waiting },
        open_deals: open.rows.map((r) => ({ number: r.number, client: r.client, project: r.project, price_before_vat: Number(r.price), made: il(r.created_at), stage: r.approved_at ? "approved, not signed" : r.viewed_at ? "viewed" : "not opened yet" })),
      };
    },
  },
  {
    name: "find_client", title: "Find a client", access: "read", who: "sales",
    description: "Looks for a client everywhere in the system by name, company, email, phone or ח.פ. Then use get_client_story.",
    input: { search: s.text("What to look for") }, required: ["search"],
    async run(ctx, a) {
      const { deals, specs, rest } = await gather(ctx, a);
      return { deals: deals.slice(0, 20).map(dealRow), spec_requests: specs.slice(0, 20).map(specRow), ...brief(rest) };
    },
  },
  {
    name: "get_client_story", title: "A client's whole story", access: "read", who: "sales",
    description: "Everything we have on one client, with a timeline: spec requests, deals, payments, standing orders, links and signatures. Use the full company name, an email or ח.פ, so that clients with similar names do not mix.",
    input: { search: s.text("Company name, email, phone or ח.פ") }, required: ["search"],
    async run(ctx, a) {
      const { deals, specs, rest } = await gather(ctx, a);
      if (!deals.length && !specs.length && !Object.values(rest).some((v) => v?.length)) throw new ToolError("not_found", 404, `Nothing in the system matches "${a.search}".`);
      const ids = [...deals, ...specs, ...(rest.subscriptions || [])].slice(0, 30).map((r) => r.id);
      const ev = ids.length ? (await query("SELECT at, entity, type, detail->>'by' AS by FROM sales.events WHERE entity_id = ANY($1::uuid[]) AND type NOT IN ('visit','crm_failed') ORDER BY at DESC LIMIT 80", [ids])).rows : [];
      const names = new Set([...deals.map((r) => r.client?.companyName), ...specs.map((r) => r.companyName || r.clientName), ...(rest.customers || []).map((c) => c.name)].filter(Boolean));
      return {
        ...(names.size > 1 && { note: `More than one name matched: ${[...names].slice(0, 12).join(" | ")}. Make sure it is the same client.` }),
        deals: deals.map(dealRow), spec_requests: specs.map(specRow), ...brief(rest, true), timeline: ev.map((e) => ({ at: e.at, what: `${e.entity} ${e.type}`, by: e.by || undefined })),
      };
    },
  },
  {
    name: "who_did_what", title: "Who did what", access: "read", who: "sales",
    description: "Activity by person and period, with counts: proposals and spec requests made and sent, changes in collections, payment links, pages, and what clients did (opened, approved, signed, paid). Changes made through Claude carry '(Claude)' after the name.",
    input: { from: s.date("From (7 days ago when left out)"), to: s.date("Until (today when left out)"), person: s.text("Only this person"), area: s.oneOf(["sales", "collections", "payment links", "contracts", "standing orders"], "Only this area"), limit: s.int("How many lines (60 when left out)", 0, 300) },
    async run(ctx, a) {
      const from = a.from || daysAgo(7), to = a.to || israelDate();
      const rows = (await acts(ctx, from, to)).filter((r) => (!a.person || matches(a.person, r.who)) && (!a.area || r.area === a.area));
      const people = {};
      for (const r of rows) (people[r.who] ||= []).push(r);
      return {
        from, to, total: rows.length, ...(rows.length === 5000 && { note: "Only the newest 5000 were counted." }),
        by_person: Object.fromEntries(Object.entries(people).sort((x, y) => y[1].length - x[1].length).map(([k, v]) => [k, { total: v.length, ...count(v, (r) => `${r.area}: ${r.act}`) }])),
        lines: rows.slice(0, a.limit ?? 60).map((r) => ({ at: r.at, who: r.who, what: `${r.area}: ${r.act}`, client: r.client, subject: r.subject })),
      };
    },
  },
  {
    name: "claude_changes", title: "What Claude changed", access: "read", who: "admin",
    description: "Every change asked for through this connector, by anyone: when, who, which tool, with what, and whether it worked.",
    input: { from: s.date("From (30 days ago when left out)"), to: s.date("Until"), person: s.text("Only this person"), limit: s.int("How many (50 when left out)", 1, 200) },
    async run(_ctx, a) {
      const { rows } = await query(`SELECT * FROM mcp.calls WHERE ${inDays("at")} ORDER BY at DESC LIMIT 1000`, [a.from || daysAgo(30), a.to || israelDate()]);
      const found = rows.filter((r) => !a.person || matches(a.person, r.user_name));
      return { total: found.length, changes: found.slice(0, a.limit || 50).map((r) => ({ at: r.at, who: r.user_name, tool: r.tool, with: r.args, outcome: r.status === "started" ? "no answer was recorded; check the record" : r.status, error: r.error })) };
    },
  },
  {
    name: "list_connections", title: "Who is connected", access: "read", who: "admin",
    description: "The Claude connections to this system: who made each, what it may do, when it was last used and when it ends.",
    input: {},
    async run(ctx) {
      const { rows } = await query("SELECT * FROM mcp.grants WHERE revoked_at IS NULL AND expires_at > now() ORDER BY last_used_at DESC NULLS LAST LIMIT 100");
      return { connections: rows.map((g) => ({ id: g.id, person: g.user_name, signed_in_as: g.kind === "admin" ? "admin" : `CRM user ${g.username}`, app: g.client_name, may_change_things: g.can_write, made: g.created_at, last_used: g.last_used_at, ends: g.expires_at, ...(g.id === ctx.grant.id && { this_one: true }) })) };
    },
  },
  {
    name: "disconnect", title: "End a connection", access: "confirm", who: "admin",
    description: "Ends one Claude connection to this system at once.",
    input: { id: s.id("Its id, from list_connections") }, required: ["id"],
    async preview(ctx, a) {
      const g = first(await query("SELECT * FROM mcp.grants WHERE id = $1 AND revoked_at IS NULL", [a.id]));
      if (!g) throw new ToolError("not_found");
      return { will: "end this connection", person: g.user_name, app: g.client_name, ...(g.id === ctx.grant.id && { note: "This is the connection you are using now." }) };
    },
    async run(ctx, a) { await query("UPDATE mcp.grants SET revoked_at = now(), revoked_by = $2 WHERE id = $1 AND revoked_at IS NULL", [a.id, ctx.grant.user_name]); return { ended: true }; },
  },
];

// every record that matches the words; the admin also gets money and contracts
async function gather(ctx, { search }) {
  const hit = (...f) => matches(search, ...f);
  const [deals, specs] = await Promise.all([callRoute(ctx, "GET", "sales/deals"), callRoute(ctx, "GET", "sales/discovery")]);
  const out = {
    deals: deals.items.filter((r) => hit(r.client?.companyName, r.client?.signerName, r.client?.email, r.client?.phone, r.client?.taxId, r.data?.project?.name)),
    specs: specs.items.filter((r) => hit(r.clientName, r.companyName, r.email, r.phone, r.taxId)), rest: {},
  };
  if (!admin(ctx)) return out;
  const [board, subs, links, forms, signed] = await Promise.all([
    callRoute(ctx, "GET", "collections/board"), callRoute(ctx, "GET", "billing/subscriptions"), callRoute(ctx, "GET", "pay/links"), callRoute(ctx, "GET", "contracts/forms"),
    query("SELECT id, form_title, signer_name, signer_email, signed_at FROM sign.submissions ORDER BY signed_at DESC LIMIT 2000"),
  ]);
  out.rest = {
    customers: board.customers.filter((c) => hit(c.name, c.tax_id, c.contact_person, c.phone, c.email)),
    subscriptions: subs.items.filter((i) => hit(i.customer?.company, i.customer?.name, i.customer?.email, i.customer?.phone, i.customer?.taxId)),
    links: links.links.filter((l) => hit(l.customerName, l.customerEmail, l.customerPhone, l.customerTaxId, l.description)),
    pages: forms.items.filter((f) => hit(f.title, f.slug)),
    signatures: signed.rows.filter((r) => hit(r.signer_name, r.signer_email, r.form_title)),
  };
  return out;
}

function brief(rest, full = false) {
  if (!rest.customers) return {};
  return {
    collections: rest.customers.slice(0, 20).map((c) => ({ customer_id: c.id, name: c.name, ...totals(c.payments), ...(full && { payments: c.payments.map((p) => ({ id: p.id, description: p.description, amount: p.amount, vat_included: p.vat_included, due_date: p.due_date, status: p.status, doc_number: p.doc_number })) }) })),
    standing_orders: rest.subscriptions.slice(0, 20).map((i) => ({ id: i.id, description: i.description, status: i.status, next_charge_date: i.nextChargeDate, next_amount_with_vat: i.nextAmount })),
    payment_links: rest.links.slice(0, 20).map((l) => ({ id: l.id, description: l.description, amount: l.amount, paid_times: l.paidCount, created: l.createdAt })),
    pages_and_forms: rest.pages.slice(0, 20).map((f) => ({ id: f.id, title: f.title, published: f.is_published })),
    signatures: rest.signatures.slice(0, 20).map((r) => ({ id: r.id, title: r.form_title, signer: r.signer_name, signed: r.signed_at })),
  };
}
