import React, { useEffect, useRef, useState } from "react";
import { Eye, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { api, errorText, isEmail, mobileIL } from "@/sales/lib";
import { crmPrefill, crmTicket } from "@/sales/embed";
import { t } from "@/i18n";

// Who is working here: the admin, or the sales person who came from the CRM (with the email the CRM has for
// them). Asked once per page load.
let mePromise = null;
export function useMe() {
  const [me, setMe] = useState(null);
  useEffect(() => {
    mePromise ||= api("auth/session").catch(() => null);
    let on = true;
    mePromise.then((v) => { if (on) setMe(v); });
    return () => { on = false; };
  }, []);
  return me;
}

// ---- Who gets the link: the client's addresses and mobiles, a copy to the sender ----
// The admin sign-in is shared, so there "me" is the address this browser remembers; from the CRM it is the
// sales person's own address.
const ME_KEY = "sales.myEmail";
const storedMe = () => { try { return localStorage.getItem(ME_KEY) || ""; } catch { return ""; } };
const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

/** known: what the CRM knows about the client ({ emails, phones }), next to the main ones in the form */
export function blankSend(known = crmPrefill()) {
  return {
    main: true,                                                                  // the client's main address
    more: [...new Set((known.emails || []).filter(isEmail))].map((v) => ({ v, on: false })),
    addEmail: "",
    self: true, me: storedMe(),
    smsMain: true,                                                               // the client's main mobile
    phones: [...new Set((known.phones || []).map(mobileIL).filter(Boolean))].map((v) => ({ v, on: false })),
    addPhone: "",
  };
}

/** -> { to, cc, sms, skipMain } for the API, or { error }.
 *  email, phone: the main ones (the form's fields); mail: is an email going out at all; myEmail: from the session */
export function sendBody(s, { email, phone, mail = true, smsReady = true, myEmail = "" }) {
  const out = { to: [], cc: [], sms: [], skipMain: false };
  if (mail) {
    out.to = s.more.filter((x) => x.on && !same(x.v, email)).map((x) => x.v);
    out.skipMain = !s.main;
    if (!(s.main && isEmail(email)) && !out.to.length) return { error: t("בחרו לפחות כתובת מייל אחת של הלקוח") };
    if (s.self) {
      const me = (myEmail || s.me).trim();
      if (!isEmail(me)) return { error: t("כדי לשלוח עותק אליך צריך את האימייל שלך") };
      if (!myEmail) { try { localStorage.setItem(ME_KEY, me); } catch { /* private window: asked again next time */ } }
      out.cc = [me];
    }
  }
  if (smsReady) {
    const main = mobileIL(phone);
    out.sms = [...new Set([...(s.smsMain && main ? [main] : []), ...s.phones.filter((x) => x.on).map((x) => x.v)])];
  }
  return out;
}

const Tick = ({ checked, onChange, children, onRemove, removeLabel }) => (
  <span className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm ${checked ? "border-primary/50 bg-primary/5" : "border-border bg-background"}`}>
    <label className="flex cursor-pointer items-center gap-2">
      <Checkbox checked={checked} onCheckedChange={(v) => onChange(v === true)} />
      <span dir="ltr">{children}</span>
    </label>
    {onRemove && <button type="button" onClick={onRemove} aria-label={removeLabel} className="text-muted-foreground hover:text-foreground"><X className="h-3.5 w-3.5" /></button>}
  </span>
);

/** The checkboxes. mail: show the email part; email, phone: the main ones; smsReady: can text messages go out */
export function SendFields({ s, onChange, email, phone, mail = true, smsReady, me }) {
  const set = (patch) => onChange({ ...s, ...patch });
  const more = s.more.filter((x) => !same(x.v, email));
  const mainPhone = mobileIL(phone);
  const phones = s.phones.filter((x) => x.v !== mainPhone);
  const myEmail = me?.crm ? me.email : "";
  const addEmail = () => {
    const v = s.addEmail.trim();
    if (!isEmail(v)) return;
    set({ addEmail: "", more: s.more.some((x) => same(x.v, v)) ? s.more.map((x) => (same(x.v, v) ? { ...x, on: true } : x)) : [...s.more, { v, on: true, added: true }] });
  };
  const addPhone = () => {
    const v = mobileIL(s.addPhone);
    if (!v) return;
    set({ addPhone: "", phones: s.phones.some((x) => x.v === v) ? s.phones.map((x) => (x.v === v ? { ...x, on: true } : x)) : [...s.phones, { v, on: true, added: true }] });
  };
  const onEnter = (fn) => (e) => { if (e.key === "Enter") { e.preventDefault(); fn(); } };
  return (
    <div className="space-y-4">
      {mail && (
        <div className="space-y-2">
          <p className="text-sm font-medium">{t("לאילו כתובות לשלוח")}</p>
          <div className="flex flex-wrap gap-2">
            {isEmail(email)
              ? <Tick checked={s.main} onChange={(v) => set({ main: v })}>{email}</Tick>
              : <span className="text-sm text-muted-foreground">{t("אין עדיין אימייל ראשי ללקוח")}</span>}
            {more.map((x) => (
              <Tick key={x.v} checked={x.on} onChange={(v) => set({ more: s.more.map((y) => (y.v === x.v ? { ...y, on: v } : y)) })}
                onRemove={x.added ? () => set({ more: s.more.filter((y) => y.v !== x.v) }) : undefined} removeLabel={t("הסרת {v}", { v: x.v })}>{x.v}</Tick>
            ))}
          </div>
          <div className="flex max-w-md gap-2">
            <Input value={s.addEmail} onChange={(e) => set({ addEmail: e.target.value })} onKeyDown={onEnter(addEmail)} type="email" dir="ltr" placeholder="name@company.com" aria-label={t("כתובת מייל נוספת")} />
            <Button type="button" variant="outline" onClick={addEmail} disabled={!isEmail(s.addEmail.trim())} className="shrink-0"><Plus className="ms-1 h-4 w-4" />{t("הוספת כתובת")}</Button>
          </div>
          <label className="flex items-center gap-3 pt-1 text-sm">
            <Switch checked={s.self} onCheckedChange={(v) => set({ self: v })} />{t("שלח לעצמי")}
            {s.self && myEmail && <span className="text-muted-foreground" dir="ltr">{myEmail}</span>}
          </label>
          {s.self && !myEmail && (
            <Input value={s.me} onChange={(e) => set({ me: e.target.value })} type="email" dir="ltr" className="max-w-md"
              placeholder={t("האימייל שלך, למשל sharon@pro-algo.com")} aria-label={t("האימייל שלך")} />
          )}
          {s.self && me?.crm && !myEmail && <p className="text-xs text-muted-foreground">{t("ב-CRM לא שמור לך אימייל. הזינו אותו כאן, או בקשו להוסיף אותו בניהול הצוות.")}</p>}
        </div>
      )}
      <div className="space-y-2">
        <p className="text-sm font-medium">{t("לאילו מספרים לשלוח SMS עם הקישור")}</p>
        {!smsReady ? <p className="text-sm text-muted-foreground">{t("שליחת SMS עוד לא הוגדרה בשרת.")}</p> : (
          <>
            <div className="flex flex-wrap gap-2">
              {mainPhone
                ? <Tick checked={s.smsMain} onChange={(v) => set({ smsMain: v })}>{mainPhone}</Tick>
                : <span className="text-sm text-muted-foreground">{t("אין עדיין טלפון נייד ללקוח")}</span>}
              {phones.map((x) => (
                <Tick key={x.v} checked={x.on} onChange={(v) => set({ phones: s.phones.map((y) => (y.v === x.v ? { ...y, on: v } : y)) })}
                  onRemove={x.added ? () => set({ phones: s.phones.filter((y) => y.v !== x.v) }) : undefined} removeLabel={t("הסרת {v}", { v: x.v })}>{x.v}</Tick>
              ))}
            </div>
            <div className="flex max-w-md gap-2">
              <Input value={s.addPhone} onChange={(e) => set({ addPhone: e.target.value })} onKeyDown={onEnter(addPhone)} type="tel" dir="ltr" placeholder="05X-XXXXXXX" aria-label={t("מספר נייד נוסף")} />
              <Button type="button" variant="outline" onClick={addPhone} disabled={!mobileIL(s.addPhone)} className="shrink-0"><Plus className="ms-1 h-4 w-4" />{t("הוספת מספר")}</Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** "Send to the client" for a document that already exists: pick the addresses and the mobiles, then send.
 *  send(body) -> a promise; body is { to, cc, sms, skipMain, emailOff } */
export function SendDialog({ title, email, phone, smsReady, onClose, send }) {
  const me = useMe();
  const [s, setS] = useState(blankSend);
  const [mail, setMail] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = async () => {
    const b = sendBody(s, { email, phone, mail, smsReady, myEmail: me?.crm ? me.email : "" });
    if (b.error) return setError(b.error);
    if (!mail && !b.sms.length) return setError(t("בחרו כתובת מייל או מספר טלפון"));
    setError("");
    setBusy(true);
    try { await send({ ...b, emailOff: !mail }); onClose(); } catch (e) { setBusy(false); setError(errorText(e)); }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent dir="rtl" className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogTitle className="pr-8">{title}</DialogTitle>
        <DialogDescription>{t("הלקוח מקבל את הקישור לעמוד שלו.")}</DialogDescription>
        <label className="flex items-center gap-3 text-sm"><Switch checked={mail} onCheckedChange={setMail} />{t("לשלוח מייל עם הקישור")}</label>
        <SendFields s={s} onChange={setS} email={email} phone={phone} mail={mail} smsReady={smsReady} me={me} />
        {error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>{t("ביטול")}</Button>
          <Button type="button" onClick={go} disabled={busy}>{busy ? t("שולח...") : t("שליחה")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ---- The client's page, as the client will see it ----
// A document not saved yet: the page opens at /<kind>/preview and gets what to show from here (view, the
// answer of POST ...?preview). A saved one: its own link with peek=1, which does not count as the client's visit.
export function PreviewDialog({ kind, view, url, onClose }) {
  const frame = useRef(null);
  const [wide, setWide] = useState(true);
  const ticket = crmTicket();
  const hash = ticket ? `#ct=${encodeURIComponent(ticket)}` : "";
  const src = url ? `${new URL(url).pathname}?peek=1${hash}` : `/${kind}/preview${hash}`;
  useEffect(() => {
    if (!view) return undefined;
    // the page says when it is ready, and gets the view then (and again if it reloads)
    const onMsg = (e) => {
      if (e.origin !== window.location.origin || e.data?.source !== "pa-preview" || !e.data.ready) return;
      frame.current?.contentWindow?.postMessage({ source: "pa-preview", view }, window.location.origin);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [view]);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent dir="rtl" style={{ minHeight: 0 }} className="flex h-[94vh] w-[calc(100vw-1rem)] max-w-6xl flex-col gap-0 overflow-hidden p-0">
        {/* the close button sits at the physical right, also in Hebrew */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2.5 pl-4 pr-12">
          <div>
            <DialogTitle className="text-base">{t("תצוגה מקדימה")}</DialogTitle>
            <DialogDescription className="text-xs">{t("כך הלקוח יראה את העמוד. מכאן אי אפשר לשלם, לקבוע או לחתום.")}</DialogDescription>
          </div>
          <div className="flex gap-1" role="group" aria-label={t("רוחב התצוגה")}>
            <Button type="button" size="sm" variant={wide ? "default" : "outline"} onClick={() => setWide(true)}>{t("מחשב")}</Button>
            <Button type="button" size="sm" variant={wide ? "outline" : "default"} onClick={() => setWide(false)}>{t("טלפון")}</Button>
          </div>
        </div>
        <div className="min-h-0 flex-1 bg-secondary">
          <iframe ref={frame} title={t("תצוגה מקדימה")} src={src} className={`mx-auto block h-full bg-white ${wide ? "w-full" : "w-[390px] max-w-full border-x border-border"}`} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

export const PreviewButton = ({ onClick, busy, ...rest }) => (
  <Button type="button" variant="outline" onClick={onClick} disabled={busy} {...rest}><Eye className="ms-1 h-4 w-4" />{busy ? t("טוען...") : t("תצוגה מקדימה")}</Button>
);
