// The demo film on the deal page: the client's demo (one self-contained HTML file) plays by itself inside
// a frame, with a cursor that moves, clicks and types, and a caption for each scene. Claude reads the demo's
// source and writes the script (the scenes and their actions); contracts/src/client/DemoFilm.jsx plays it
// through DRIVER, a small script added to the demo when it is served (api/_routes/sales/deal-file.js).
// Nothing is rendered to pixels: the film is the real demo, driven.
// Needs ANTHROPIC_API_KEY, like ai-pitch.js. Only the demo's source and the project name go to the API.
import { gunzipSync } from "node:zlib";
import Anthropic from "@anthropic-ai/sdk";
import { HttpError } from "./http.js";

const MODEL = "claude-opus-5-5";

// the stage the demo plays on, in CSS pixels; the player scales it to the page width
export const STAGE = { w: 1280, h: 720 };

// What Claude reads of the demo. Claude Opus 5.5 reads up to 1M tokens: the source gets up to SOURCE_TOKENS of
// them. No demo is refused for its size: one too big is shortened (demoSource), and Claude is told where.
const SOURCE_TOKENS = 850_000;
// the first cut, before the tokens are counted (code runs about 3 to 4 characters a token, Hebrew fewer)
const SOURCE_CHARS = 2_600_000;

// The demo is uploaded, stored and served in parts of DEMO_PART bytes of its gzip (a request or an answer on
// Vercel takes up to 4.5MB, and base64 adds a third). Up to DEMO_MAX in all: far beyond any real demo.
export const DEMO_PART = 3 * 1024 * 1024;
export const DEMO_MAX = 200 * 1024 * 1024;

// A ready video can be uploaded instead (a programmer recorded one). Vercel takes up to 4.5MB per request and
// per response, so it is stored and served in parts of VIDEO_PART bytes (api/_routes/sales/deal-file.js
// answers the browser's Range requests one part at a time).
export const VIDEO_PART = 2.5 * 1024 * 1024;
export const VIDEO_MAX = 60 * 1024 * 1024;
export const VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"];

const ACTIONS = ["click", "type", "select", "hover", "drag", "scroll", "key", "wait", "highlight", "zoom", "zoomOut"];

/** the stored demo (gzip) -> its HTML */
export const demoHtml = (gz) => gunzipSync(gz).toString("utf8");

const cut = (text, keep) => `${text.slice(0, Math.ceil(keep * 0.6))}
[... ${text.length - keep} characters left out here ...]
${text.slice(text.length - Math.floor(keep * 0.4))}`;

// Long runs (an embedded image of several MB is one run) are found by a regex that matches only where a run
// starts, and followed to their end one character at a time: V8 overflows its stack when one regex match spans
// megabytes. start: a global regex for the start; more(code): whether a character continues the run;
// make(match, run, text, end) -> [the replacement, where to go on] (null: leave this one).
function runs(text, start, more, make) {
  let out = "";
  let last = 0;
  start.lastIndex = 0;
  for (let m; (m = start.exec(text));) {
    let end = m.index + m[0].length;
    while (end < text.length && more(text.charCodeAt(end))) end++;
    const r = make(m, end - m.index, text, end);
    if (!r) { start.lastIndex = end; continue; }
    out += text.slice(last, m.index) + r[0];
    last = r[1];
    start.lastIndex = r[1];
  }
  return last ? out + text.slice(last) : text;
}
const b64 = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 43 || c === 47;
const space = (c) => c === 32 || c === 9 || c === 10 || c === 13;

