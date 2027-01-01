// Standing orders (monthly charges on a client's card) and payment links.
import { callRoute } from "../internal.js";
import { chargesAllowed } from "../config.js";
import { israelDate } from "../../sales-calc.js";
import { ToolError } from "../errors.js";
import { s } from "../schema.js";
import { matches, page, round } from "../shape.js";

const STATUS = ["pending_card", "active", "paused", "failed", "canceled", "ended"];
const row = (r) => ({
  id: r.id, client: r.customer?.company || r.customer?.name, contact: r.customer?.name, email: r.customer?.email, description: r.description, status: r.status, next_charge_date: r.nextChargeDate,
  next_amount_with_vat: r.nextAmount, schedule_before_vat: r.schedule, day_of_month: r.dayOfMonth, card: r.card, charges_done: r.chargesDone, failed_attempts: r.failedAttempts || undefined, last_paid: r.lastPaidAt, notes: r.notes, card_link: r.cardLink, deal_id: r.dealId,
});
const one = async (ctx, id) => callRoute(ctx, "GET", "billing/subscriptions", { query: { id } });
const act = async (ctx, id, body) => { const r = await callRoute(ctx, "PATCH", "billing/subscriptions", { query: { id }, body }); return { updated: row(r.item), ...(r.run && { charge: { ok: r.run.ok, error: r.run.error } }) }; };
const idOf = { id: s.id("The standing order's id") };
const who = (i) => ({ client: i.customer?.company || i.customer?.name, what: i.description, status: i.status });

const schedule = s.list(s.object({
  amount_before_vat: s.number("The monthly amount before VAT", 0.01), months: s.int("For this many charges; left out on the last row, which has no end", 1, 120), until: s.date("Or, on the first of two rows: until this day"),
}, ["amount_before_vat"]), "The monthly amounts, in order", 6);
const toSchedule = (list) => list.map((p) => (p.until ? { until: p.until, amount: p.amount_before_vat } : { months: p.months || null, amount: p.amount_before_vat }));
const customer = s.object({
  name: s.text("Contact", 120), company: s.text("Company", 160), tax_id: s.text("ח.פ / ע.מ", 20), email: s.email("Email"), phone: s.text("Phone", 30), accounting_email: s.email("Invoices go here"),
}, [], "The client");
const toCustomer = (c, now = {}) => ({ ...now, ...Object.fromEntries(Object.entries({ name: c.name, company: c.company, taxId: c.tax_id, email: c.email, phone: c.phone, accountingEmail: c.accounting_email }).filter(([, v]) => v !== undefined)) });

const linkRow = (l) => ({
  id: l.id, description: l.description, amount_with_vat: l.amount, up_to_payments: l.maxPayments, client: l.customerName, email: l.customerEmail, phone: l.customerPhone, created: l.createdAt, by: l.createdBy, expires: l.expiresAt, paid_times: l.paidCount, paid_sum: l.paidSum, last_paid: l.lastPaidAt, link: l.url,
});

