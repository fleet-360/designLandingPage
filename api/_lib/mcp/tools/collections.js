// גבייה: customers, what they owe and when, check pickups and the change log (/contracts/collections).
import { israelDate } from "../../sales-calc.js";
import { withVat } from "../../collections.js";
import { callRoute } from "../internal.js";
import { ToolError } from "../errors.js";
import { s } from "../schema.js";
import { matches, page, round } from "../shape.js";

const METHOD = ["check", "transfer", "cash", "credit", "other"];
const STATUS = ["pending", "paid", "blocked", "cancelled"];
const DOC = ["tax_invoice", "deal_invoice", "invoice_receipt", "receipt", "other"];

const board = (ctx) => callRoute(ctx, "GET", "collections/board");
const late = (p, today = israelDate()) => p.status === "pending" && Boolean(p.due_date) && p.due_date < today;

const payRow = (p, customer) => ({
  id: p.id, customer: customer?.name, customer_id: p.customer_id, description: p.description, milestone: p.milestone, amount_with_vat: withVat(p), amount_entered: p.amount, vat_included: p.vat_included,
  due_date: p.due_date, status: p.status, ...(late(p) && { overdue: true }), method: p.method, paid_date: p.paid_date, doc_type: p.doc_type, doc_number: p.doc_number, doc_date: p.doc_date,
  receipt_number: p.receipt_number, check_number: p.check_number, pickup_date: p.collection_date, check_received: p.method === "check" ? p.check_received : undefined,
  notes: p.notes, source: p.source, deal_id: p.deal_id, ...(p.needs_receipt && { receipt_missing_in_kaspit: true }), kaspit_document_id: p.kaspit_document_id,
});
const sum = (list) => round(list.reduce((t, p) => t + withVat(p), 0));

export function totals(payments, today = israelDate()) {
  const open = payments.filter((p) => p.status === "pending");
  const overdue = open.filter((p) => late(p, today));
  return { open: sum(open), open_payments: open.length, overdue: sum(overdue), overdue_payments: overdue.length };
}

async function customerOf(ctx, a) {
  const { customers, collections } = await board(ctx);
  if (a.customer_id) {
    const c = customers.find((x) => x.id === a.customer_id.toLowerCase());
    if (!c) throw new ToolError("not_found");
    return { customer: c, pickups: collections.filter((k) => k.customer_id === c.id) };
  }
  const hits = customers.filter((c) => matches(a.customer || "", c.name, c.tax_id, c.contact_person, c.phone, c.email));
  const exact = hits.filter((c) => c.name.trim() === String(a.customer || "").trim());
  const pick = exact.length === 1 ? exact : hits;
  if (!pick.length) throw new ToolError("not_found", 404, `No collections customer matches "${a.customer || ""}".`);
  if (pick.length > 1) throw new ToolError("several_match", 400, `Several customers match, so give customer_id: ${pick.slice(0, 15).map((c) => `${c.name} = ${c.id}`).join("; ")}`);
  return { customer: pick[0], pickups: collections.filter((k) => k.customer_id === pick[0].id) };
}
const who = { customer: s.text("The customer's name, or part of it", 120), customer_id: s.id("Or the customer's id") };

async function paymentOf(ctx, id) {
  for (const c of (await board(ctx)).customers) {
    const p = c.payments.find((x) => x.id === id.toLowerCase());
    if (p) return { payment: p, customer: c };
  }
  throw new ToolError("not_found");
}
async function pickupOf(ctx, id) {
  const p = (await board(ctx)).collections.find((x) => x.id === id.toLowerCase());
  if (!p) throw new ToolError("not_found");
  return p;
}

const payFields = {
  description: s.text("What it is for", 200), milestone: s.text("The milestone it depends on", 200), amount: s.number("The amount", 0, 100_000_000), vat_included: s.bool("Does the amount include VAT"),
  due_date: s.date("When it is due"), method: s.oneOf(METHOD, "How it is paid"), doc_type: s.oneOf(DOC, "The document's type"), doc_number: s.text("The invoice number", 40), doc_date: s.date("The invoice's date"),
  billing_name: s.text("The name on the invoice", 120), receipt_number: s.text("The receipt's number", 40), receipt_date: s.date("The receipt's date"), check_number: s.text("The check's number", 40),
  pickup_date: s.date("When the check is picked up"), check_received: s.bool("The check is with us"), needs_review: s.bool("Someone should look at it"), notes: s.text("Notes", 1000),
  kaspit_document_id: s.text("A Kaspit document to tie it to, from list_kaspit_documents; empty text removes the tie", 80),
};
const payBody = ({ pickup_date: pickup, ...a }) => ({ ...a, ...(pickup !== undefined && { collection_date: pickup }) });
const custFields = {
  tax_id: s.text("ח.פ / ע.מ", 20), contact_person: s.text("Contact", 120), phone: s.text("Phone", 40), email: s.text("Email", 160), internal_owner: s.text("Who handles them with us", 80),
  project_stages: s.text("The project's stages", 2000), notes: s.text("Notes", 1000),
};
const idOnly = (what) => ({ id: s.id(`The ${what}'s id`) });

