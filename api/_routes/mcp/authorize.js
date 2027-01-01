// /api/mcp/authorize   the page a person sees when they connect Claude: sign in, see what it will be able to do,
// approve. GET shows it; POST is the form. Every approval takes the password, so there is nothing to forge.
import { HttpError, route } from "../../_lib/http.js";
import { requireAdminConfigured } from "../../_lib/auth.js";
import { readForm } from "../../_lib/mcp/body.js";
import { baseUrl, crmLoginAllowed, readOnly, requireEnabled, resourceUrl } from "../../_lib/mcp/config.js";
import { approve, AUTHORIZE_FIELDS, backTo, checkAuthorize } from "../../_lib/mcp/oauth.js";
import { signIn } from "../../_lib/mcp/identity.js";

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const ERRORS = {
  bad_credentials: "שם המשתמש או הסיסמה לא נכונים.",
  too_many_attempts: "יותר מדי ניסיונות. אפשר לנסות שוב בעוד רבע שעה.",
  name_missing: "צריך למלא שם, כדי שיהיה רשום מי ביצע כל פעולה.",
  crm_unavailable: "ה-CRM לא עונה כרגע. נסו שוב בעוד דקה.",
  crm_login_off: "כניסה עם משתמש ה-CRM עוד לא פתוחה.",
};
const STOPPED = {
  invalid_client: "הבקשה לא הגיעה מ-Claude, או שהיא ישנה. נסו להתחבר שוב מתוך Claude.",
  invalid_redirect_uri: "הכתובת שאליה מבקשים לחזור אינה של Claude, ולכן החיבור נעצר.",
  not_configured: "המערכת עוד לא הוגדרה בשרת.",
};

function send(res, status, body, formAction = "") {
  res.statusCode = status;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", `default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' ${formAction}`.trim());
  res.end(`<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>חיבור Claude · פרו אלגוריתם</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px;background:#f4f6f9;color:#0f172a;font:16px/1.55 system-ui,-apple-system,"Segoe UI",Arial,sans-serif}
main{width:100%;max-width:440px;background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:28px 24px}h1{font-size:22px;line-height:1.3;margin:0 0 6px}p{margin:0 0 14px;color:#475569}
label{display:block;font-weight:600;margin:14px 0 5px}input[type=text],input[type=password]{width:100%;font:inherit;padding:10px 12px;border:1px solid #94a3b8;border-radius:8px;background:#fff;color:inherit}
input:focus-visible,button:focus-visible{outline:3px solid #93c5fd;outline-offset:1px}fieldset{border:0;padding:0;margin:18px 0 0}legend{font-weight:600;padding:0;margin-bottom:6px}
.opt{display:flex;gap:10px;align-items:flex-start;font-weight:400;margin:8px 0}.opt input{margin:6px 0 0;flex:none}.opt small,.hint{display:block;color:#475569;font-size:14px}
.err{background:#fef2f2;border:1px solid #fecaca;color:#991b1b;border-radius:8px;padding:10px 12px;margin:0 0 14px}.row{display:flex;gap:10px;margin-top:22px}
button{font:inherit;font-weight:600;border-radius:8px;padding:11px 18px;cursor:pointer;border:1px solid #1d4ed8;background:#1d4ed8;color:#fff;flex:1}button.no{background:#fff;color:#0f172a;border-color:#94a3b8;flex:none}
</style></head><body><main>${body}</main></body></html>`);
}

function form(res, p, r, status = 200, error = "", typed = {}) {
  const to = r.local ? "תוכנה על המחשב הזה" : r.redirect.hostname;
  const write = typed.can_write !== "0";
  const crm = crmLoginAllowed();
  send(res, status, `<h1>לחבר את ${esc(r.client.name)} למערכת של פרו אלגוריתם?</h1>
<p>אחרי האישור חוזרים אל <b dir="ltr">${esc(to)}</b>. אם לא אתם התחלתם את החיבור, סגרו את העמוד.</p>
${error ? `<div class="err" role="alert">${esc(ERRORS[error] || "משהו השתבש. נסו שוב.")}</div>` : ""}
<form method="post" action="/api/mcp/authorize">
${AUTHORIZE_FIELDS.map((k) => (p[k] ? `<input type="hidden" name="${k}" value="${esc(p[k])}">` : "")).join("")}
${crm ? `<fieldset><legend>נכנסים בתור</legend>
<label class="opt"><input type="radio" name="as" value="admin"${typed.as !== "crm" ? " checked" : ""}><span>מנהל המערכת<small>הכול: עסקאות, גבייה, הוראות קבע וחוזים</small></span></label>
<label class="opt"><input type="radio" name="as" value="crm"${typed.as === "crm" ? " checked" : ""}><span>איש מכירות, עם המשתמש של ה-CRM<small>איפיונים ועסקאות בלבד</small></span></label></fieldset>` : ""}
<label for="user">שם משתמש</label><input id="user" name="user" type="text" dir="ltr" autocomplete="username" required value="${esc(typed.user)}">
<label for="password">סיסמה</label><input id="password" name="password" type="password" dir="ltr" autocomplete="current-password" required>
<label for="name">השם שלך</label><input id="name" name="name" type="text" autocomplete="name" maxlength="60" value="${esc(typed.name)}"${crm ? "" : " required"}><span class="hint">${crm ? "למנהל המערכת: " : ""}יירשם ליד כל שינוי ש-Claude יעשה בשמך.</span>
<fieldset><legend>מה מותר ל-Claude</legend>
${readOnly() ? '<p>כרגע פתוחה צפייה בלבד.</p><input type="hidden" name="can_write" value="0">' : `<label class="opt"><input type="radio" name="can_write" value="1"${write ? " checked" : ""}><span>לראות ולעדכן<small>שליחה ללקוח, חיוב, ביטול ומחיקה יבקשו אישור נוסף בכל פעם</small></span></label>
<label class="opt"><input type="radio" name="can_write" value="0"${write ? "" : " checked"}><span>רק לראות</span></label>`}</fieldset>
<div class="row"><button type="submit" name="decision" value="approve">להתחבר ולאשר</button><button class="no" type="submit" name="decision" value="deny" formnovalidate>ביטול</button></div>
</form>`, r.redirect.origin);
}

function back(res, url) {
  res.statusCode = 303;
  res.setHeader("Location", url);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.end();
}

export default route(["GET", "POST"], async (req, res) => {
  requireEnabled();
  let p, r;
  try {
    requireAdminConfigured();
    p = req.method === "POST" ? await readForm(req) : Object.fromEntries(new URL(req.url, "http://x").searchParams);
    r = checkAuthorize(p, resourceUrl(req));
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    return send(res, err.status, `<h1>אי אפשר להתחבר</h1><p>${esc(STOPPED[err.code] || "משהו בבקשה לא תקין. נסו להתחבר שוב מתוך Claude.")}</p>`);
  }
  const iss = baseUrl(req);
  if (r.error) return back(res, backTo(p.redirect_uri, { error: r.error, state: p.state, iss }));
  if (req.method === "GET") return form(res, p, r);
  if (p.decision !== "approve") return back(res, backTo(p.redirect_uri, { error: "access_denied", state: p.state, iss }));
  try {
    const who = await signIn(req, { as: p.as === "crm" ? "crm" : "admin", user: p.user, password: p.password, name: p.name });
    const code = await approve(p, r.client, who, p.can_write === "1" && !readOnly(), resourceUrl(req));
    return back(res, backTo(p.redirect_uri, { code, state: p.state, iss }));
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    return form(res, p, r, err.status, err.code, p);
  }
});
