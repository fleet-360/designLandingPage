// A deal's content, built once from what sales entered (deal.data), what the client corrected
// (deal.client) and the settings. The order page, the agreement screen, the PDF and the emails all
// render this same object, so a number is never typed twice. When the client approves, the order
// part is frozen; when they sign, the whole thing is frozen with its hash (deal.snapshot).
import { createHash } from "node:crypto";
import { AGREEMENT as AGREEMENT_V1 } from "./agreement-v1.js";
import { AGREEMENT as AGREEMENT_V2 } from "./agreement-v2.js";
import { AGREEMENT as AGREEMENT_V3 } from "./agreement-v3.js";
import { chargeDayOf, introPricing, israelDate, PAYMENT_METHODS, paymentSchedule, servicePeriods, withVat } from "./sales-calc.js";
import { HttpError } from "./http.js";
import { str } from "./sales.js";

export const AGREEMENTS = { v1: AGREEMENT_V1, v2: AGREEMENT_V2, v3: AGREEMENT_V3 };
export const CURRENT_AGREEMENT = "v3";

// ---- The agreement's text, as a manager may change it ----
// For every deal from now on: the whole text of the current version, kept in sales.settings under
// "agreement" ({ text, updatedAt, updatedBy }, see sales.js getSettings) and edited on the settings screen.
// For one deal: deal.data.agreement = { overrides: { "6.2": text, "5.4.א": text }, extra: [text], prevail },
// clause texts replaced and special clauses added in a section of their own.
// A deal already signed keeps the text it was signed with (deal.snapshot.agreement).

const long = (v, max) => str(v, max);

/** The whole text as the editor sent it -> a clean { title, subtitle, recitals, sections }. Throws 400. */
export function cleanAgreementText(t) {
  if (!t || typeof t !== "object" || !Array.isArray(t.sections)) throw new HttpError(400, "bad_agreement");
  const text = {
    version: CURRENT_AGREEMENT,
    title: str(t.title, 200),
    subtitle: str(t.subtitle, 300),
    recitals: (Array.isArray(t.recitals) ? t.recitals : []).map((r) => long(r, 3000)).filter(Boolean).slice(0, 12),
    sections: t.sections.slice(0, 40).map((s, i) => ({
      n: String(i + 1),
      title: str(s?.title, 200),
      clauses: (Array.isArray(s?.clauses) ? s.clauses : []).slice(0, 40).map((c, j) => ({
        n: `${i + 1}.${j + 1}`,
        text: long(c?.text, 8000),
        sub: (Array.isArray(c?.sub) ? c.sub : []).slice(0, 12).map((x, k) => ({ n: SUB_LETTERS[k] || String(k + 1), text: long(x?.text, 4000) })).filter((x) => x.text),
      })).filter((c) => c.text),
    })).filter((s) => s.title && s.clauses.length),
  };
  if (!text.title || !text.sections.length) throw new HttpError(400, "bad_agreement");
  // numbers follow the order, also after empty clauses were dropped
  text.sections.forEach((s, i) => { s.n = String(i + 1); s.clauses.forEach((c, j) => { c.n = `${i + 1}.${j + 1}`; c.sub.forEach((x, k) => { x.n = SUB_LETTERS[k] || String(k + 1); }); }); });
  return text;
}
const SUB_LETTERS = ["א", "ב", "ג", "ד", "ה", "ו", "ז", "ח", "ט", "י", "יא", "יב"];

/** One deal's changes as the form sent them -> { overrides, extra, prevail } or null when there are none */
export function cleanAgreementEdits(a) {
  if (!a || typeof a !== "object") return null;
  const overrides = {};
  for (const [k, v] of Object.entries(a.overrides && typeof a.overrides === "object" ? a.overrides : {}).slice(0, 300)) {
    const text = long(v, 8000);
    if (k.length <= 20 && text) overrides[k] = text;
  }
  const extra = (Array.isArray(a.extra) ? a.extra : []).map((x) => long(x, 4000)).filter(Boolean).slice(0, 20);
  if (!Object.keys(overrides).length && !extra.length) return null;
  return { overrides, extra, prevail: a.prevail !== false };
}

export const SPECIAL_TITLE = "תנאים מיוחדים להזמנה זו";
const PREVAIL = "במקרה של סתירה בין האמור בסעיף זה לבין יתר הוראות ההסכם, יגבר האמור בסעיף זה.";

