// The deal form's monthly service (Deals.jsx). From the introductory price on (service.v 2) the form edits
// two prices: an introductory one with its switch date, and the regular one with no end; the first charge
// date (standingOrder.startDate) has no default, sales picks it in every deal. Deals made before keep their
// periods counted in months, and the service included in the project price until the first charge, until
// sales re-enters their service (introFromLegacy): a deal already sent never changes its terms by itself.
// No imports: tests/service-pricing.test.mjs runs this under Node.

const amount = (v) => Number(v) || 0;

// with the introductory price (the server's introPricing, api/_lib/sales-calc.js)
export const isIntro = (service) => service?.v === 2;

// The two slots the form edits, from periods as the server keeps them ([{ until, price }?, { months: null, price }?]):
// [{ until, price }, { months: null, price }], with empty strings for what is not set
export function introSlots(periods) {
  const list = Array.isArray(periods) ? periods : [];
  const intro = list.find((p) => p && "until" in p);
  const regular = list.find((p) => p && !("until" in p));
  return [
    { until: intro?.until || "", price: amount(intro?.price) > 0 ? String(intro.price) : "" },
    { months: null, price: amount(regular?.price) > 0 ? String(regular.price) : "" },
  ];
}

// A deal made before, re-entered by sales. Its prices carry over when they say the same thing in two prices
// (one open-ended price; or one price for some months and then an open-ended one, whose switch date sales
// then picks); any other shape starts empty for sales to re-enter, and nothing is dropped unless they save.
// -> { service: the service as the form edits it from now on, carried: the prices came over, months: how many
//      months the first price used to last (null when it had no end) }
export function introFromLegacy(service) {
  const paid = (service?.periods || []).filter((p) => amount(p.price) > 0);
  let periods = introSlots([]);
  let carried = false;
  let months = null;
  if (paid.length === 1 && !paid[0].months) {
    periods = introSlots([{ months: null, price: paid[0].price }]);
    carried = true;
  } else if (paid.length === 2 && paid[0].months && !paid[1].months) {
    periods = introSlots([{ until: "", price: paid[0].price }, { months: null, price: paid[1].price }]);
    carried = true;
    months = Number(paid[0].months);
  }
  return { service: { enabled: service?.enabled !== false, v: 2, periods }, carried, months };
}

// What stops a deal with the introductory price from being saved, as a code the form words; null when nothing
// does. The server checks the same (api/_lib/deal.js cleanDealData).
export function introProblem(service, startDate) {
  if (!service?.enabled || !isIntro(service)) return null;
  const [intro, regular] = introSlots(service.periods);
  if (!startDate) return "first_charge_date";
  if (!(amount(regular.price) > 0)) return "regular_price";
  if (amount(intro.price) > 0 && !intro.until) return "switch_date";
  if (amount(intro.price) > 0 && intro.until <= startDate) return "switch_date_order";
  return null;
}

// The service the live preview can show: the order is computed by the server, which refuses what is not
// complete yet, so an incomplete service is shown as none until it is
export function previewService(service, startDate) {
  if (!service?.enabled || !startDate) return { ...service, enabled: false };
  if (!isIntro(service)) return service;
  const [intro, regular] = introSlots(service.periods);
  if (!(amount(regular.price) > 0)) return { ...service, enabled: false };
  const introOk = amount(intro.price) > 0 && intro.until && intro.until > startDate;
  return { ...service, periods: introOk ? [intro, regular] : [regular] };
}

// the price with VAT, in whole agorot as the server (api/_lib/sales-calc.js withVat)
export function withVat(price, rate) {
  const a = Math.round(amount(price) * 100);
  return (a + Math.round((a * amount(rate)) / 100)) / 100;
}