// The demo's source as Claude reads it, in up to `budget` characters. Never refused, never cut blindly:
// 1. embedded images, fonts and long data runs mean nothing to the script: each becomes a short marker;
// 2. still too long: long string literals and long style sheets keep their start;
// 3. still too long: the longest scripts lose the middle (an app's own code is usually at the start or the
//    end of a bundle), each down to the same size; a page that is all markup loses its middle.
export function demoSource(html, budget = SOURCE_CHARS) {
  let out = runs(html, /data:([\w/+.-]+);base64,(?=[A-Za-z0-9+/=\s]{200})/g, (c) => b64(c) || c === 61 || space(c),
    (m, n, t, end) => [`data:${m[1]};base64,[embedded ${m[1]}]`, end]);
  out = runs(out, /[A-Za-z0-9+/]{400}/g, b64, (m, n, t, end) => {
    let e = end;
    while (e < end + 2 && t.charCodeAt(e) === 61) e++;
    return ["[long base64 data]", e];
  });
  out = runs(out, /\bd="(?=[^"]{400})/g, (c) => c !== 34, (m, n, t, end) => [`d="${t.slice(m.index + 3, m.index + 123)} [path data]`, end]);
  out = out.replace(/(?:-?\d+(?:\.\d+)?\s*,\s*){150,}-?\d+(?:\.\d+)?/g, (m) => `${m.slice(0, 120)} [${m.split(",").length} numbers]`);
  if (out.length <= budget) return out;
  // a string literal: from its quote to the same quote, with no escape or line break on the way
  for (const q of [34, 39]) {
    const ch = String.fromCharCode(q);
    out = runs(out, new RegExp(`${ch}(?=[^${ch}\\\\\\n]{1500})`, "g"), (c) => c !== q && c !== 92 && c !== 10,
      (m, n, t, end) => (t.charCodeAt(end) === q ? [`${t.slice(m.index, m.index + 301)} [${n + 1} characters]${ch}`, end + 1] : null));
  }
  out = out.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (m, a, css, b) => (css.length > 30_000 ? a + cut(css, 12_000) + b : m));
  if (out.length <= budget) return out;
  const blocks = [];
  const re = /(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi;
  for (let m; (m = re.exec(out));) blocks.push({ at: m.index + m[1].length, size: m[2].length });
  const rest = out.length - blocks.reduce((sum, b) => sum + b.size, 0);
  // the largest size every script may keep so that all of it fits
  let lo = 0;
  let hi = Math.max(0, ...blocks.map((b) => b.size));
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (rest + blocks.reduce((sum, b) => sum + Math.min(b.size, mid) + (b.size > mid ? 80 : 0), 0) <= budget) lo = mid;
    else hi = mid - 1;
  }
  if (lo >= 20_000) {
    for (const b of [...blocks].reverse()) {
      if (b.size > lo) out = out.slice(0, b.at) + cut(out.slice(b.at, b.at + b.size), lo) + out.slice(b.at + b.size);
    }
  }
  return out.length <= budget ? out : cut(out, budget - 100);
}

const SYSTEM = `You direct product films for Pro Algorithm, an Israeli AI company that builds and deploys AI solutions for businesses: AI agents, intelligent automation and AI-driven systems, alongside the custom software that runs them.
Before the client signs the work order, their personal deal page plays a film of the demo we built for them. The film is the real demo running in a ${STAGE.w}x${STAGE.h} frame (desktop layout, the page starts scrolled to the top), driven by a script you write: a visible cursor moves to elements, clicks, types and drags, and a caption under the frame says what is happening. The viewer only watches.

You get the demo's source (one HTML file; embedded images and long data runs were replaced by markers, and in a very large demo the middle of the longest code blocks was left out, marked where). Read its markup and its JavaScript to know exactly which elements exist at each moment: many demos build their controls in JavaScript after each step (for example a side panel re-rendered with new buttons), so follow the code to know what appears after every action.

The film covers the whole demo:
- First map the demo: every screen, tab, step and result it offers, and the order a user goes through them. The film walks through all of them in that order, from the first screen to the last one. Do not stop at the first result, and do not skip screens, tabs or steps. When the demo has several flows or tabs, show each.
- One scene for each screen or step, usually 6 to 16 scenes, each about 5 to 10 seconds of actions. The first scene may open with a wait of 1500 ms so the viewer sees the starting screen.
- Before a button that needs input, fill the fields it uses, with realistic values in the format and units the field expects.
- The last scene reaches the demo's final screen and holds on it with a wait of 2000 to 3000 ms.

Captions (field "caption"), one for each scene:
- One short, plain Hebrew sentence, 3 to 10 words, that names what the viewer sees happen in this scene. The usual form is the action as a noun phrase, for example "הפקת כתב כמויות בצורה אוטומטית", "סימון החריגות בתוכנית", "שליחת הדוח ללקוח".
- Only what this scene shows on the screen. Assume nothing about the client: not their staff, not how they work today, not their problems. No comparisons or reasons ("במקום", "בלי צורך", "חוסך", "כדי ש"), no benefits, no praise or superlatives (מהיר, חכם, מדויק, בקלות, בשניות), no numbers the screen does not show. Write "ביצוע X בצורה אוטומטית", never "ביצוע X בצורה אוטומטית במקום העבודה הידנית במשרד".
- Calm, neutral and factual, in the field's own professional terms. Plural or impersonal forms only (no "בוא", "לך"). No colons, dashes, emoji, quotes or exclamation marks. Do not mention AI, Pro Algorithm or a demo.

Actions (field "do"):
- click: selector (+ optional text). The cursor glides there and clicks.
- type: selector of an input or textarea, value = the text, typed letter by letter.
- select: selector of a <select>, value = the option's value.
- hover: selector.
- drag: selector of what to drag, then either to (selector of the drop target) or dx/dy in pixels.
- scroll: selector to bring into view, or dy in pixels to scroll the page or the nearest scrollable panel.
- key: value = a key name (Enter, Escape, ArrowDown...), sent to the focused element.
- wait: ms. Use after actions that animate, load or compute (typically 600 to 1500 ms, or as long as the demo's own code takes: read its timers), and to let a result be seen (1500 to 2500 ms).
- highlight: selector, ms. A soft ring around an element the caption talks about.
- zoom: selector, scale (1.2 to 1.8). The camera moves in on that area until zoomOut. Use it on small details (a number, a warning, a table row) and always zoomOut before the next click elsewhere.
- zoomOut.

Selectors:
- Standard CSS selectors for document.querySelectorAll. Prefer ids, data- attributes and stable class names from the source. Avoid long chains and :nth-child unless nothing else identifies the element.
- text (optional): the element's visible text must include it. Use it to pick one button among many with the same class, e.g. selector "button" text "הבא".
- The element must exist and be visible when the action runs: if an earlier click renders it, it is there; if it appears after an animation or a timer, wait first. Inside a scrolling panel, scroll to it first.
- SVG shapes are fine (selector "[data-hit]" with an id, etc.).

The client's logo (field "brand"): the film shows the client's own logo inside the demo, as if the system were already theirs. Pick the one place where a product's logo naturally sits: usually the logo or the product name at the start of the top bar, the header or the sidebar, present from the first screen. selector (and text if needed) of that element; place "replace" when it is a logo image, an SVG or a logo mark the client's logo should take the place of, or "start" when it is a product name or title the logo should stand before. If the demo has no such place, selector "" (the logo then shows with the captions).

You may get a script that was already played, with what failed when it played and notes from the salesperson who watched it. Apply every note, keep what worked, and fix what failed (and the brand selector if it failed), reading the source again for the right selectors and timing. A failed action usually breaks the ones after it too: fix the first failure in each scene first.`;

