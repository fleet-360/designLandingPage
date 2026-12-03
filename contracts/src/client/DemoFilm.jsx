import React, { useCallback, useEffect, useRef, useState } from "react";
import { MousePointerClick, Pause, Play, RotateCcw } from "lucide-react";
import { t } from "@/i18n";

// The demo film: the client's real demo plays inside a sandboxed frame, driven by the script Claude wrote
// (api/_lib/demo-film.js). The driver inside the frame moves the cursor and acts; this player sends it one
// action at a time, shows the scene's caption, moves the camera in and out, and lets the viewer pause,
// watch again, or try the demo themselves at the end. Nothing here is a video file.

const W = 1280;
const H = 720;
const INK = "#3A2418";   // coffee, the client pages' ink (client.css)
// the film plays faster than the demo's real pace, like a video at 1.5x: the demo's own clock runs at this
// speed inside the frame (api/_lib/demo-film.js), and the player's pauses shrink with it
export const SPEED = 1.5;
// the check sales' screen runs after Claude writes a script: the same film, faster, without pauses for reading
const CHECK_SPEED = 3;
const INTRO_MS = 2600 / SPEED;
const CAMERA_MS = Math.round(900 / SPEED);
// on a phone the whole 1280px stage is too small to read: the camera follows the cursor, this much closer
const FOLLOW_K = 2;
const FOLLOW_BELOW = 700; // the player's width in CSS pixels under which it follows

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// how long a caption must show to be read: about 18 Hebrew characters a second, and never under 2.4 seconds
const readMs = (caption) => Math.max(2400, 55 * String(caption || "").length);
const label = (a) => `${a.do}${a.selector ? ` ${a.selector}` : ""}${a.text ? ` "${a.text}"` : ""}`;

// the camera: moves in on rect (frame pixels) by k, keeping the frame covered
function camera(rect, k) {
  if (!rect || k <= 1) return "translate(0px,0px) scale(1)";
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const tx = Math.min(0, Math.max(W - W * k, W / 2 - k * cx));
  const ty = Math.min(0, Math.max(H - H * k, H / 2 - k * cy));
  return `translate(${tx}px,${ty}px) scale(${k})`;
}

// A demo stored in parts (a large one) cannot come in one answer: its parts are fetched, put together and
// gunzipped here, the shim and the driver go in as the server puts them in a small demo (withDriver in
// api/_lib/demo-film.js), and it plays from memory in a frame sandboxed by its attribute.
async function assemble(url, parts) {
  const get = (part) => fetch(`${url}&part=${part}`, { credentials: "same-origin" })
    .then((r) => (r.ok ? r : Promise.reject(new Error(String(r.status)))));
  const [scripts, ...blobs] = await Promise.all([
    get("scripts").then((r) => r.json()),
    ...Array.from({ length: parts }, (_, i) => get(i).then((r) => r.blob())),
  ]);
  const html = await new Response(new Blob(blobs).stream().pipeThrough(new DecompressionStream("gzip"))).text();
  const head = /<head[^>]*>/i.exec(html);
  let out = head ? html.slice(0, head.index + head[0].length) + scripts.shim + html.slice(head.index + head[0].length) : scripts.shim + html;
  const end = out.toLowerCase().lastIndexOf("</body>");
  out = end >= 0 ? out.slice(0, end) + scripts.driver + out.slice(end) : out + scripts.driver;
  return URL.createObjectURL(new Blob([out], { type: "text/html" }));
}

// The client's logo, read once: as a data URL (the sandboxed demo cannot load our addresses itself) and what
// it looks like, so it can sit in the demo the way a real product shows its logo: white on a dark bar when it
// is a dark mark on a transparent background, blended into a light bar when it has a white background.
// -> { src, transparent, whiteBg, ink (0 dark .. 1 light) }, or null when it cannot be read
async function readLogo(url) {
  const blob = await fetch(url).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))));
  const src = await new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
  const img = new Image();
  img.src = src;
  await img.decode();
  const w = 96;
  const h = Math.max(1, Math.round((w * img.naturalHeight) / Math.max(1, img.naturalWidth)));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data;
  const at = (x, y) => px.subarray((y * w + x) * 4, (y * w + x) * 4 + 4);
  const corners = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)];
  const transparent = corners.filter((p) => p[3] < 40).length >= 3;
  const whiteBg = !transparent && corners.every((p) => p[0] > 235 && p[1] > 235 && p[2] > 235);
  // the mark itself: the pixels that are neither see-through nor the white background
  let sum = 0;
  let count = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 120) continue;
    const l = (0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255;
    if (whiteBg && l > 0.92) continue;
    sum += l;
    count++;
  }
  return { src, transparent, whiteBg, ink: count ? sum / count : 0.5 };
}

