import React from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { FileText, Eye, Pencil, Users, Share2, Copy, Trash2, Link2, FileCode2 } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { fmtDate } from "@/lib/formUtils";
import { t } from "@/i18n";

function Action({ to, href, onClick, icon: Icon, title, danger }) {
  const cls = `grid h-8 w-8 place-items-center rounded-lg transition-colors ${
    danger ? "text-muted-foreground hover:bg-destructive/10 hover:text-destructive" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"
  }`;
  if (href) return <a href={href} target="_blank" rel="noreferrer" title={title} className={cls}><Icon className="h-4 w-4" /></a>;
  if (to) return <Link to={to} title={title} className={cls}><Icon className="h-4 w-4" /></Link>;
  return <button type="button" onClick={onClick} title={title} className={cls}><Icon className="h-4 w-4" /></button>;
}

// a custom contract opens as its own page; a form opens in the editor
function NameLink({ form, className, children }) {
  if (form.kind === "custom") return <a href={`/${form.slug}`} target="_blank" rel="noreferrer" className={className}>{children}</a>;
  return <Link to={`/editor?id=${form.id}`} className={className}>{children}</Link>;
}

export default function FormRow({ form, count, onPublish, onDuplicate, onDelete, onEditCustom, onCopyLink }) {
  const custom = form.kind === "custom";
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      className="grid grid-cols-[1fr_110px_160px_160px_80px_220px] items-center gap-3 rounded-2xl border border-border/70 bg-card px-5 py-4 transition-shadow hover:shadow-[0_8px_30px_-12px_rgba(28,25,23,0.15)]"
    >
      <NameLink form={form} className="flex items-center gap-3 truncate">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-secondary text-muted-foreground">
          {custom ? <FileCode2 className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
        </span>
        <span className="min-w-0">
          <span className="block truncate font-medium">{form.title}</span>
          {custom && <span className="block truncate text-start text-xs text-muted-foreground" dir="ltr">/{form.slug}</span>}
        </span>
      </NameLink>
      <div className="flex items-center gap-2">
        <Switch checked={!!form.is_published} onCheckedChange={(v) => onPublish(form, v)} />
        <span className="text-xs text-muted-foreground">{form.is_published ? t("פורסם") : t("טיוטה")}</span>
      </div>
      <span className="text-sm text-muted-foreground">{fmtDate(form.created_date)}</span>
      <span className="text-sm text-muted-foreground">{fmtDate(form.published_date)}</span>
      <span className="flex items-center gap-1.5 text-sm">{!custom && <><Users className="h-3.5 w-3.5 text-muted-foreground" />{count}</>}</span>
      <div className="flex items-center justify-end gap-1">
        {custom ? (
          <>
            <Action href={`/${form.slug}`} icon={Eye} title={t("צפייה בדף")} />
            <Action onClick={() => onEditCustom(form)} icon={Pencil} title={t("עריכה")} />
            <Action onClick={() => onCopyLink(form)} icon={Link2} title={t("העתקת קישור")} />
          </>
        ) : (
          <>
            <Action to={`/sign?id=${form.id}&preview=1`} icon={Eye} title={t("תצוגה מקדימה")} />
            <Action to={`/editor?id=${form.id}`} icon={Pencil} title={t("עריכה")} />
            <Action to={`/submissions?id=${form.id}`} icon={Users} title={t("תוצאות מילוי")} />
            <Action to={`/share?id=${form.id}`} icon={Share2} title={t("שיתוף")} />
            <Action onClick={() => onDuplicate(form)} icon={Copy} title={t("שכפול")} />
          </>
        )}
        <Action onClick={() => onDelete(form)} icon={Trash2} title={t("מחיקה")} danger />
      </div>
    </motion.div>
  );
}