const SCHEMA = {
  type: "object",
  properties: {
    scenes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          caption: { type: "string" },
          actions: {
            type: "array",
            items: {
              type: "object",
              properties: {
                do: { type: "string", enum: ACTIONS },
                selector: { type: "string" },
                text: { type: "string" },
                value: { type: "string" },
                to: { type: "string" },
                dx: { type: "number" },
                dy: { type: "number" },
                ms: { type: "number" },
                scale: { type: "number" },
              },
              required: ["do"],
              additionalProperties: false,
            },
          },
        },
        required: ["caption", "actions"],
        additionalProperties: false,
      },
    },
    brand: {
      type: "object",
      properties: {
        selector: { type: "string" },
        text: { type: "string" },
        place: { type: "string", enum: ["replace", "start"] },
      },
      required: ["selector", "text", "place"],
      additionalProperties: false,
    },
  },
  required: ["scenes", "brand"],
  additionalProperties: false,
};

const s = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const n = (v, min, max) => (Number.isFinite(Number(v)) ? Math.min(max, Math.max(min, Number(v))) : undefined);

/** a script from Claude or from the sales screen -> a safe script, or throws 400 */
export function cleanScript(x) {
  const scenes = (Array.isArray(x?.scenes) ? x.scenes : []).slice(0, 24).map((sc) => ({
    caption: s(sc?.caption, 140),
    actions: (Array.isArray(sc?.actions) ? sc.actions : []).slice(0, 40).filter((a) => ACTIONS.includes(a?.do)).map((a) => {
      const o = { do: a.do };
      for (const k of ["selector", "text", "value", "to"]) if (s(a[k], 400)) o[k] = s(a[k], 400);
      const dx = n(a.dx, -3000, 3000); if (dx !== undefined) o.dx = dx;
      const dy = n(a.dy, -6000, 6000); if (dy !== undefined) o.dy = dy;
      const ms = n(a.ms, 0, 8000); if (ms !== undefined) o.ms = Math.round(ms);
      const scale = n(a.scale, 1, 2.5); if (scale !== undefined) o.scale = scale;
      return o;
    }),
  })).filter((sc) => sc.caption || sc.actions.length);
  if (!scenes.length) throw new HttpError(400, "bad_script");
  // where the client's logo goes in the demo (the player places it there); none: with the captions
  const brand = s(x?.brand?.selector, 400)
    ? { selector: s(x.brand.selector, 400), ...(s(x.brand.text, 200) && { text: s(x.brand.text, 200) }), place: x.brand.place === "start" ? "start" : "replace" }
    : null;
  return { scenes, ...(brand && { brand }) };
}