// the text with one deal's changes in it (text is changed in place)
function applyEdits(text, edits) {
  if (!edits) return text;
  for (const s of text.sections) {
    for (const c of s.clauses) {
      if (edits.overrides?.[c.n]) c.text = edits.overrides[c.n];
      for (const x of c.sub || []) if (edits.overrides?.[`${c.n}.${x.n}`]) x.text = edits.overrides[`${c.n}.${x.n}`];
    }
  }
  if (edits.extra?.length) {
    const n = text.sections.length + 1;
    const clauses = [...edits.extra, ...(edits.prevail !== false ? [PREVAIL] : [])];
    text.sections.push({ n: String(n), title: SPECIAL_TITLE, clauses: clauses.map((t, i) => ({ n: `${n}.${i + 1}`, text: t, sub: [] })) });
  }
  return text;
}

/** The text every new deal gets: the manager's edit of the current version, or the version as written. */
export const agreementBase = (settings, version = CURRENT_AGREEMENT) =>
  (version === CURRENT_AGREEMENT && settings?.agreement?.text?.sections?.length ? settings.agreement.text : AGREEMENTS[version]);

// v3 describes payments set one by one (date, amount, method each). Deals made before that keep the
// deposit % and equal monthly installments, which v2 describes.
export const agreementVersionFor = (deal) => (deal.data?.price?.payments?.length ? CURRENT_AGREEMENT : "v2");

const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const isoDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? String(v) : "");
const money = (v) => Math.round(num(v) * 100) / 100;

// The monthly service as the form sends it from the introductory price on (v 2): the introductory price
// with its switch date ({ until, price }, left out when it has no price) and the regular price
// ({ months: null, price }). -> [{ until, price }?, { months: null, price }?]
function introPeriods(list) {
  const all = Array.isArray(list) ? list.slice(0, 2) : [];
  const intro = all.find((x) => x && "until" in x);
  const regular = all.find((x) => x && !("until" in x));
  return [
    ...(money(intro?.price) > 0 ? [{ until: isoDate(intro.until), price: money(intro.price) }] : []),
    ...(money(regular?.price) > 0 ? [{ months: null, price: money(regular.price) }] : []),
  ];
}
const contact = (c = {}) => ({ name: str(c.name, 100), role: str(c.role, 100), phone: str(c.phone, 30), email: str(c.email, 160) });

