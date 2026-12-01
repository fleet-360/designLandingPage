import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowRight, Plus, RefreshCw, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import ConfirmDialog from "@/components/ConfirmDialog";
import { toast } from "@/components/ui/use-toast";
import { t } from "@/i18n";
import { api, dateTime, errorText, FIELD_ERRORS, isEmail, meetingTime, mobileIL, nis, taxIdIL } from "@/sales/lib";
import { Card, FieldRow, History, Info, LinkBox, LoadError, MoreFields, PageHeader, Pill, Spinner, run, useApi } from "./AdminUi.jsx";
import { PreviewButton, PreviewDialog, SendDialog, SendEmails, SendPhones, blankSend, sendBody, useMe } from "./SendUi.jsx";
import { crmPrefill, inCrm, tellCrm } from "@/sales/embed";
import { fillEmpty, knownClient } from "@/sales/known";

export const discoveryStatus = (x) => {
  if (x.status === "canceled") return ["gray", t("בוטל")];
  if (x.heldUntil && !x.paidAt) return new Date(x.heldUntil) > new Date() ? ["amber", t("בחר מועד, ממתין לתשלום")] : ["amber", t("בחר מועד ולא שילם")];
  // a meeting with no payment yet happens only when the payment is handled outside the page
  if (x.meetingStart && !x.heldUntil) return x.paidAt ? ["green", t("נקבעה פגישה")] : ["amber", t("נקבעה פגישה, טרם שולם")];
  if (x.paidAt) return x.showBooking ? ["blue", t("שולם, ממתין לקביעת מועד")] : ["blue", t("שולם, ממתין להזנת מועד")];
  if (x.viewedAt) return ["amber", t("נצפה")];
  return ["gray", t("נשלח")];
};

export const PAY_METHODS = [["transfer", t("העברה בנקאית")], ["bit", t("ביט / פייבוקס")], ["card", t("כרטיס אשראי (מחוץ לעמוד)")], ["check", t("שיק")], ["cash", t("מזומן")], ["other", t("אחר")]];
export const payMethodLabel = (k) => Object.fromEntries(PAY_METHODS)[k] || k;
const todayIL = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Jerusalem" });
// ISO -> ["YYYY-MM-DD", "HH:MM"] in Israel time
const israelParts = (iso) => (iso ? new Date(iso).toLocaleString("sv-SE", { timeZone: "Asia/Jerusalem" }).slice(0, 16).split(" ") : ["", ""]);
const SELECT = "h-9 w-full rounded-md border border-input bg-transparent px-2 text-sm";

// What the client's page offers (both by default). What is switched off is typed in here instead.
export const manualFrom = (x) => {
  const [meetingDate, meetingTime] = x?.manualMeeting ? israelParts(x.meetingStart) : ["", ""];
  return {
    showBooking: x ? x.showBooking : true, showPayment: x ? x.showPayment : true,
    meetingDate, meetingTime, meetingMinutes: x?.manualMeeting ? String(x.meetingMinutes) : "",
    paymentMethod: x?.paymentMethod || "transfer", paymentStatus: x?.paidAt ? "paid" : "pending",
    paidOn: x?.paidAt ? israelParts(x.paidAt)[0] : todayIL(), paymentNote: x?.paymentNote || "",
  };
};
export const manualError = (m) => {
  if (!m.showBooking && (!m.meetingDate || !m.meetingTime)) return t("יש להזין תאריך ושעה לפגישה");
  if (!m.showPayment && !m.paymentMethod) return t("יש לבחור אמצעי תשלום");
  return "";
};
export const manualBody = (m) => ({
  showBooking: m.showBooking, showPayment: m.showPayment,
  ...(!m.showBooking && { meetingStart: `${m.meetingDate}T${m.meetingTime}`, meetingMinutes: m.meetingMinutes || undefined }),
  ...(!m.showPayment && { paymentMethod: m.paymentMethod, paymentStatus: m.paymentStatus, paidOn: m.paymentStatus === "paid" ? m.paidOn : undefined }),
  paymentNote: m.paymentNote,
});

