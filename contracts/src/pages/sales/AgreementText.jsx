import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ChevronDown, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/components/ui/use-toast";
import { api, dateTime, errorText } from "@/sales/lib";
import { inCrm } from "@/sales/embed";
import { Card, FieldRow, LoadError, PageHeader, Spinner, useApi } from "./AdminUi.jsx";
import { Confirm } from "./Discovery.jsx";
import { t } from "@/i18n";

// The agreement's text. Two editors over the same text (api/_lib/deal.js):
// - AgreementText (the page): the text every deal gets from now on. A manager changes any clause, adds and
//   removes clauses and sections; the numbers follow the order.
// - DealAgreementEdits (in the deal form): one deal's own changes, clause texts replaced and special clauses
//   added at the end. The rest of that deal's text keeps following the general text.

const SUB = ["א", "ב", "ג", "ד", "ה", "ו", "ז", "ח", "ט", "י", "יא", "יב"];
const rows = (text) => Math.min(14, Math.max(2, Math.ceil(String(text || "").length / 95)));
const blankText = (x) => ({
  title: x.title || "", subtitle: x.subtitle || "", recitals: [...(x.recitals || [])],
  sections: (x.sections || []).map((s) => ({ title: s.title, clauses: s.clauses.map((c) => ({ text: c.text, sub: (c.sub || []).map((y) => ({ text: y.text })) })) })),
});

const PLACEHOLDER_HINT = () => t("בכל הסכם מוחלפים לפי השירות החודשי של העסקה: {{serviceTerms}} (סעיף 6.2) במועד החיוב הראשון ובזכות להפסיק בסוף כל חודש, {{licenseTerm}} (10.2) בתנאי שהרישיון בתוקף רק כל עוד משלמים, {{aiReviewIncluded}} (6.3) ו-{{liabilityIncluded}} (12.3) בתקופה הכלולה במחיר הפרויקט של עסקאות ישנות (ריק בעסקאות חדשות), ו-{{firstChargeDate}} בתאריך החיוב הראשון.");