// Normalizes what the sales form sent. Throws 400 on anything unusable.
export function cleanDealData(b, settings) {
  const p = b.project || {};
  const pr = b.price || {};
  const sv = b.service || {};
  const so = b.standingOrder || {};
  const a = b.appendix || {};
  const data = {
    project: {
      name: str(p.name, 160),
      summary: str(p.summary, 1200),
      // the spec is identified by its file (the PDF from Canva); its name comes from the file name
      specName: str(p.specName, 160),
      specVersion: str(p.specVersion, 40),
      specDate: str(p.specDate, 10) || israelDate(),
      specFileId: p.specFileId && /^[0-9a-f-]{36}$/i.test(p.specFileId) ? p.specFileId : null,
      // the file holds only the pages sales picked (Appendix B); these are their numbers in the original
      // Canva PDF and how many pages it had, to say so in the appendix. null: the whole file (older deals)
      specPages: Array.isArray(p.specPages) && p.specPages.length
        ? [...new Set(p.specPages.map((n) => Math.trunc(num(n))).filter((n) => n >= 1 && n <= 500))].sort((a, b) => a - b).slice(0, 100)
        : null,
      specPageCount: Math.trunc(num(p.specPageCount)) > 0 ? Math.min(500, Math.trunc(num(p.specPageCount))) : null,
      targetWeeks: Math.max(0, Math.trunc(num(p.targetWeeks))),
      kickoffNeeds: str(p.kickoffNeeds, 600),
    },
    price: {
      amount: Math.round(num(pr.amount) * 100) / 100,
      // the price before a discount, when sales gave one; `amount` is always the price after it
      listAmount: Math.round(num(pr.listAmount) * 100) / 100 || null,
      vatRate: num(pr.vatRate, settings.vatRate),
      depositPercent: num(pr.depositPercent, settings.depositPercent),
      installments: Math.min(36, Math.max(1, Math.trunc(num(pr.installments, 1)))),
      installmentDay: Math.min(28, Math.max(1, Math.trunc(num(pr.installmentDay, 1)))),
      balanceMethod: pr.balanceMethod === "checks" ? "checks" : "transfer",
      // every payment with its exact date, amount (before VAT) and method; the first is the deposit.
      // When set, it replaces the formula above (kept for deals made before it).
      ...(Array.isArray(pr.payments) && {
        payments: pr.payments.slice(0, 36).map((x) => ({
          date: /^\d{4}-\d{2}-\d{2}$/.test(String(x?.date || "")) ? x.date : "",
          amount: Math.round(num(x?.amount) * 100) / 100,
          method: PAYMENT_METHODS[x?.method] ? x.method : "",
        })),
        // checks: the day a courier collects them (optional)
        checksPickupDate: /^\d{4}-\d{2}-\d{2}$/.test(String(pr.checksPickupDate || "")) ? pr.checksPickupDate : "",
      }),
    },
    // v 2 (every deal from the introductory price on): no free period, the first charge is on the first
    // charge date, at the introductory price until its switch date and then at the regular price with no
    // end. Deals made before keep their periods counted in months and the service included in the project
    // price until the first charge date (standingOrder.startDate); includedMonths is kept only for deals
    // made before that (agreement v1). A deal moves to v 2 only when sales re-enters its monthly service.
    service: sv.v === 2 ? {
      enabled: sv.enabled !== false,
      v: 2,
      includedMonths: null,
      periods: introPeriods(sv.periods),
    } : {
      enabled: sv.enabled !== false,
      includedMonths: sv.includedMonths == null ? null : Math.max(0, Math.trunc(num(sv.includedMonths, 3))),
      periods: (sv.periods || []).slice(0, 4).map((x) => ({ months: x.months ? Math.trunc(num(x.months)) : null, price: Math.round(num(x.price) * 100) / 100 }))
        .filter((x) => x.price > 0),
    },
    standingOrder: (() => {
      // a first charge date sets the billing day; without one, the day asked for is used when the
      // project starts (api/_routes/sales/deals.js mark_project_started)
      const start = isoDate(so.startDate);
      // no monthly service, no standing order (the form hides its switch with the service, so it could
      // stay on: the client was then asked for a card)
      return { enabled: sv.enabled !== false && Boolean(so.enabled), startDate: start, dayOfMonth: chargeDayOf(start, so.dayOfMonth) };
    })(),
    appendix: {
      notIncluded: str(a.notIncluded, 2000),
      exclusivity: str(a.exclusivity, 300),
      stages: (a.stages || []).slice(0, 8).map((s) => ({
        name: str(s.name, 120), deliverable: str(s.deliverable, 400), testFiles: str(s.testFiles, 400),
        criteria: str(s.criteria, 600), target: str(s.target, 60),
      })).filter((s) => s.name || s.deliverable),
      testPeriodDays: Math.max(1, Math.trunc(num(a.testPeriodDays, 14))),
      hourlyRates: (Array.isArray(a.hourlyRates) ? a.hourlyRates : settings.hourlyRates || []).slice(0, 8)
        .map((r) => ({ role: str(r.role, 60), rate: Math.round(num(r.rate) * 100) / 100 })).filter((r) => r.role && r.rate > 0),
      serviceComponents: (a.serviceComponents || []).map((x) => str(x, 60)).filter(Boolean).slice(0, 8),
      liabilityCapIncluded: Math.round(num(a.liabilityCapIncluded) * 100) / 100,
      usersCount: str(a.usersCount, 60),
    },
  };
  if (!data.project.name) throw new HttpError(400, "bad_project_name");
  if (!(data.price.amount > 0)) throw new HttpError(400, "bad_price");
  // a "discount" that does not lower the price is no discount
  if (!(data.price.listAmount > data.price.amount)) data.price.listAmount = null;
  const pays = data.price.payments;
  if (pays) {
    if (!pays.length) throw new HttpError(400, "bad_payments");
    if (pays.some((x) => !x.date)) throw new HttpError(400, "bad_payment_date");
    if (pays.some((x) => !(x.amount > 0))) throw new HttpError(400, "bad_payment_amount");
    if (pays.some((x) => !x.method)) throw new HttpError(400, "bad_payment_method");
    const sum = pays.reduce((a, x) => a + Math.round(x.amount * 100), 0);
    if (sum !== Math.round(data.price.amount * 100)) throw new HttpError(400, "bad_payments_sum");
    if (!pays.some((x) => x.method === "check")) data.price.checksPickupDate = "";
  }
  if (data.service.enabled && !data.service.periods.length) throw new HttpError(400, "bad_service_periods");
  // the agreement (clause 6.2) names the date the monthly charge starts
  if (data.service.enabled && !data.standingOrder.startDate) throw new HttpError(400, "bad_first_charge_date");
  if (data.service.enabled && data.service.v === 2) {
    const intro = data.service.periods.find((p) => "until" in p);
    const regular = data.service.periods.find((p) => !("until" in p));
    // the introductory price needs the regular price after it, and a switch date after the first charge
    if (!regular) throw new HttpError(400, "bad_regular_price");
    if (intro && !intro.until) throw new HttpError(400, "bad_switch_date");
    if (intro && intro.until <= data.standingOrder.startDate) throw new HttpError(400, "bad_switch_date_order");
  }
  return data;
}