export function ManualFields({ m, onChange, minutesHint, locked = {} }) {
  const set = (k) => (e) => onChange({ ...m, [k]: e.target.value });
  const paid = m.paymentStatus === "paid";
  return (
    <div className="space-y-3">
      <div className="space-y-3 rounded-xl bg-secondary/60 p-3">
        <label className="flex items-center gap-3 text-sm font-medium">
          <Switch checked={m.showBooking} disabled={locked.booking} onCheckedChange={(v) => onChange({ ...m, showBooking: v })} />{t("הלקוח קובע את הפגישה ביומן דרך הקישור")}
        </label>
        {locked.booking && <p className="text-xs text-muted-foreground">{t("הפגישה נקבעה דרך הקישור ונמצאת ביומן, ולכן אי אפשר להעביר אותה להזנה ידנית.")}</p>}
        {!m.showBooking && (
          <div className="grid gap-3 sm:grid-cols-3">
            <FieldRow label={t("תאריך הפגישה *")}><Input type="date" value={m.meetingDate} onChange={set("meetingDate")} /></FieldRow>
            <FieldRow label={t("שעה *")} hint={t("שעון ישראל")}><Input type="time" step={300} value={m.meetingTime} onChange={set("meetingTime")} dir="ltr" /></FieldRow>
            <FieldRow label={t("אורך (דקות)")}><Input value={m.meetingMinutes} onChange={set("meetingMinutes")} inputMode="numeric" dir="ltr" placeholder={minutesHint} /></FieldRow>
            <p className="text-xs text-muted-foreground sm:col-span-3">{t("לא נשלח זימון ליומן. המועד נשמר בבקשה, מוצג ללקוח בעמוד, ושאר הלקוחות לא יוכלו לקבוע בשעה הזו דרך הקישור.")}</p>
          </div>
        )}
      </div>
      <div className="space-y-3 rounded-xl bg-secondary/60 p-3">
        <label className="flex items-center gap-3 text-sm font-medium">
          <Switch checked={m.showPayment} disabled={locked.payment} onCheckedChange={(v) => onChange({ ...m, showPayment: v })} />{t("הלקוח משלם בכרטיס אשראי דרך הקישור")}
        </label>
        {locked.payment && <p className="text-xs text-muted-foreground">{t("התשלום התקבל דרך הקישור.")}</p>}
        {!m.showPayment && (
          <div className="grid gap-3 sm:grid-cols-2">
            <FieldRow label={t("איך משלם *")}>
              <select value={m.paymentMethod} onChange={set("paymentMethod")} className={SELECT}>{PAY_METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            </FieldRow>
            <FieldRow label={t("מצב התשלום")}>
              <select value={m.paymentStatus} onChange={set("paymentStatus")} className={SELECT}><option value="pending">{t("עוד לא שילם")}</option><option value="paid">{t("שולם")}</option></select>
            </FieldRow>
            {paid && <FieldRow label={t("תאריך התשלום")}><Input type="date" value={m.paidOn} max={todayIL()} onChange={set("paidOn")} /></FieldRow>}
            <FieldRow label={t("פרטים")} className={paid ? "" : "sm:col-span-2"} hint={paid ? t("למשל: אסמכתא, מי העביר") : t("למשל: ישלם בהעברה עד ה-1 לחודש")}>
              <Input value={m.paymentNote} onChange={set("paymentNote")} />
            </FieldRow>
            <p className="text-xs text-muted-foreground sm:col-span-2">{paid ? t("בשמירה נשלח למשרד מייל על התשלום. תשלום מחוץ לעמוד לא מפיק חשבונית אוטומטית.") : t("כשהתשלום יגיע, חוזרים לכאן ומסמנים \"שולם\".")}</p>
          </div>
        )}
      </div>
    </div>
  );
}

// The key lines at the top of the client's page. Sales types what the client wants solved, Claude offers
// headlines and supporting lines (sales/pitch), and sales picks and edits them. Typing them by hand works too.
export const pitchFrom = (x) => ({ problem: x?.pitch?.problem || "", headline: x?.pitch?.headline || "", lines: x?.pitch?.lines || [], options: [] });
export const pitchBody = (p) => {
  const lines = p.lines.map((l) => l.trim()).filter(Boolean);
  return p.headline.trim() || lines.length ? { problem: p.problem.trim(), headline: p.headline.trim(), lines } : null;
};

// roiUrl: the client's ROI plan from the sales call. With it the lines are written from the plan and from what
// was said in the call, by themselves the first time the form opens (auto), and the few words are optional.
export function PitchFields({ p, onChange, stage = "discovery", roiUrl = "", auto = false }) {
  const { data: status } = useApi("sales/pitch");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const off = status && !status.configured;
  const fromCall = Boolean(roiUrl) && Boolean(status?.live);
  const latest = useRef(p);
  latest.current = p;
  // quiet: the try made by itself when the form opens; if it fails, sales just sees the empty fields
  const write = async (quiet = false) => {
    if (!fromCall && p.problem.trim().length < 3) return setError(t("כתבו בכמה מילים מה הלקוח רוצה לפתור"));
    setError("");
    setBusy(true);
    try {
      const r = await api("sales/pitch", { method: "POST", body: { problem: p.problem, stage, ...(fromCall && { roiUrl }) } });
      const typed = latest.current.headline.trim() || latest.current.lines.some((l) => l.trim());
      // written by itself while sales was typing their own: theirs stays, the headlines are only offered
      if (quiet && typed) onChange({ ...latest.current, options: r.headlines });
      else onChange({ ...latest.current, problem: latest.current.problem.trim() ? latest.current.problem : r.problem || "", options: r.headlines, headline: r.headlines[0] || "", lines: r.lines });
    } catch (err) { if (!quiet) setError(errorText(err)); }
    setBusy(false);
  };
  // once, when the form opens with a plan and nothing was written yet
  const tried = useRef(false);
  useEffect(() => {
    if (!auto || tried.current || !fromCall || off || !status) return;
    tried.current = true;
    if (!p.headline && !p.lines.length) write(true);
  }, [auto, fromCall, off, status]); // eslint-disable-line react-hooks/exhaustive-deps
  const setLine = (i, v) => onChange({ ...p, lines: p.lines.map((l, j) => (j === i ? v : l)) });
  const shown = Boolean(p.headline) || p.lines.length > 0;
  return (
    <div className="space-y-3 rounded-xl bg-secondary/60 p-3">
      <FieldRow label={t("מה הלקוח רוצה לפתור")} hint={off ? t("כתיבה אוטומטית לא מוגדרת בשרת (ANTHROPIC_API_KEY). אפשר לכתוב את המשפטים ידנית.") : fromCall ? t("המשפטים נכתבים מהאיפיון ROI וממה שנאמר בשיחה. כאן אפשר להוסיף מה להדגיש") : t("בכמה מילים. ממנו נכתבים משפטי הפתיחה בראש העמוד של הלקוח")}>
        <div className="flex gap-2">
          <Input value={p.problem} onChange={(e) => onChange({ ...p, problem: e.target.value })} maxLength={500}
            placeholder={t("למשל: להוציא כתבי כמויות של ברזל")}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (!off && !busy) write(); } }} />
          <Button type="button" variant={shown ? "outline" : "default"} onClick={() => write()} disabled={busy || off} className="shrink-0">
            {shown ? <RefreshCw className={`ms-1 h-4 w-4 ${busy ? "animate-spin" : ""}`} /> : <Sparkles className={`ms-1 h-4 w-4 ${busy ? "animate-pulse" : ""}`} />}
            {busy ? t("כותב...") : shown ? t("כתיבה מחדש") : fromCall ? t("כתיבה מהשיחה") : t("כתיבת משפטים")}
          </Button>
        </div>
      </FieldRow>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {p.options.length > 1 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">{t("בחרו כותרת")}</p>
          {p.options.map((o) => (
            <button key={o} type="button" onClick={() => onChange({ ...p, headline: o })}
              className={`block w-full rounded-lg border px-3 py-2 text-start text-sm transition-colors ${p.headline === o ? "border-primary bg-background font-medium" : "border-transparent bg-background/60 hover:border-border"}`}>
              {o}
            </button>
          ))}
        </div>
      )}
      {/* always open, so the lines can also be typed by hand or edited after they are written */}
      <div className="space-y-2">
        <FieldRow label={t("כותרת")} hint={t("השורה הבולטת בראש העמוד")}><Input value={p.headline} onChange={(e) => onChange({ ...p, headline: e.target.value })} maxLength={200} /></FieldRow>
        <p className="text-sm font-medium">{t("משפטים מתחת לכותרת")}</p>
        {p.lines.map((l, i) => (
          <div key={i} className="flex gap-2">
            <Input value={l} onChange={(e) => setLine(i, e.target.value)} maxLength={240} aria-label={t("משפט {n}", { n: i + 1 })} />
            <Button type="button" variant="ghost" size="icon" onClick={() => onChange({ ...p, lines: p.lines.filter((_, j) => j !== i) })} aria-label={t("הסרת משפט {n}", { n: i + 1 })}><X className="h-4 w-4" /></Button>
          </div>
        ))}
        <div className="flex flex-wrap gap-2">
          {p.lines.length < 4 && <Button type="button" variant="ghost" size="sm" onClick={() => onChange({ ...p, lines: [...p.lines, ""] })}><Plus className="ms-1 h-4 w-4" />{t("משפט")}</Button>}
          {shown && <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={() => onChange({ ...p, headline: "", lines: [], options: [] })}>{t("בלי משפטים (פתיחה רגילה)")}</Button>}
        </div>
      </div>
    </div>
  );
}

