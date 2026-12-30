# Contracts (`/contracts`)

The contracts and signatures app, formerly SignEase on Base44 (fleet-360/Base44-SignEase), moved here as is:
React + Vite + Tailwind, the same pages and components. Data was not copied; it starts empty.

| Address | Who | What |
| --- | --- | --- |
| `/contracts/` | admin | Forms list, editor, sharing, signed submissions with PDF export |
| `/contracts/sign?id=<form id>` | anyone with the link | The customer fills in and signs a published form |
| `/agreement` | anyone with the link | The general agreement, for a deal closed on a one-page order or in words (below) |
| `/sign/<name>-<key>` | whoever has the link | One client's agreement and Appendix A, signed once each in one page (`static/sign-pack.html`). Then whoever signs for the company gets an email with a link of their own to the same page, and the copy signed by both is emailed to the client and to the pack's `copies` (`api/_lib/countersign.js`). The documents are kept encrypted in `api/_lib/sign-packs.js`, and the key is only in the link: `tools/sales/make_pack.mjs` |
| `/<name>-<year>` | anyone with the link | A custom contract: a whole HTML page stored in the database (`sign.forms`, `kind = 'custom'`) |
| `/contracts/login` | admin | Same username and password as `/pay-link` |

## What changed from Base44

- `src/api/base44Client.js` is a small stand-in for the Base44 SDK client: the pages still call
  `base44.entities.Form.get(...)`, `base44.functions.invoke("submitSignature", ...)` and so on, and it sends them
  to this site's API (`api/_routes/contracts/*.js`, `api/_routes/auth/*.js`, all served by `api/router.js`). Only the calls the app makes exist.
- Login is the site admin (`PAY_ADMIN_USER` / `PAY_ADMIN_PASSWORD`). Sign-up, Google, password reset and
  two-step pages were removed (`src/lib/AuthContext.jsx`, `src/pages/Login.jsx`).
- The app is served under `/contracts/` (`vite.config.js` `base`, router `basename`, `signLink` in
  `src/lib/formUtils.js`).
- Data lives in Postgres, schema `sign` (`db/migrations/002_sign.sql`): forms, submissions, files (form images and
  signature images, as bytea) and an append-only audit log.
- A signature image is not uploaded on its own any more: the sign page sends it with the submission, so an
  anonymous visitor has no upload endpoint.
- The signed PDF is made on the server when the customer signs (`api/_lib/sign-pdf.js`, ported from Base44's
  `pdfGenerator.ts`, Heebo font in `api/_lib/fonts`) and stored in `sign.files` with its SHA-256: that file is the
  record and is never replaced. Its last section lists the signature details (time, signer, IP, guid, document
  hash). It is downloaded from the signed document window ("הורדת המסמך החתום") and attached to the sales@ email.
  The browser export (`src/lib/exportPdf.js`) stays as the second button, a picture of the on-screen view.
- A new signature emails sales@pro-algo.com through Toro (cars-server `contracts/routes/contractsController.js`)
  with the signed PDF attached: the site sends only the signature's guid, Toro reads the details and the PDF from
  `/api/contracts/notice` (answers once, within 30 minutes) and sends the mail.

## Custom contracts

An offer designed as its own page is uploaded in the forms list ("העלאת דף מותאם"), never committed: this repo is
public. The file is one self-contained HTML document up to 3.5 MB (images inline). Its address ends in a year, which is
how `vercel.json` tells it from the site's own pages. "עריכה" replaces the file and keeps the link; moving it to draft
closes the link.

## The general agreement (`/agreement`)

One address for every client whose deal has no `/deal/<token>` link of its own: signed on a one-page order or a
quote, or agreed in words. The client fills in their details and what was agreed, reads the agreement and signs
(`src/client/GeneralPage.jsx`, `api/_routes/contracts/general.js`). The text is in `api/_lib/agreement-general.js`, a
short version of the deals' agreement; it is changed there, not on the "נוסח ההסכם" screen.

- With a signed page, that page is the deal and is only named. Agreed in words, the client writes the scope, price
  and payments, and they count once we confirm them.
- Nothing is signed on our behalf: the address is public and anyone can type any price. The agreement is in force
  when the office confirms it in writing (clause 1.2).
- A signature is kept like any form's: signed PDF, audit log, and the email to sales@ with the PDF. Its row in the
  forms list is made with the first signature. The client downloads the PDF on the page, for a day.
- On a preview deployment the page shows and signs nothing (it shares the site's database).

## API (`api/_routes/contracts/*.js`)

| Endpoint | Who | What |
| --- | --- | --- |
| `GET/POST/PATCH/DELETE /api/contracts/forms` | admin; `GET ?id=` of a published form is public | Base44 entity Form |
| `GET /api/contracts/page?slug=` | public when published | A custom contract's HTML, noindex |
| `GET/DELETE /api/contracts/submissions` | admin | Base44 entity Submission |
| `POST /api/contracts/submit` | public | Base44 function submitSignature: form version check, 30 per form per 10 minutes, one transaction |
| `GET /api/contracts/signature-urls` | admin | Base44 function getSignatureUrl |
| `GET /api/contracts/pdf?submission_id=` | admin | The stored signed PDF (made now if storing it at signing failed) |
| `GET/POST /api/contracts/files` | GET public for form images, admin for signatures; POST admin | Uploaded images (PNG, JPEG, GIF, WebP, 3 MB) |
| `GET/POST /api/contracts/general` | public | The general agreement: its text, a signature, the signed PDF by its guid |
| `GET /api/contracts/notice` | Toro | The details of a new signature, once |

## Build and run

The site build runs `npm run build --prefix contracts` after `tools/build.py`, into `dist/contracts/`
(`vercel.json`). Any `/contracts/...` path that is not a file gets `index.html`.

```bash
npm install --prefix contracts
python tools/build.py && npm run build --prefix contracts
npm run dev                         # site + API on http://localhost:5173, then open /contracts/
```

For work on the app itself, `npm run dev --prefix contracts` runs Vite with `/api` proxied to the site server.

## Sales screens and client pages

The spec requests, deals, standing orders and their settings live in this app too (`src/pages/sales`,
`src/client`). See [SALES.md](SALES.md).
