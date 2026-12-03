import React, { useEffect, useRef, useState } from "react";
import { Film, Loader2, Sparkles, Trash2, Upload, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { api, fileToDataUrl } from "@/sales/lib";
import { crmPrefill, tellCrm, withTicket } from "@/sales/embed";
import DemoFilm, { VideoFilm } from "../../client/DemoFilm.jsx";
import { Card, LoadError, Spinner, run, useApi } from "./AdminUi.jsx";
import { t } from "@/i18n";

// The demo film on the client's order page (api/_routes/sales/deal-film.js): sales uploads the demo HTML and
// the client's logo, Claude writes the script, the film is checked here at once (played fast) and Claude fixes
// what did not play, sales watches it, writes Claude notes on what to change, edits the captions and publishes
// it. Until it is published the client sees nothing.

// as in api/_lib/demo-film.js
const DEMO_PART = 3 * 1024 * 1024;
const DEMO_MAX = 200 * 1024 * 1024;
const VIDEO_PART = 2.5 * 1024 * 1024;
const VIDEO_MAX = 60 * 1024 * 1024;
const VIDEO_TYPES = { mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", mov: "video/quicktime" };

const toBase64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

// the demo HTML, gzipped in the browser (text shrinks to a third or less; embedded images barely)
const gzip = (file) => new Response(file.stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer();

// after a new script the film is checked, and what failed goes back to Claude this many times by itself
const AUTO_FIXES = 2;

function FilePick({ accept, label, busy, onFile }) {
  return (
    <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-input bg-background px-3 py-1.5 text-sm hover:bg-accent ${busy ? "pointer-events-none opacity-60" : ""}`}>
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}{label}
      <input type="file" accept={accept} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f); }} />
    </label>
  );
}

const n = (v) => Number(v || 0).toLocaleString("he-IL");

// Can this browser show the file's first frame? A phone's HEVC or a MOV in a codec Chrome lacks would upload
// fine and then show black, here and on the client's page. -> true | false | null (no answer in time: let it go)
function playable(file) {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    const url = URL.createObjectURL(file);
    let timer = null;
    const done = (ok) => { clearTimeout(timer); v.removeAttribute("src"); v.load(); URL.revokeObjectURL(url); resolve(ok); };
    timer = setTimeout(() => done(null), 10000);
    v.muted = true;
    v.preload = "auto";
    v.onloadeddata = () => done(v.videoWidth > 0);
    v.onerror = () => done(false);
    v.src = url;
  });
}

// while Claude writes the script (up to about two minutes): what it is doing now, a bar that fills slowly
// towards the end and never claims to be done, and the time so far
const STEPS = [
  [0, t("קורא את קוד הדמו")],
  [12, t("מאתר את המסכים, הכפתורים והשדות")],
  [30, t("מתכנן את מהלך הסרטון")],
  [55, t("כותב את הלחיצות וההקלדות לכל סצנה")],
  [80, t("כותב כיתוב קצר לכל סצנה")],
  [105, t("בודק שכל צעד מתאים לדמו")],
];
const EXPECT = 120;

export function Writing({ fix }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setElapsed((Date.now() - start) / 1000), 250);
    return () => clearInterval(timer);
  }, []);
  const step = STEPS.filter(([at]) => elapsed >= at).length - 1;
  // eases towards 95%: fast at first, then slower, and keeps creeping past the expected time
  const pct = Math.min(95, 95 * (1 - Math.exp(-elapsed / (EXPECT / 2.2))));
  const sec = Math.floor(elapsed);
  return (
    <div className="film-writing mt-4 overflow-hidden rounded-xl border border-primary/20 bg-primary/[0.04] p-4" role="status" aria-live="polite">
      <div className="flex items-center gap-3">
        <span className="film-orb relative grid h-10 w-10 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
          <Sparkles className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{fix ? t("Claude מתקן את התסריט") : t("Claude כותב את הסרטון")}</p>
          <p key={step} className="film-step text-sm text-muted-foreground">{STEPS[step][1]}…</p>
        </div>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground" dir="ltr">{Math.floor(sec / 60)}:{String(sec % 60).padStart(2, "0")}</span>
      </div>
      <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-primary/10">
        <div className="film-bar h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
      <ol className="mt-3 flex gap-1.5" aria-hidden="true">
        {STEPS.map(([, label], i) => (
          <li key={label} className={`h-1 flex-1 rounded-full transition-colors duration-500 ${i <= step ? "bg-primary/60" : "bg-primary/10"}`} />
        ))}
      </ol>
      <p className="mt-3 text-xs text-muted-foreground">
        {elapsed < EXPECT ? t("בדרך כלל עד שתי דקות. אפשר להמשיך למלא את שאר הטופס בינתיים.") : t("לוקח קצת יותר מהרגיל, עוד רגע.")}
      </p>
    </div>
  );
}

// what the scripts of this deal cost: the last request and the total
function Usage({ rows }) {
  const last = rows[rows.length - 1];
  const sum = (k) => rows.reduce((s, r) => s + (r[k] || 0), 0);
  const priced = rows.every((r) => r.usd != null);
  const usd = (v) => `$${v.toFixed(2)}`;
  return (
    <p className="mt-2 text-xs text-muted-foreground">
      {t("בקשה אחרונה{fix}: {input} טוקני קלט{cache}, {output} טוקני פלט{usd}.", {
        fix: last.fix ? t(" (תיקון)") : "", input: n(last.input + last.cacheWrite + last.cacheRead),
        cache: last.cacheRead ? t(" ({n} מהמטמון)", { n: n(last.cacheRead) }) : "", output: n(last.output), usd: last.usd != null ? ` · ${usd(last.usd)}` : "",
      })}
      {rows.length > 1 && t(' סה"כ לעסקה ({count} בקשות): {input} קלט, {output} פלט{usd}.', {
        count: rows.length, input: n(sum("input") + sum("cacheWrite") + sum("cacheRead")), output: n(sum("output")), usd: priced ? ` · ${usd(sum("usd"))}` : "",
      })}
    </p>
  );
}

// id: a saved deal. Without it (the new-deal form) the film is a draft: the first upload creates it, onDraft
// gets its id, and creating the deal moves it into the deal (deals.js filmDraft). project/summary: the form's.
export default function DealFilm({ id, draft, onDraft, project, summary, onFilm }) {
  // the draft id arrives with the first answer; a video upload already under way goes on with it
  const draftRef = useRef(draft || null);
  useEffect(() => { draftRef.current = draft || draftRef.current; }, [draft]);
  const where = () => (id ? `id=${id}` : `draft=${draftRef.current || "new"}`);
  const path = `sales/deal-film?${id ? `id=${id}` : `draft=${draft || "new"}`}`;
  const { data, setData } = useApi(path);
  const call = (body) => api(`sales/deal-film?${where()}`, { method: "POST", body: id ? body : { ...body, project, summary, crmClientId: crmPrefill().crmClientId || undefined } }).then((r) => {
    if (!/_part$/.test(body.action) || body.index === body.total - 1) tellCrm("updated", "film", id || r?.draft);
    if (!id && r?.draft && r.draft !== draftRef.current) { draftRef.current = r.draft; onDraft?.(r.draft); }
    return r;
  });
  const [busy, setBusy] = useState("");            // demo | logo | generate | save
  const [failures, setFailures] = useState(null);  // after watching the preview
  const [captions, setCaptions] = useState(null);  // editing
  const [json, setJson] = useState(null);          // editing the whole script
  const [watch, setWatch] = useState(0);           // remounts the preview
  const [sent, setSent] = useState(null);          // the video upload: parts sent of total
  const [demoSent, setDemoSent] = useState(null);  // the same for a large demo
  const [notes, setNotes] = useState("");          // what sales asks Claude to change
  // the check after a new script: { round (automatic fixes so far), at: [scene, scenes] }
  const [checking, setChecking] = useState(null);
  const film = data?.film;
  const filmRef = useRef(film);
  filmRef.current = film;
  useEffect(() => { if (data) onFilm?.(data.film || null); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setCaptions(null); setJson(null); setFailures(null); }, [film?.scriptAt, film?.demoV]);

  const post = async (body, ok, kind) => {
    setBusy(kind);
    const r = await run(() => call(body), ok);
    setBusy("");
    if (r) setData(r);
    return r;
  };

  // in parts of DEMO_PART (a request takes up to 4.5MB), one after the other; most demos are one part
  const uploadDemo = async (file) => {
    if (!/\.html?$/i.test(file.name)) return run(() => Promise.reject({ code: "unsupported_file_type" }));
    setBusy("demo");
    const gz = await gzip(file).catch(() => null);
    if (!gz || gz.byteLength > DEMO_MAX) { setBusy(""); return run(() => Promise.reject({ code: gz ? "too_large" : "bad_demo" })); }
    const total = Math.max(1, Math.ceil(gz.byteLength / DEMO_PART));
    let r = null;
    for (let i = 0; i < total; i++) {
      if (total > 1) setDemoSent([i, total]);
      const part = toBase64(gz.slice(i * DEMO_PART, Math.min(gz.byteLength, (i + 1) * DEMO_PART)));
      r = await run(() => call({ action: "demo_part", index: i, total, size: gz.byteLength, name: file.name, data: part }), i === total - 1 ? t("הדמו הועלה") : null);
      if (!r) break;
    }
    setDemoSent(null);
    setBusy("");
    if (r) setData(r);
    return r;
  };

  // the demo that is already on the client's card, and the film from it in the same click
  const cardDemo = crmPrefill().demo;
  const [cardFailed, setCardFailed] = useState(false); // then the file is uploaded here after all
  const fromCard = async () => {
    setBusy("demo");
    const file = await run(async () => {
      const res = await fetch(cardDemo.url).catch(() => null);
      if (!res?.ok) throw { code: "card_demo_failed" };
      return new File([await res.blob()], /\.html?$/i.test(cardDemo.name || "") ? cardDemo.name : "demo.html");
    });
    setBusy("");
    if (!file) setCardFailed(true);
    if (file && await uploadDemo(file)) await generate(null);
  };

  const uploadLogo = async (file) => {
    setBusy("logo");
    const up = await run(async () => api("sales/upload", { method: "POST", body: { name: file.name, data_url: await fileToDataUrl(file) } }));
    setBusy("");
    if (up) await post({ action: "logo", fileId: up.fileId }, t("הלוגו נשמר"), "logo");
  };

  // a ready video, in parts (a request takes up to 4.5MB), one after the other
  const uploadVideo = async (file) => {
    const type = file.type && Object.values(VIDEO_TYPES).includes(file.type) ? file.type : VIDEO_TYPES[file.name.split(".").pop().toLowerCase()];
    if (!type) return run(() => Promise.reject({ code: "unsupported_file_type" }));
    if (file.size > VIDEO_MAX) return run(() => Promise.reject({ code: "video_too_large" }));
    const total = Math.ceil(file.size / VIDEO_PART);
    setBusy("video");
    if (await playable(file) === false) { setBusy(""); return run(() => Promise.reject({ code: "video_unplayable" })); }
    let r = null;
    for (let i = 0; i < total; i++) {
      setSent([i, total]);
      const data = toBase64(await file.slice(i * VIDEO_PART, Math.min(file.size, (i + 1) * VIDEO_PART)).arrayBuffer());
      r = await run(() => call({ action: "video_part", index: i, total, size: file.size, name: file.name, type, data }), i === total - 1 ? t("הסרטון הועלה") : null);
      if (!r) break;
    }
    setSent(null);
    setBusy("");
    if (r) setData(r);
  };

  // Claude writes the script, or fixes it (fix: { failures, notes }); then the film is checked (onChecked)
  const [writingFix, setWritingFix] = useState(false);
  const generate = async (fix, round = 0) => {
    setWritingFix(Boolean(fix));
    setChecking(null);
    const cur = filmRef.current;
    const r = await post(fix ? { action: "generate", failures: fix.failures || [], notes: fix.notes || undefined, script: cur.script } : { action: "generate" }, null, "generate");
    if (!r) return;
    if (fix?.notes) setNotes("");
    setFailures(null);
    if (r.film?.script) setChecking({ round, at: null });
  };
  // the check ran: what failed goes back to Claude, up to AUTO_FIXES times, and is checked again
  const onChecked = (fails) => {
    const round = checking?.round || 0;
    if (fails.length && round < AUTO_FIXES) { generate({ failures: fails }, round + 1); return; }
    setChecking(null);
    setFailures(fails);
    setWatch((w) => w + 1);
  };

  if (!data) return <Card title={t("סרטון דמו")}><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></Card>;

  const fileUrl = (kind, v) => withTicket(`/api/sales/deal-file?${where()}&kind=${kind}&v=${v}`);
  const demoUrl = film?.hasDemo ? fileUrl("demo", film.demoV) : null;
  const parts = film?.demoParts || 1;
  const logoUrl = film?.hasLogo ? fileUrl("logo", film.logoV) : null;
  const scenes = film?.script?.scenes || [];
  const videoUrl = film?.hasVideo ? fileUrl("video", film.videoV) : null;

  return (
    <Card title={t("סרטון דמו בעמוד ההזמנה")} actions={(film?.script || film?.hasVideo) && (
      <label className="flex items-center gap-2 text-sm">
        <Switch checked={film.published} disabled={busy === "save"} onCheckedChange={(v) => post({ action: "save", published: v }, v ? t("הסרטון מוצג ללקוח") : t("הסרטון הוסתר"), "save")} />
        {t("מוצג ללקוח")}
      </label>
    )}>
      <p className="mb-3 text-sm text-muted-foreground">
        {t("מעלים את קובץ ה-HTML של הדמו ואת הלוגו של הלקוח. Claude כותב תסריט שעובר על כל מסכי הדמו, הסרטון נבדק כאן מיד ומה שלא רץ חוזר ל-Claude לתיקון. אחרי הצפייה אפשר לכתוב ל-Claude הערות על מה לשנות. בעמוד ההזמנה הדמו האמיתי רץ לבד עם סמן וכיתובים. אם המתכנת כבר הקליט סרטון, אפשר להעלות אותו במקום, והוא מוצג במקום הסרטון של Claude.")}
        {!id && t(" הסרטון נשמר עם העסקה, והלקוח רואה אותו כבר בכניסה הראשונה לקישור.")}
      </p>
      {!data.configured && <p className="mb-3 rounded-lg bg-amber-50 p-2 text-sm text-amber-900">{t("ANTHROPIC_API_KEY לא מוגדר בשרת, ולכן אי אפשר לכתוב תסריט.")}</p>}

      <div className="flex flex-wrap items-center gap-2">
        {cardDemo?.url && !film?.hasDemo && (
          <Button size="sm" disabled={!data.configured || Boolean(busy)} onClick={fromCard}>
            {busy === "demo" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}{t("יצירת הסרטון מהדמו שבכרטיס")}
          </Button>
        )}
        {(film?.hasDemo || !cardDemo?.url || cardFailed) && <FilePick accept=".html,.htm,text/html" label={film?.hasDemo ? t("החלפת הדמו") : t("העלאת הדמו (HTML)")} busy={busy === "demo"} onFile={uploadDemo} />}
        <FilePick accept="image/png,image/jpeg,image/webp" label={film?.hasLogo ? t("החלפת הלוגו") : t("לוגו הלקוח")} busy={busy === "logo"} onFile={uploadLogo} />
        {logoUrl && <img src={logoUrl} alt="" className="h-8 max-w-32 rounded border border-border bg-white object-contain p-0.5" />}
        {film?.hasDemo && (
          <Button size="sm" disabled={!data.configured || Boolean(busy)} onClick={() => generate(null)}>
            {busy === "generate" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {film.script ? t("תסריט חדש") : t("יצירת הסרטון")}
          </Button>
        )}
        {film?.hasDemo && <Button size="sm" variant="ghost" className="text-destructive" disabled={Boolean(busy)} onClick={() => post({ action: "remove", what: "demo" }, t("הדמו הוסר"), "save")}><Trash2 className="h-4 w-4" />{t("הסרת הדמו")}</Button>}
      </div>

      <div className="mt-4 rounded-xl border border-dashed border-border p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Film className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-medium">{t("סרטון מוכן")}</span>
          <FilePick accept="video/mp4,video/webm,video/quicktime,.mp4,.m4v,.webm,.mov" label={film?.hasVideo ? t("החלפת הסרטון") : t("העלאת סרטון (MP4, עד 60MB)")} busy={busy === "video"} onFile={uploadVideo} />
          {film?.hasVideo && <Button size="sm" variant="ghost" className="text-destructive" disabled={Boolean(busy)} onClick={() => post({ action: "remove", what: "video" }, t("הסרטון הוסר"), "save")}><Trash2 className="h-4 w-4" />{t("הסרת הסרטון")}</Button>}
        </div>
        {sent && <p className="mt-2 text-sm text-muted-foreground">{t("מעלה… חלק {i} מתוך {total}", { i: sent[0] + 1, total: sent[1] })}</p>}
        {film?.hasVideo && (
          <>
            <p className="mt-2 text-xs text-muted-foreground">{film.videoName} · {Math.round(film.videoSize / 1024 / 1024 * 10) / 10}MB · {t("זה מה שהלקוח רואה")}{film.script ? t(" (במקום הסרטון של Claude)") : ""}</p>
            <VideoFilm key={film.videoV} video={videoUrl} logo={logoUrl} title={project} className="mt-3 max-w-3xl" />
          </>
        )}
      </div>
      {demoSent && <p className="mt-2 text-sm text-muted-foreground">{t("מעלה את הדמו… חלק {i} מתוך {total}", { i: demoSent[0] + 1, total: demoSent[1] })}</p>}
      {film?.hasDemo && <p className="mt-2 text-xs text-muted-foreground">{film.demoName}{film.demoSize ? ` · ${film.demoSize >= 1024 * 1024 ? `${Math.round(film.demoSize / 1024 / 1024 * 10) / 10}MB` : `${Math.round(film.demoSize / 1024)}KB`}` : ""}</p>}
      {film?.usage?.length > 0 && <Usage rows={film.usage} />}
      {busy === "generate" && <Writing fix={writingFix} />}

      {demoUrl && film.script && busy !== "generate" && (
        <div className="mt-5">
          {checking ? (
            <>
              <div className="mb-2 flex items-center gap-2 text-sm text-muted-foreground" role="status" aria-live="polite">
                <Loader2 className="h-4 w-4 animate-spin" />
                {checking.round ? t("Claude תיקן את מה שלא רץ. בודקים שוב") : t("בודקים שכל פעולה בסרטון רצה")}
                {checking.at && t(" · סצנה {i} מתוך {n}", { i: checking.at[0] + 1, n: checking.at[1] })}
              </div>
              <DemoFilm key={`check-${film.scriptAt}`} check demo={demoUrl} parts={parts} logo={logoUrl} script={film.script} title={project}
                onProgress={(i, n) => setChecking((c) => c && { ...c, at: [i, n] })} onDone={onChecked} className="max-w-3xl" />
            </>
          ) : (
            <DemoFilm key={`${watch}-${film.scriptAt}`} demo={demoUrl} parts={parts} logo={logoUrl} script={film.script} title={project} autoplay={false} onDone={setFailures} className="max-w-3xl" />
          )}
          {!checking && failures && (failures.length ? (
            <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm">
              <p className="font-medium text-amber-900">{failures.length === 1 ? t("פעולה אחת לא רצה") : t("{n} פעולות לא רצו", { n: failures.length })}</p>
              <ul className="mt-1 list-inside list-disc text-xs text-amber-900/80" dir="ltr">{failures.slice(0, 8).map((f) => <li key={f}>{f}</li>)}</ul>
            </div>
          ) : <p className="mt-3 text-sm text-emerald-700">{t("כל הפעולות בסרטון רצו.")}</p>)}
          {!checking && (
            <div className="mt-3 max-w-3xl space-y-2">
              <label htmlFor="film-notes" className="text-sm font-medium">{t("הערות ל-Claude")}</label>
              <Textarea id="film-notes" rows={3} value={notes} maxLength={3000} onChange={(e) => setNotes(e.target.value)}
                placeholder={t("מה לשנות בסרטון. למשל: להראות גם את לשונית הדוחות, או שהכיתוב בסצנה 4 לא מתאים למה שמוצג")} />
              <Button size="sm" disabled={!data.configured || Boolean(busy) || !(notes.trim() || failures?.length)}
                onClick={() => generate({ failures: failures || [], notes: notes.trim() })}>
                <Wand2 className="h-4 w-4" />{t("תיקון עם Claude")}
              </Button>
            </div>
          )}
        </div>
      )}

      {film?.script && (
        <div className="mt-5 space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium">{t("כיתובים ({n} סצנות)", { n: scenes.length })}</p>
            {!captions && <Button size="sm" variant="ghost" onClick={() => setCaptions(scenes.map((x) => x.caption))}>{t("עריכה")}</Button>}
          </div>
          {captions ? (
            <form className="space-y-2" onSubmit={async (e) => {
              e.preventDefault();
              const script = { scenes: scenes.map((x, i) => ({ ...x, caption: captions[i] })) };
              if (await post({ action: "save", script }, t("הכיתובים נשמרו"), "save")) setCaptions(null);
            }}>
              {captions.map((c, i) => (
                <div key={i} className="flex items-center gap-2"><span className="w-5 text-xs text-muted-foreground">{i + 1}</span>
                  <Input value={c} maxLength={140} onChange={(e) => setCaptions((cs) => cs.map((x, k) => (k === i ? e.target.value : x)))} /></div>
              ))}
              <div className="flex gap-2"><Button type="submit" size="sm" disabled={busy === "save"}>{t("שמירה")}</Button><Button type="button" size="sm" variant="ghost" onClick={() => setCaptions(null)}>{t("ביטול")}</Button></div>
            </form>
          ) : (
            <ol className="list-inside list-decimal space-y-1 text-sm">{scenes.map((x, i) => <li key={i}>{x.caption}</li>)}</ol>
          )}
          <details className="text-sm" onToggle={(e) => setJson(e.currentTarget.open ? JSON.stringify(film.script, null, 2) : null)}>
            <summary className="cursor-pointer text-muted-foreground">{t("התסריט המלא (JSON)")}</summary>
            {json !== null && (
              <form className="mt-2 space-y-2" onSubmit={async (e) => {
                e.preventDefault();
                let script;
                try { script = JSON.parse(json); } catch { return run(() => Promise.reject({ code: "bad_script" })); }
                await post({ action: "save", script }, t("התסריט נשמר"), "save");
              }}>
                <Textarea dir="ltr" rows={12} className="font-mono text-xs" value={json} onChange={(e) => setJson(e.target.value)} />
                <Button type="submit" size="sm" variant="outline" disabled={busy === "save"}>{t("שמירת התסריט")}</Button>
              </form>
            )}
          </details>
        </div>
      )}
    </Card>
  );
}

// The film of a client, on their card in the CRM: a draft that moves into their next deal, or their deal's film
export function ClientFilm() {
  const [pre] = useState(crmPrefill);
  const { data, error, reload } = useApi(pre.crmClientId ? `sales/deal-film?client=${encodeURIComponent(pre.crmClientId)}` : null);
  const [draft, setDraft] = useState(null);
  if (!pre.crmClientId) return <p className="text-sm text-muted-foreground">{t("הסרטון נפתח מכרטיס לקוח שמור ב-CRM.")}</p>;
  if (error) return <LoadError error={error} reload={reload} />;
  if (!data) return <Spinner />;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{data.id ? t("הסרטון של ההסכם האחרון של הלקוח.") : t("הסרטון נשמר ללקוח ויצורף להסכם הבא שלו.")}</p>
      {data.id
        ? <DealFilm id={data.id} project={pre.companyName || pre.clientName} />
        : <DealFilm draft={draft || data.draft} onDraft={setDraft} project={pre.companyName || pre.clientName} summary="" />}
    </div>
  );
}
