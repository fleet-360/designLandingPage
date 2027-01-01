// Spec requests (איפיון) and deals (הצעות מחיר והסכמים): the screens under /contracts/discovery and /contracts/deals.
import { addMonths, israelDate } from "../../sales-calc.js";
import { callRoute } from "../internal.js";
import { ToolError } from "../errors.js";
import { s } from "../schema.js";
import { matches, page } from "../shape.js";

const paging = { limit: s.int("How many (50 when left out)", 1, 200), offset: s.int("Skip this many", 0) };
const range = { from: s.date("First day of creation"), to: s.date("Last day of creation, included") };
const reach = {
  to: s.list(s.email("An address"), "More of the client's addresses, next to the one on the record", 10),
  cc: s.list(s.email("An address"), "Copies", 10),
  sms: s.list(s.text("An Israeli mobile number", 20), "Mobile numbers that get the link in a text message", 5),
  email: s.bool("false: send only the text message"),
};
const keyLines = s.object({
  problem: s.text("The client's problem in a sentence", 500), headline: s.text("The line on top of the client's page", 200),
  lines: s.list(s.text("A line", 240), "Up to four short lines", 4),
}, ["headline"], "The opening of the client's page: what they get");

const LINKED = "When the record is tied to a client's card in the CRM (or carries their email or phone), the CRM is told a link was sent and moves the client's stage, also when nothing was mailed.";

// ---- spec requests ----

const specRow = (r) => ({
  id: r.id, client: r.clientName, company: r.companyName, email: r.email, phone: r.phone, status: r.status,
  price_before_vat: r.price, total_with_vat: r.total, created: r.createdAt, by: r.createdBy, viewed: r.viewedAt, paid: r.paidAt,
  meeting: r.meetingStart, meeting_status: r.bookingStatus, link: r.url, crm_client_id: r.crmClientId,
});
const getSpec = async (ctx, id) => (await callRoute(ctx, "GET", "sales/discovery", { query: { id } })).item;

const specFields = {
  client_name: s.text("The contact person", 120), company: s.text("The company", 160), email: s.email("The client's email"), phone: s.text("The client's phone", 30),
  tax_id: s.text("ח.פ / ע.מ", 20), price_before_vat: s.number("Price before VAT (the system's usual price when left out)", 1, 10_000_000),
  price_before_discount: s.number("A higher price, shown struck through; 0 for none", 0, 10_000_000), note: s.text("Shown to the client on the page", 1500),
  meeting_minutes: s.int("Length of the meeting", 15, 180), key_lines: keyLines,
  sales_name: s.text("The responsible salesperson", 80), sales_phone: s.text("Their phone", 30), lead_name: s.text("The team lead", 80), lead_phone: s.text("Their phone", 30),
};
const specBody = (a) => ({
  clientName: a.client_name, companyName: a.company, email: a.email, phone: a.phone, taxId: a.tax_id, price: a.price_before_vat,
  ...(a.price_before_discount !== undefined && { listPrice: a.price_before_discount || null }), note: a.note, meetingMinutes: a.meeting_minutes,
  ...(a.key_lines && { pitch: a.key_lines }), salesName: a.sales_name, salesPhone: a.sales_phone, leadName: a.lead_name, leadPhone: a.lead_phone,
});
const reachBody = (a) => ({ to: a.to, cc: a.cc, sms: a.sms, emailOff: a.email === false });
const goesTo = (main, a) => ({
  ...(a.email !== false && { email_to: [main, ...(a.to || [])].filter(Boolean), ...(a.cc?.length && { copies_to: a.cc }) }), ...(a.sms?.length && { text_message_to: a.sms }),
});
const needAddress = (main, a) => { if (!(a.email !== false && (main || a.to?.length)) && !a.sms?.length) throw new ToolError("no_email"); };

// ---- deals ----

const stageOf = (r) => (r.status.canceled && !r.signedAt ? "canceled" : r.status.project === "delivered" ? "delivered" : r.status.project === "started" ? "project_started"
  : r.signedAt ? "signed" : r.approvedAt ? "approved" : r.viewedAt ? "viewed" : "sent");
