import React, { useState } from "react";
import { base44 } from "@/api/base44Client";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/use-toast";
import { t } from "@/i18n";

const SLUG = /^[a-z0-9][a-z0-9-]{0,80}-20\d\d$/; // as in api/_lib/sign.js
const MAX = 3.5 * 1024 * 1024; // a request to the site's API is capped at 4.5 MB, and JSON adds to the file

const ERRORS = {
  slug_taken: "הכתובת כבר תפוסה",
  bad_html: "הקובץ אינו דף HTML שלם",
  too_large: "הקובץ גדול מדי (עד 3.5MB)",
};

// The page's own <title> names it in the list.
const titleOf = (html) => new DOMParser().parseFromString(html, "text/html").title.trim();

export default function CustomPageDialog({ form, onClose, onSaved }) {
  const editing = !!form.id;
  const { toast } = useToast();
  const [slug, setSlug] = useState(form.slug || "");
  const [file, setFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const ready = SLUG.test(slug) && (editing || file);

  const save = async (e) => {
    e.preventDefault();
    if (!ready || saving) return;
    setError("");
    if (file && file.size > MAX) return setError(t(ERRORS.too_large));
    setSaving(true);
    try {
      const data = { slug };
      if (file) {
        data.html = await file.text();
        data.title = titleOf(data.html) || slug;
      }
      if (editing) await base44.entities.Form.update(form.id, data);
      else await base44.entities.Form.create({ ...data, kind: "custom", is_published: true, published_date: new Date().toISOString() });
      toast({ title: editing ? t("הדף נשמר") : t("הדף באוויר") });
      onSaved();
      onClose();
    } catch (err) {
      setError(t(ERRORS[err.data?.error] || "שגיאה בשמירה, נסו שוב"));
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader className="pe-8 text-start sm:text-start">
          <DialogTitle>{editing ? t("עריכת דף מותאם") : t("העלאת דף מותאם")}</DialogTitle>
          <DialogDescription>{t("דף HTML שלם, כמו הצעת מחיר מעוצבת, בקישור נסתר באתר.")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4">
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">{editing ? t("קובץ HTML חדש (לא חובה)") : t("קובץ HTML")}</span>
            <Input type="file" accept=".html,text/html" onChange={(e) => setFile(e.target.files[0] || null)} />
          </label>
          <label className="block space-y-1.5 text-sm">
            <span className="font-medium">{t("כתובת באתר")}</span>
            <Input dir="ltr" value={slug} onChange={(e) => setSlug(e.target.value.trim().toLowerCase())} placeholder="client-name-2027" />
            <span className="block text-xs text-muted-foreground">{t("אותיות באנגלית, מספרים ומקפים, עם שנה בסוף. לדוגמה: client-name-2027")}</span>
          </label>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>{t("ביטול")}</Button>
            <Button type="submit" disabled={!ready || saving}>{saving ? t("שומר...") : editing ? t("שמירה") : t("העלאה ופרסום")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
