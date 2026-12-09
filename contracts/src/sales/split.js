// The payment schedule's quick split (Deals.jsx). Amounts are before VAT; the maths is in agorot.
export const todayIL = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Jerusalem" });
export const agorot = (v) => Math.round(Number(v || 0) * 100);
const isoAddDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const isoAddMonths = (iso, k) => {
  const [y, m, day] = iso.split("-").map(Number);
  const last = new Date(Date.UTC(y, m - 1 + k + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + k, Math.min(day, last), 12)).toISOString().slice(0, 10);
};
// three working days from today, skipping Friday and Saturday (holidays are the salesperson's call)
export const soonWorkday = () => { let d = todayIL(); let n = 3; while (n > 0) { d = isoAddDays(d, 1); const w = new Date(`${d}T12:00:00Z`).getUTCDay(); if (w !== 5 && w !== 6) n--; } return d; };
// Pro Algorithm's default terms by the price before VAT: up to 70,000 all of it up front; up to 100,000 50% and
// one payment after a month; up to 150,000 40% and two of 30%; above that 40% and three of 20%, a month apart.
const TIERS = [[70000, 100, 0], [100000, 50, 1], [150000, 40, 2], [Infinity, 40, 3]];
export const tierFor = (amount) => {
  const [, depositPercent, count] = TIERS.find(([max]) => (Number(amount) || 0) <= max);
  return { depositUnit: "percent", depositPercent, count };
};
// the split still has the default terms of this price (nobody changed the deposit or the number of payments)
export const isTier = (s, amount) => {
  const d = tierFor(amount);
  return s.depositUnit === "percent" && Number(s.depositPercent) === d.depositPercent && Number(s.count) === d.count;
};
export const blankSplit = (price = {}) => {
  const depositDate = soonWorkday();
  return {
    ...tierFor(price.amount), depositAmount: "", depositDate, depositMethod: "transfer",
    firstDate: isoAddMonths(depositDate, 1), method: price.balanceMethod === "checks" ? "check" : "transfer",
  };
};
// the deposit in agorot: a share of the price (whole shekels) or the amount sales typed, never above the price
export const splitDeposit = (total, s) => Math.min(total, s.depositUnit === "amount"
  ? Math.max(0, agorot(s.depositAmount))
  : Math.round((total * Number(s.depositPercent || 0)) / 10000) * 100);
// deposit + equal monthly payments in whole shekels, the remainder on the last one
export function splitPayments(amount, s) {
  const total = agorot(amount);
  const deposit = splitDeposit(total, s);
  const n = Math.max(0, Math.min(35, Math.trunc(Number(s.count) || 0)));
  const rest = total - deposit;
  const each = n ? Math.floor(rest / n / 100) * 100 : 0;
  const rows = [{ date: s.depositDate, amount: (n ? deposit : total) / 100, method: s.depositMethod }];
  for (let i = 0; i < n; i++) rows.push({ date: isoAddMonths(s.firstDate, i), amount: (i === n - 1 ? rest - each * (n - 1) : each) / 100, method: s.method });
  return rows;
}

// enough to fill the table from
export const splitReady = (amount, s) => agorot(amount) > 0 && Boolean(s.depositDate) && !(Number(s.count) > 0 && !s.firstDate) && !(s.depositUnit === "amount" && !(Number(s.depositAmount) > 0));
// two tables with the same payments ("500" typed and 500 worked out are the same amount)
export const paymentsSig = (rows) => JSON.stringify(rows.map((p) => [p.date, agorot(p.amount), p.method]));
// the quick split a table was made with, or the closest to it, so changing one field starts from what is there
export function splitFrom(rows, amount, legacy) {
  const s = blankSplit(legacy);
  if (!rows.length) return s;
  const [dep, next] = rows;
  const total = agorot(amount); const deposit = agorot(dep.amount);
  const pct = total ? Math.round((deposit / total) * 100) : 0;
  const whole = splitDeposit(total, { depositUnit: "percent", depositPercent: pct }) === deposit;
  return {
    ...s, depositDate: dep.date, depositMethod: dep.method, count: rows.length - 1,
    ...(next && (whole ? { depositUnit: "percent", depositPercent: pct } : { depositUnit: "amount", depositAmount: deposit / 100 })),
    ...(next && { firstDate: next.date, method: next.method }),
  };
}
// a price and payments the server takes (the checks of cleanDealData in api/_lib/deal.js)
export const paymentsReady = ({ amount, payments }) => agorot(amount) > 0 && payments.length > 0
  && payments.every((p) => p.date && agorot(p.amount) > 0 && p.method)
  && payments.reduce((a, p) => a + agorot(p.amount), 0) === agorot(amount);