const dealRow = (r) => ({
  id: r.id, number: r.number, client: r.client?.companyName || r.client?.signerName, contact: r.client?.signerName, project: r.data?.project?.name,
  stage: stageOf(r), price_before_vat: r.data?.price?.amount, monthly_before_vat: r.data?.service?.enabled ? r.data.service.periods?.at(-1)?.price : undefined,
  deposit: r.status.deposit, created: r.createdAt, by: r.createdBy, viewed: r.viewedAt, approved: r.approvedAt, signed: r.signedAt, link: r.url, crm_client_id: r.crmClientId,
});

async function getDeal(ctx, a) {
  let id = a.id;
  if (!id && a.number) id = (await callRoute(ctx, "GET", "sales/deals")).items.find((d) => d.number === a.number)?.id;
  if (!id) throw new ToolError(a.number ? "not_found" : "bad_input", 400, a.number ? `No deal number ${a.number}.` : "Give the deal's id or its number.");
  return callRoute(ctx, "GET", "sales/deals", { query: { id } });
}
const dealKey = { id: s.id("The deal's id"), number: s.int("Or its number, like 1042", 1) };

const clientFields = s.object({
  company: s.text("The company, as in its registration", 160), tax_id: s.text("ח.פ / ע.מ", 20), address: s.text("Address", 200), signer_name: s.text("Who signs", 120),
  signer_role: s.text("Their role", 80), email: s.email("Where the link goes"), phone: s.text("Phone", 30), accounting_name: s.text("Accounting contact", 120),
  accounting_email: s.email("Accounting email"),
}, [], "The client");
const CLIENT = { company: "companyName", tax_id: "taxId", address: "address", signer_name: "signerName", signer_role: "signerRole", email: "email", phone: "phone", accounting_name: "accountingName", accounting_email: "accountingEmail" };
const toClient = (c = {}, now = {}) => ({ ...now, ...Object.fromEntries(Object.entries(c).map(([k, v]) => [CLIENT[k], v])) });

const dealFields = {
  project: s.object({
    name: s.text("The project's name", 160), summary: s.text("What is built, in a few sentences", 1200), target_weeks: s.int("Weeks to delivery", 0, 260), kickoff_needs: s.text("What we need from the client to start", 600),
  }, [], "The project"),
  price_before_vat: s.number("The project's price before VAT", 1, 100_000_000),
  price_before_discount: s.number("A higher price, shown with the discount; 0 for none", 0, 100_000_000),
  payments: s.list(s.object({
    date: s.date("When it is due"), amount_before_vat: s.number("Before VAT", 0.01), method: s.oneOf(["transfer", "check", "card"], "How"),
  }, ["date", "amount_before_vat", "method"]), "Every payment, the deposit first. They add up to the price before VAT. Left out on a new deal: the usual deposit now and equal monthly payments", 36),
  checks_pickup_date: s.date("When a courier collects the checks"),
  service: s.object({
    enabled: s.bool("false: no monthly service"), monthly_before_vat: s.number("The regular monthly price", 1), first_charge_date: s.date("The first monthly charge"),
    intro_monthly_before_vat: s.number("An introductory monthly price", 1), intro_until: s.date("The regular price starts on this day"),
    includes: s.list(s.text("What it covers", 60), "What the service includes", 8), by_card: s.bool("Charged every month to the client's card (default true)"),
  }, ["enabled"], "The monthly service after the project"),
  stages: s.list(s.object({
    name: s.text("Stage", 120), deliverable: s.text("What is delivered", 400), criteria: s.text("How it is accepted", 600), target: s.text("When", 60), test_files: s.text("Files it is tested on", 400),
  }, ["name"]), "The work's stages (Appendix A)", 8),
  not_included: s.text("What is not included", 2000),
};