export function cleanClient(c = {}) {
  return {
    companyName: str(c.companyName, 160),
    taxId: str(c.taxId, 20),
    address: str(c.address, 200),
    signerName: str(c.signerName, 120),
    signerRole: str(c.signerRole, 80),
    email: str(c.email, 160),
    phone: str(c.phone, 30),
    accountingEmail: str(c.accountingEmail, 160),
    accountingName: str(c.accountingName, 120),
    // clause 4.2: who hands over changes and development requests and approves them for the client
    authorizedContact: contact(c.authorizedContact),
  };
}

// The order page: what was agreed, price, schedule, service. `from`: the approval date (or today)
export function buildOrder(deal, settings, from = israelDate()) {
  const d = deal.data;
  const schedule = paymentSchedule({
    price: d.price.amount, vatRate: d.price.vatRate, depositPercent: d.price.depositPercent,
    installments: d.price.installments, installmentDay: d.price.installmentDay, balanceMethod: d.price.balanceMethod,
    payments: d.price.payments,
  }, from);
  // with payments set one by one, the deposit's share is what its amount comes to
  const depositPercent = d.price.payments?.length && d.price.amount > 0
    ? Math.round((schedule.rows[0].before / d.price.amount) * 1000) / 10
    : d.price.depositPercent;
  const methods = new Set(schedule.rows.map((r) => r.method));
  const checks = schedule.rows.filter((r) => r.method === "check");
  return {
    number: deal.number,
    date: from,
    company: settings.company,
    client: deal.client,
    project: d.project,
    price: {
      amount: d.price.amount, vatRate: d.price.vatRate, total: schedule.total, depositPercent,   // whole shekels, as the schedule
      // the discount, when there is one: the price before it, how much and what share (all before VAT)
      ...(d.price.listAmount > d.price.amount && {
        listAmount: d.price.listAmount,
        discount: Math.round((d.price.listAmount - d.price.amount) * 100) / 100,
        discountPercent: Math.round((1 - d.price.amount / d.price.listAmount) * 1000) / 10,
      }),
    },
    balanceMethod: d.price.balanceMethod,
    schedule,
    // how to pay, frozen with the order: the bank account for transfers, and for checks how many, to whom,
    // and when the courier collects them (the client prepares each one at its amount including VAT)
    payInfo: {
      transfer: methods.has("transfer") || (!d.price.payments && d.price.balanceMethod !== "checks")
        ? { beneficiary: settings.bank.beneficiary, bank: settings.bank.bank, branch: settings.bank.branch, account: settings.bank.account }
        : null,
      checks: checks.length || (!d.price.payments && d.price.balanceMethod === "checks")
        ? { payee: settings.checks.payee, count: checks.length, pickupDate: d.price.checksPickupDate || "", pickupDays: settings.checks.pickupDays }
        : null,
      card: methods.has("card"),
    },
    service: {
      ...d.service,
      rows: servicePeriods(d.service, d.price.vatRate, d.standingOrder?.startDate),
      includes: d.appendix?.serviceComponents?.length ? d.appendix.serviceComponents : settings.service.includes,
    },
    standingOrder: d.standingOrder,
  };
}

