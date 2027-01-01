// Forms to sign (/contracts) and custom pages: proposals and work plans at their own address, like /acme-plan-2027.
import { baseUrl } from "../config.js";
import { query } from "../../db.js";
import { callRoute } from "../internal.js";
import { ToolError } from "../errors.js";
import { s } from "../schema.js";
import { matches, page } from "../shape.js";

const row = (ctx, f) => ({
  id: f.id, type: f.kind === "custom" ? "page" : "form", title: f.title, published: f.is_published, link: f.kind === "custom" ? `${baseUrl(ctx.req)}/${f.slug}` : undefined,
  signatures: f.submission_count || undefined, created: f.created_date, by: f.created_by, changed: f.updated_date,
});
const one = async (ctx, id) => (await callRoute(ctx, "GET", "contracts/forms", { query: { id } })).item;
const idOf = { id: s.id("The contract's or page's id") };
const HTML_MAX = 3_500_000;
const html = s.text("The whole page: an HTML document that starts with <!DOCTYPE html>, Hebrew, right to left", HTML_MAX);

// the words of a form's blocks, whatever their kind
const words = (v) => (typeof v === "string" ? v.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim() : "");
const blockText = (b) => ({ id: b.id, type: b.type, text: [b.content, b.text, b.label, b.title].map(words).filter(Boolean).join(" · ").slice(0, 3000), ...(b.required && { required: true }) });

async function pageOf(ctx, id) {
  const f = await one(ctx, id);
  if (f.kind !== "custom") throw new ToolError("not_a_page", 400, "This is a form to sign, not a page. Forms are edited in the system itself.");
  return f;
}
const htmlOf = async (id) => (await query("SELECT html FROM sign.forms WHERE id = $1", [id])).rows[0]?.html || "";
const change = async (ctx, { id, title, html: h }) => {
  if (title === undefined && h === undefined) throw new ToolError("bad_input", 400, "Nothing to change was given.");
  return { updated: row(ctx, (await callRoute(ctx, "PATCH", "contracts/forms", { query: { id }, body: { ...(title !== undefined && { title }), ...(h !== undefined && { html: h }) } })).item) };
};

