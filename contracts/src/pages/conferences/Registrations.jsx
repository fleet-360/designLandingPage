import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/sales/lib";
import { t } from "@/i18n";

// /contracts/conferences: everyone who registered on a conference landing page (api/_routes/conferences/list.js),
// with what was sent to them. Admin only.
const signedOut = (e) => {
  if (e?.status === 401) window.location.href = `${import.meta.env.BASE_URL}login`;
};

const when = (d) => (d ? new Date(d).toLocaleString("he-IL", { timeZone: "Asia/Jerusalem", dateStyle: "short", timeStyle: "short" }) : "");
const tick = (d) => (d ? "✓" : "—");

const COLUMNS = [
  ["createdAt", "נרשם בתאריך", (r) => when(r.createdAt)],
  ["eventName", "כנס", (r) => r.eventName],
  ["attending", "מגיע/ה", (r) => (r.attending ? t("כן") : t("לא"))],
  ["name", "שם מלא", (r) => r.name],
  ["company", "חברה", (r) => r.company],
  ["role", "תפקיד", (r) => r.role],
  ["size", "מספר עובדים", (r) => r.size],
  ["count", "כמה מגיעים", (r) => r.count],
  ["phone", "טלפון", (r) => r.phone],
  ["email", "אימייל", (r) => r.email],
  ["updates", "מאשר/ת עדכונים", (r) => (r.updates ? t("כן") : t("לא"))],
  ["crmAt", "CRM", (r) => (r.crmAt ? "✓" : r.crmError ? "✗" : "—")],
  ["confirmationAt", "מייל אישור", (r) => tick(r.confirmationAt)],
  ["reminder1At", "תזכורת 1", (r) => tick(r.reminder1At)],
  ["reminder2At", "תזכורת 2", (r) => tick(r.reminder2At)],
  ["reminder3At", "תזכורת 3", (r) => tick(r.reminder3At)],
];

// CSV with a BOM so Excel opens the Hebrew correctly
function downloadCsv(rows) {
  const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [COLUMNS.map(([, label]) => cell(t(label))).join(",")]
    .concat(rows.map((r) => COLUMNS.map(([, , get]) => cell(get(r))).join(",")));
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `conference-registrations-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function Registrations() {
  const query = useQuery({
    queryKey: ["conferences", "list"],
    queryFn: () => api("conferences/list").then((r) => r.registrations).catch((e) => { signedOut(e); throw e; }),
    retry: (n, e) => e?.status !== 401 && n < 2,
  });
  const [event, setEvent] = useState("");
  const [search, setSearch] = useState("");

  const all = query.data || [];
  const events = useMemo(() => [...new Map(all.map((r) => [r.event, r.eventName])).entries()], [all]);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter((r) => (!event || r.event === event)
      && (!q || [r.name, r.company, r.phone, r.email, r.role].some((v) => String(v || "").toLowerCase().includes(q))));
  }, [all, event, search]);
  const coming = rows.filter((r) => r.attending).length;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-foreground">{t("נרשמים לכנסים")}</h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("{n} נרשמים · {c} מגיעים", { n: rows.length, c: coming })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {events.length > 1 && (
            <select value={event} onChange={(e) => setEvent(e.target.value)} aria-label={t("כנס")}
              className="h-9 rounded-md border border-input bg-background px-2 text-sm">
              <option value="">{t("כל הכנסים")}</option>
              {events.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
            </select>
          )}
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("חיפוש שם, חברה, טלפון או מייל")}
            className="h-9 w-64" aria-label={t("חיפוש")} />
          <Button variant="outline" size="sm" className="gap-2" disabled={!rows.length} onClick={() => downloadCsv(rows)}>
            <Download className="h-4 w-4" />
            {t("ייצוא לאקסל")}
          </Button>
        </div>
      </div>

      <section className="overflow-x-auto rounded-lg border border-border bg-white">
        {query.isLoading ? (
          <div className="space-y-2 p-4">
            {[0, 1, 2].map((i) => <div key={i} className="h-10 animate-pulse rounded-md bg-slate-100" />)}
          </div>
        ) : query.isError ? (
          <p className="px-4 py-10 text-center text-sm text-destructive">{t("לא הצלחנו לטעון את הרשימה. נסו לרענן.")}</p>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-14 text-center">
            <Users className="h-6 w-6 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">{t("עדיין אין נרשמים")}</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-muted-foreground">
              <tr>{COLUMNS.map(([key, label]) => <th key={key} className="whitespace-nowrap px-3 py-2 text-start font-semibold">{t(label)}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {rows.map((r) => (
                <tr key={r.id} className={r.attending ? "" : "text-muted-foreground"}>
                  {COLUMNS.map(([key, , get]) => (
                    <td key={key} className="whitespace-nowrap px-3 py-2" dir={key === "phone" || key === "email" ? "ltr" : undefined}
                      title={key === "crmAt" && r.crmError ? r.crmError : undefined}>{get(r)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