/** The fields a tool got, over a deal's current content (or over the defaults for a new one) */
function toData(a, settings, now = null) {
  const d = now ? structuredClone(now) : { project: {}, price: {}, service: { enabled: false }, standingOrder: { enabled: false }, appendix: {} };
  const p = a.project || {};
  Object.assign(d.project, Object.fromEntries(Object.entries({ name: p.name, summary: p.summary, targetWeeks: p.target_weeks, kickoffNeeds: p.kickoff_needs }).filter(([, v]) => v !== undefined)));
  if (a.price_before_vat !== undefined) d.price.amount = a.price_before_vat;
  if (a.price_before_discount !== undefined) d.price.listAmount = a.price_before_discount || null;
  if (a.payments) d.price.payments = a.payments.map((x) => ({ date: x.date, amount: x.amount_before_vat, method: x.method }));
  else if (!now) d.price.payments = usualPayments(d.price.amount, settings);
  if (a.checks_pickup_date) d.price.checksPickupDate = a.checks_pickup_date;
  if (a.service) {
    const v = a.service;
    if (!v.enabled) { d.service = { enabled: false, v: 2, periods: [] }; d.standingOrder = { enabled: false }; } else {
      d.service = { enabled: true, v: 2, periods: [
        ...(v.intro_monthly_before_vat ? [{ until: v.intro_until || "", price: v.intro_monthly_before_vat }] : []),
        ...(v.monthly_before_vat ? [{ months: null, price: v.monthly_before_vat }] : []),
      ] };
      d.standingOrder = { enabled: v.by_card !== false, startDate: v.first_charge_date };
      if (v.includes) d.appendix.serviceComponents = v.includes;
    }
  }
  if (a.stages) d.appendix.stages = a.stages.map((x) => ({ name: x.name, deliverable: x.deliverable, criteria: x.criteria, target: x.target, testFiles: x.test_files }));
  if (a.not_included !== undefined) d.appendix.notIncluded = a.not_included;
  return d;
}

// the schedule a new deal's form starts from: the deposit today, then equal monthly payments; whole shekels, the last one takes the rest
function usualPayments(amount, settings) {
  const n = Math.max(0, Math.trunc(Number(settings.installments ?? 3)));
  const deposit = n ? Math.round((amount * Number(settings.depositPercent ?? 30)) / 100) : amount;
  const each = n ? Math.floor((amount - deposit) / n) : 0;
  const today = israelDate();
  const rows = [{ date: today, amount: deposit, method: "transfer" }];
  for (let i = 1; i <= n; i++) rows.push({ date: addMonths(today, i), amount: i < n ? each : Math.round((amount - deposit - each * (n - 1)) * 100) / 100, method: "transfer" });
  return rows.filter((r) => r.amount > 0);
}

const settingsOf = async (ctx) => (await callRoute(ctx, "GET", "sales/settings")).settings;
const orderOf = async (ctx, data, client) => (await callRoute(ctx, "POST", "sales/deals", { query: { preview: 1 }, body: { data, client } })).order;
const orderView = (o) => ({
  project: o.project?.name, price: o.price, payments: o.schedule?.rows?.map((r) => ({ n: r.n, kind: r.kind, date: r.date, note: r.dateNote, before_vat: r.before, with_vat: r.total, method: r.method })),
  service: o.service?.enabled ? o.service.rows : "none", first_service_charge: o.standingOrder?.startDate,
});

