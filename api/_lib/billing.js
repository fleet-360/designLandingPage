// Standing orders (billing.subscriptions) and their charges. The site decides what is due and when;
// Toro charges the saved card token, issues the invoice and reports back (api/_routes/billing/*).
import { query } from "./db.js";
import { addDays, addMonths, billingDayOnOrAfter, chargeAmountAt, chargeAmountFor, datedSchedule, israelDate, withVat } from "./sales-calc.js";
import { logEvent, newToken } from "./sales.js";

const iso = (d) => (d ? new Date(d).toISOString() : null);
const day = (d) => (d ? String(d).slice(0, 10) : null); // DATE columns arrive as strings (db.js)

// priceDate: the date the next charge is priced by, when the caller knows it (nextChargeAmount);
// otherwise the next charge date
export function subscriptionRow(r, base = "", priceDate = null) {
  const k = r.charges_done;
  const nextBefore = chargeAmountFor(r.schedule, k, priceDate || day(r.next_charge_date) || day(r.start_date));
  return {
    id: r.id,
    createdAt: iso(r.created_at),
    dealId: r.deal_id,
    customer: r.customer,
    description: r.description,
    vatRate: Number(r.vat_rate),
    schedule: r.schedule,
    startDate: day(r.start_date),
    dayOfMonth: r.day_of_month,
    status: r.status,
    card: r.card,
    cardSetAt: iso(r.card_set_at),
    nextChargeDate: day(r.next_charge_date),
    nextAmount: nextBefore == null ? null : withVat(nextBefore, r.vat_rate),
    nextAmountBeforeVat: nextBefore,
    chargesDone: r.charges_done,
    failedAttempts: r.failed_attempts,
    retryOn: day(r.retry_on),
    pausedAt: iso(r.paused_at),
    canceledAt: iso(r.canceled_at),
    notes: r.notes,
    cardLink: base ? `${base}/card/${r.card_link_token}` : null,
  };
}

export function chargeRow(r) {
  return {
    id: r.uid,
    number: Number(r.id),
    chargeIndex: r.charge_index,
    dueDate: day(r.due_date),
    attempt: r.attempt,
    amountBeforeVat: Number(r.amount_before_vat),
    amount: Number(r.amount),
    status: r.status,
    manual: r.manual,
    createdAt: iso(r.created_at),
    processedAt: iso(r.processed_at),
    transactionId: r.transaction_id,
    asmachta: r.asmachta,
    error: r.error,
    invoiceNumber: r.invoice_number,
    hasInvoice: Boolean(r.invoice_file_id),
    invoiceError: r.invoice_error,
  };
}

// the date of the k-th charge for a subscription that starts on startDate
export const chargeDate = (startDate, dayOfMonth, k) => (k === 0 ? startDate : addMonths(startDate, k, dayOfMonth));

// After a paid charge (s locked FOR UPDATE): count it and move to the next billing day, or end with the
// schedule. After a pause or failed attempts the month grid can already be past: then the next charge
// is the next billing day after today, so missed months are not charged one a day.
export async function advanceAfterPaid(db, s, dueDate, cardSuffix = null) {
  const done = s.charges_done + 1;
  // a schedule priced by date never ends; one counted in charges ends with its last period
  const ended = chargeAmountFor(s.schedule, done, null) == null;
  let next = ended ? null : chargeDate(s.start_date || dueDate, s.day_of_month, done);
  if (next && next <= today()) next = billingDayOnOrAfter(addDays(today(), 1), s.day_of_month);
  await db.query(
    `UPDATE billing.subscriptions SET charges_done = $2, failed_attempts = 0, retry_on = NULL, next_charge_date = $3,
            status = CASE WHEN $4 THEN 'ended' ELSE status END,
            card = CASE WHEN $5::text IS NOT NULL THEN jsonb_set(coalesce(card, '{}'), '{suffix}', to_jsonb($5::text)) ELSE card END,
            updated_at = now() WHERE id = $1`,
    [s.id, done, next, ended, cardSuffix || null]);
  return next;
}