// The monthly service's terms in a sentence, for the PDF and the emails (Hebrew): when the first charge is,
// and with an introductory price, which charges it is for. Only orders with the introductory price (their
// rows have a kind); orders made or frozen before keep their old wording, and get null.
export function serviceNote(order) {
  const rows = order.service?.enabled ? order.service.rows || [] : [];
  if (!rows.some((r) => r.kind)) return null;
  const dmy = (iso) => iso.split("-").reverse().join("/");
  const start = order.standingOrder?.startDate;
  const intro = rows.find((r) => r.kind === "intro");
  const regular = rows.find((r) => r.kind === "regular");
  return [
    start && `החיוב החודשי הראשון: ${dmy(start)}${order.standingOrder?.enabled ? ", בהוראת קבע בכרטיס אשראי" : ""}.`,
    intro && regular?.from && `חיוב שמועדו לפני ${dmy(regular.from)} הוא במחיר ההיכרות, וחיוב שמועדו ב-${dmy(regular.from)} או אחריו במחיר הקבוע, ללא הגבלת זמן.`,
  ].filter(Boolean).join(" ") || null;
}

// How to pay, as plain lines for the PDF and the emails (the client page says the same in its own layout).
// Orders frozen before payInfo existed get null, and their old wording stays.
export function payInstructions(order) {
  const p = order.payInfo;
  if (!p) return null;
  const dmy = (iso) => String(iso).slice(0, 10).split("-").reverse().join("/");
  const nis = (n) => `${Number(n).toLocaleString("en-US", { minimumFractionDigits: Number(n) % 1 ? 2 : 0, maximumFractionDigits: 2 })} ₪`;
  const lines = [];
  if (p.transfer) {
    const b = p.transfer;
    lines.push(`העברה בנקאית: מוטב ${b.beneficiary}${b.bank ? `, בנק ${b.bank}` : ""}${b.branch ? `, סניף ${b.branch}` : ""}${b.account ? `, חשבון ${b.account}` : ""}. אסמכתה: מספר הזמנה ${order.number}.`);
  }
  if (p.checks) {
    const checks = order.schedule.rows.filter((r) => r.method === "check");
    lines.push(`שיקים: נא להכין מראש ${checks.length === 1 ? "שיק אחד" : `${checks.length} שיקים`} לפקודת ${p.checks.payee}, כל שיק על הסכום כולל מע"מ ובתאריך שבטבלה: ${checks.map((r) => `${dmy(r.date)} · ${nis(r.total)}`).join("; ")}.`
      + (p.checks.pickupDate ? ` שליח יאסוף את השיקים ב-${dmy(p.checks.pickupDate)}.` : ` נתאם איתכם את איסוף השיקים בתוך ${p.checks.pickupDays} ימי עסקים מהחתימה.`));
  }
  if (p.card) lines.push("כרטיס אשראי: לקראת מועד התשלום נשלח אליכם קישור מאובטח לתשלום.");
  return lines;
}

// Per-deal values in the agreement's text. {{firstChargeDate}}: the first charge date (v2 clause 6.2, and
// texts saved before the others). In v3, clauses 6.2, 6.3 and 12.3 say when the service starts being
// charged: from the introductory price on (service v 2) there is no free period, and 6.2 names the switch
// date when there is one; deals made before keep the service included in the project price until the
// first charge, word for word as they were sent.
export function serviceTerms(service, startDate) {
  const dmy = (iso) => iso.split("-").reverse().join("/");
  const date = startDate ? dmy(startDate) : "במועד שהחברה תודיע עליו בכתב";
  if (!introPricing(service)) {
    return {
      firstChargeDate: date,
      serviceStart: `החיוב החודשי יתחיל ב-${date}, ועד אז השירות כלול במחיר הפרויקט.`,
      aiReviewIncluded: ", לרבות בתקופה שעד תחילת החיוב החודשי",
      liabilityIncluded: ", ובתקופה שעד תחילת החיוב החודשי – על הסכום שנקבע לכך בנספח ההזמנה",
    };
  }
  // the switch date only with the service on (the form keeps what was typed while it is off)
  const intro = service.enabled ? (service.periods || []).find((p) => p.until) : null;
  return {
    firstChargeDate: date,
    serviceStart: `החיוב החודשי יתחיל ב-${date}.${intro
      ? ` חיוב שמועדו לפני ${dmy(intro.until)} יהיה במחיר ההיכרות, וחיוב שמועדו ב-${dmy(intro.until)} או אחריו יהיה במחיר הקבוע, כמפורט בנספח ההזמנה.`
      : ""}`,
    aiReviewIncluded: "",
    liabilityIncluded: "",
  };
}