export const contractTools = [
  {
    name: "list_contracts", title: "Contracts and pages", access: "read", who: "admin",
    description: "Forms to sign and custom pages (proposals, work plans, agreements at their own address), newest first.",
    input: { search: s.text("Title or address"), type: s.oneOf(["form", "page"], "Only these"), published: s.bool("Only published, or only drafts"), limit: s.int("How many (50 when left out)", 1, 200), offset: s.int("Skip this many", 0) },
    async run(ctx, a) {
      const rows = (await callRoute(ctx, "GET", "contracts/forms")).items.filter((f) => (!a.type || (f.kind === "custom") === (a.type === "page")) && (a.published === undefined || f.is_published === a.published) && (!a.search || matches(a.search, f.title, f.slug)));
      const { rows: shown, ...rest } = page(rows, a, (f) => f.created_date);
      return { ...rest, contracts: shown.map((f) => row(ctx, f)) };
    },
  },
  {
    name: "get_contract", title: "One contract or page", access: "read", who: "admin",
    description: "A form's text, or a page's HTML in parts. Long pages come in parts: pass next_offset as offset.",
    input: { ...idOf, offset: s.int("Where to start in a page's HTML", 0) }, required: ["id"],
    async run(ctx, a) {
      const f = await one(ctx, a.id);
      if (f.kind !== "custom") return { ...row(ctx, f), content: (f.blocks || []).map(blockText) };
      const all = await htmlOf(f.id);
      const at = a.offset || 0;
      const size = 60_000;
      return { ...row(ctx, f), html_length: all.length, html: all.slice(at, at + size), ...(all.length > at + size && { next_offset: at + size }) };
    },
  },
  {
    name: "list_signatures", title: "Signatures", access: "read", who: "admin",
    description: "Who signed which form or agreement and when, newest first, and agreements that wait for our company's signature.",
    input: { search: s.text("Signer, email or title"), from: s.date("Signed from"), to: s.date("Signed until"), waiting_for_us: s.bool("Only those our company did not sign yet"), limit: s.int("How many (50 when left out)", 1, 200), offset: s.int("Skip this many", 0) },
    async run(ctx, a) {
      const { rows } = await query(
        `SELECT id, form_id, form_title, signer_name, signer_email, signed_at, status, countersign IS NOT NULL AS ours_too, countersigned_at
           FROM sign.submissions ORDER BY signed_at DESC LIMIT 2000`);
      const found = rows.filter((r) => (!a.waiting_for_us || (r.ours_too && !r.countersigned_at)) && (!a.search || matches(a.search, r.signer_name, r.signer_email, r.form_title)));
      const { rows: shown, ...rest } = page(found, a, (r) => r.signed_at.toISOString());
      return { ...rest, signatures: shown.map((r) => ({ id: r.id, title: r.form_title, signer: r.signer_name, email: r.signer_email, signed: r.signed_at, our_signature: r.ours_too ? r.countersigned_at || "waiting" : undefined })) };
    },
  },
  {
    name: "get_signature", title: "One signed document", access: "read", who: "admin",
    description: "What a signer filled in on a form or an agreement.",
    input: { id: s.id("The signature's id, from list_signatures") }, required: ["id"],
    async run(ctx, a) {
      const r = (await callRoute(ctx, "GET", "contracts/submissions", { query: { id: a.id } })).item;
      const label = Object.fromEntries((r.form_snapshot?.blocks || []).map((b) => [b.id, words(b.label || b.title || b.content || "").slice(0, 120)]));
      return { id: r.id, title: r.form_title, signer: r.signer_name, email: r.signer_email, signed: r.signed_at, answers: Object.fromEntries(Object.entries(r.field_values || {}).filter(([, v]) => typeof v !== "object" && String(v).length < 2000).map(([k, v]) => [label[k] || k, v])) };
    },
  },

  {
    name: "create_page", title: "New proposal page", access: "write", who: "admin", creates: true,
    description: "Saves a custom page (a proposal or work plan) as a draft at its own address. Only signed-in people see a draft. publish_page opens it to whoever has the link.",
    input: { title: s.text("Its title", 300), address: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,80}-20\\d\\d$", description: "Its address: small English letters, digits and hyphens, ending with a year, like acme-plan-2027" }, html }, required: ["title", "address", "html"],
    run: async (ctx, a) => ({ created: row(ctx, (await callRoute(ctx, "POST", "contracts/forms", { body: { kind: "custom", title: a.title, slug: a.address, html: a.html, is_published: false } })).item) }),
  },
  {
    name: "update_page", title: "Change a draft page", access: "write", who: "admin",
    description: "Replaces a draft page's title or its whole HTML. A published page is changed with update_published_page.",
    input: { ...idOf, title: s.text("Its title", 300), html }, required: ["id"],
    async run(ctx, a) {
      if ((await pageOf(ctx, a.id)).is_published) throw new ToolError("published", 409, "Clients see this page. Use update_published_page.");
      return change(ctx, a);
    },
  },
  {
    name: "update_published_page", title: "Change a live page", access: "confirm", who: "admin",
    description: "Replaces the title or the whole HTML of a page clients can already open. The earlier version is not kept: read it first with get_contract.",
    input: { ...idOf, title: s.text("Its title", 300), html }, required: ["id"],
    async preview(ctx, a) {
      const f = await pageOf(ctx, a.id);
      const now = await htmlOf(f.id);
      return { will: "replace a page that is live, at once", title: f.title, link: row(ctx, f).link, ...(a.title !== undefined && { new_title: a.title }), ...(a.html !== undefined && { html_length_now: now.length, html_length_after: a.html.length }), earlier_version_is_kept: false };
    },
    run: async (ctx, a) => change(ctx, a),
  },
  {
    name: "publish_page", title: "Publish or hide a page", access: "confirm", who: "admin",
    description: "Opens a page to whoever has its link, or hides it again.",
    input: { ...idOf, published: s.bool("true opens it, false hides it") }, required: ["id", "published"],
    async preview(ctx, a) { const f = await pageOf(ctx, a.id); return { will: a.published ? "open this page to anyone with the link" : "hide this page; its link stops working for clients", title: f.title, link: row(ctx, f).link }; },
    run: async (ctx, a) => ({ updated: row(ctx, (await callRoute(ctx, "PATCH", "contracts/forms", { query: { id: a.id }, body: { is_published: a.published, ...(a.published && { published_date: new Date().toISOString() }) } })).item) }),
  },
];