// Claude Opus 5.5 prices per million tokens (USD), for the cost shown to sales. Another model: tokens only.
const PRICE = { model: "claude-opus-5-5", input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 };

function usageOf(response) {
  const u = response.usage || {};
  const t = {
    model: response.model,
    input: u.input_tokens || 0,
    cacheWrite: u.cache_creation_input_tokens || 0,
    cacheRead: u.cache_read_input_tokens || 0,
    output: u.output_tokens || 0,
  };
  if (String(t.model).startsWith(PRICE.model)) {
    t.usd = Math.round(((t.input * PRICE.input + t.cacheWrite * PRICE.cacheWrite + t.cacheRead * PRICE.cacheRead + t.output * PRICE.output) / 1e6) * 1000) / 1000;
  }
  return t;
}

let client = null;
export const filmConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY);

/**
 * the demo's HTML -> { script: { scenes }, usage: { model, input, cacheWrite, cacheRead, output, usd? } }
 * fix: { script, failures: ["scene 2, action 1 (click .x): not found", ...], notes: "what sales asks to change" }
 *      to correct a script that was played
 */
export async function writeFilm(html, { project = "", summary = "", fix = null } = {}) {
  if (!filmConfigured()) throw new HttpError(503, "ai_not_configured");
  client ||= new Anthropic({ timeout: 280_000, maxRetries: 0 });
  const model = process.env.ANTHROPIC_MODEL || MODEL;
  let source = demoSource(html);
  // a long source: counted, and shortened to what fits (the count is free and takes a second or two)
  if (source.length > 700_000) {
    try {
      const { input_tokens: tokens } = await client.messages.countTokens({ model, messages: [{ role: "user", content: source }] });
      if (tokens > SOURCE_TOKENS) source = demoSource(html, Math.floor((source.length * SOURCE_TOKENS * 0.97) / tokens));
    } catch (err) {
      console.error("[demo-film] token count failed:", err?.message || err);
      source = demoSource(html, 1_600_000);
    }
  }
  const failures = (fix?.failures || []).slice(0, 60);
  const ask = fix
    ? [
      fix.notes && `The salesperson watched the film and asks for these changes:\n${fix.notes}`,
      failures.length && `These actions failed when it played:\n${failures.join("\n")}`,
      `The script that was played:\n${JSON.stringify(fix.script)}`,
      "Write the corrected film.",
    ].filter(Boolean).join("\n\n")
    : "Write the film.";
  let response;
  try {
    response = await client.beta.messages.stream({
      model,
      max_tokens: 32000,
      // the first script is written with care; a correction (narrower) and a very long source (less of the
      // request's time left for thinking) at medium
      output_config: { effort: fix || source.length > 1_200_000 ? "medium" : "high", format: { type: "json_schema", schema: SCHEMA } },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      messages: [{
        role: "user",
        content: [
          // the source first and cached, so a correction round reads it from the cache
          { type: "text", text: `<demo_source>\n${source}\n</demo_source>`, cache_control: { type: "ephemeral" } },
          { type: "text", text: `Project: ${s(project, 160)}${summary ? `\nAbout it: ${s(summary, 600)}` : ""}\n\n${ask}` },
        ],
      }],
    }).finalMessage();
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      console.error("[demo-film] key rejected:", err.message);
      throw new HttpError(503, "ai_not_configured");
    }
    if (err instanceof Anthropic.RateLimitError) throw new HttpError(503, "ai_busy");
    if (err instanceof Anthropic.APIError) {
      console.error(`[demo-film] API error ${err.status}:`, err.message);
      throw new HttpError(502, "ai_failed");
    }
    console.error("[demo-film] request failed:", err?.message || err);
    throw new HttpError(502, "ai_failed");
  }
  if (response.stop_reason === "refusal") throw new HttpError(422, "ai_refused");
  const text = response.content.find((b) => b.type === "text")?.text;
  let out;
  try {
    out = JSON.parse(text || "");
  } catch {
    console.error("[demo-film] not JSON, stop_reason:", response.stop_reason);
    throw new HttpError(502, "ai_failed");
  }
  const usage = usageOf(response);
  console.log("[demo-film] usage", JSON.stringify(usage));
  return { script: cleanScript(out), usage };
}

// ---- served with the demo ----

