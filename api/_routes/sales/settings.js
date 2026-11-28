// GET/PUT /api/sales/settings   admin: company details, bank, signer, VAT, calendar hours...
// PUT takes the whole object (as GET returned it, edited). Defaults: api/_lib/sales.js DEFAULT_SETTINGS.
import { HttpError, json, readJson, route } from "../../_lib/http.js";
import { requireManager, requireSales } from "../../_lib/auth.js";
import { DEFAULT_SETTINGS, getSettings, isEmail, saveSettings } from "../../_lib/sales.js";
import { availabilityUsers, calendarBusy, calendarUser, calendarVia } from "../../_lib/calendar.js";
import { smsConfigured } from "../../_lib/sms.js";

export default route(["GET", "PUT"], async (req, res) => {
  // the forms read the settings (prices, contacts); changing them is a manager's
  if (req.method === "GET") requireSales(req); else requireManager(req);
  if (req.method === "GET") {
    const q = new URL(req.url, "http://x").searchParams;
    const settings = await getSettings();
    // are the availability calendars reachable (directly with Google, or through Toro)?
    let calendar = null;
    if (q.get("check")) {
      const r = await calendarBusy(settings, new Date().toISOString(), new Date(Date.now() + 3600e3).toISOString());
      calendar = { connected: r.ok, error: r.ok ? null : r.error, via: calendarVia(), user: calendarUser(settings), availability: availabilityUsers(settings) };
    }
    const { agreement: _text, ...shown } = settings;   // the agreement's text has its own screen (sales/agreement)
    return json(res, 200, { settings: shown, defaults: DEFAULT_SETTINGS, calendar, sms: smsConfigured() });
  }
  const b = await readJson(req, 256 * 1024);
  const s = b.settings;
  if (!s || typeof s !== "object") throw new HttpError(400, "bad_settings");
  if (!isEmail(s.officeEmail)) throw new HttpError(400, "bad_office_email");
  // empty = the deal emails are copied to the office email
  if (s.dealsEmail && !isEmail(s.dealsEmail)) throw new HttpError(400, "bad_deals_email");
  if (s.calendar?.invitees !== undefined && (!Array.isArray(s.calendar.invitees) || !s.calendar.invitees.every(isEmail)))
    throw new HttpError(400, "bad_invitee");
  if (s.calendar?.availability !== undefined && (!Array.isArray(s.calendar.availability) || !s.calendar.availability.every(isEmail)))
    throw new HttpError(400, "bad_availability");
  const vat = Number(s.vatRate);
  if (!(vat >= 0 && vat <= 50)) throw new HttpError(400, "bad_vat");
  await saveSettings(s);
  json(res, 200, { settings: await getSettings() });
});