// The agreement with its parties and Appendix A, ready to render
export function buildAgreement(deal, settings, version = agreementVersionFor(deal)) {
  const c = deal.client;
  const a = deal.data.appendix;
  const values = serviceTerms(deal.data.service, deal.data.standingOrder?.startDate);
  const fill = (s) => String(s).replace(/\{\{(firstChargeDate|serviceStart|aiReviewIncluded|liabilityIncluded)\}\}/g, (m, k) => values[k]);
  const custom = version === CURRENT_AGREEMENT && settings?.agreement?.text?.sections?.length ? settings.agreement : null;
  const text = applyEdits(JSON.parse(fill(JSON.stringify(agreementBase(settings, version)))), deal.data.agreement);
  const authorized = c.authorizedContact?.name || c.authorizedContact?.email ? c.authorizedContact : a.authorizedContact || {};
  const ours = a.companyContact?.name || a.companyContact?.email ? a.companyContact : settings.companyContact || {};
  const rates = a.hourlyRates?.length ? a.hourlyRates : a.hourlyRate ? [{ role: "", rate: a.hourlyRate }] : [];
  return {
    version,
    // the day a manager last changed the general text, or this deal's own text: printed next to the version
    ...((custom?.updatedAt || deal.data.agreement) && { revision: [custom?.updatedAt ? String(custom.updatedAt).slice(0, 10) : null, deal.data.agreement ? "מותאם להזמנה" : null].filter(Boolean).join(" · ") }),
    title: text.title,
    subtitle: text.subtitle,
    parties: {
      company: `${settings.company.name}, ח.פ ${settings.company.taxId}, ${settings.company.address} (להלן: "החברה")`,
      client: `${c.companyName || c.signerName}${c.taxId ? `, ח.פ / ע.מ ${c.taxId}` : ""}${c.address ? `, ${c.address}` : ""} (להלן: "הלקוח")`,
    },
    recitals: text.recitals,
    sections: text.sections,
    appendix: {
      contacts: [
        ["איש הקשר המוסמך מטעם הלקוח (סעיף 4.2)", fmtContact(authorized)],
        ["איש קשר להנהלת חשבונות מטעם הלקוח", fmtContact(a.accountingContact?.name || a.accountingContact?.email ? a.accountingContact : { name: c.accountingName, email: c.accountingEmail })],
        ["איש קשר מטעם החברה", fmtContact(ours)],
      ],
      scope: [
        ["לא כלול (מעבר לכל מה שאינו באפיון המאושר)", a.notIncluded || "—"],
        ["בלעדיות (סעיף 10.6)", a.exclusivity || "לא בלעדי"],
      ],
      stages: a.stages || [],
      testPeriodDays: a.testPeriodDays || 14,
      hourlyRates: rates,
      balanceMethod: deal.data.price.balanceMethod,
      bankAccount: [settings.bank.bank, settings.bank.branch, settings.bank.account].filter(Boolean).join(" · "),
      serviceComponents: a.serviceComponents?.length ? a.serviceComponents : settings.service.includes,
      liabilityCapIncluded: a.liabilityCapIncluded,
      operation: [
        ["מספר משתמשים / תחנות (סעיף 10.2)", a.usersCount || "—"],
      ],
    },
    companySigner: { name: settings.signer.name, role: settings.signer.role, signatureFileId: settings.signer.signatureFileId || null },
  };
}

function fmtContact(c = {}) {
  return [c.name, c.role, c.phone, c.email].filter(Boolean).join(" · ") || "—";
}

// Canonical JSON (sorted keys) for the hash
const canonical = (v) => Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`
    : JSON.stringify(v ?? null);

export const snapshotHash = (snapshot) => createHash("sha256").update(canonical(snapshot)).digest("hex");