// Before the demo's own scripts: storage works in the sandboxed frame (it has no origin, so the real
// localStorage throws), and links never navigate the frame away from the demo. And the demo's clock: the
// film plays faster (like a video at 1.5x) by running the demo's own time faster, so its animations and the
// script's waits keep in step. Timers, animation frames, performance.now/Date.now and CSS animations follow
// window.__film.speed(k); 1 (the default) changes nothing.
// And scrolling stays inside the frame: Chrome lets scrollIntoView (and focus) in a frame scroll the page
// around it too, so while the film brings an element into view the client reading further down the deal
// page was pulled back up to the film. scrollIntoView, scrollIntoViewIfNeeded and focus are replaced with
// versions that scroll only the demo's own panels and the frame's viewport, for the driver and the demo.
const SHIM = `<script>(function(){var K=1,pn=performance.now.bind(performance),r0=pn(),v0=r0,ST=setTimeout,SI=setInterval,RAF=requestAnimationFrame,DN=Date.now;
function vn(){return v0+(pn()-r0)*K}
try{performance.now=function(){return vn()}}catch(e){}
Date.now=function(){return Math.round(DN()+(vn()-pn()))};
window.setTimeout=function(f,ms){var a=[].slice.call(arguments,2);return ST.apply(window,[f,(Number(ms)||0)/K].concat(a))};
window.setInterval=function(f,ms){var a=[].slice.call(arguments,2);return SI.apply(window,[f,Math.max(1,(Number(ms)||0)/K)].concat(a))};
window.requestAnimationFrame=function(cb){return RAF.call(window,function(){cb(vn())})};
function css(){try{document.getAnimations().forEach(function(a){var t=a.effect&&a.effect.target;if(!(t&&t.__film)&&a.playbackRate!==K)a.playbackRate=K})}catch(e){}}
SI.call(window,css,250);
window.__film={rt:function(f,ms){return ST.call(window,f,ms)},k:function(){return K},speed:function(k){v0=vn();r0=pn();K=k>0?k:1;css()}};})();
(function(){function M(){var d={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},setItem:function(k,v){d[k]=String(v)},removeItem:function(k){delete d[k]},clear:function(){d={}},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}}}
["localStorage","sessionStorage"].forEach(function(n){try{window[n].getItem("x")}catch(e){try{Object.defineProperty(window,n,{value:M(),configurable:true})}catch(e2){}}});
document.addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("a[href]");if(a&&!/^#/.test(a.getAttribute("href")))e.preventDefault()},true);})();
(function(){var D=document;function ax(v){return/(auto|scroll|overlay)/.test(v)}
function want(lo,hi,a,b,m){if(m==="center")return(lo+hi)/2-(a+b)/2;if(m==="end")return hi-b;if(m==="nearest"){if(lo>=a&&hi<=b)return 0;return lo<a||hi-lo>b-a?lo-a:hi-b}return lo-a}
function clamp(v,lo,hi){return Math.max(lo,Math.min(hi,v))}
function into(e,o){if(!o||typeof o!=="object")o={block:o===false?"end":"start",inline:"nearest"};
var bl=o.block||"start",il=o.inline||"nearest",bh=o.behavior==="smooth"?"smooth":"auto",ox=0,oy=0,he=D.documentElement,go=[];
for(var n=e.parentElement;n&&n!==he;n=n.parentElement){var s=getComputedStyle(n);if(n===D.body&&getComputedStyle(he).overflowY==="visible")break;
var sy=ax(s.overflowY)&&n.scrollHeight>n.clientHeight,sx=ax(s.overflowX)&&n.scrollWidth>n.clientWidth;if(!sy&&!sx)continue;
var r=e.getBoundingClientRect(),q=n.getBoundingClientRect(),t=q.top+n.clientTop,l=q.left+n.clientLeft,ty=n.scrollTop,tx=n.scrollLeft;
if(sy)ty=clamp(ty+want(r.top-oy,r.bottom-oy,t,t+n.clientHeight,bl),0,n.scrollHeight-n.clientHeight);
if(sx){var w=n.scrollWidth-n.clientWidth,rtl=s.direction==="rtl";tx=clamp(tx+want(r.left-ox,r.right-ox,l,l+n.clientWidth,il),rtl?-w:0,rtl?0:w)}
oy+=ty-n.scrollTop;ox+=tx-n.scrollLeft;go.push([n,ty,tx])}
var g=e.getBoundingClientRect(),wy=want(g.top-oy,g.bottom-oy,0,innerHeight,bl),wx=want(g.left-ox,g.right-ox,0,innerWidth,il);
go.forEach(function(k){k[0].scrollTo({top:k[1],left:k[2],behavior:bh})});window.scrollBy({top:wy,left:wx,behavior:bh})}
try{Element.prototype.scrollIntoView=function(o){into(this,o)}}catch(x){}
try{if(Element.prototype.scrollIntoViewIfNeeded)Element.prototype.scrollIntoViewIfNeeded=function(c){into(this,{block:c===false?"nearest":"center",inline:"nearest"})}}catch(x){}
try{var FO=HTMLElement.prototype.focus;HTMLElement.prototype.focus=function(o){FO.call(this,Object.assign({},o||{},{preventScroll:true}));if(!(o&&o.preventScroll))try{into(this,{block:"nearest",inline:"nearest"})}catch(x){}}}catch(x){}})();</script>`;