export const billingTools = [
  {
    name: "list_standing_orders", title: "Standing orders", access: "read", who: "admin",
    description: "Monthly card charges: each client's status, next charge and card, and what was charged this month.",
    input: { search: s.text("Client or description"), status: s.oneOf(STATUS, "Only this status") },
    async run(ctx, a) {
      const r = await callRoute(ctx, "GET", "billing/subscriptions");
      const items = r.items.filter((i) => (!a.status || i.status === a.status) && (!a.search || matches(a.search, i.customer?.company, i.customer?.name, i.customer?.email, i.description)));
      return { this_month: { paid_with_vat: r.month.paid, charges: r.month.charges }, active_monthly_with_vat: round(r.items.filter((i) => i.status === "active").reduce((t, i) => t + Number(i.nextAmount || 0), 0)), total: items.length, standing_orders: items.slice(0, 200).map(row) };
    },
  },
  {
    name: "get_standing_order", title: "One standing order", access: "read", who: "admin",
    description: "One standing order with every charge, its invoices and errors, its history and the emails sent.",
    input: idOf, required: ["id"],
    async run(ctx, a) { const r = await one(ctx, a.id); return { ...row(r.item), deal: r.deal, charges: r.charges, history: r.events, emails: r.mails }; },
  },
  {
    name: "list_payment_links", title: "Payment links", access: "read", who: "admin",
    description: "One-time payment links, whether they were paid, and the card payments that came in through the site.",
    input: { search: s.text("Client, description or payer"), only_unpaid: s.bool("Only links nobody paid"), from: s.date("Made or paid from"), to: s.date("Until"), limit: s.int("How many (50 when left out)", 1, 200) },
    async run(ctx, a) {
      const r = await callRoute(ctx, "GET", "pay/links");
      const links = page(r.links.filter((l) => (!a.only_unpaid || !l.paidCount) && (!a.search || matches(a.search, l.description, l.customerName, l.customerEmail, l.customerPhone))), a, (l) => l.createdAt);
      const pays = page(r.payments.filter((p) => !a.search || matches(a.search, p.payerName, p.payerEmail, p.payerPhone, p.description, p.linkDescription)), a, (p) => p.receivedAt);
      return { total_links: links.total, links: links.rows.map(linkRow), ...(!a.only_unpaid && { total_payments: pays.total, payments: pays.rows }) };
    },
  },

  {
    name: "create_payment_link", title: "New payment link", access: "write", who: "admin", creates: true,
    description: "Makes a link where a client pays once by card. Nothing is sent and nobody is charged: give the link to the user. The amount is what the client pays, VAT included.",
    input: {
      amount_with_vat: s.number("What the client pays", 1, 500_000), description: s.text("What it is for; the client sees it", 120), up_to_payments: s.int("Installments the client may choose", 1, 12), expires_in_days: s.int("0 or left out: no end", 0, 365),
      client_name: s.text("Client", 120), client_phone: s.text("Phone", 30), client_email: s.email("Email"), client_tax_id: s.text("ח.פ / ע.מ", 20), language: s.oneOf(["he", "en"], "The page's language"), client_may_change_amount: s.bool("The client can type another amount"),
    },
    required: ["amount_with_vat", "description"],
    run: async (ctx, a) => ({ created: linkRow((await callRoute(ctx, "POST", "pay/links", { body: {
      amount: a.amount_with_vat, description: a.description, maxPayments: a.up_to_payments, expiryDays: a.expires_in_days, lock: !a.client_may_change_amount, lang: a.language, customerName: a.client_name, customerPhone: a.client_phone, customerEmail: a.client_email, customerTaxId: a.client_tax_id,
    } })).link), sent_to_client: false }),
  },
  {
    name: "create_standing_order", title: "New standing order", access: "write", who: "admin", creates: true,
    description: "Opens a monthly standing order that is not tied to a deal. It waits for the client to put in a card through its link. Nothing is sent and nobody is charged: that is send_card_link.",
    input: { customer, description: s.text("What the charge is for", 160), schedule, first_charge_date: s.date("The first charge"), day_of_month: s.int("The day of each charge", 1, 31) }, required: ["customer", "description", "schedule"],
    run: async (ctx, a) => ({ created: row((await callRoute(ctx, "POST", "billing/subscriptions", { body: { customer: toCustomer(a.customer), description: a.description, schedule: toSchedule(a.schedule), startDate: a.first_charge_date, dayOfMonth: a.day_of_month, sendLink: false } })).item), sent_to_client: false }),
  },
  {
    name: "update_standing_order_details", title: "Change a standing order's details", access: "write", who: "admin",
    description: "Changes the client's details, the description or our notes on a standing order. The amounts and dates are change_standing_order_billing.",
    input: { ...idOf, customer, description: s.text("What the charge is for", 160), notes: s.text("Our notes", 2000) }, required: ["id"],
    async run(ctx, { id, customer: c, ...a }) { return act(ctx, id, { action: "update", ...a, ...(c && { customer: toCustomer(c, (await one(ctx, id)).item.customer) }) }); },
  },
  {
    name: "pause_standing_order", title: "Pause a standing order", access: "write", who: "admin",
    description: "Stops the monthly charges until they are resumed. Nobody is mailed.",
    input: idOf, required: ["id"], run: (ctx, a) => act(ctx, a.id, { action: "pause" }),
  },

  {
    name: "change_standing_order_billing", title: "Change what a client is charged", access: "confirm", who: "admin",
    description: "Changes a standing order's amounts, next charge date or day of the month. The client's card is charged by these from then on.",
    input: { ...idOf, schedule, next_charge_date: s.date("The next charge; not in the past"), day_of_month: s.int("The day of each charge", 1, 31) }, required: ["id"],
    async preview(ctx, a) {
      const { item } = await one(ctx, a.id);
      // the charges run by themselves on what is due, so a date in the past or today is a charge now
      if (a.next_charge_date && a.next_charge_date <= israelDate()) throw new ToolError("bad_input", 400, "next_charge_date must be after today. Charging today is charge_card_now.");
      if (!a.schedule && !a.next_charge_date && !a.day_of_month) throw new ToolError("bad_input", 400, "Nothing to change was given.");
      return { will: "change what the client's card is charged every month", ...who(item), now: { schedule_before_vat: item.schedule, next_charge_date: item.nextChargeDate, day_of_month: item.dayOfMonth }, after: { schedule_before_vat: a.schedule || "no change", next_charge_date: a.next_charge_date || "no change", day_of_month: a.day_of_month || "no change" } };
    },
    run: (ctx, a) => act(ctx, a.id, { action: "update", ...(a.schedule && { schedule: toSchedule(a.schedule) }), nextChargeDate: a.next_charge_date, dayOfMonth: a.day_of_month }),
  },
  {
    name: "resume_standing_order", title: "Resume a standing order", access: "confirm", who: "admin", external: true,
    description: "Starts a paused or failed standing order again. When its next charge date has passed, the card is charged on the next run, today.",
    input: idOf, required: ["id"],
    async preview(ctx, a) {
      const { item } = await one(ctx, a.id);
      const now = item.status === "failed" || !item.nextChargeDate || item.nextChargeDate < israelDate();
      return { will: "start the monthly charges again", ...who(item), next_charge: now ? "today, on the next run" : item.nextChargeDate, amount_with_vat: item.nextAmount, card: item.card || "none yet" };
    },
    run: (ctx, a) => act(ctx, a.id, { action: "resume" }),
  },
  {
    name: "cancel_standing_order", title: "Cancel a standing order", access: "confirm", who: "admin",
    description: "Ends a standing order for good. To stop it for a while, pause it.",
    input: idOf, required: ["id"],
    async preview(ctx, a) { const { item } = await one(ctx, a.id); return { will: "end this standing order; it cannot be started again", ...who(item), next_charge_date: item.nextChargeDate, amount_with_vat: item.nextAmount, charges_done: item.chargesDone }; },
    run: (ctx, a) => act(ctx, a.id, { action: "cancel" }),
  },
  {
    name: "send_card_link", title: "Send the card link", access: "confirm", who: "admin", external: true,
    description: "Mails the client the link where they put in or replace the card of their standing order.",
    input: idOf, required: ["id"],
    async preview(ctx, a) { const { item } = await one(ctx, a.id); return { will: "email the client the link to put in their card", ...who(item), email_to: [item.customer?.email], link: item.cardLink }; },
    run: (ctx, a) => act(ctx, a.id, { action: "send_card_link" }),
  },
  {
    name: "settle_charge", title: "Settle a stuck charge", access: "confirm", who: "admin",
    description: "Settles a charge that stayed 'processing' because no answer came back, after the user checked it with the card company: it went through, or it did not.",
    input: { ...idOf, charge_id: s.id("The charge's id, from get_standing_order"), outcome: s.oneOf(["paid", "not_charged"], "What the card company shows"), reference: s.text("Its reference", 60) }, required: ["id", "charge_id", "outcome"],
    async preview(ctx, a) {
      const r = await one(ctx, a.id);
      const c = r.charges.find((x) => x.id === a.charge_id.toLowerCase());
      if (!c) throw new ToolError("not_found");
      if (c.status !== "processing") throw new ToolError("bad_status");
      return { will: a.outcome === "paid" ? "record this charge as paid" : "record that the card was not charged, so that it is charged again on the next run", ...who(r.item), amount_with_vat: c.amount, due: c.dueDate };
    },
    run: (ctx, a) => act(ctx, a.id, { action: "settle_charge", chargeId: a.charge_id, outcome: a.outcome, ref: a.reference }),
  },
  {
    name: "charge_card_now", title: "Charge a client's card now", access: "confirm", who: "admin", external: true, offered: chargesAllowed,
    description: "Charges the client's saved card today for the next monthly amount. The invoice is issued and mailed to them. Only on the user's clear request for this client and this amount.",
    input: idOf, required: ["id"],
    async preview(ctx, a) {
      const { item } = await one(ctx, a.id);
      if (!item.card) throw new ToolError("no_card");
      return { will: "CHARGE THE CLIENT'S CARD NOW and issue an invoice", ...who(item), amount_with_vat: item.nextAmount, card: item.card, also: "every other standing order due today is charged in the same run, as from the screen", cannot_be_undone: true };
    },
    run: (ctx, a) => act(ctx, a.id, { action: "charge_now" }),
  },
];