/**
 * s: { dealId, customer, description, vatRate, schedule, startDate|null, dayOfMonth, createdBy }
 * Starts as pending_card; becomes active when the card token arrives (api/_routes/billing/card.js).
 */
export async function createSubscription(s, db = { query }) {
  const { rows } = await db.query(
    `INSERT INTO billing.subscriptions (created_by, deal_id, card_link_token, customer, description, vat_rate, schedule,
                                       start_date, day_of_month, next_charge_date)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$8) RETURNING *`,
    [s.createdBy || null, s.dealId || null, newToken(), JSON.stringify(s.customer), s.description, s.vatRate,
      JSON.stringify(s.schedule), s.startDate ? billingDayOnOrAfter(s.startDate, s.dayOfMonth || 1) : null, s.dayOfMonth || 1]);
  return rows[0];
}

/**
 * The amount (before VAT) of s's next charge, and the date it is priced by. A schedule priced by date
 * (the introductory price) goes by the due date of the first attempt at this charge, so a charge retried
 * after the switch date keeps the price of its original date (a new card, a resume and "charge now" move
 * next_charge_date to today). A schedule counted in charges is priced as it always was.
 */
export async function nextChargeAmount(db, s) {
  if (!datedSchedule(s.schedule)) return { before: chargeAmountAt(s.schedule, s.charges_done), priceDate: day(s.next_charge_date) };
  const first = await db.query(
    "SELECT due_date FROM billing.charges WHERE subscription_id = $1 AND charge_index = $2 ORDER BY id LIMIT 1", [s.id, s.charges_done]);
  const priceDate = day(first.rows[0]?.due_date) || day(s.next_charge_date);
  return { before: chargeAmountFor(s.schedule, s.charges_done, priceDate), priceDate };
}

/**
 * A signed deal's standing order for the monthly service, waiting for the card. -> the fresh deal row
 * Only with the monthly service on: a deal without one has no standing order, whatever its switch says
 * (deals saved before the form turned it off with the service).
 */
export async function createDealSubscription(d) {
  if (!d.data.service?.enabled || !d.data.standingOrder?.enabled || d.subscription_id) return d;
  const so = d.data.standingOrder;
  const s = await createSubscription({
    dealId: d.id,
    createdBy: d.created_by,
    customer: {
      name: d.client.signerName, company: d.client.companyName, taxId: d.client.taxId, email: d.client.email,
      phone: d.client.phone, accountingEmail: d.client.accountingEmail,
    },
    description: `שירות חודשי · ${d.data.project.name}`,
    vatRate: d.data.price.vatRate,
    schedule: scheduleFromService(d.data.service),
    startDate: so.startDate || null,
    dayOfMonth: so.dayOfMonth || 1,
  });
  await query("UPDATE sales.deals SET subscription_id = $2, card_status = 'pending' WHERE id = $1", [d.id, s.id]);
  await logEvent("subscription", s.id, "created", { dealId: d.id });
  return (await query("SELECT * FROM sales.deals WHERE id = $1", [d.id])).rows[0];
}

// The deal's monthly service -> a standing order schedule. The introductory price keeps its switch date
// ({ until, amount }, priced by the charge's date); periods counted in months stay so (deals made before,
// whose included months are not charged: the first charge is when they end).
export function scheduleFromService(service) {
  return (service.periods || []).map((p) => (p.until
    ? { until: p.until, amount: Number(p.price) }
    : { months: p.months || null, amount: Number(p.price) }));
}

// First charge (date and amount with VAT) for messages; null while the start date is unknown
export function firstCharge(r) {
  const k = r.charges_done || 0;
  const date = day(r.next_charge_date) || day(r.start_date);
  const before = chargeAmountFor(r.schedule, k, date);
  if (!date || before == null) return null;
  return { date, amount: withVat(before, r.vat_rate) };
}

export const today = () => israelDate();