// the logo on the film's dark screens (opening, end): a dark transparent mark turns white, a logo with its
// own background keeps it with soft corners
const onDark = (info) => (info?.transparent
  ? (info.ink < 0.5 ? { filter: "brightness(0) invert(1)" } : {})
  : { borderRadius: 10, boxShadow: "0 6px 24px -8px rgba(0,0,0,.5)" });

/**
 * demo: the demo's address (api/sales/deal-file kind=demo); parts: how many parts it is stored in
 * logo: the client's logo or null; script: { scenes: [{ caption, actions }] }
 * onDone(failures): after a full run, with the actions that could not play (the sales preview shows them)
 * autoplay: start when half of the player is in view (the client page); otherwise on the play button
 * check: sales' check after a new script: starts at once and plays fast, without the opening and the pauses
 *   for reading; onProgress(scene, scenes) on the way
 */
export default function DemoFilm({ demo, parts = 1, logo, script, title, autoplay = true, check = false, onDone, onProgress, className = "" }) {
  const box = useRef(null);
  const frame = useRef(null);
  const [scale, setScale] = useState(0);
  const [run, setRun] = useState(0);              // remounts the frame for each viewing
  const [phase, setPhase] = useState("poster");   // poster | intro | playing | end | free | failed
  const [scene, setScene] = useState(-1);
  const [step, setStep] = useState(0);            // the action within the scene, for the progress bar
  const [paused, setPaused] = useState(false);
  const [cam, setCam] = useState(camera(null, 1));
  const [camMs, setCamMs] = useState(CAMERA_MS);
  const pausedRef = useRef(false);
  const playingRef = useRef(false);
  // the demo's address in the frame: the server's, or one put together here (null while it is, false: failed)
  const [src, setSrc] = useState(parts > 1 ? null : demo);
  const srcRef = useRef(src);
  srcRef.current = src;
  useEffect(() => {
    if (parts <= 1) { setSrc(demo); return undefined; }
    let alive = true;
    let made = null;
    setSrc(null);
    assemble(demo, parts)
      .then((u) => { made = u; if (alive) setSrc(u); else URL.revokeObjectURL(u); })
      .catch((e) => { console.error("[film] demo parts:", e?.message || e); if (alive) setSrc(false); });
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [demo, parts]);
  const follow = !check && scale > 0 && scale * W < FOLLOW_BELOW;
  const followRef = useRef(false);
  followRef.current = follow;
  const ready = useRef(null);
  const pending = useRef(new Map());
  const token = useRef(0);
  const seq = useRef(0);
  const scenes = script?.scenes || [];
  const [logoInfo, setLogoInfo] = useState(null);
  const logoRef = useRef(null);
  // the logo inside the demo; when the demo has no place for it, it shows with the captions
  const [branded, setBranded] = useState(true);

  useEffect(() => {
    let alive = true;
    logoRef.current = null;
    setLogoInfo(null);
    if (logo) readLogo(logo).then((v) => { if (alive) { logoRef.current = v; setLogoInfo(v); } }).catch(() => {});
    return () => { alive = false; };
  }, [logo]);

  // fit the 1280x720 stage to the width it gets
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => setScale(e.contentRect.width / W));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // answers from the driver; only from this frame
  useEffect(() => {
    const on = (ev) => {
      const m = ev.data;
      if (!m || m.film !== 1 || ev.source !== frame.current?.contentWindow) return;
      if (m.ready) { ready.current?.(); return; }
      // where the cursor goes: on a phone the camera goes with it
      if (m.look) {
        if (followRef.current && playingRef.current) {
          setCamMs(Math.max(250, Number(m.look.ms) || 0));
          setCam(camera({ x: Number(m.look.x) || 0, y: Number(m.look.y) || 0, w: 0, h: 0 }, FOLLOW_K));
        }
        return;
      }
      const p = pending.current.get(m.id);
      if (p) { pending.current.delete(m.id); p(m); }
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, []);

  const send = useCallback((act) => new Promise((resolve) => {
    const id = ++seq.current;
    const limit = setTimeout(() => { pending.current.delete(id); resolve({ ok: false, error: "no answer" }); }, 12000 + (act.ms || 0));
    pending.current.set(id, (m) => { clearTimeout(limit); resolve(m); });
    frame.current?.contentWindow?.postMessage({ film: 1, id, act }, "*");
  }), []);

  const waitReady = useCallback(() => new Promise((resolve) => {
    // a large demo takes a while to load (and to be put together)
    const limit = setTimeout(() => { ready.current = null; resolve(false); }, 45000);
    ready.current = () => { clearTimeout(limit); ready.current = null; resolve(true); };
    // the frame may have loaded before we listened
    frame.current?.contentWindow?.postMessage({ film: 1, hello: true }, "*");
  }), []);

  const holdWhilePaused = async (t) => { while (pausedRef.current && token.current === t) await sleep(150); };

  const play = useCallback(async () => {
    const t = ++token.current;
    const speed = check ? CHECK_SPEED : SPEED;
    pausedRef.current = false;
    playingRef.current = false;
    setPaused(false);
    setCamMs(CAMERA_MS);
    setCam(camera(null, 1));
    setScene(-1);
    setBranded(true);
    setPhase("intro");
    setRun((r) => r + 1);
    await sleep(50);
    const failures = [];
    // a demo put together here: wait until it is
    for (let i = 0; i < 1200 && srcRef.current === null && token.current === t; i++) await sleep(100);
    if (token.current !== t) return;
    if (!srcRef.current) { setPhase("failed"); onDone?.(["the demo's parts could not be loaded"]); return; }
    // the client's logo goes into the demo while the opening still covers it, so the first frame shows it in place
    const placeLogo = async () => {
      if (!logo) return;
      for (let i = 0; i < 20 && !logoRef.current; i++) await sleep(150);
      const L = logoRef.current;
      if (!L) { setBranded(false); return; }
      const r = await send({ do: "brand", src: L.src, logo: { transparent: L.transparent, whiteBg: L.whiteBg, ink: L.ink }, ...(script?.brand || {}) });
      setBranded(r.ok);
      if (!r.ok && script?.brand) failures.push(`brand (${label({ do: "logo", ...script.brand })}): ${r.error}`);
    };
    const [ok] = await Promise.all([waitReady().then(async (v) => { if (v && token.current === t) await placeLogo(); return v; }), sleep(check ? 0 : INTRO_MS)]);
    if (token.current !== t) return;
    if (!ok) { setPhase("failed"); onDone?.(["the demo did not load in the frame"]); return; }
    await send({ do: "speed", value: speed });
    setPhase("playing");
    playingRef.current = true;
    for (let i = 0; i < scenes.length; i++) {
      setScene(i);
      setStep(0);
      onProgress?.(i, scenes.length);
      const shown = Date.now();
      // following the cursor: each scene opens on the whole screen, then the camera goes in with the cursor
      if (followRef.current && i > 0) {
        setCamMs(CAMERA_MS);
        setCam(camera(null, 1));
        await sleep(CAMERA_MS + 700);
      }
      for (let j = 0; j < scenes[i].actions.length; j++) {
        await holdWhilePaused(t);
        setStep(j);
        if (token.current !== t) return;
        const a = scenes[i].actions[j];
        // following the cursor, the camera is already in
        if (a.do === "zoomOut") { if (!followRef.current) { setCamMs(CAMERA_MS); setCam(camera(null, 1)); await sleep(CAMERA_MS); } continue; }
        const r = await send(a);
        if (token.current !== t) return;
        if (!r.ok) { failures.push(`scene ${i + 1}, action ${j + 1} (${label(a)}): ${r.error}`); continue; }
        if (a.do === "zoom" && r.rect) {
          setCamMs(CAMERA_MS);
          setCam(camera(r.rect, followRef.current ? Math.max(FOLLOW_K, a.scale || 1.4) : a.scale || 1.4));
          if (!check) await sleep(CAMERA_MS + 50);
        }
      }
      setStep(scenes[i].actions.length);
      if (check) { await sleep(150); continue; }
      await sleep((scenes[i].actions.length ? 500 : 2200) / speed);
      // the caption stays until it can be read, however fast the scene's actions were (reading does not
      // speed up with the demo)
      const read = readMs(scenes[i].caption);
      while (Date.now() - shown < read && token.current === t) { await holdWhilePaused(t); await sleep(100); }
      if (token.current !== t) return;
    }
    if (token.current !== t) return;
    playingRef.current = false;
    setCamMs(CAMERA_MS);
    setCam(camera(null, 1));
    setPhase("end");
    onDone?.(failures);
  }, [scenes, script, logo, check, send, waitReady, onDone, onProgress]);

  // sales' check: at once
  useEffect(() => {
    if (check && phase === "poster") play();
  }, [check]); // eslint-disable-line react-hooks/exhaustive-deps

  // the client page: start once, when the viewer reaches the film
  useEffect(() => {
    if (!autoplay || phase !== "poster" || !box.current) return undefined;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); play(); } }, { threshold: 0.5 });
    io.observe(box.current);
    return () => io.disconnect();
  }, [autoplay, phase, play]);

  useEffect(() => () => { token.current++; }, []);

  // a hidden tab stops the demo's animations (requestAnimationFrame) but not our clock: hold the film
  // while the tab is hidden, and go on where it stopped when the viewer comes back
  useEffect(() => {
    let held = false;
    const on = () => {
      if (document.hidden && !pausedRef.current) { held = true; pausedRef.current = true; setPaused(true); }
      else if (!document.hidden && held) { held = false; pausedRef.current = false; setPaused(false); }
    };
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);

  const togglePause = () => { pausedRef.current = !pausedRef.current; setPaused(pausedRef.current); };
  const caption = phase === "playing" && scene >= 0 ? scenes[scene]?.caption : "";
  const progress = phase === "end" || phase === "free" ? scenes.length : Math.max(0, scene);

  return (
    <div className={className}>
      <div ref={box} className="relative w-full overflow-hidden rounded-2xl bg-[#0f0e2a] shadow-[0_24px_60px_-20px_rgba(28,26,79,.55)] ring-1 ring-black/10" style={{ aspectRatio: `${W} / ${H}` }}>
        {/* the stage, scaled to the box; the camera moves inside it */}
        {scale > 0 && phase !== "poster" && (
          <div className="absolute left-0 top-0 origin-top-left" style={{ width: W, height: H, transform: `scale(${scale})` }} dir="ltr">
            <div className="h-full w-full origin-top-left" style={{ transform: cam, transition: `transform ${camMs}ms cubic-bezier(.45,.05,.25,1)` }}>
              {/* the demo is sandboxed by its own response header (Content-Security-Policy: sandbox allow-scripts,
                  api/_routes/sales/deal-file.js): it runs without an origin. A sandbox attribute here would add
                  nothing, and some embedded browsers refuse sandboxed frames outright. A demo put together here
                  (parts > 1) has no response header: the attribute sandboxes it. */}
              {src && (
                <iframe key={run} ref={frame} src={src} title={title || t("דמו")} loading="eager" sandbox={parts > 1 ? "allow-scripts" : undefined}
                  className="block border-0 bg-white" style={{ width: W, height: H }} tabIndex={phase === "free" ? 0 : -1} />
              )}
            </div>
          </div>
        )}
        {/* while it plays the viewer watches; at the end they may take over */}
        {phase !== "free" && <div className="absolute inset-0" aria-hidden="true" />}

        {(phase === "poster" || phase === "intro") && !check && (
          <Intro logo={logoInfo?.src || logo} info={logoInfo} title={title} onPlay={phase === "poster" ? play : null} />
        )}

        {/* on a phone the band would cover a third of the frame: there the caption goes under it */}
        {phase === "playing" && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 hidden bg-gradient-to-t from-black/75 via-black/40 to-transparent px-4 pb-3 pt-10 sm:block sm:px-8 sm:pb-6">
            <div className="flex items-center justify-center gap-3 sm:gap-4">
              {/* the demo had no place for the logo: it leads the captions, on the same band */}
              {!branded && logoInfo && (
                <img src={logoInfo.src} alt="" className="pa-film-cap h-6 max-w-[22%] shrink-0 object-contain sm:h-9" style={onDark(logoInfo)} />
              )}
              <p key={scene} className="pa-film-cap text-center text-[15px] font-bold leading-snug text-white sm:text-2xl" aria-live="polite">{caption}</p>
            </div>
          </div>
        )}

        {phase === "end" && (
          <div className="absolute inset-0 grid place-items-center bg-[#0f0e2a]/70 p-4 text-center backdrop-blur-[2px]">
            <div>
              {logo && <img src={logoInfo?.src || logo} alt="" className="pa-film-cap mx-auto mb-4 h-12 max-w-[55%] object-contain sm:h-16" style={onDark(logoInfo)} />}
              {title && <p className="text-lg font-extrabold text-white sm:text-2xl">{title}</p>}
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button type="button" onClick={play} className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-bold" style={{ color: INK }}>
                  <RotateCcw className="h-4 w-4" />{t("צפייה חוזרת")}
                </button>
                <button type="button" onClick={() => { send({ do: "speed", value: 1 }); setPhase("free"); }} className="inline-flex items-center gap-1.5 rounded-full border border-white/60 px-4 py-2 text-sm font-bold text-white">
                  <MousePointerClick className="h-4 w-4" />{t("לנסות בעצמכם")}
                </button>
              </div>
            </div>
          </div>
        )}

        {phase === "failed" && (
          <div className="absolute inset-0 grid place-items-center bg-[#0f0e2a] p-4 text-center text-white/80">
            <div>
              <p>{t("הדמו לא נטען")}</p>
              <button type="button" onClick={play} className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-bold" style={{ color: INK }}><RotateCcw className="h-4 w-4" />{t("לנסות שוב")}</button>
            </div>
          </div>
        )}
      </div>

      <div className="flex min-h-[2.75rem] items-center justify-center gap-2 pt-2 sm:hidden">
        {phase === "playing" && !branded && logoInfo && (
          <img src={logoInfo.src} alt="" className="pa-film-cap h-6 max-w-[22%] shrink-0 object-contain" />
        )}
        {phase === "playing" && (
          <p key={scene} className="pa-film-cap text-center text-[15px] font-bold leading-snug" style={{ color: INK }} aria-live="polite">{caption}</p>
        )}
      </div>

      {/* the scenes as a progress bar, with pause and replay */}
      <div className="mt-1 flex items-center gap-3 sm:mt-3">
        <button type="button" disabled={phase !== "playing"} onClick={togglePause} aria-label={paused ? t("המשך") : t("השהיה")}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white text-[#3A2418] shadow ring-1 ring-black/5 disabled:opacity-40">
          {paused || phase !== "playing" ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
        </button>
        <div className="flex flex-1 gap-1" aria-hidden="true">
          {scenes.map((_, i) => (
            <span key={i} className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#d9d3c4]">
              <span className="block h-full rounded-full bg-[#E0432F] transition-[width] duration-700"
                style={{ width: i < progress ? "100%" : i === scene && phase === "playing" ? `${(100 * step) / Math.max(1, scenes[i].actions.length)}%` : "0%" }} />
            </span>
          ))}
        </div>
        {(phase === "end" || phase === "free" || phase === "playing") && (
          <button type="button" onClick={play} aria-label={t("מההתחלה")} className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[#3A2418] hover:bg-white/70">
            <RotateCcw className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}

// A ready video a programmer recorded (uploaded instead of the film): plays muted when the viewer reaches
// it, like the film, with the usual controls.
export function VideoFilm({ video, logo, title, className = "" }) {
  const ref = useRef(null);
  const [info, setInfo] = useState(null);
  // the client's logo opens the video with ours, and gives way once it plays (no sticker over the footage)
  const [opening, setOpening] = useState(true);
  useEffect(() => {
    let alive = true;
    setInfo(null);
    if (logo) readLogo(logo).then((v) => { if (alive) setInfo(v); }).catch(() => {});
    return () => { alive = false; };
  }, [logo]);
  // the browser could not play the file (a codec it does not have, such as HEVC from a phone)
  const [broken, setBroken] = useState(false);
  useEffect(() => { setOpening(true); setBroken(false); }, [video]);
  useEffect(() => {
    const el = ref.current;
    if (!el || !opening) return undefined;
    let timer;
    const on = () => { timer = setTimeout(() => setOpening(false), 1800); };
    el.addEventListener("playing", on, { once: true });
    return () => { el.removeEventListener("playing", on); clearTimeout(timer); };
  }, [opening, video]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); el.play().catch(() => setOpening(false)); } }, { threshold: 0.5 });
    io.observe(el);
    return () => io.disconnect();
  }, [video]);
  return (
    <div className={`relative w-full overflow-hidden rounded-2xl bg-[#0f0e2a] shadow-[0_24px_60px_-20px_rgba(28,26,79,.55)] ring-1 ring-black/10 ${className}`}>
      <video ref={ref} src={video} controls muted playsInline preload="metadata" className="block aspect-video w-full bg-black" aria-label={title || t("סרטון הדמו")}
        onError={() => { setBroken(true); setOpening(false); }} />
      {broken && (
        <p className="pointer-events-none absolute inset-0 grid place-items-center p-4 text-center text-sm text-white/80">{t("הדפדפן לא מצליח לנגן את הסרטון הזה")}</p>
      )}
      {logo && !broken && (
        <div className={`pointer-events-none absolute inset-0 transition-opacity duration-700 ${opening ? "opacity-100" : "opacity-0"}`} aria-hidden="true">
          <Intro logo={info?.src || logo} info={info} title={title} onPlay={null} />
        </div>
      )}
    </div>
  );
}