export default function AgreementText() {
  const { data, error, reload, setData } = useApi("sales/agreement");
  const [text, setText] = useState(null);
  const [open, setOpen] = useState(null);       // the section being edited
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null);
  useEffect(() => { if (data && !text) setText(blankText(data.text)); }, [data, text]);
  const saved = useMemo(() => (data ? JSON.stringify(blankText(data.text)) : ""), [data]);
  const dirty = Boolean(text) && JSON.stringify(text) !== saved;
  // leaving with unsaved changes
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  if (error) return <LoadError error={error} reload={reload} />;
  if (!data || !text) return <Spinner />;
  const can = data.canEdit;
  const sec = (i, patch) => setText((s) => ({ ...s, sections: s.sections.map((x, j) => (j === i ? { ...x, ...patch } : x)) }));
  const clause = (i, k, patch) => sec(i, { clauses: text.sections[i].clauses.map((c, j) => (j === k ? { ...c, ...patch } : c)) });

  const save = async () => {
    if (text.sections.some((s) => !s.title.trim())) return toast({ title: t("לכל פרק צריך כותרת"), variant: "destructive" });
    setBusy(true);
    try {
      const r = await api("sales/agreement", { method: "PUT", body: { text } });
      setData(r);
      setText(blankText(r.text));
      toast({ title: t("הנוסח נשמר. הסכמים חדשים ייצאו איתו") });
    } catch (e) { toast({ title: errorText(e), variant: "destructive" }); }
    setBusy(false);
  };
  const reset = async () => {
    try {
      const r = await api("sales/agreement", { method: "PUT", body: { reset: true } });
      setData(r);
      setText(blankText(r.text));
      toast({ title: t("חזרנו לנוסח המקורי") });
    } catch (e) { toast({ title: errorText(e), variant: "destructive" }); }
  };

  return (
    <div className="max-w-4xl space-y-5">
      {!inCrm && <Link to="/sales/settings" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowRight className="h-4 w-4 ltr:-scale-x-100" />{t("הגדרות")}</Link>}
      <PageHeader title={t("נוסח ההסכם")} subtitle={t("הנוסח שכל הסכם חדש יוצא איתו. הסכם שלקוח כבר חתם עליו נשאר כפי שנחתם.")}>
        {can && data.edited && <Button variant="outline" onClick={() => setConfirm({ title: t("לחזור לנוסח המקורי?"), description: t("כל השינויים שנעשו בנוסח הכללי יימחקו. הסכמים שכבר נחתמו לא משתנים."), danger: true, onConfirm: reset })}><RotateCcw className="ms-1 h-4 w-4" />{t("חזרה לנוסח המקורי")}</Button>}
        {can && <Button onClick={save} disabled={busy || !dirty}>{busy ? t("שומר...") : dirty ? t("שמירת הנוסח") : t("אין שינויים")}</Button>}
      </PageHeader>

      {!can && <p className="rounded-xl bg-secondary px-4 py-3 text-sm">{t("את נוסח ההסכם משנה רק מנהל. כאן אפשר לקרוא אותו.")}</p>}
      {data.edited && <p className="text-sm text-muted-foreground">{t("הנוסח שונה לאחרונה ב-{at}{by}.", { at: dateTime(data.updatedAt), by: data.updatedBy ? t(" על ידי {name}", { name: data.updatedBy }) : "" })}</p>}
      {can && <p className="text-sm text-muted-foreground">{t("המספור מתעדכן לבד לפי הסדר. הפניות לסעיפים בתוך הטקסט (למשל \"לפי סעיף 7.4\") לא מתעדכנות, ולכן אחרי הוספה או מחיקה של סעיף כדאי לבדוק אותן.")} {PLACEHOLDER_HINT()}</p>}

      <Card title={t("כותרת ומבוא")}>
        <fieldset disabled={!can} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <FieldRow label={t("כותרת ההסכם")}><Input value={text.title} onChange={(e) => setText((s) => ({ ...s, title: e.target.value }))} /></FieldRow>
            <FieldRow label={t("כותרת משנה")}><Input value={text.subtitle} onChange={(e) => setText((s) => ({ ...s, subtitle: e.target.value }))} /></FieldRow>
          </div>
          <p className="text-sm font-medium">{t("הואיל (פסקאות המבוא)")}</p>
          {text.recitals.map((r, i) => (
            <div key={i} className="flex gap-2">
              <Textarea value={r} rows={rows(r)} onChange={(e) => setText((s) => ({ ...s, recitals: s.recitals.map((x, j) => (j === i ? e.target.value : x)) }))} aria-label={t("פסקת מבוא {n}", { n: i + 1 })} />
              {can && <Button type="button" size="icon" variant="ghost" onClick={() => setText((s) => ({ ...s, recitals: s.recitals.filter((_, j) => j !== i) }))} aria-label={t("מחיקת פסקת מבוא {n}", { n: i + 1 })}><Trash2 className="h-4 w-4" /></Button>}
            </div>
          ))}
          {can && <Button type="button" size="sm" variant="outline" onClick={() => setText((s) => ({ ...s, recitals: [...s.recitals, ""] }))}><Plus className="ms-1 h-4 w-4" />{t("פסקת מבוא")}</Button>}
        </fieldset>
      </Card>

      {text.sections.map((s, i) => (
        <section key={i} className="rounded-2xl border border-border bg-card">
          <button type="button" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i}
            className="flex w-full items-center justify-between gap-3 px-5 py-4 text-start">
            <span className="font-semibold">{i + 1}. {s.title || t("פרק חדש")}</span>
            <span className="flex items-center gap-2 text-xs text-muted-foreground">{t("{n} סעיפים", { n: s.clauses.length })}<ChevronDown className={`h-4 w-4 transition ${open === i ? "rotate-180" : ""}`} /></span>
          </button>
          {open === i && (
            <fieldset disabled={!can} className="space-y-4 border-t border-border px-5 py-4">
              <FieldRow label={t("כותרת הפרק")}><Input value={s.title} onChange={(e) => sec(i, { title: e.target.value })} /></FieldRow>
              {s.clauses.map((c, k) => (
                <div key={k} className="space-y-2 rounded-xl bg-secondary/50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold tabular-nums">{i + 1}.{k + 1}</span>
                    {can && <Button type="button" size="sm" variant="ghost" className="text-muted-foreground" onClick={() => sec(i, { clauses: s.clauses.filter((_, j) => j !== k) })}><Trash2 className="ms-1 h-4 w-4" />{t("מחיקת הסעיף")}</Button>}
                  </div>
                  <Textarea value={c.text} rows={rows(c.text)} onChange={(e) => clause(i, k, { text: e.target.value })} aria-label={t("סעיף {n}", { n: `${i + 1}.${k + 1}` })} className="bg-background" />
                  {c.sub.map((x, m) => (
                    <div key={m} className="flex gap-2 ps-6">
                      <span className="pt-2 text-sm text-muted-foreground">({SUB[m] || m + 1})</span>
                      <Textarea value={x.text} rows={rows(x.text)} onChange={(e) => clause(i, k, { sub: c.sub.map((y, j) => (j === m ? { text: e.target.value } : y)) })} aria-label={t("תת-סעיף {n}", { n: `${i + 1}.${k + 1} (${SUB[m] || m + 1})` })} className="bg-background" />
                      {can && <Button type="button" size="icon" variant="ghost" onClick={() => clause(i, k, { sub: c.sub.filter((_, j) => j !== m) })} aria-label={t("מחיקת תת-סעיף")}><Trash2 className="h-4 w-4" /></Button>}
                    </div>
                  ))}
                  {can && c.sub.length < 12 && <Button type="button" size="sm" variant="ghost" onClick={() => clause(i, k, { sub: [...c.sub, { text: "" }] })}><Plus className="ms-1 h-4 w-4" />{t("תת-סעיף")}</Button>}
                </div>
              ))}
              {can && (
                <div className="flex flex-wrap justify-between gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => sec(i, { clauses: [...s.clauses, { text: "", sub: [] }] })}><Plus className="ms-1 h-4 w-4" />{t("סעיף בפרק הזה")}</Button>
                  <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => setConfirm({ title: t("למחוק את פרק {n}?", { n: i + 1 }), description: t("הפרק וכל הסעיפים שבו יוסרו מהנוסח, והפרקים שאחריו ימוספרו מחדש. המחיקה נשמרת רק בלחיצה על \"שמירת הנוסח\"."), danger: true, onConfirm: () => { setText((x) => ({ ...x, sections: x.sections.filter((_, j) => j !== i) })); setOpen(null); } })}>{t("מחיקת הפרק")}</Button>
                </div>
              )}
            </fieldset>
          )}
        </section>
      ))}
      {can && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button type="button" variant="outline" onClick={() => { setText((s) => ({ ...s, sections: [...s.sections, { title: "", clauses: [{ text: "", sub: [] }] }] })); setOpen(text.sections.length); }}><Plus className="ms-1 h-4 w-4" />{t("פרק חדש")}</Button>
          <Button onClick={save} disabled={busy || !dirty}>{busy ? t("שומר...") : dirty ? t("שמירת הנוסח") : t("אין שינויים")}</Button>
        </div>
      )}
      {confirm && <Confirm {...confirm} onClose={() => setConfirm(null)} />}
    </div>
  );
}