export function DiscoveryList() {
  const { data, error, reload } = useApi("sales/discovery");
  const [q, setQ] = useState("");
  if (error) return <LoadError error={error} reload={reload} />;
  if (!data) return <Spinner />;
  const items = data.items.filter((x) => !q || `${x.clientName} ${x.companyName || ""} ${x.email || ""}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <PageHeader title={t("בקשות איפיון")} subtitle={t("קישור אישי ללקוח: עמוד הספרינט, תשלום וקביעת פגישה ביומן")}>
        <Button asChild><Link to="/sales/discovery/new"><Plus className="ms-1 h-4 w-4" />{t("בקשה חדשה")}</Link></Button>
      </PageHeader>
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("חיפוש לפי שם, חברה או אימייל")} className="mb-4 max-w-sm" />
      {items.length === 0 ? <p className="py-16 text-center text-muted-foreground">{data.items.length ? t("לא נמצאו תוצאות") : t("עדיין אין בקשות. צרו את הראשונה.")}</p> : (
        <div className="overflow-x-auto rounded-2xl border border-border bg-card">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr className="border-b border-border text-muted-foreground">
              <th className="p-3 text-start font-medium">{t("לקוח")}</th><th className="p-3 text-start font-medium">{t("מחיר")}</th>
              <th className="p-3 text-start font-medium">{t("סטטוס")}</th><th className="p-3 text-start font-medium">{t("פגישה")}</th><th className="p-3 text-start font-medium">{t("נוצר")}</th><th className="p-3"><span className="sr-only">{t("פעולות")}</span></th>
            </tr></thead>
            <tbody>
              {items.map((x) => {
                const [tone, label] = discoveryStatus(x);
                return (
                  <tr key={x.id} className="border-b border-border/60 last:border-0 hover:bg-secondary/50">
                    <td className="p-3"><Link to={`/sales/discovery/${x.id}`} className="font-medium hover:underline">{x.clientName}</Link>{x.companyName && <div className="text-xs text-muted-foreground">{x.companyName}</div>}</td>
                    <td className="p-3 tabular-nums">{x.listPrice && <s className="me-1.5 text-xs text-muted-foreground">{nis(x.listPrice)}</s>}{nis(x.price)}</td>
                    <td className="p-3"><Pill tone={tone}>{label}</Pill></td>
                    <td className="p-3 text-xs">{x.meetingStart ? meetingTime(x.meetingStart) : "—"}</td>
                    <td className="p-3 text-xs text-muted-foreground tabular-nums">{dateTime(x.createdAt)}</td>
                    <td className="p-3 text-end"><Button asChild variant="outline" size="sm"><Link to={`/sales/discovery/${x.id}`}>{t("הצג")}</Link></Button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

// the ROI plan from the sales call, as the form holds it. show: the client's page links to it
export const roiFrom = (x) => ({ url: x?.url || "", name: x?.name || "איפיון ROI", show: x ? x.show !== false : true });
export const roiBody = (r) => (r.url.trim() ? { url: r.url.trim(), name: r.name, show: r.show } : null);
const roiError = (r) => (r.url.trim() && !/^https:\/\/\S+$/.test(r.url.trim()) ? t("הקישור לאיפיון ROI צריך להתחיל ב-https://") : "");

export function RoiFields({ r, onChange }) {
  return (
    <div className="space-y-2 rounded-xl bg-secondary/60 p-3">
      <FieldRow label={t("קישור לאיפיון ROI")} hint={t("התוכנית שנכתבה בזמן שיחת המכירה. ריק = בלי")}>
        <Input value={r.url} onChange={(e) => onChange({ ...r, url: e.target.value })} dir="ltr" placeholder="https://" />
      </FieldRow>
      {r.url.trim() && <label className="flex items-center gap-3 text-sm"><Switch checked={r.show} onCheckedChange={(v) => onChange({ ...r, show: v })} />{t("לצרף ללקוח: כפתור לאיפיון ROI בעמוד שלו")}</label>}
    </div>
  );
}

export function DiscoveryNew() {
  const navigate = useNavigate();
  const { data } = useApi("sales/settings");
  const me = useMe();
  // opened from a client's card in the CRM: the client's details are already known
  const [pre] = useState(crmPrefill);
  const [f, setF] = useState({ clientName: pre.clientName || "", companyName: pre.companyName || "", email: pre.email || "", phone: pre.phone || "", taxId: pre.taxId || "", price: "", listPrice: null, note: "", meetingMinutes: "", sendEmail: true, contacts: null });
  const [manual, setManual] = useState(() => manualFrom(null));
  const [pitch, setPitch] = useState(() => pitchFrom(null));
  const [roi, setRoi] = useState(() => roiFrom(pre.roi));
  const [send, setSend] = useState(() => blankSend(pre));
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // the form opens on what has to be filled; the price, the contacts and the rest keep their usual values
  const [more, setMore] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  // the client's details from their earlier spec request or deal fill what the card did not
  const [known, setKnown] = useState(null);
  useEffect(() => {
    let on = true;
    knownClient(pre).then((k) => {
      if (!on || !k?.from) return;
      setKnown(k);
      const c = k.client;
      setF((s) => fillEmpty(s, { clientName: c.signerName, companyName: c.companyName, email: c.email, phone: c.phone, taxId: c.taxId }));
      if (k.pitch?.problem) setPitch((p) => (p.problem.trim() ? p : { ...p, problem: k.pitch.problem }));
    });
    return () => { on = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const def = data?.settings?.discovery;
  const vat = data?.settings?.vatRate ?? 18;
  const price = Number(f.price || def?.defaultPrice || 0);
  // filled with the default from the settings; emptied = sent without a price before discount
  const listPrice = f.listPrice ?? (def?.defaultListPrice ? String(def.defaultListPrice) : "");
  // the responsible people, filled from the settings
  const contacts = f.contacts ?? {
    salesName: def?.contacts?.sales?.name || "", salesPhone: def?.contacts?.sales?.phone || "",
    leadName: def?.contacts?.lead?.name || "", leadPhone: def?.contacts?.lead?.phone || "",
    officeName: def?.contacts?.office?.name || "", officePhone: def?.contacts?.office?.phone || "",
  };
  const setContact = (k) => (e) => setF((s) => ({ ...s, contacts: { ...contacts, [k]: e.target.value } }));

  const smsReady = Boolean(data?.sms);
  // what the form holds, checked: the body for the API, or the first thing to fix
  const body = (sending) => {
    if (!f.clientName.trim()) return { error: t("יש להזין את שם הלקוח") };
    if (f.email && !isEmail(f.email)) return { error: t("כתובת האימייל לא תקינה") };
    // optional here (the client fills them when paying), but Grow refuses invalid ones
    if (f.phone.trim() && !mobileIL(f.phone)) return { error: FIELD_ERRORS.phone };
    // these fields are under "show more": the error opens it
    if (f.taxId.trim() && !taxIdIL(f.taxId)) return { error: FIELD_ERRORS.taxId, more: true };
    if (listPrice.trim() && !(Number(listPrice) > price)) return { error: t("המחיר לפני הנחה צריך להיות גבוה מהמחיר"), more: true };
    if (manualError(manual)) return { error: manualError(manual), more: true };
    if (roiError(roi)) return { error: roiError(roi), more: true };
    const to = sending ? sendBody(send, { email: f.email, phone: f.phone, mail: f.sendEmail, smsReady, myEmail: me?.crm ? me.email : "" }) : {};
    if (to.error) return { error: to.error };
    return { body: { ...f, ...to, contacts: undefined, ...contacts, price: f.price || undefined, listPrice: listPrice.trim(), meetingMinutes: f.meetingMinutes || undefined, pitch: pitchBody(pitch), roi: roiBody(roi), crmClientId: pre.crmClientId || undefined, ...manualBody(manual) } };
  };

  const save = async (e) => {
    e.preventDefault();
    setError("");
    const b = body(true);
    if (b.error) { if (b.more) setMore(true); return setError(b.error); }
    setBusy(true);
    try {
      const r = await api("sales/discovery", { method: "POST", body: b.body });
      sentToast(r);
      tellCrm("created", "discovery", r.item.id);
      navigate(`/sales/discovery/${r.item.id}`);
    } catch (err) { setBusy(false); setError(errorText(err)); }
  };

  const [looking, setLooking] = useState(false);
  const look = async () => {
    setError("");
    const b = body(false);
    if (b.error) { if (b.more) setMore(true); return setError(b.error); }
    setLooking(true);
    try { setPreview((await api("sales/discovery?preview=1", { method: "POST", body: b.body })).view); } catch (err) { setError(errorText(err)); }
    setLooking(false);
  };

  // what the closed "show more" line says: the values the request goes out with unless they are changed
  const minutes = f.meetingMinutes || def?.meetingMinutes || 60;
  const moreSummary = [
    listPrice.trim() && Number(listPrice) > price ? t('מחיר {price} + מע"מ, במקום {list}', { price: nis(price), list: nis(Number(listPrice)) }) : t('מחיר {price} + מע"מ', { price: nis(price) }),
    t("פגישה של {n} דקות", { n: minutes }),
    manual.showBooking && manual.showPayment ? t("הלקוח קובע מועד ומשלם בקישור") : !manual.showBooking && !manual.showPayment ? t("מועד ותשלום הוזנו ידנית") : manual.showBooking ? t("התשלום הוזן ידנית") : t("המועד הוזן ידנית"),
  ].join(" · ");
  // the plan's link came with the client from the CRM: it is part of what goes out, so it stays in view
  const roiGiven = Boolean(pre.roi?.url);

  return (
    <div className="max-w-2xl">
      {!inCrm && <Link to="/sales/discovery" className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowRight className="h-4 w-4 ltr:-scale-x-100" />{t("בקשות איפיון")}</Link>}
      <PageHeader title={t("בקשת איפיון חדשה")} subtitle={t("הלקוח יקבל קישור לעמוד הספרינט.")} />
      <form onSubmit={save} className="space-y-5 rounded-2xl border border-border bg-card p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <FieldRow label={t("שם הלקוח *")}><Input value={f.clientName} onChange={set("clientName")} /></FieldRow>
          <FieldRow label={t("חברה")}><Input value={f.companyName} onChange={set("companyName")} /></FieldRow>
        </div>
        {/* who gets the link is chosen right where the address and the phone are */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="client-email" className="text-sm font-medium">{t("אימייל")}</label>
            <label className="flex items-center gap-2 text-sm"><Switch checked={f.sendEmail} onCheckedChange={(v) => setF((s) => ({ ...s, sendEmail: v }))} />{t("לשלוח ללקוח מייל עם הקישור")}</label>
          </div>
          <EmailOffNote on={f.sendEmail} email={f.email} />
          <SendEmails s={send} onChange={setSend} email={f.email} mail={f.sendEmail} me={me}
            input={<Input id="client-email" value={f.email} onChange={set("email")} type="email" dir="ltr" />} />
        </div>
        <div className="space-y-2">
          <FieldRow label={t("טלפון")}><Input value={f.phone} onChange={set("phone")} type="tel" dir="ltr" /></FieldRow>
          <SendPhones s={send} onChange={setSend} phone={f.phone} smsReady={smsReady} />
        </div>
        {known?.from && <p className="text-xs text-muted-foreground">{known.from.deal ? t("שדות שהיו ריקים מולאו מהזמנה מס' {n} של הלקוח. אפשר לשנות.", { n: known.from.deal }) : t("שדות שהיו ריקים מולאו מבקשת האיפיון של הלקוח. אפשר לשנות.")}</p>}
        {roiGiven && (
          <div className="space-y-2">
            <p className="text-sm font-medium">{t("איפיון ROI מהשיחה")}</p>
            <RoiFields r={roi} onChange={setRoi} />
          </div>
        )}
        <div className="space-y-2">
          <p className="text-sm font-medium">{t("משפטי מפתח בראש העמוד")}</p>
          <PitchFields p={pitch} onChange={setPitch} roiUrl={roiError(roi) ? "" : roi.url.trim()} auto />
        </div>
        <MoreFields open={more} onToggle={() => setMore((v) => !v)} summary={moreSummary}>
          <div className="grid gap-4 sm:grid-cols-2">
            <FieldRow label={t('מחיר לפני מע"מ')} hint={t('{amount} כולל מע"מ', { amount: nis(Math.round(price * (1 + vat / 100) * 100) / 100) })}>
              <Input value={f.price} onChange={set("price")} inputMode="decimal" dir="ltr" placeholder={String(def?.defaultPrice ?? "")} />
            </FieldRow>
            <FieldRow label={t("מחיר לפני הנחה")} hint={t("יופיע מחוק ליד המחיר, במייל ובעמוד. ריק = בלי")}>
              <Input value={listPrice} onChange={set("listPrice")} inputMode="decimal" dir="ltr" />
            </FieldRow>
            <FieldRow label={t("אורך הפגישה (דקות)")}><Input value={f.meetingMinutes} onChange={set("meetingMinutes")} inputMode="numeric" dir="ltr" placeholder={String(def?.meetingMinutes ?? 60)} /></FieldRow>
            <FieldRow label={t("ח.פ / ע.מ")} hint={t("לחשבונית; הלקוח יכול לשנות בתשלום")}><Input value={f.taxId} onChange={set("taxId")} dir="ltr" /></FieldRow>
          </div>
          <FieldRow label={t("הערה אישית ללקוח")} hint={t("מופיעה בראש העמוד. למשל: מה סיכמנו בשיחה")}><Textarea value={f.note} onChange={set("note")} rows={3} /></FieldRow>
          {!roiGiven && (
            <div className="space-y-2">
              <p className="text-sm font-medium">{t("איפיון ROI מהשיחה")}</p>
              <RoiFields r={roi} onChange={setRoi} />
            </div>
          )}
          <div className="space-y-2">
            <p className="text-sm font-medium">{t("מה הלקוח עושה בקישור")}</p>
            <p className="text-xs text-muted-foreground">{t("פגישה או תשלום שסוכמו מחוץ לקישור מזינים כאן.")}</p>
            <ManualFields m={manual} onChange={setManual} minutesHint={String(minutes)} />
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium">{t("אנשי הקשר שלנו")}</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <FieldRow label={t("ראש צוות אחראי")} hint={t("מופיע במייל הסיכום אחרי קביעת הפגישה")}>
                <div className="flex gap-2"><Input value={contacts.leadName} onChange={setContact("leadName")} aria-label={t("שם ראש הצוות")} /><Input value={contacts.leadPhone} onChange={setContact("leadPhone")} type="tel" dir="ltr" aria-label={t("טלפון ראש הצוות")} className="w-36" /></div>
              </FieldRow>
              <FieldRow label={t("איש מכירות")}>
                <div className="flex gap-2"><Input value={contacts.salesName} onChange={setContact("salesName")} aria-label={t("שם איש המכירות")} /><Input value={contacts.salesPhone} onChange={setContact("salesPhone")} type="tel" dir="ltr" aria-label={t("טלפון איש המכירות")} className="w-36" /></div>
              </FieldRow>
              <FieldRow label={t("מנהלת משרד")}>
                <div className="flex gap-2"><Input value={contacts.officeName} onChange={setContact("officeName")} aria-label={t("שם מנהלת המשרד")} placeholder={t("שם (לא חובה)")} /><Input value={contacts.officePhone} onChange={setContact("officePhone")} type="tel" dir="ltr" aria-label={t("טלפון מנהלת המשרד")} className="w-36" /></div>
              </FieldRow>
            </div>
          </div>
        </MoreFields>
        {error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>{busy ? t("יוצר...") : t("יצירת קישור ושליחה")}</Button>
          <PreviewButton onClick={look} busy={looking} />
        </div>
      </form>
      {preview && <PreviewDialog kind="discovery" view={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}

export function DiscoveryDetail() {
  const { id } = useParams();
  const { data, error, reload } = useApi(`sales/discovery?id=${id}`);
  const [confirm, setConfirm] = useState(null);
  const [edit, setEdit] = useState(null);
  const [manual, setManual] = useState(null);
  const [manualErr, setManualErr] = useState("");
  const [sending, setSending] = useState(false);
  const [preview, setPreview] = useState(false);
  if (error) return <LoadError error={error} reload={reload} />;
  if (!data) return <Spinner />;
  const x = data.item;
  const [tone, label] = discoveryStatus(x);
  const act = (body, ok) => run(() => api(`sales/discovery?id=${id}`, { method: "PATCH", body }), ok).then((r) => { if (r) tellCrm("updated", "discovery", id); return reload(); });

  return (
    <div className="max-w-4xl space-y-5">
      {!inCrm && <Link to="/sales/discovery" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowRight className="h-4 w-4 ltr:-scale-x-100" />{t("בקשות איפיון")}</Link>}
      <PageHeader title={x.clientName} subtitle={x.companyName}>
        <Pill tone={tone}>{label}</Pill>
      </PageHeader>

      <Card title={t("הקישור ללקוח")} actions={x.status !== "canceled" && <>
        <PreviewButton size="sm" onClick={() => setPreview(true)} />
        <Button size="sm" onClick={() => setSending(true)}>{t("שליחה ללקוח")}</Button>
      </>}>
        <LinkBox url={x.url} phone={x.phone} message={t("היי {name}, זה הקישור לספרינט התכנון והמיפוי. אפשר לשלם ולקבוע מועד ישירות מהעמוד:", { name: x.clientName })} />
      </Card>
      {sending && (
        <SendDialog title={t("שליחת האיפיון ללקוח")} email={x.email} phone={x.phone} smsReady={data.smsConfigured} onClose={() => setSending(false)}
          send={async (b) => {
            const r = await api(`sales/discovery?id=${id}`, { method: "PATCH", body: { action: "send_email", ...b } });
            toast({ title: sentText(r) });
            tellCrm("sent", "discovery", id);
            reload();
          }} />
      )}
      {preview && <PreviewDialog kind="discovery" url={x.url} onClose={() => setPreview(false)} />}

      <div className="grid gap-5 md:grid-cols-2">
        <Card title={t("פרטים")} actions={!x.paidAt && x.status !== "canceled" && <Button size="sm" variant="ghost" onClick={() => setEdit({ roi: roiFrom(x.roi), clientName: x.clientName, companyName: x.companyName || "", email: x.email || "", phone: x.phone || "", taxId: x.taxId || "", price: String(x.price), listPrice: x.listPrice ? String(x.listPrice) : "", leadName: x.contacts?.lead?.name || "", leadPhone: x.contacts?.lead?.phone || "", salesName: x.contacts?.sales?.name || "", salesPhone: x.contacts?.sales?.phone || "", officeName: x.contacts?.office?.name || "", officePhone: x.contacts?.office?.phone || "", note: x.note || "", pitch: pitchFrom(x) })}>{t("עריכה")}</Button>}>
          {edit ? (
            <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); await act({ action: "update", ...edit, pitch: pitchBody(edit.pitch), roi: roiBody(edit.roi) }, t("נשמר")); setEdit(null); }}>
              {[["clientName", t("שם")], ["companyName", t("חברה")], ["email", t("אימייל")], ["phone", t("טלפון")], ["taxId", t("ח.פ")], ["price", t('מחיר לפני מע"מ')], ["listPrice", t("מחיר לפני הנחה (ריק = בלי)")], ["leadName", t("ראש צוות אחראי")], ["leadPhone", t("טלפון ראש הצוות")], ["salesName", t("איש מכירות")], ["salesPhone", t("טלפון איש המכירות")], ["officeName", t("מנהלת משרד")], ["officePhone", t("טלפון מנהלת המשרד")]].map(([k, l]) => (
                <FieldRow key={k} label={l}><Input value={edit[k]} onChange={(e) => setEdit((s) => ({ ...s, [k]: e.target.value }))} dir={["email", "phone", "taxId", "price", "listPrice", "leadPhone", "salesPhone", "officePhone"].includes(k) ? "ltr" : undefined} /></FieldRow>
              ))}
              <div className="space-y-2"><p className="text-sm font-medium">{t("איפיון ROI מהשיחה")}</p><RoiFields r={edit.roi} onChange={(v) => setEdit((s) => ({ ...s, roi: v }))} /></div>
              <div className="space-y-2"><p className="text-sm font-medium">{t("משפטי מפתח בראש העמוד")}</p><PitchFields p={edit.pitch} onChange={(v) => setEdit((s) => ({ ...s, pitch: v }))} roiUrl={edit.roi.url.trim()} /></div>
              <FieldRow label={t("הערה")}><Textarea value={edit.note} onChange={(e) => setEdit((s) => ({ ...s, note: e.target.value }))} rows={3} /></FieldRow>
              <div className="flex gap-2"><Button type="submit" size="sm">{t("שמירה")}</Button><Button type="button" size="sm" variant="ghost" onClick={() => setEdit(null)}>{t("ביטול")}</Button></div>
            </form>
          ) : (
            <Info rows={[
              [t("אימייל"), x.email && <span dir="ltr">{x.email}</span>],
              [t("טלפון"), x.phone && <span dir="ltr">{x.phone}</span>],
              [t("ח.פ"), x.taxId],
              [t("מחיר"), t('{price} + מע"מ ({total})', { price: nis(x.price), total: nis(x.total) })],
              x.listPrice && [t("לפני הנחה"), <s className="text-muted-foreground">{nis(x.listPrice)}</s>],
              [t("אורך פגישה"), t("{n} דקות", { n: x.meetingMinutes })],
              [t("ראש צוות"), x.contacts?.lead?.name && `${x.contacts.lead.name}${x.contacts.lead.phone ? ` · ${x.contacts.lead.phone}` : ""}`],
              [t("איש מכירות"), x.contacts?.sales?.name && `${x.contacts.sales.name}${x.contacts.sales.phone ? ` · ${x.contacts.sales.phone}` : ""}`],
              [t("מנהלת משרד"), (x.contacts?.office?.name || x.contacts?.office?.phone) && [x.contacts.office.name, x.contacts.office.phone].filter(Boolean).join(" · ")],
              x.pitch && [t("כותרת בעמוד"), x.pitch.headline],
              x.pitch?.lines?.length > 0 && [t("משפטים"), <ul className="list-disc space-y-0.5 ps-4">{x.pitch.lines.map((l) => <li key={l}>{l}</li>)}</ul>],
              x.roi && [t("איפיון ROI"), <><a href={x.roi.url} target="_blank" rel="noreferrer" className="text-primary underline">{t("פתיחה")}</a> · {x.roi.show ? t("מצורף לעמוד של הלקוח") : t("לא מוצג ללקוח")}</>],
              [t("הערה"), x.note],
              [t("נוצר"), `${dateTime(x.createdAt)} · ${x.createdBy || ""}`],
              [t("נצפה"), x.viewedAt && dateTime(x.viewedAt)],
            ]} />
          )}
        </Card>

        <Card title={t("תשלום ופגישה")} actions={x.status !== "canceled" && !manual && <Button size="sm" variant="ghost" onClick={() => { setManualErr(""); setManual(manualFrom(x)); }}>{t("עדכון ידני")}</Button>}>
          {manual ? (
            <form className="space-y-3" onSubmit={async (e) => {
              e.preventDefault();
              if (manualError(manual)) return setManualErr(manualError(manual));
              const r = await run(() => api(`sales/discovery?id=${id}`, { method: "PATCH", body: { action: "manual", ...manualBody(manual) } }), t("נשמר"));
              if (r) { setManual(null); reload(); }
            }}>
              <ManualFields m={manual} onChange={setManual} minutesHint={String(x.meetingMinutes)}
                locked={{ booking: Boolean(x.meetingStart && !x.manualMeeting && !x.heldUntil), payment: x.paidVia === "grow" }} />
              {manualErr && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{manualErr}</p>}
              <div className="flex gap-2"><Button type="submit" size="sm">{t("שמירה")}</Button><Button type="button" size="sm" variant="ghost" onClick={() => setManual(null)}>{t("ביטול")}</Button></div>
            </form>
          ) : (<>
          <Info rows={[
            [t("תשלום"), x.paidAt ? `${t("שולם {date}", { date: dateTime(x.paidAt) })}${x.paidVia === "manual" ? ` (${x.paymentMethod ? payMethodLabel(x.paymentMethod) : t("סומן ידנית")})` : ""}`
              : !x.showPayment ? t("טרם שולם · {method}", { method: payMethodLabel(x.paymentMethod) }) : t("לא שולם")],
            x.paymentNote && [t("פרטי תשלום"), x.paymentNote],
            x.paymentRef && [t("אסמכתא"), <span dir="ltr">{x.paymentRef}</span>],
            [t("פגישה"), x.meetingStart ? `${meetingTime(x.meetingStart)}${x.heldUntil ? ` ${t("(נבחר, ממתין לתשלום)")}` : ""}` : x.showBooking ? t("לא נקבעה") : t("לא הוזן מועד")],
            x.meetingStart && !x.heldUntil && [t("ביומן"), x.bookingStatus === "manual" ? t("הוזן ידנית, בלי זימון") : x.bookingStatus === "confirmed" ? t("נקבע ביומן developers@") : x.bookingStatus === "invited" ? t("נשלח זימון במייל (היומן לא היה זמין)") : x.bookingStatus],
            x.attendees?.length > 0 && [t("משתתפים"), <span dir="ltr">{x.attendees.join(", ")}</span>],
            x.meetUrl && [t("קישור"), <a href={x.meetUrl} className="text-primary underline" target="_blank" rel="noreferrer" dir="ltr">{x.meetUrl}</a>],
            x.bookingError && [t("שגיאת יומן"), <span className="text-destructive">{x.bookingError}</span>],
          ]} />
          {x.status !== "canceled" && (
            <div className="mt-4 flex flex-wrap gap-2">
              {!x.paidAt && x.showPayment && <Button size="sm" variant="outline" onClick={() => setConfirm({ title: t("לסמן כשולם?"), description: x.heldUntil ? t("השתמשו בזה כשהתשלום התקבל מחוץ לעמוד (העברה, מזומן). המועד שהלקוח בחר ({time}) ייקבע ביומן והזימון יישלח.", { time: meetingTime(x.meetingStart) }) : t("השתמשו בזה כשהתשלום התקבל מחוץ לעמוד (העברה, מזומן). הלקוח יוכל לקבוע מועד."), onConfirm: () => act({ action: "mark_paid" }, t("סומן כשולם")) })}>{t("סימון כשולם")}</Button>}
              {!x.paidAt && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setConfirm({ title: t("לבטל את הבקשה?"), description: t("הקישור יפסיק לעבוד."), danger: true, onConfirm: () => act({ action: "cancel" }, t("בוטל")) })}>{t("ביטול הבקשה")}</Button>}
            </div>
          )}
          </>)}
        </Card>
      </div>

      <Card title={t("היסטוריה")}><History events={data.events} mails={data.mails} /></Card>
      {confirm && <Confirm {...confirm} onClose={() => setConfirm(null)} />}
    </div>
  );
}

// the email switch is easy to turn off by mistake: say plainly that no email goes out
export function EmailOffNote({ on, email }) {
  if (on || !isEmail(email)) return null;
  return <p role="status" className="rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-900">{t("המייל ללקוח כבוי: הקישור לא יישלח במייל ל-{email}. להפעלה, הדליקו את המתג למעלה.", { email })}</p>;
}

// right after a new spec request or deal is created: what went out, and loudly when the email did not
export function sentToast(r) {
  const failed = r.mail && !r.mail.sent;
  toast({
    title: sentText(r),
    ...(failed && { variant: "destructive", description: t("אפשר לבדוק את הכתובת ולשלוח שוב מהעמוד (שליחה ללקוח). סיבה: {e}", { e: r.mail.error || "-" }) }),
  });
}

// what went out, for the toast after "send to the client"
export function sentText(r) {
  const parts = [];
  if (r.mail) parts.push(r.mail.sent ? t("המייל נשלח") : t("המייל לא נשלח"));
  if (r.sms) parts.push(r.sms.sent?.length ? t("ה-SMS נשלח") : t("ה-SMS לא נשלח"));
  return parts.join(" · ") || t("לא נשלח דבר");
}

// ConfirmDialog from the contracts app
export function Confirm({ title, description, onConfirm, onClose, danger }) {
  const [busy, setBusy] = React.useState(false);
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={title}
      description={description}
      actions={[
        { label: t("ביטול"), variant: "outline", onClick: onClose },
        { label: busy ? t("רגע...") : t("אישור"), variant: danger ? "destructive" : "default", onClick: async () => { if (busy) return; setBusy(true); await onConfirm(); onClose(); } },
      ]}
    />
  );
}