function Intro({ logo, info, title, onPlay }) {
  return (
    <div className="pa-film-intro absolute inset-0 grid place-items-center bg-[radial-gradient(120%_90%_at_50%_10%,#6A4330_0%,#3A2418_55%,#24150D_100%)] p-4 text-center">
      <div>
        <div className="flex items-center justify-center gap-3 sm:gap-5">
          {logo && <img src={logo} alt="" className="h-10 max-w-[38vw] object-contain sm:h-16" style={onDark(info)} />}
          {logo && <span className="h-8 w-px bg-white/30 sm:h-12" aria-hidden="true" />}
          <img src="/assets/img/brand/logo-white-480.png" alt="Pro Algorithm" className="h-7 w-auto sm:h-11" />
        </div>
        {title && <p className="mt-4 text-lg font-extrabold text-white sm:mt-6 sm:text-3xl">{title}</p>}
        {onPlay ? (
          <button type="button" onClick={onPlay} className="mt-5 inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-bold sm:text-base" style={{ color: INK }}>
            <Play className="h-4 w-4 fill-current" />{t("צפייה בדמו")}
          </button>
        ) : (
          <p className="mt-3 text-sm text-white/70 sm:text-base">{t("ככה זה יעבוד אצלכם")}</p>
        )}
      </div>
    </div>
  );
}