export const salesTools = [
  {
    name: "list_spec_requests", title: "Spec requests", access: "read", who: "sales",
    description: "Spec requests (איפיון): who got a link, who opened it, paid, and booked a meeting. Newest first.",
    input: { search: s.text("Client, company, email or phone"), status: s.oneOf(["sent", "viewed", "paid", "booked", "canceled"], "Only this status"), by: s.text("Made by this person"), ...range, ...paging },
    async run(ctx, a) {
      const rows = (await callRoute(ctx, "GET", "sales/discovery")).items.filter((r) => (!a.status || r.status === a.status)
        && (!a.search || matches(a.search, r.clientName, r.companyName, r.email, r.phone, r.taxId)) && (!a.by || matches(a.by, r.createdBy)));
      const { rows: shown, ...rest } = page(rows, a, (r) => r.createdAt);
      return { ...rest, spec_requests: shown.map(specRow) };
    },
  },
  {
    name: "get_spec_request", title: "One spec request", access: "read", who: "sales",
    description: "Everything about one spec request: details, payment, meeting, its history and the emails and text messages sent.",
    input: { id: s.id("Its id") }, required: ["id"],
    run: async (ctx, a) => callRoute(ctx, "GET", "sales/discovery", { query: { id: a.id } }),
  },
  {
    name: "list_deals", title: "Deals", access: "read", who: "sales",
    description: "Deals (הצעות מחיר והסכמים) with their stage: sent, viewed, approved, signed, project_started, delivered, canceled. Newest first, with the sum of what was found.",
    input: { search: s.text("Client, contact, project, email or phone"), stage: s.oneOf(["sent", "viewed", "approved", "signed", "project_started", "delivered", "canceled"], "Only this stage"), by: s.text("Made by this person"), ...range, ...paging },
    async run(ctx, a) {
      const rows = (await callRoute(ctx, "GET", "sales/deals")).items.filter((r) => (!a.stage || stageOf(r) === a.stage) && (!a.by || matches(a.by, r.createdBy))
        && (!a.search || matches(a.search, r.client?.companyName, r.client?.signerName, r.data?.project?.name, r.client?.email, r.client?.phone, r.client?.taxId, r.number)));
      const all = page(rows, { ...a, limit: 500, offset: 0 }, (r) => r.createdAt).rows;
      const { rows: shown, ...rest } = page(rows, a, (r) => r.createdAt);
      return { ...rest, sum_before_vat: all.reduce((t, r) => t + Number(r.data?.price?.amount || 0), 0), deals: shown.map(dealRow) };
    },
  },
  {
    name: "get_deal", title: "One deal", access: "read", who: "sales",
    description: "Everything about one deal: the client, the order and payment schedule (as signed, once signed), the monthly service, its history and what was sent.",
    input: dealKey,
    async run(ctx, a) {
      const r = await getDeal(ctx, a);
      return { ...dealRow(r.item), client_details: r.item.client, payment_note: r.item.paymentNote, key_lines: r.item.pitch, sign_mode: r.item.signMode, signed_on: r.item.signedOn,
        content: { stages: r.item.data.appendix?.stages, not_included: r.item.data.appendix?.notIncluded, summary: r.item.data.project?.summary, has_own_agreement_changes: Boolean(r.item.data.agreement) },
        order: orderView(r.order), history: r.events, emails: r.mails, text_messages: r.sms, standing_order: r.subscription };
    },
  },
  {
    name: "known_client_details", title: "Details we already have", access: "read", who: "sales",
    description: "A client's details from their earlier deals and spec requests, to fill a new one without asking again.",
    input: { crm_client_id: s.text("The client's id in the CRM", 80), emails: s.list(s.email("An address"), "Their addresses", 30) },
    run: async (ctx, a) => callRoute(ctx, "GET", "sales/known", { query: { crm: a.crm_client_id, email: a.emails } }),
  },
  {
    name: "preview_deal", title: "Work out a deal", access: "read", who: "sales",
    description: "Works out a deal without saving it: VAT, the payment schedule and the monthly service. Show the user this before create_deal.",
    input: { ...dealFields, client: clientFields }, required: ["project", "price_before_vat"],
    async run(ctx, a) {
      const data = toData(a, await settingsOf(ctx));
      return { saved: false, ...orderView(await orderOf(ctx, data, toClient(a.client))) };
    },
  },
  {
    name: "get_sales_settings", title: "Sales settings", access: "read", who: "sales",
    description: "The prices, rates, VAT, contacts and meeting hours that new spec requests and deals start from.",
    input: {}, run: async (ctx) => (await callRoute(ctx, "GET", "sales/settings")).settings,
  },

  {
    name: "create_spec_request", title: "New spec request", access: "write", who: "sales", creates: true,
    description: `Makes a spec request and its link. Nothing is sent to the client: that is send_spec_request. ${LINKED}`,
    input: { ...specFields, crm_client_id: s.text("The client's id in the CRM", 80) }, required: ["client_name"],
    async run(ctx, a) {
      const r = await callRoute(ctx, "POST", "sales/discovery", { body: { ...specBody(a), crmClientId: a.crm_client_id, sendEmail: false, sendSummary: false } });
      return { created: specRow(r.item), sent_to_client: false };
    },
  },
  {
    name: "update_spec_request", title: "Change a spec request", access: "write", who: "sales",
    description: "Changes a spec request that is not paid yet. Only the fields given change. The client's page shows it at once.",
    input: { id: s.id("Its id"), ...specFields }, required: ["id"],
    run: async (ctx, { id, ...a }) => ({ updated: specRow((await callRoute(ctx, "PATCH", "sales/discovery", { query: { id }, body: { action: "update", ...specBody(a) } })).item) }),
  },
  {
    name: "record_spec_meeting", title: "Record a spec meeting", access: "write", who: "sales",
    description: "Writes down a spec meeting that was set outside the client's page. Nobody is invited or mailed.",
    input: { id: s.id("The spec request's id"), start: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$", description: "Israel time, like 2027-02-01T10:00" }, minutes: s.int("Length", 15, 480), meeting_link: s.text("The video call's https link", 300) },
    required: ["id", "start"],
    run: async (ctx, a) => ({ updated: specRow((await callRoute(ctx, "PATCH", "sales/discovery", { query: { id: a.id },
      body: { action: "manual", showBooking: false, meetingStart: a.start, meetingMinutes: a.minutes, meetUrl: a.meeting_link, sendSummary: false } })).item), client_told: false }),
  },
  {
    name: "create_deal", title: "New deal", access: "write", who: "sales", creates: true,
    description: `Makes a deal: the price proposal, the order and the agreement on one page with a link. Nothing is sent to the client: that is send_deal. Show the user preview_deal first. ${LINKED}`,
    input: { ...dealFields, client: clientFields, key_lines: keyLines, payment_note: s.text("How the client pays, for us only", 1000), crm_client_id: s.text("The client's id in the CRM", 80) },
    required: ["project", "price_before_vat", "client"],
    async run(ctx, a) {
      const r = await callRoute(ctx, "POST", "sales/deals", { body: { data: toData(a, await settingsOf(ctx)), client: toClient(a.client), pitch: a.key_lines, paymentNote: a.payment_note, crmClientId: a.crm_client_id, sendEmail: false } });
      return { created: dealRow(r.item), sent_to_client: false };
    },
  },
  {
    name: "update_deal", title: "Change a deal", access: "write", who: "sales",
    description: "Changes a deal the client did not approve yet. Only the fields given change; a new price needs its payments too. The client's page shows it at once.",
    input: { ...dealKey, ...dealFields, client: clientFields },
    async run(ctx, a) {
      const { item } = await getDeal(ctx, a);
      const r = await callRoute(ctx, "PATCH", "sales/deals", { query: { id: item.id }, body: { action: "update", data: toData(a, null, item.data), client: toClient(a.client, item.client) } });
      return { updated: dealRow(r.item) };
    },
  },
  {
    name: "update_deal_progress", title: "Mark a deal's progress", access: "write", who: "sales",
    description: "Marks the deposit as received (also in collections), marks the project as delivered, or writes the note on how the client pays. Nobody is mailed.",
    input: { ...dealKey, step: s.oneOf(["deposit_received", "delivered", "payment_note"], "What to mark"), reference: s.text("The deposit's reference", 80), note: s.text("The payment note", 1000) }, required: ["step"],
    async run(ctx, a) {
      const { item } = await getDeal(ctx, a);
      const body = { deposit_received: { action: "mark_deposit_paid", ref: a.reference }, delivered: { action: "mark_delivered" }, payment_note: { action: "payment_note", note: a.note || "" } }[a.step];
      return { updated: dealRow((await callRoute(ctx, "PATCH", "sales/deals", { query: { id: item.id }, body })).item) };
    },
  },

  {
    name: "send_spec_request", title: "Send a spec request", access: "confirm", who: "sales", external: true,
    description: "Sends the client their spec request's link, by email and, when numbers are given, by text message.",
    input: { id: s.id("The spec request's id"), ...reach }, required: ["id"],
    async preview(ctx, a) {
      const r = await getSpec(ctx, a.id);
      needAddress(r.email, a);
      return { will: "send the client the link to their spec request", client: r.companyName || r.clientName, price_before_vat: r.price, link: r.url, ...goesTo(r.email, a) };
    },
    run: async (ctx, a) => callRoute(ctx, "PATCH", "sales/discovery", { query: { id: a.id }, body: { action: "send_email", ...reachBody(a) } }).then((r) => ({ email: r.mail, text_message: r.sms, record: specRow(r.item) })),
  },
  {
    name: "send_deal", title: "Send a deal", access: "confirm", who: "sales", external: true,
    description: "Sends the client the deal's link, where they approve the order and sign, by email and, when numbers are given, by text message.",
    input: { ...dealKey, ...reach },
    async preview(ctx, a) {
      const { item, order } = await getDeal(ctx, a);
      needAddress(item.client?.email, a);
      return { will: "send the client the proposal and agreement to approve and sign", number: item.number, client: item.client?.companyName, link: item.url, order: orderView(order), ...goesTo(item.client?.email, a) };
    },
    async run(ctx, a) {
      const { item } = await getDeal(ctx, a);
      const r = await callRoute(ctx, "PATCH", "sales/deals", { query: { id: item.id }, body: { action: "send_email", ...reachBody(a) } });
      return { email: r.mail, text_message: r.sms, record: dealRow(r.item) };
    },
  },
  {
    name: "send_order_confirmation", title: "Send the order confirmation", access: "confirm", who: "sales", external: true,
    description: "Mails the client of a signed deal their order confirmation (accounting and our office in copy), with the signed contract when there is one.",
    input: { ...dealKey, attach_contract: s.bool("false: without the contract") },
    async preview(ctx, a) {
      const { item } = await getDeal(ctx, a);
      if (!item.signedAt) throw new ToolError("not_signed");
      return { will: "email the client the order confirmation", number: item.number, client: item.client?.companyName, email_to: [item.client?.email], copies_to: [item.client?.accountingEmail, "our office"].filter(Boolean), with_contract: a.attach_contract !== false && item.hasSignedPdf };
    },
    async run(ctx, a) {
      const { item } = await getDeal(ctx, a);
      return { record: dealRow((await callRoute(ctx, "PATCH", "sales/deals", { query: { id: item.id }, body: { action: "send_order", attachContract: a.attach_contract !== false } })).item) };
    },
  },
  {
    name: "reopen_deal", title: "Change an approved deal", access: "confirm", who: "sales",
    description: "Changes a deal the client already approved but did not sign. Their approval is taken back, and they see the changed order and approve again.",
    input: { ...dealKey, ...dealFields, client: clientFields },
    async preview(ctx, a) {
      const { item, order } = await getDeal(ctx, a);
      if (item.signedAt) throw new ToolError("already_signed");
      const data = toData(a, null, item.data);
      return { will: "take back the client's approval and change the order", number: item.number, client: item.client?.companyName, now: orderView(order), after: orderView(await orderOf(ctx, data, toClient(a.client, item.client))) };
    },
    async run(ctx, a) {
      const { item } = await getDeal(ctx, a);
      const r = await callRoute(ctx, "PATCH", "sales/deals", { query: { id: item.id }, body: { action: "update", reopen: true, data: toData(a, null, item.data), client: toClient(a.client, item.client) } });
      return { updated: dealRow(r.item) };
    },
  },
  {
    name: "close_deal_signed_elsewhere", title: "Close a deal signed elsewhere", access: "confirm", who: "sales",
    description: "Marks a deal as approved and signed outside the link, on paper for example. Freezes the order, moves its payments into collections, and opens its standing order. Only when the user says the client really signed. The signed file is added in the system itself.",
    input: { ...dealKey, signed_on: s.date("The day it was signed") }, required: ["signed_on"],
    async preview(ctx, a) {
      const { item, order } = await getDeal(ctx, a);
      if (item.signedAt) throw new ToolError("already_signed");
      if (a.signed_on > israelDate()) throw new ToolError("bad_input", 400, "signed_on is in the future.");
      return { will: "record this deal as signed by the client", number: item.number, client: item.client?.companyName, signed_on: a.signed_on, order: orderView(order), cannot_be_undone: true, client_is_mailed: false };
    },
    async run(ctx, a) {
      const { item } = await getDeal(ctx, a);
      return { updated: dealRow((await callRoute(ctx, "PATCH", "sales/deals", { query: { id: item.id }, body: { action: "close_manual", signedOn: a.signed_on, sendOrderMail: false } })).item) };
    },
  },
  {
    name: "start_project", title: "Start a deal's project", access: "confirm", who: "sales", external: true,
    description: "Marks a deal's project as started. When the deal's monthly service has no first charge date yet, this sets it and mails it to the client.",
    input: { ...dealKey, date: s.date("The day work started (today when left out)") },
    async preview(ctx, a) {
      const { item, subscription } = await getDeal(ctx, a);
      const mails = Boolean(subscription && !subscription.startDate && !subscription.chargesDone);
      return { will: "mark the project as started", number: item.number, client: item.client?.companyName, date: a.date || israelDate(), client_is_mailed: mails ? `yes, the date of the first monthly charge, to ${item.client?.email}` : "no" };
    },
    async run(ctx, a) {
      const { item } = await getDeal(ctx, a);
      return { updated: dealRow((await callRoute(ctx, "PATCH", "sales/deals", { query: { id: item.id }, body: { action: "mark_project_started", date: a.date } })).item) };
    },
  },
  {
    name: "mark_spec_request_paid", title: "Mark a spec request paid", access: "confirm", who: "sales", external: true,
    description: "Marks a spec request as paid outside the page. Our office is mailed, and when the client picked a meeting time, it is booked and the invitations go out.",
    input: { id: s.id("Its id"), reference: s.text("The payment's reference", 80) }, required: ["id"],
    async preview(ctx, a) {
      const r = await getSpec(ctx, a.id);
      if (r.paidAt) throw new ToolError("already_paid");
      return { will: "mark it as paid and mail our office", client: r.companyName || r.clientName, total_with_vat: r.total, meeting_invitations_go_out: r.bookingStatus === "held" ? `yes, for ${r.meetingStart}, to the client too` : "no" };
    },
    run: async (ctx, a) => ({ updated: specRow((await callRoute(ctx, "PATCH", "sales/discovery", { query: { id: a.id }, body: { action: "mark_paid", ref: a.reference } })).item) }),
  },
  {
    name: "cancel_spec_request", title: "Cancel a spec request", access: "confirm", who: "sales",
    description: "Cancels a spec request. Its link stops working. Nobody is mailed.",
    input: { id: s.id("Its id") }, required: ["id"],
    async preview(ctx, a) {
      const r = await getSpec(ctx, a.id);
      return { will: "cancel this spec request; its link stops working", client: r.companyName || r.clientName, status: r.status, paid: r.paidAt || "no", meeting: r.meetingStart || "none", cannot_be_undone: true };
    },
    run: async (ctx, a) => ({ updated: specRow((await callRoute(ctx, "PATCH", "sales/discovery", { query: { id: a.id }, body: { action: "cancel" } })).item) }),
  },
  {
    name: "cancel_deal", title: "Cancel a deal", access: "confirm", who: "sales",
    description: "Cancels a deal that is not signed. Its link stops working. Nobody is mailed.",
    input: dealKey,
    async preview(ctx, a) {
      const { item } = await getDeal(ctx, a);
      if (item.signedAt) throw new ToolError("already_signed");
      return { will: "cancel this deal; its link stops working", number: item.number, client: item.client?.companyName, project: item.data.project?.name, stage: stageOf(item), price_before_vat: item.data.price?.amount, cannot_be_undone: true };
    },
    async run(ctx, a) {
      const { item } = await getDeal(ctx, a);
      return { updated: dealRow((await callRoute(ctx, "PATCH", "sales/deals", { query: { id: item.id }, body: { action: "cancel" } })).item) };
    },
  },
];

export { dealRow, specRow };