// Plays one action at a time on request from the page (postMessage { film, id, act }) and answers
// { film, id, ok, error }. The cursor and the click ripple are drawn here, inside the demo.
const DRIVER = `<script>(function(){
var P=window.parent,C,R,pos={x:${STAGE.w * 0.62},y:${STAGE.h * 0.55}};
var F=window.__film||{rt:function(f,ms){return setTimeout(f,ms)},k:function(){return 1},speed:function(){}};
function sleep(ms){return new Promise(function(r){F.rt(r,ms/F.k())})}
function rsleep(ms){return new Promise(function(r){F.rt(r,ms)})}
function vis(e){var r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none"&&Number(s.opacity)>0.02}
function find(sel,text){var l;try{l=[].slice.call(document.querySelectorAll(sel))}catch(e){throw new Error("bad selector")}
if(text)l=l.filter(function(e){return(e.textContent||e.value||"").replace(/\\s+/g," ").indexOf(text)>=0});
var v=l.filter(vis);if(text&&v.length>1){v.sort(function(a,b){return a.textContent.length-b.textContent.length})}
var e=v[0];if(!e)throw new Error(l.length?"not visible":"not found");return e}
function cursor(){if(C&&C.isConnected)return;C=document.createElement("div");C.setAttribute("aria-hidden","true");
C.style.cssText="position:fixed;left:0;top:0;width:26px;height:26px;z-index:2147483647;pointer-events:none;transition:transform .7s cubic-bezier(.45,.05,.25,1);filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))";
C.innerHTML='<svg width="26" height="26" viewBox="0 0 26 26"><path d="M3 2l17 9.5-7.2 1.6L9.6 20z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
C.__film=1;document.documentElement.appendChild(C);place(0)}
function place(ms){C.style.transitionDuration=Math.round(ms/F.k())+"ms";C.style.transform="translate("+(pos.x-3)+"px,"+(pos.y-2)+"px)"}
function center(e){var r=e.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}}
function look(p,ms){P.postMessage({film:1,look:{x:p.x,y:p.y,ms:Math.round(ms/F.k())}},"*")}
async function glide(p){cursor();var d=Math.hypot(p.x-pos.x,p.y-pos.y),ms=Math.round(Math.min(950,Math.max(320,d*1.1)));pos={x:p.x,y:p.y};look(p,ms);place(ms);await sleep(ms+60)}
async function reach(e){if(!inView(e)){e.scrollIntoView({block:"center",inline:"nearest",behavior:"smooth"});await rsleep(650)}await glide(center(e))}
function inView(e){var r=e.getBoundingClientRect();return r.top>=8&&r.bottom<=innerHeight-8&&r.left>=0&&r.right<=innerWidth}
function ripple(){var d=document.createElement("div");d.style.cssText="position:fixed;z-index:2147483646;pointer-events:none;left:"+(pos.x-18)+"px;top:"+(pos.y-18)+"px;width:36px;height:36px;border-radius:50%;background:rgba(80,110,255,.35);transform:scale(.3);opacity:1;transition:transform .45s ease-out,opacity .45s ease-out";d.__film=1;document.documentElement.appendChild(d);F.rt(function(){d.style.transform="scale(1.6)";d.style.opacity="0"},20);F.rt(function(){d.remove()},540)}
function fire(e,type,p,extra){var o=Object.assign({bubbles:true,cancelable:true,composed:true,view:window,clientX:p.x,clientY:p.y,button:0,buttons:/down|move/.test(type)?1:0,pointerId:1,pointerType:"mouse",isPrimary:true},extra||{});
var E=/^pointer/.test(type)&&window.PointerEvent?PointerEvent:MouseEvent;e.dispatchEvent(new E(type,o))}
function at(p,fallback){var t=document.elementFromPoint(p.x,p.y);return t&&(t===fallback||fallback.contains(t)||t.contains(fallback))?t:fallback}
async function click(e){await reach(e);var p=center(e),t=at(p,e);ripple();fire(t,"pointerover",p);fire(t,"mouseover",p);fire(t,"pointerdown",p);fire(t,"mousedown",p);if(t.focus)try{t.focus({preventScroll:true})}catch(x){}await sleep(90);fire(t,"pointerup",p);fire(t,"mouseup",p);fire(t,"click",p);await sleep(120)}
function setVal(e,v){var pr=e instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:e instanceof HTMLSelectElement?HTMLSelectElement.prototype:HTMLInputElement.prototype;var d=Object.getOwnPropertyDescriptor(pr,"value");d&&d.set?d.set.call(e,v):(e.value=v)}
async function type(e,v){await click(e);setVal(e,"");e.dispatchEvent(new Event("input",{bubbles:true}));for(var i=0;i<v.length;i++){setVal(e,v.slice(0,i+1));e.dispatchEvent(new InputEvent("input",{bubbles:true,data:v[i],inputType:"insertText"}));await sleep(45+Math.random()*55)}e.dispatchEvent(new Event("change",{bubbles:true}))}
async function drag(e,a){await reach(e);var p=center(e),q=a.to?center(find(a.to)):{x:p.x+(a.dx||0),y:p.y+(a.dy||0)};ripple();fire(e,"pointerdown",p);fire(e,"mousedown",p);
var steps=24;look(q,steps*28);for(var i=1;i<=steps;i++){var k=i/steps,m={x:p.x+(q.x-p.x)*k,y:p.y+(q.y-p.y)*k};pos=m;place(0);var t=document.elementFromPoint(m.x,m.y)||e;fire(t,"pointermove",m);fire(t,"mousemove",m);await sleep(28)}
var u=document.elementFromPoint(q.x,q.y)||e;fire(u,"pointerup",q);fire(u,"mouseup",q);if(e.setPointerCapture)fire(e,"pointerup",q);await sleep(150)}
function scroller(e){for(var n=e;n&&n!==document.body;n=n.parentElement){var s=getComputedStyle(n);if(/(auto|scroll)/.test(s.overflowY)&&n.scrollHeight>n.clientHeight)return n}return null}
async function ring(e,ms){var r=e.getBoundingClientRect();look(center(e),400);var d=document.createElement("div");d.style.cssText="position:fixed;z-index:2147483645;pointer-events:none;left:"+(r.left-6)+"px;top:"+(r.top-6)+"px;width:"+(r.width+12)+"px;height:"+(r.height+12)+"px;border-radius:10px;box-shadow:0 0 0 3px rgba(255,196,0,.95),0 0 24px 6px rgba(255,196,0,.35);opacity:0;transition:opacity .3s";d.__film=1;document.documentElement.appendChild(d);F.rt(function(){d.style.opacity="1"},20);await sleep(ms||1400);d.style.opacity="0";F.rt(function(){d.remove()},340)}
async function run(a){switch(a.do){
case"wait":return sleep(a.ms||800);
case"click":return click(find(a.selector,a.text));
case"hover":{var h=find(a.selector,a.text);await reach(h);var hp=center(h);fire(h,"pointerover",hp);fire(h,"mouseover",hp);fire(h,"mouseenter",hp);return sleep(300)}
case"type":return type(find(a.selector,a.text),a.value||"");
case"select":{var s=find(a.selector,a.text);await reach(s);ripple();setVal(s,a.value||"");s.dispatchEvent(new Event("input",{bubbles:true}));s.dispatchEvent(new Event("change",{bubbles:true}));return sleep(250)}
case"drag":return drag(find(a.selector,a.text),a);
case"scroll":{if(a.selector){var t=find(a.selector,a.text);t.scrollIntoView({block:"center",behavior:"smooth"});return rsleep(650)}var el=document.elementFromPoint(pos.x,pos.y),sc=el&&scroller(el);(sc||window).scrollBy({top:a.dy||300,behavior:"smooth"});return rsleep(650)}
case"key":{var f=document.activeElement||document.body;["keydown","keyup"].forEach(function(k){f.dispatchEvent(new KeyboardEvent(k,{key:a.value,bubbles:true,cancelable:true}))});return sleep(200)}
case"highlight":{var g=find(a.selector,a.text);if(!inView(g)){g.scrollIntoView({block:"center",behavior:"smooth"});await rsleep(600)}return ring(g,a.ms)}
case"zoom":{var z=find(a.selector,a.text);if(!inView(z)){z.scrollIntoView({block:"center",behavior:"smooth"});await rsleep(600)}var r=z.getBoundingClientRect();return{rect:{x:r.left,y:r.top,w:r.width,h:r.height}}}
case"zoomOut":return;
case"speed":F.speed(Number(a.value)||1);return;
case"brand":return brand(a);
default:throw new Error("unknown action")}}
function attr(e){return [e.getAttribute("src"),e.getAttribute("alt"),e.getAttribute("class"),e.id,e.parentElement&&e.parentElement.getAttribute("class"),e.parentElement&&e.parentElement.id].join(" ")}
function brandEl(a){if(a.selector){try{return find(a.selector,a.text)}catch(x){}}
var l=[].slice.call(document.querySelectorAll("img,svg,[class*=logo i],[id*=logo i],[class*=brand i],[id*=brand i]"));
l=l.filter(function(e){if(e.__film||!vis(e))return false;var r=e.getBoundingClientRect();if(r.top>150||r.height>90||r.width>380)return false;var t=e.tagName.toLowerCase();return(t!=="img"&&t!=="svg")||/logo|brand/i.test(attr(e))});return l[0]||null}
function lum(c){var m=/rgba?\\(([\\d.]+),\\s*([\\d.]+),\\s*([\\d.]+)(?:,\\s*([\\d.]+))?/.exec(c||"");if(!m||(m[4]!==undefined&&Number(m[4])<0.5))return null;return(0.2126*m[1]+0.7152*m[2]+0.0722*m[3])/255}
function bgLum(e){for(var n=e;n&&n.nodeType===1;n=n.parentElement){var v=lum(getComputedStyle(n).backgroundColor);if(v!==null)return v}return 1}
var B=null,BO=null;
function brand(a){var e=brandEl(a);if(!e)throw new Error(a.selector?"not found":"no place for the logo");
var r=e.getBoundingClientRect(),t=e.tagName.toLowerCase(),mode=a.place||(t==="img"||t==="svg"?"replace":"start");
var h=Math.round(Math.min(52,Math.max(22,mode==="replace"?r.height:Math.min(r.height-4,36))));
var dark=bgLum(e.parentElement||e)<0.45,L=a.logo||{},fx="";
if(L.transparent){if(dark&&L.ink<0.5)fx="filter:brightness(0) invert(1);";else if(!dark&&L.ink>0.82)fx="filter:brightness(0);opacity:.85;"}
else if(!dark&&L.whiteBg)fx="mix-blend-mode:multiply;";else fx="border-radius:"+Math.round(h/5)+"px;";
var css="height:"+h+"px;width:auto;max-width:"+Math.round(Math.max(110,Math.min(240,h*5)))+"px;object-fit:contain;display:inline-block;vertical-align:middle;flex:none;"+fx;
var img;if(mode==="replace"&&t==="img"){img=e;img.removeAttribute("srcset");img.src=a.src;img.style.cssText+=";"+css}
else{img=document.createElement("img");img.src=a.src;img.alt="";img.style.cssText=css;
if(mode==="replace"){e.style.display="none";e.parentNode.insertBefore(img,e)}else{img.style.marginInlineEnd=Math.round(h/3)+"px";e.insertBefore(img,e.firstChild)}}
img.setAttribute("data-film-brand","");B=a;
if(!BO&&window.MutationObserver){BO=new MutationObserver(function(){if(B&&!document.querySelector("[data-film-brand]")){try{brand(B)}catch(x){}}});BO.observe(document.body,{childList:true,subtree:true})}}
addEventListener("message",async function(ev){var m=ev.data;if(!m||m.film!==1||ev.source!==P)return;
if(m.hello){P.postMessage({film:1,ready:true},"*");return}
try{var r=await run(m.act||{});P.postMessage({film:1,id:m.id,ok:true,rect:r&&r.rect||null},"*")}catch(e){P.postMessage({film:1,id:m.id,ok:false,error:String(e&&e.message||e)},"*")}});
function ready(){P.postMessage({film:1,ready:true},"*")}
document.readyState==="complete"?ready():addEventListener("load",ready);
})();</script>`;

/** the demo's HTML -> the same page with the shim at the top and the driver at the end. A demo served in parts
 * is put together in the page (contracts/src/client/DemoFilm.jsx), which does the same with FILM_SCRIPTS. */
export function withDriver(html) {
  const head = /<head[^>]*>/i.exec(html);
  let out = head ? html.slice(0, head.index + head[0].length) + SHIM + html.slice(head.index + head[0].length) : SHIM + html;
  const end = out.toLowerCase().lastIndexOf("</body>");
  out = end >= 0 ? out.slice(0, end) + DRIVER + out.slice(end) : out + DRIVER;
  return out;
}

export const FILM_SCRIPTS = { shim: SHIM, driver: DRIVER };