/** One deal's own changes to the agreement: value = { overrides, extra, prevail } | null (deal.data.agreement) */
export function DealAgreementEdits({ value, onChange }) {
  const { data, error } = useApi("sales/agreement");
  const [open, setOpen] = useState(null);
  const v = { overrides: value?.overrides || {}, extra: value?.extra || [], prevail: value?.prevail !== false };
  const put = (patch) => {
    const next = { ...v, ...patch };
    onChange(Object.keys(next.overrides).length || next.extra.length ? next : null);
  };
  const override = (key, base, text) => {
    const o = { ...v.overrides };
    if (text.trim() === String(base).trim() || !text.trim()) delete o[key]; else o[key] = text;
    put({ overrides: o });
  };
  if (error) return <p className="text-sm text-destructive">{errorText(error)}</p>;
  if (!data) return <p className="text-sm text-muted-foreground">{t("טוען את נוסח ההסכם...")}</p>;
  const changed = (s) => s.clauses.reduce((n, c) => n + (v.overrides[c.n] ? 1 : 0) + (c.sub || []).filter((x) => v.overrides[`${c.n}.${x.n}`]).length, 0);
  const nextN = data.text.sections.length + 1;

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <p className="text-sm font-medium">{t("סעיפים מיוחדים ללקוח הזה")}</p>
        <p className="text-xs text-muted-foreground">{t("נוספים בסוף ההסכם כפרק {n}, \"{title}\". מופיעים בעמוד של הלקוח וב-PDF החתום.", { n: nextN, title: data.specialTitle })}</p>
        {v.extra.map((x, i) => (
          <div key={i} className="flex gap-2">
            <span className="pt-2 text-sm tabular-nums text-muted-foreground">{nextN}.{i + 1}</span>
            <Textarea value={x} rows={rows(x)} onChange={(e) => put({ extra: v.extra.map((y, j) => (j === i ? e.target.value : y)) })} aria-label={t("סעיף מיוחד {n}", { n: i + 1 })} />
            <Button type="button" size="icon" variant="ghost" onClick={() => put({ extra: v.extra.filter((_, j) => j !== i) })} aria-label={t("מחיקת סעיף מיוחד {n}", { n: i + 1 })}><Trash2 className="h-4 w-4" /></Button>
          </div>
        ))}
        <Button type="button" size="sm" variant="outline" onClick={() => put({ extra: [...v.extra, ""] })} disabled={v.extra.length >= 20}><Plus className="ms-1 h-4 w-4" />{t("סעיף מיוחד")}</Button>
        {v.extra.length > 0 && (
          <label className="flex items-start gap-2 text-sm">
            <Checkbox checked={v.prevail} onCheckedChange={(c) => put({ prevail: c === true })} className="mt-0.5" />
            <span>{t("להוסיף בסוף הפרק: במקרה של סתירה, הסעיפים המיוחדים גוברים על שאר ההסכם")}</span>
          </label>
        )}
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">{t("שינוי סעיפים קיימים, רק בהסכם הזה")}</p>
        <p className="text-xs text-muted-foreground">{t("סעיף שלא נגעתם בו ממשיך לפי הנוסח הכללי.")} {PLACEHOLDER_HINT()}</p>
        {data.text.sections.map((s, i) => (
          <div key={s.n} className="rounded-xl border border-border">
            <button type="button" onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start text-sm">
              <span>{s.n}. {s.title}</span>
              <span className="flex items-center gap-2 text-xs text-muted-foreground">{changed(s) > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 font-medium text-amber-800">{t("{n} שונו", { n: changed(s) })}</span>}<ChevronDown className={`h-4 w-4 transition ${open === i ? "rotate-180" : ""}`} /></span>
            </button>
            {open === i && (
              <div className="space-y-3 border-t border-border p-3">
                {s.clauses.flatMap((c) => [{ key: c.n, label: c.n, base: c.text }, ...(c.sub || []).map((x) => ({ key: `${c.n}.${x.n}`, label: `${c.n} (${x.n})`, base: x.text, sub: true }))]).map((c) => {
                  const mine = v.overrides[c.key];
                  return (
                    <div key={c.key} className={`space-y-1 ${c.sub ? "ps-6" : ""}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold tabular-nums">{c.label}{mine && <span className="ms-2 font-normal text-amber-700">{t("שונה בהסכם הזה")}</span>}</span>
                        {mine && <button type="button" className="text-xs font-medium text-primary underline" onClick={() => override(c.key, c.base, c.base)}>{t("חזרה לנוסח הכללי")}</button>}
                      </div>
                      <Textarea value={mine ?? c.base} rows={rows(mine ?? c.base)} onChange={(e) => override(c.key, c.base, e.target.value)} aria-label={t("סעיף {n}", { n: c.label })} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
