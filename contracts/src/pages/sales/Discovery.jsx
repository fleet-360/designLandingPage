import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AlertTriangle, ArrowRight, Check, Maximize2, Minimize2, Plus, RefreshCw, Sparkles, X } from "lucide-react";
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
  // "no payment" stays in the status until it is marked paid
  if (x.meetingStart && !x.heldUntil) return x.paidAt ? ["green", t("נקבעה פגישה")] : x.noPayment ? ["amber", t("נקבעה פגישה · ללא תשלום")] : ["amber", t("נקבעה פגישה, טרם שולם")];
  if (x.paidAt) return x.showBooking ? ["blue", t("שולם, ממתין לקביעת מועד")] : ["blue", t("שולם, ממתין להזנת מועד")];
  if (x.noPayment) return ["amber", x.viewedAt ? t("נצפה · ללא תשלום") : t("נשלח · ללא תשלום")];
  if (x.viewedAt) return ["amber", t("נצפה")];
  return ["gray", t("נשלח")];
};

export const PAY_METHODS = [["transfer", t("העברה בנקאית")], ["bit", t("ביט / פייבוקס")], ["card", t("כרטיס אשראי (מחוץ לעמוד)")], ["check", t("שיק")], ["cash", t("מזומן")], ["other", t("אחר")]];
export const payMethodLabel = (k) => (k === "none" ? t("ללא תשלום") : Object.fromEntries(PAY_METHODS)[k] || k);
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
    meetUrl: x?.manualMeeting ? x.meetUrl || "" : "", sendSummary: true,
  };
};
const MEET_URL = /^https:\/\/\S+$/;
export const meetingError = (m) => {
  if (!m.showBooking && (!m.meetingDate || !m.meetingTime)) return t("יש להזין תאריך ושעה לפגישה");
  if (!m.showBooking && m.meetUrl.trim() && !MEET_URL.test(m.meetUrl.trim())) return t("הקישור לפגישה צריך להתחיל ב-https://");
  return "";
};
export const paymentError = (m) => (!m.showPayment && !m.paymentMethod ? t("יש לבחור אמצעי תשלום") : "");
export const manualError = (m) => meetingError(m) || paymentError(m);
// how the client pays: through the link, outside it (sales types how), or not at all ("no payment" marker)
export const payKind = (m) => (m.showPayment ? "link" : m.paymentMethod === "none" ? "none" : "outside");
export const manualBody = (m) => ({
  showBooking: m.showBooking, showPayment: m.showPayment,
  ...(!m.showBooking && { meetingStart: `${m.meetingDate}T${m.meetingTime}`, meetingMinutes: m.meetingMinutes || undefined, meetUrl: m.meetUrl.trim(), sendSummary: m.sendSummary }),
  ...(!m.showPayment && { paymentMethod: m.paymentMethod, paymentStatus: m.paymentMethod === "none" ? "pending" : m.paymentStatus, paidOn: m.paymentStatus === "paid" && m.paymentMethod !== "none" ? m.paidOn : undefined }),
  paymentNote: m.paymentNote,
});