export const collectionsTools = [
  {
    name: "collections_summary", title: "Collections summary", access: "read", who: "admin",
    description: "Money to collect: open and overdue in total, what is due soon, what came in, by customer. All amounts include VAT.",
    input: { days_ahead: s.int("How far 'due soon' looks (30 when left out)", 1, 365), paid_from: s.date("Count what was paid from this day (the month's first when left out)"), paid_to: s.date("To this day") },
    async run(ctx, a) {
      const b = await board(ctx);
      const today = israelDate();
      const until = israelDate(new Date(Date.now() + (a.days_ahead || 30) * 86400e3));
      const from = a.paid_from || `${today.slice(0, 8)}01`;
      const all = b.customers.flatMap((c) => c.payments);
      const soon = all.filter((p) => p.status === "pending" && p.due_date >= today && p.due_date <= until);
      const paid = all.filter((p) => p.status === "paid" && p.paid_date >= from && (!a.paid_to || p.paid_date <= a.paid_to));
      return {
        today, ...totals(all), due_soon: { until, amount: sum(soon), payments: soon.length }, paid: { from, to: a.paid_to || today, amount: sum(paid), payments: paid.length },
        open_without_due_date: sum(all.filter((p) => p.status === "pending" && !p.due_date)), not_to_collect: sum(all.filter((p) => p.status === "blocked")),
        receipts_missing_in_kaspit: all.filter((p) => p.needs_receipt).length,
        by_customer: b.customers.map((c) => ({ customer: c.name, customer_id: c.id, ...totals(c.payments) })).filter((c) => c.open_payments).sort((x, y) => y.overdue - x.overdue || y.open - x.open).slice(0, 60),
        kaspit_last_sync: b.lastSync && { at: b.lastSync.started_at, ok: b.lastSync.ok, error: b.lastSync.error },
      };
    },
  },
  {
    name: "list_payments", title: "Payments to collect", access: "read", who: "admin",
    description: "Payments in collections, by customer, status, method and due or paid date. Amounts include VAT. Ordered by due date.",
    input: {
      search: s.text("Customer, description, document or check number"), status: s.oneOf([...STATUS, "overdue"], "Only this status"), method: s.oneOf(METHOD, "Only this method"),
      due_from: s.date("Due from"), due_to: s.date("Due until"), paid_from: s.date("Paid from"), paid_to: s.date("Paid until"), limit: s.int("How many (50 when left out)", 1, 200), offset: s.int("Skip this many", 0),
    },
    async run(ctx, a) {
      const rows = (await board(ctx)).customers.flatMap((c) => c.payments.map((p) => ({ p, c })))
        .filter(({ p, c }) => (!a.status || (a.status === "overdue" ? late(p) : p.status === a.status)) && (!a.method || p.method === a.method)
          && (!a.search || matches(a.search, c.name, p.description, p.doc_number, p.check_number, p.billing_name, c.tax_id))
          && (!a.paid_from || p.paid_date >= a.paid_from) && (!a.paid_to || (p.paid_date && p.paid_date <= a.paid_to)))
        .sort((x, y) => (x.p.due_date || "9").localeCompare(y.p.due_date || "9"));
      const args = { from: a.due_from, to: a.due_to };
      const all = page(rows, { ...args, limit: 1e6 }, ({ p }) => p.due_date).rows;
      const { rows: shown, ...rest } = page(rows, { ...args, limit: a.limit, offset: a.offset }, ({ p }) => p.due_date);
      return { ...rest, sum_with_vat: sum(all.map(({ p }) => p)), payments: shown.map(({ p, c }) => payRow(p, c)) };
    },
  },
  {
    name: "get_collections_customer", title: "One customer's collections", access: "read", who: "admin",
    description: "One customer in collections: details, every payment, check pickups and totals.",
    input: who,
    async run(ctx, a) {
      const { customer: { payments, ...c }, pickups } = await customerOf(ctx, a);
      return { customer: c, ...totals(payments), paid_so_far: sum(payments.filter((p) => p.status === "paid")), payments: payments.map((p) => payRow(p)), check_pickups: pickups };
    },
  },
  {
    name: "list_check_pickups", title: "Check pickups", access: "read", who: "admin",
    description: "Courier pickups of checks: when, where, how many checks and their sum.",
    input: { status: s.oneOf(["scheduled", "collected", "cancelled"], "Only this status"), from: s.date("From"), to: s.date("Until") },
    run: async (ctx, a) => ({ check_pickups: page((await board(ctx)).collections.filter((k) => !a.status || k.status === a.status), { ...a, limit: 200 }, (k) => k.collection_date).rows }),
  },
  {
    name: "collections_history", title: "Collections history", access: "read", who: "admin",
    description: "The last changes in collections: who changed what and when. Takes the id that undo_collections_change needs.",
    input: { search: s.text("Customer, what changed, or the person"), from: s.date("From"), to: s.date("Until"), limit: s.int("How many (50 when left out)", 1, 200) },
    async run(ctx, a) {
      const rows = (await callRoute(ctx, "GET", "collections/activity")).activity.filter((r) => !a.search || matches(a.search, r.customer_name, r.title, r.details, r.user_name));
      const { rows: shown, ...rest } = page(rows, a, (r) => r.created_at);
      return { ...rest, note: "Covers the last 300 changes.", changes: shown.map((r) => ({ id: r.id, at: r.created_at, by: r.user_name, what: `${r.action} ${r.entity}`, customer: r.customer_name, title: r.title, details: r.details, can_undo: r.restorable })) };
    },
  },
  {
    name: "list_kaspit_documents", title: "Kaspit documents", access: "read", who: "admin",
    description: "Invoices in Kaspit, open ones first, and the payment each is tied to. Read only: no document is issued from here.",
    input: { search: s.text("Customer or number"), only_open: s.bool("Only unpaid ones"), limit: s.int("How many (50 when left out)", 1, 200) },
    async run(ctx, a) {
      const docs = (await callRoute(ctx, "GET", "collections/kaspit-docs")).docs.filter((d) => (!a.only_open || d.open) && (!a.search || matches(a.search, ...Object.values(d).filter((v) => typeof v === "string"))));
      return { total: docs.length, documents: docs.slice(0, a.limit || 50) };
    },
  },

  {
    name: "save_collections_customer", title: "Add or change a customer", access: "write", who: "admin", creates: (a) => !a.customer_id,
    description: "Adds a customer to collections, or changes one when customer_id is given (only the fields given change). Search first, so that nobody is added twice.",
    input: { customer_id: s.id("The customer to change; left out adds a new one"), name: s.text("The customer's name", 120), ...custFields },
    async run(ctx, { customer_id: id, ...a }) {
      if (!id && !a.name) throw new ToolError("bad_input", 400, "A new customer needs a name.");
      const now = id ? (await customerOf(ctx, { customer_id: id })).customer : {};
      const body = Object.fromEntries(["id", "name", ...Object.keys(custFields)].map((k) => [k, a[k] ?? now[k]]));
      return { saved: (await callRoute(ctx, "POST", "collections/customers", { body })).customer };
    },
  },
  {
    name: "add_payment", title: "Add a payment to collect", access: "write", who: "admin", creates: true,
    description: "Adds one payment to a customer in collections. It issues no invoice and charges nobody. Several payments are several calls.",
    input: { ...who, ...payFields, status: s.oneOf(STATUS, "pending when left out") }, required: ["amount", "vat_included"],
    async run(ctx, { customer, customer_id: cid, ...a }) {
      const c = (await customerOf(ctx, { customer, customer_id: cid })).customer;
      return { added: payRow((await callRoute(ctx, "POST", "collections/payments", { body: { method: "transfer", status: "pending", ...payBody(a), customer_id: c.id } })).payment, c) };
    },
  },
  {
    name: "update_payment", title: "Change a payment", access: "write", who: "admin",
    description: "Changes a payment in collections. Only the fields given change. Can be undone with undo_collections_change.",
    input: { ...idOnly("payment"), ...payFields, due_date: { type: "string", pattern: "^(\\d{4}-\\d{2}-\\d{2})?$", description: "When it is due (YYYY-MM-DD); empty text for none" } }, required: ["id"],
    async run(ctx, { id, ...a }) {
      const { payment, customer } = await paymentOf(ctx, id);
      return { updated: payRow((await callRoute(ctx, "POST", "collections/payments", { body: { ...payment, ...payBody(a) } })).payment, customer) };
    },
  },
  {
    name: "set_payment_status", title: "Set a payment's status", access: "write", who: "admin",
    description: "Marks a payment as paid, pending, blocked (not to collect) or cancelled. Paid sets today as the payment date. It issues no receipt. Can be undone.",
    input: { ...idOnly("payment"), status: s.oneOf(STATUS, "The new status") }, required: ["id", "status"],
    async run(ctx, a) {
      await callRoute(ctx, "PATCH", "collections/payments", { query: { id: a.id }, body: { status: a.status } });
      const { payment, customer } = await paymentOf(ctx, a.id);
      return { updated: payRow(payment, customer) };
    },
  },
  {
    name: "save_check_pickup", title: "Plan a check pickup", access: "write", who: "admin", creates: (a) => !a.pickup_id,
    description: "Plans a courier pickup of a customer's checks, or changes one when pickup_id is given. A new one takes the customer's open checks that have no pickup date. Nobody is told: the courier is ordered outside the system.",
    input: { pickup_id: s.id("The pickup to change"), ...who, date: s.date("When"), check_count: s.int("How many checks (counted from the payments when left out)", 0, 1000), total: s.number("Their sum", 0), contact_person: s.text("Who hands them over", 120), address: s.text("Where", 200), notes: s.text("Notes", 1000) },
    async run(ctx, a) {
      const now = a.pickup_id ? await pickupOf(ctx, a.pickup_id) : {};
      const cid = now.customer_id || (await customerOf(ctx, a)).customer.id;
      const date = a.date || now.collection_date;
      if (!date) throw new ToolError("bad_input", 400, "A new pickup needs a date.");
      const r = await callRoute(ctx, "POST", "collections/pickups", { body: { id: now.id, customer_id: cid, collection_date: date, check_count: a.check_count ?? now.check_count, total_amount: a.total ?? now.total_amount, contact_person: a.contact_person ?? now.contact_person, address: a.address ?? now.address, notes: a.notes ?? now.notes } });
      return { saved: true, checks_added: r.assigned, check_pickups: (await customerOf(ctx, { customer_id: cid })).pickups };
    },
  },
  {
    name: "set_check_pickup_status", title: "Set a pickup's status", access: "write", who: "admin",
    description: "Marks a check pickup as scheduled, collected or cancelled.",
    input: { ...idOnly("pickup"), status: s.oneOf(["scheduled", "collected", "cancelled"], "The new status") }, required: ["id", "status"],
    async run(ctx, a) {
      await callRoute(ctx, "PATCH", "collections/pickups", { query: { id: a.id }, body: { status: a.status } });
      return { updated: await pickupOf(ctx, a.id) };
    },
  },
  {
    name: "sync_kaspit", title: "Sync with Kaspit now", access: "write", who: "admin",
    description: "Pulls Kaspit's open invoices into collections now, as it does by itself every two hours. It changes nothing in Kaspit.",
    input: {}, run: async (ctx) => callRoute(ctx, "POST", "collections/kaspit-sync", { body: {} }),
  },

  {
    name: "undo_collections_change", title: "Undo a collections change", access: "confirm", who: "admin",
    description: "Puts back what one change in collections did: an edit or a deletion is restored, and something that was added is removed.",
    input: { change_id: s.id("The change's id, from collections_history") }, required: ["change_id"],
    async preview(ctx, a) {
      const r = (await callRoute(ctx, "GET", "collections/activity")).activity.find((x) => x.id === a.change_id.toLowerCase());
      if (!r) throw new ToolError("not_found");
      if (!r.restorable) throw new ToolError("not_restorable");
      return { will: r.action === "create" ? `remove the ${r.entity} this change added` : `restore the ${r.entity} to how it was before`, change: { at: r.created_at, by: r.user_name, customer: r.customer_name, title: r.title, details: r.details } };
    },
    run: async (ctx, a) => callRoute(ctx, "POST", "collections/activity", { body: { id: a.change_id } }),
  },
  {
    name: "delete_payment", title: "Delete a payment", access: "confirm", who: "admin",
    description: "Deletes a payment from collections. It can be restored from the history. To stop collecting it, set its status to cancelled instead.",
    input: idOnly("payment"), required: ["id"],
    async preview(ctx, a) { const { payment, customer } = await paymentOf(ctx, a.id); return { will: "delete this payment", payment: payRow(payment, customer) }; },
    run: async (ctx, a) => callRoute(ctx, "DELETE", "collections/payments", { query: { id: a.id } }),
  },
  {
    name: "delete_collections_customer", title: "Delete a customer", access: "confirm", who: "admin",
    description: "Deletes a customer from collections with all their payments and pickups. It can be restored from the history.",
    input: { customer_id: s.id("The customer's id") }, required: ["customer_id"],
    async preview(ctx, a) {
      const { customer: c, pickups } = await customerOf(ctx, a);
      return { will: "delete this customer and everything under them", customer: c.name, payments: c.payments.length, check_pickups: pickups.length, ...totals(c.payments) };
    },
    run: async (ctx, a) => callRoute(ctx, "DELETE", "collections/customers", { query: { id: a.customer_id } }),
  },
  {
    name: "delete_check_pickup", title: "Delete a check pickup", access: "confirm", who: "admin",
    description: "Deletes a planned check pickup. Its checks go back to having no pickup date. It can be restored from the history.",
    input: idOnly("pickup"), required: ["id"],
    async preview(ctx, a) { return { will: "delete this check pickup", pickup: await pickupOf(ctx, a.id) }; },
    run: async (ctx, a) => callRoute(ctx, "DELETE", "collections/pickups", { query: { id: a.id } }),
  },
];