// the client logos the site shows (assets/img/clients), with their Hebrew names
const CLIENTS = [
  ["idf", t('צה"ל')], ["mod", t("משרד הביטחון")], ["rafael", t("רפאל")], ["mafat", t('מפא"ת')], ["tau", t("אוניברסיטת תל אביב")],
  ["bar-ilan", t("אוניברסיטת בר-אילן")], ["acb", t("התאחדות הקבלנים בוני הארץ")], ["pekerman", t("פקרמן הנדסה ואדריכלות")],
  ["redmark", t("רדמרק אדריכלות וניהול פרויקטים")], ["aspire-home", t("אספייר הום")], ["mydesk", "myDESK"],
];

export function ClientsStrip() {
  return (
    <section aria-labelledby="clients-h" className="py-8">
      <h2 id="clients-h" className="mb-4 text-center text-sm font-bold tracking-wide text-[#5b5870]">{t("בין לקוחותינו")}</h2>
      <div className="pa-marquee relative overflow-hidden" dir="ltr">
        <ul className="pa-marquee-track flex w-max items-center gap-10 sm:gap-14">
          {[...CLIENTS, ...CLIENTS].map(([key, name], i) => (
            <li key={`${key}-${i}`} aria-hidden={i >= CLIENTS.length || undefined} className="shrink-0">
              <img src={`/assets/img/clients/${key}.webp`} alt={i < CLIENTS.length ? name : ""} width="180" height="80"
                className="h-12 w-auto opacity-70 grayscale transition hover:opacity-100 hover:grayscale-0 sm:h-14" loading="lazy" decoding="async" />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