// a few options side by side, one picked (radio buttons that look like cards)
export function Choice({ options, value, onChange, disabled, label }) {
  return (
    <div role="radiogroup" aria-label={label} className={`grid gap-2 ${options.length > 2 ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
      {options.map(([k, l, hint]) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} disabled={disabled} onClick={() => onChange(k)}
          className={`rounded-lg border px-3 py-2 text-start text-sm transition-colors disabled:opacity-60 ${value === k ? "border-primary bg-background font-medium ring-1 ring-primary" : "border-border bg-background/60 hover:border-foreground/30"}`}>
          {l}{hint && <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{hint}</span>}
        </button>
      ))}
    </div>
  );
}

// who sets the meeting: the client through the link, or sales here (then the client gets the order summary)
export function MeetingFields({ m, onChange, minutesHint, locked = false, summaryNote = true }) {
  const set = (k) => (e) => onChange({ ...m, [k]: e.target.value });
  return (
    <div className="space-y-3 rounded-xl bg-secondary/60 p-3">
      <p className="text-sm font-medium">{t("מי קובע את הפגישה")}</p>
      <Choice label={t("מי קובע את הפגישה")} value={m.showBooking ? "link" : "manual"} disabled={locked}
        onChange={(v) => onChange({ ...m, showBooking: v === "link" })}
        options={[["link", t("הלקוח, דרך הקישור"), t("בוחר מועד ביומן וזימון נשלח")], ["manual", t("אני קובע/ת את הפגישה"), t("מזינים כאן תאריך ושעה")]]} />
      {locked && <p className="text-xs text-muted-foreground">{t("הפגישה נקבעה דרך הקישור ונמצאת ביומן, ולכן אי אפשר להעביר אותה להזנה ידנית.")}</p>}
      {!m.showBooking && (
        <div className="grid gap-3 sm:grid-cols-3">
          <FieldRow label={t("תאריך הפגישה *")}><Input type="date" value={m.meetingDate} onChange={set("meetingDate")} /></FieldRow>
          <FieldRow label={t("שעה *")} hint={t("שעון ישראל")}><Input type="time" step={300} value={m.meetingTime} onChange={set("meetingTime")} dir="ltr" /></FieldRow>
          <FieldRow label={t("אורך (דקות)")}><Input value={m.meetingMinutes} onChange={set("meetingMinutes")} inputMode="numeric" dir="ltr" placeholder={minutesHint} /></FieldRow>
          <FieldRow label={t("קישור לפגישה (Meet)")} hint={t("לא חובה. נשלח ללקוח בסיכום ההזמנה")} className="sm:col-span-3">
            <Input value={m.meetUrl} onChange={set("meetUrl")} dir="ltr" placeholder="https://meet.google.com/..." />
          </FieldRow>
          {summaryNote && (
            <label className="flex items-center gap-3 text-sm sm:col-span-3">
              <Switch checked={m.sendSummary} onCheckedChange={(v) => onChange({ ...m, sendSummary: v })} />{t("לשלוח ללקוח סיכום הזמנה במייל וב-SMS")}
            </label>
          )}
          <p className="text-xs text-muted-foreground sm:col-span-3">{t("לא נשלח זימון ליומן. המועד נשמר בבקשה, מוצג ללקוח בעמוד, ושאר הלקוחות לא יוכלו לקבוע בשעה הזו דרך הקישור.")}</p>
        </div>
      )}
    </div>
  );
}

// how the client pays: through the link, outside it, or not at all ("no payment": a marker that it is not paid)
export function PaymentFields({ m, onChange, locked = false }) {
  const set = (k) => (e) => onChange({ ...m, [k]: e.target.value });
  const kind = payKind(m);
  const paid = m.paymentStatus === "paid";
  const pick = (v) => onChange(v === "link" ? { ...m, showPayment: true }
    : v === "none" ? { ...m, showPayment: false, paymentMethod: "none", paymentStatus: "pending" }
      : { ...m, showPayment: false, paymentMethod: m.paymentMethod === "none" ? "transfer" : m.paymentMethod });
  return (
    <div className="space-y-3 rounded-xl bg-secondary/60 p-3">
      <p className="text-sm font-medium">{t("תשלום")}</p>
      <Choice label={t("תשלום")} value={kind} disabled={locked} onChange={pick}
        options={[["link", t("בכרטיס אשראי בקישור")], ["outside", t("מחוץ לקישור"), t("העברה, ביט, מזומן...")], ["none", t("ללא תשלום"), t("האיפיון מסומן כלא שולם")]]} />
      {locked && <p className="text-xs text-muted-foreground">{t("התשלום התקבל דרך הקישור.")}</p>}
      {kind === "none" && (
        <div className="space-y-2">
          <p className="rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-900">{t("הלקוח לא משלם בקישור. הבקשה מסומנת «ללא תשלום» בכל מקום עד שמסמנים אותה כשולמה.")}</p>
          <FieldRow label={t("פרטים")} hint={t("למשל: למה ללא תשלום")}><Input value={m.paymentNote} onChange={set("paymentNote")} /></FieldRow>
        </div>
      )}
      {kind === "outside" && (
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
  );
}

// the meeting and the payment, as the request page edits them
export function ManualFields({ m, onChange, minutesHint, locked = {} }) {
  return (
    <div className="space-y-3">
      <MeetingFields m={m} onChange={onChange} minutesHint={minutesHint} locked={locked.booking} />
      <PaymentFields m={m} onChange={onChange} locked={locked.payment} />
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
                    <td className="p-3 tabular-nums">{x.noPayment ? "—" : <>{x.listPrice && <s className="me-1.5 text-xs text-muted-foreground">{nis(x.listPrice)}</s>}{nis(x.price)}</>}</td>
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

// the form's two layouts: everything on one page, or step by step with a summary before sending
const VIEW_KEY = "pa.discoveryView";
const storedView = () => { try { return localStorage.getItem(VIEW_KEY) === "steps" ? "steps" : "page"; } catch { return "page"; } };
const STEPS = [t("לקוח"), t("העמוד ללקוח"), t("פגישה"), t("מחיר ותשלום"), t("אנשי קשר"), t("סיכום ושליחה")];
const STEP_TONE = { ok: "bg-emerald-100 text-emerald-800", warn: "bg-amber-100 text-amber-800", error: "bg-red-100 text-red-800" };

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
  // page: the usual form; steps: one part at a time (the choice is kept in this browser)
  const [view, setViewState] = useState(storedView);
  const setView = (v) => { setViewState(v); setError(""); try { localStorage.setItem(VIEW_KEY, v); } catch { /* this load only */ } };
  const [step, setStep] = useState(0);
  // in the CRM's frame: the CRM can open the frame over its whole window
  const [full, setFull] = useState(false);
  const toggleFull = () => { tellCrm(full ? "collapse" : "expand", "discovery"); setFull(!full); };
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
  // leaving the form: the CRM's frame goes back to its size
  useEffect(() => () => { if (inCrm) tellCrm("collapse", "discovery"); }, []);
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
  // every check of the form: [the error, the step it is on, under "show more" in the one-page form]
  const checks = () => [
    !f.clientName.trim() && [t("יש להזין את שם הלקוח"), 0],
    f.email && !isEmail(f.email) && [t("כתובת האימייל לא תקינה"), 0],
    // optional here (the client fills them when paying), but Grow refuses invalid ones
    f.phone.trim() && !mobileIL(f.phone) && [FIELD_ERRORS.phone, 0],
    roiError(roi) && [roiError(roi), 1, !pre.roi?.url],
    meetingError(manual) && [meetingError(manual), 2],
    f.taxId.trim() && !taxIdIL(f.taxId) && [FIELD_ERRORS.taxId, 3, true],
    payKind(manual) !== "none" && listPrice.trim() && !(Number(listPrice) > price) && [t("המחיר לפני הנחה צריך להיות גבוה מהמחיר"), 3, true],
    paymentError(manual) && [paymentError(manual), 3],
  ].filter(Boolean);
  // what the form holds, checked: the body for the API, or the first thing to fix
  const body = (sending) => {
    const [first] = checks();
    if (first) return { error: first[0], step: first[1], more: first[2] };
    const to = sending ? sendBody(send, { email: f.email, phone: f.phone, mail: f.sendEmail, smsReady, myEmail: me?.crm ? me.email : "" }) : {};
    if (to.error) return { error: to.error, step: 0 };
    return { body: { ...f, ...to, contacts: undefined, ...contacts, price: f.price || undefined, listPrice: payKind(manual) === "none" ? "" : listPrice.trim(), meetingMinutes: f.meetingMinutes || undefined, pitch: pitchBody(pitch), roi: roiBody(roi), crmClientId: pre.crmClientId || undefined, ...manualBody(manual) } };
  };
  const showError = (b) => { if (b.more) setMore(true); if (view === "steps") setStep(b.step ?? 0); setError(b.error); };

  const save = async (e) => {
    e.preventDefault();
    setError("");
    // in steps, Enter in a field moves on; only the summary sends
    if (view === "steps" && step < STEPS.length - 1) return setStep(step + 1);
    const b = body(true);
    if (b.error) return showError(b);
    setBusy(true);
    try {
      const r = await api("sales/discovery", { method: "POST", body: b.body });
      sentToast(r);
      if (r.summary) toast({ title: t("סיכום ההזמנה: {sent}", { sent: sentText(r.summary) }) });
      tellCrm("created", "discovery", r.item.id);
      navigate(`/sales/discovery/${r.item.id}`);
    } catch (err) { setBusy(false); setError(errorText(err)); }
  };

  const [looking, setLooking] = useState(false);
  const look = async () => {
    setError("");
    const b = body(false);
    if (b.error) return showError(b);
    setLooking(true);
    try { setPreview((await api("sales/discovery?preview=1", { method: "POST", body: b.body })).view); } catch (err) { setError(errorText(err)); }
    setLooking(false);
  };

  // what the closed "show more" line says: the values the request goes out with unless they are changed
  const minutes = f.meetingMinutes || def?.meetingMinutes || 60;
  const priceText = listPrice.trim() && Number(listPrice) > price ? t('מחיר {price} + מע"מ, במקום {list}', { price: nis(price), list: nis(Number(listPrice)) }) : t('מחיר {price} + מע"מ', { price: nis(price) });
  const kind = payKind(manual);
  // "no payment": no price is shown anywhere, so none is asked for
  const moreSummary = [kind !== "none" && priceText, t("פגישה של {n} דקות", { n: minutes })].filter(Boolean).join(" · ");
  // the plan's link came with the client from the CRM: it is part of what goes out, so it stays in view
  const roiGiven = Boolean(pre.roi?.url);

  // ---- the parts of the form, shared by both layouts ----
  const clientPart = (<>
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
  </>);
  const roiPart = (
    <div className="space-y-2">
      <p className="text-sm font-medium">{t("איפיון ROI מהשיחה")}</p>
      <RoiFields r={roi} onChange={setRoi} />
    </div>
  );
  const pitchPart = (
    <div className="space-y-2">
      <p className="text-sm font-medium">{t("משפטי מפתח בראש העמוד")}</p>
      <PitchFields p={pitch} onChange={setPitch} roiUrl={roiError(roi) ? "" : roi.url.trim()} auto />
    </div>
  );
  const notePart = <FieldRow label={t("הערה אישית ללקוח")} hint={t("מופיעה בראש העמוד. למשל: מה סיכמנו בשיחה")}><Textarea value={f.note} onChange={set("note")} rows={3} /></FieldRow>;
  const minutesPart = <FieldRow label={t("אורך הפגישה (דקות)")}><Input value={f.meetingMinutes} onChange={set("meetingMinutes")} inputMode="numeric" dir="ltr" placeholder={String(def?.meetingMinutes ?? 60)} /></FieldRow>;
  const pricePart = (<>
    <FieldRow label={t('מחיר לפני מע"מ')} hint={t('{amount} כולל מע"מ', { amount: nis(Math.round(price * (1 + vat / 100) * 100) / 100) })}>
      <Input value={f.price} onChange={set("price")} inputMode="decimal" dir="ltr" placeholder={String(def?.defaultPrice ?? "")} />
    </FieldRow>
    <FieldRow label={t("מחיר לפני הנחה")} hint={t("יופיע מחוק ליד המחיר, במייל ובעמוד. ריק = בלי")}>
      <Input value={listPrice} onChange={set("listPrice")} inputMode="decimal" dir="ltr" />
    </FieldRow>
  </>);
  const taxPart = <FieldRow label={t("ח.פ / ע.מ")} hint={kind === "link" ? t("לחשבונית; הלקוח יכול לשנות בתשלום") : t("לחשבונית")}><Input value={f.taxId} onChange={set("taxId")} dir="ltr" /></FieldRow>;
  const meetingPart = <MeetingFields m={manual} onChange={setManual} minutesHint={String(minutes)} />;
  const paymentPart = <PaymentFields m={manual} onChange={setManual} />;
  const contactsPart = (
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
  );
  const errorBox = error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>;
  const submit = (
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={busy}>{busy ? t("יוצר...") : t("יצירת קישור ושליחה")}</Button>
      <PreviewButton onClick={look} busy={looking} />
    </div>
  );

  // ---- steps: what each step says on the summary, and its dot (error, worth a look, or done) ----
  const meetingText = manual.showBooking ? t("הלקוח קובע דרך הקישור")
    : manual.meetingDate && manual.meetingTime ? t("נקבעה ידנית · {date} {time} · {n} דקות", { date: manual.meetingDate.split("-").reverse().join("."), time: manual.meetingTime, n: manual.meetingMinutes || minutes }) : t("נקבעה ידנית · חסר מועד");
  const payText = kind === "link" ? t("בכרטיס אשראי בקישור") : kind === "none" ? <Pill tone="amber">{t("ללא תשלום")}</Pill>
    : `${payMethodLabel(manual.paymentMethod)} · ${manual.paymentStatus === "paid" ? t("שולם") : t("עוד לא שילם")}`;
  // the numbers the text message goes to, as sendBody picks them
  const smsCount = smsReady ? new Set([...(send.smsMain && mobileIL(f.phone) ? [mobileIL(f.phone)] : []), ...send.phones.filter((x) => x.on).map((x) => x.v)]).size : 0;
  const sendText = [f.sendEmail && f.email ? f.email : t("בלי מייל"), smsCount ? t("SMS ל-{n} מספרים", { n: smsCount }) : null].filter(Boolean).join(" · ");
  const errs = checks();
  // worth a look: nothing goes out to the client; the request is not paid by choice
  const warn = [!(f.sendEmail && f.email) && !smsCount ? 0 : null, kind === "none" ? 3 : null];
  const toneOf = (i) => (errs.some((e) => e[1] === i) ? "error" : warn.includes(i) ? "warn" : "ok");
  const summaryRows = [
    [0, t("לקוח"), [f.clientName, f.companyName].filter(Boolean).join(" · ")],
    [0, t("נשלח ב"), sendText],
    [1, t("כותרת בעמוד"), pitch.headline || t("פתיחה רגילה")],
    [1, t("איפיון ROI"), roi.url.trim() ? (roi.show ? t("מצורף לעמוד של הלקוח") : t("לא מוצג ללקוח")) : t("בלי")],
    [2, t("פגישה"), meetingText],
    [2, t("קישור לפגישה"), !manual.showBooking && manual.meetUrl.trim() ? <span dir="ltr">{manual.meetUrl}</span> : null],
    [3, t("מחיר"), kind !== "none" && priceText],
    [3, t("תשלום"), payText],
    [4, t("ראש צוות"), contacts.leadName],
  ].filter(([, , v]) => v);
  const stepContent = [
    clientPart,
    <>{roiPart}{pitchPart}{notePart}</>,
    // a meeting sales sets has its own length field
    <>{manual.showBooking && minutesPart}{meetingPart}</>,
    <><div className="grid gap-4 sm:grid-cols-2">{kind !== "none" && pricePart}{taxPart}</div>{paymentPart}</>,
    contactsPart,
    <>
      <dl className="divide-y divide-border text-sm">
        {summaryRows.map(([s, k, v]) => (
          <div key={k} className="flex items-center gap-3 py-2">
            <dt className="w-28 shrink-0 text-muted-foreground">{k}</dt>
            <dd className="min-w-0 flex-1 break-words">{v}</dd>
            <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => setStep(s)}>{t("עריכה")}</Button>
          </div>
        ))}
      </dl>
      {kind === "none" && <p className="rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-900">{t("האיפיון מסומן «ללא תשלום». הלקוח לא יתבקש לשלם בקישור.")}</p>}
      {!manual.showBooking && manual.sendSummary && <p className="text-xs text-muted-foreground">{t("הלקוח יקבל גם סיכום הזמנה במייל וב-SMS: מועד, משך, קישור לפגישה, מחיר ומצב התשלום.")}</p>}
    </>,
  ];
  const last = STEPS.length - 1;

  // full screen in the CRM: a wider page, the parts side by side
  const cols = full ? "grid items-start gap-x-8 gap-y-5 lg:grid-cols-2 [&>*]:min-w-0" : "space-y-4";
  return (
    <div className={full ? "mx-auto max-w-6xl" : "max-w-2xl"}>
      {!inCrm && <Link to="/sales/discovery" className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowRight className="h-4 w-4 ltr:-scale-x-100" />{t("בקשות איפיון")}</Link>}
      <PageHeader title={t("בקשת איפיון חדשה")} subtitle={t("הלקוח יקבל קישור לעמוד הספרינט.")}>
        <div className="flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label={t("תצוגה")} className="inline-flex rounded-lg border border-border p-0.5 text-sm">
            {[["page", t("רגיל")], ["steps", t("בשלבים")]].map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={view === k} onClick={() => setView(k)}
                className={`rounded-md px-3 py-1 ${view === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>{l}</button>
            ))}
          </div>
          {inCrm && (
            <Button type="button" size="sm" variant="outline" onClick={toggleFull} aria-pressed={full}>
              {full ? <Minimize2 className="ms-1 h-4 w-4" /> : <Maximize2 className="ms-1 h-4 w-4" />}{full ? t("הקטנה") : t("מסך מלא")}
            </Button>
          )}
        </div>
      </PageHeader>
      {view === "steps" ? (
        <form onSubmit={save} className="space-y-5 rounded-2xl border border-border bg-card p-5">
          <ol className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {STEPS.map((s, i) => {
              const tone = toneOf(i);
              return (
                <li key={s}>
                  <button type="button" onClick={() => setStep(i)} aria-current={step === i ? "step" : undefined} className="flex w-full flex-col items-center gap-1 text-center text-xs">
                    <span className={`flex h-7 w-7 items-center justify-center rounded-full ${step === i ? "bg-primary text-primary-foreground" : i === last ? "bg-secondary text-muted-foreground" : STEP_TONE[tone]}`}>
                      {step === i || i === last ? i + 1 : tone === "ok" ? <Check className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
                    </span>
                    <span className={step === i ? "font-medium" : "text-muted-foreground"}>{s}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          <h2 className="text-base font-semibold">{STEPS[step]}</h2>
          <div className={step === last ? "space-y-4" : cols}>{stepContent[step]}</div>
          {errorBox}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {step === last ? submit : <Button type="submit">{t("המשך")}</Button>}
            {step > 0 && <Button type="button" variant="ghost" onClick={() => setStep(step - 1)}>{t("חזרה")}</Button>}
          </div>
        </form>
      ) : (
        <form onSubmit={save} className="space-y-5 rounded-2xl border border-border bg-card p-5">
          <div className={full ? "grid items-start gap-8 lg:grid-cols-2 [&>*]:min-w-0" : "space-y-5"}>
            <div className="space-y-5">
              {clientPart}
              {roiGiven && roiPart}
              {pitchPart}
            </div>
            {/* who sets the meeting and how the client pays: always in view */}
            <div className="space-y-5">
              {meetingPart}
              {paymentPart}
            </div>
          </div>
          <MoreFields open={more} onToggle={() => setMore((v) => !v)} summary={moreSummary}>
            <div className="grid gap-4 sm:grid-cols-2">{kind !== "none" && pricePart}{minutesPart}{taxPart}</div>
            {notePart}
            {!roiGiven && roiPart}
            {contactsPart}
          </MoreFields>
          {errorBox}
          {submit}
        </form>
      )}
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
              !x.noPayment && [t("מחיר"), t('{price} + מע"מ ({total})', { price: nis(x.price), total: nis(x.total) })],
              !x.noPayment && x.listPrice && [t("לפני הנחה"), <s className="text-muted-foreground">{nis(x.listPrice)}</s>],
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
              if (r?.summary) toast({ title: t("סיכום ההזמנה: {sent}", { sent: sentText(r.summary) }) });
              if (r) { setManual(null); tellCrm("updated", "discovery", id); reload(); }
            }}>
              <ManualFields m={manual} onChange={setManual} minutesHint={String(x.meetingMinutes)}
                locked={{ booking: Boolean(x.meetingStart && !x.manualMeeting && !x.heldUntil), payment: x.paidVia === "grow" }} />
              {manualErr && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{manualErr}</p>}
              <div className="flex gap-2"><Button type="submit" size="sm">{t("שמירה")}</Button><Button type="button" size="sm" variant="ghost" onClick={() => setManual(null)}>{t("ביטול")}</Button></div>
            </form>
          ) : (<>
          <Info rows={[
            [t("תשלום"), x.paidAt ? `${t("שולם {date}", { date: dateTime(x.paidAt) })}${x.paidVia === "manual" ? ` (${x.paymentMethod ? payMethodLabel(x.paymentMethod) : t("סומן ידנית")})` : ""}`
              : x.noPayment ? <Pill tone="amber">{t("ללא תשלום")}</Pill>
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
              {!x.paidAt && (x.showPayment || x.noPayment) && <Button size="sm" variant="outline" onClick={() => setConfirm({ title: t("לסמן כשולם?"), description: x.noPayment ? t("האיפיון מסומן «ללא תשלום». אם הלקוח בכל זאת שילם, הוא יסומן כשולם וההיסטוריה תשמור את שני השלבים.") : x.heldUntil ? t("השתמשו בזה כשהתשלום התקבל מחוץ לעמוד (העברה, מזומן). המועד שהלקוח בחר ({time}) ייקבע ביומן והזימון יישלח.", { time: meetingTime(x.meetingStart) }) : t("השתמשו בזה כשהתשלום התקבל מחוץ לעמוד (העברה, מזומן). הלקוח יוכל לקבוע מועד."), onConfirm: () => act({ action: "mark_paid" }, t("סומן כשולם")) })}>{t("סימון כשולם")}</Button>}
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
