import React, { useEffect, useRef, useState } from "react";
import { CheckCircle2, Download, FileText, MessagesSquare, PenLine, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import SignaturePad from "@/components/sign/SignaturePad";
import { api, errorText, FIELD_ERRORS, fileToDataUrl, fullNameOk, getWithRetry, isEmail, mobileIL, taxIdIL } from "@/sales/lib";
import { Container, ErrorLine, Field, Loading, LoadFailed, PreviewStrip, Section, Shell } from "./ui.jsx";
import { AgreementDialog } from "./DealPage.jsx";
import { t } from "@/i18n";

// /agreement: the general agreement, one address for every client whose deal was closed on a one-page order
// or in words. The client fills in who they are and what was agreed, reads and signs. The text and the
// checks are the server's (api/_routes/contracts/general.js).
const EMPTY = {
  companyName: "", taxId: "", address: "", signerName: "", signerRole: "", phone: "", email: "",
  how: "", project: "", pageDate: "", scope: "", price: "", payments: "", service: "",
};
const priceOf = (v) => Number(String(v).replace(/[,\s₪]/g, ""));

function problems(v) {
  const need = (k, text) => (v[k].trim() ? "" : text);
  return {
    companyName: v.companyName.trim().length > 1 ? "" : t("יש להזין שם חברה או שם מלא"),
    taxId: taxIdIL(v.taxId) ? "" : FIELD_ERRORS.taxId,
    address: need("address", t("יש להזין כתובת. היא מופיעה בהסכם")),
    signerName: fullNameOk(v.signerName) ? "" : FIELD_ERRORS.fullName,
    phone: mobileIL(v.phone) ? "" : FIELD_ERRORS.phone,
    email: isEmail(v.email) ? "" : FIELD_ERRORS.email,
    how: need("how", t("יש לבחור איך סיכמנו")),
    project: need("project", t("יש להזין שם לפרויקט")),
    ...(v.how === "page" && { pageDate: need("pageDate", t("יש להזין את תאריך הדף שחתמתם")) }),
    ...(v.how === "words" && {
      scope: need("scope", t("יש לכתוב מה סוכם שנבנה")),
      price: priceOf(v.price) > 0 ? "" : t("יש להזין מחיר"),
      payments: need("payments", t("יש לכתוב מתי ואיך משלמים")),
    }),
  };
}

export default function GeneralPage() {
  const [d, setD] = useState();
  const [v, setV] = useState(EMPTY);
  const [bad, setBad] = useState({});
  const [accept, setAccept] = useState(false);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const pad = useRef(null);
  useEffect(() => { getWithRetry("contracts/general").then(setD).catch(() => setD(null)); }, []);
  useEffect(() => { if (done) window.scrollTo(0, 0); }, [done]);

  if (d === undefined) return <Shell><Loading /></Shell>;
  if (d === null) return <Shell><LoadFailed /></Shell>;
  if (done) return <Shell><Done guid={done} /></Shell>;

  const put = (k, value) => { setV((s) => ({ ...s, [k]: value })); setBad((b) => ({ ...b, [k]: "" })); setError(""); };
  const set = (k) => (e) => put(k, e.target.value);
  const text = (k, label, props = {}, { required = true, hint, className } = {}) => (
    <div className={className} id={`f-${k}`}>
      <Field label={label} required={required} hint={hint} error={bad[k]}><Input value={v[k]} onChange={set(k)} className="h-11" {...props} /></Field>
    </div>
  );

  const sign = async () => {
    setError("");
    const errs = problems(v);
    setBad(errs);
    const first = Object.keys(EMPTY).find((k) => errs[k]);
    if (first) {
      document.getElementById(`f-${first}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      return setError(t("יש להשלים את השדות המסומנים למעלה"));
    }
    if (pad.current.isEmpty()) return setError(t("יש לחתום בתיבת החתימה"));
    if (!accept) return setError(t("יש לסמן את תיבת האישור"));
    setBusy(true);
    try {
      const signature = await fileToDataUrl(await pad.current.toBlob());
      setDone((await api("contracts/general", { method: "POST", body: { version: d.version, values: v, signature, accept: true } })).guid);
    } catch (e) { setBusy(false); setError(errorText(e)); }
  };

  const client = v.companyName.trim() || t("הלקוח");
  const agreement = { ...d.agreement, parties: { company: d.companyLine, client: v.companyName.trim() ? `${v.companyName.trim()} (להלן: "הלקוח")` : "הלקוח, לפי הפרטים שבעמוד" } };
  const ways = [["page", FileText, t("חתמנו על דף הזמנה או הצעת מחיר")], ["words", MessagesSquare, t("סיכמנו בעל פה או בהודעות")]];

  return (
    <Shell>
      {d.preview && <PreviewStrip />}
      <header className="pa-mint">
        <Container className="py-9 sm:py-12">
          <h1 className="text-3xl font-black leading-tight sm:text-5xl">{t("הסכם התקשרות עם פרו אלגוריתם")}</h1>
          <p className="mt-3 max-w-xl text-[17px] leading-relaxed text-[#4F3324]">{t("כבר סיכמנו על העבודה. נשאר למלא את הפרטים, לקרוא את ההסכם ולחתום עליו כאן, בטלפון או במחשב.")}</p>
        </Container>
      </header>
      <Container className="space-y-5 py-6 pb-16">
        <Section title={t("1. הפרטים שלכם")}>
          <div className="grid gap-3 sm:grid-cols-2">
            {text("companyName", t("שם החברה או העסק"), { autoComplete: "organization" })}
            {text("taxId", t("ח.פ / ע.מ / ת.ז"), { inputMode: "numeric", dir: "ltr" })}
            {text("address", t("כתובת"), { autoComplete: "street-address" }, { className: "sm:col-span-2" })}
            {text("signerName", t("שם מלא של החותם"), { autoComplete: "name" })}
            {text("signerRole", t("תפקיד החותם"), {}, { required: false })}
            {text("phone", t("טלפון נייד"), { type: "tel", dir: "ltr", autoComplete: "tel" })}
            {text("email", t("אימייל"), { type: "email", dir: "ltr", autoComplete: "email" })}
          </div>
        </Section>

        <Section title={t("2. מה סיכמנו")}>
          <div id="f-how">
            <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t("איך סיכמנו")}>
              {ways.map(([k, Icon, label]) => (
                <button key={k} type="button" role="radio" aria-checked={v.how === k} onClick={() => put("how", k)}
                  className={`flex min-h-[3.5rem] items-center gap-3 rounded-xl border-2 p-3 text-start text-[15px] font-semibold ${v.how === k ? "border-primary bg-white" : bad.how ? "border-destructive" : "border-border bg-white/60"}`}>
                  <Icon className="h-5 w-5 shrink-0 text-primary" />{label}
                </button>
              ))}
            </div>
            {bad.how && <p role="alert" className="mt-1.5 text-xs font-medium text-destructive">{bad.how}</p>}
          </div>
          {v.how && (
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {text("project", t("שם הפרויקט, או במה מדובר"), {}, { className: v.how === "page" ? "" : "sm:col-span-2" })}
              {v.how === "page" ? (
                <>
                  {text("pageDate", t("תאריך הדף"), { type: "date", dir: "ltr" })}
                  <p className="text-sm text-muted-foreground sm:col-span-2">{t("התכולה, המחיר והתשלומים הם מה שכתוב בדף שחתמתם. אין צורך להעתיק אותם לכאן.")}</p>
                </>
              ) : (
                <>
                  <div id="f-scope" className="sm:col-span-2"><Field label={t("מה סוכם שנבנה")} required error={bad.scope}><Textarea value={v.scope} onChange={set("scope")} rows={4} className="bg-transparent text-base" /></Field></div>
                  {text("price", t('המחיר שסוכם, לפני מע"מ'), { inputMode: "decimal", dir: "ltr" })}
                  {text("service", t("תשלום חודשי לרישיון ולשירות, אם סוכם"), {}, { required: false })}
                  <div id="f-payments" className="sm:col-span-2"><Field label={t("מתי ואיך משלמים")} required error={bad.payments}><Textarea value={v.payments} onChange={set("payments")} rows={2} className="bg-transparent text-base" /></Field></div>
                  <p className="text-sm text-muted-foreground sm:col-span-2">{t("נעבור על הפרטים ונאשר לכם אותם בכתב. אם משהו לא מדויק, נתקן יחד.")}</p>
                </>
              )}
            </div>
          )}
        </Section>

        <Section title={t("3. ההסכם")}>
          <p className="flex items-start gap-3 text-[15px] leading-relaxed">
            <UserCheck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <span>{t("המערכת היא כלי עזר. בעל מקצוע מטעמכם בודק ומאשר כל תוצאה לפני שמשתמשים בה.")}</span>
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
            <p className="text-sm text-muted-foreground">{t("{n} סעיפים", { n: d.agreement.sections.length })}</p>
            <button type="button" onClick={() => setReading(true)} className="text-[15px] font-semibold text-primary underline">{t("קריאת ההסכם המלא")}</button>
          </div>
        </Section>
        {reading && <AgreementDialog d={{ agreement }} onClose={() => setReading(false)} />}

        <section className="pa-card p-5 sm:p-7">
          <h2 className="mb-3 flex items-center gap-2 text-lg font-bold"><PenLine className="h-5 w-5 text-primary" />{t("4. חתימה")}</h2>
          <SignaturePad ref={pad} />
          <label className="mt-4 flex items-start gap-3 text-[15px] leading-relaxed">
            <Checkbox checked={accept} onCheckedChange={(x) => setAccept(x === true)} className="mt-1" />
            <span>{t("קראתי את")} <button type="button" onClick={(e) => { e.preventDefault(); setReading(true); }} className="font-semibold text-primary underline">{t("ההסכם")}</button> {t("ואת פרטי העסקה, אני מסכים/ה לתנאיהם ומוסמך/ת לחתום בשם {client}. ידוע לי שחתימה אלקטרונית זו מחייבת כחתימה בכתב יד.", { client })}</span>
          </label>
          <div className="mt-4 space-y-3">
            <ErrorLine error={error} />
            <Button size="lg" disabled={busy} onClick={sign} className="h-12 w-full rounded-xl text-base font-bold">{busy ? t("חותם ושומר את המסמך...") : t("חתימה על ההסכם")}</Button>
            <p className="text-center text-xs text-muted-foreground">{t("אחרי החתימה אפשר להוריד עותק חתום בפורמט PDF.")}</p>
          </div>
        </section>
      </Container>
    </Shell>
  );
}

function Done({ guid }) {
  return (
    <Container className="py-16 text-center">
      <CheckCircle2 className="mx-auto h-14 w-14 text-[#1F7A55]" />
      <h1 className="mt-4 text-3xl font-black">{t("ההסכם נחתם, תודה")}</h1>
      <p className="mx-auto mt-3 max-w-md text-[17px] text-muted-foreground">{t("קיבלנו את החתימה. נעבור על הפרטים ונאשר לכם את ההסכם בכתב.")}</p>
      <a href={`/api/contracts/general?pdf=${guid}`} className="mt-7 inline-flex h-12 items-center gap-2 rounded-xl bg-primary px-6 font-bold text-primary-foreground"><Download className="h-5 w-5" />{t("הורדת העותק החתום")}</a>
      <p className="mt-3 text-xs text-muted-foreground">{t("כדאי לשמור את הקובץ עכשיו. ההורדה מכאן פעילה ליממה.")}</p>
    </Container>
  );
}
