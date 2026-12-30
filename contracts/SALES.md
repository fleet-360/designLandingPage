# Sales system: spec requests, deals, standing orders

Admin screens are under `www.pro-algo.com/contracts/sales/...` (the same sign-in as `/pay-link`).
Clients get personal links, with no sign-in (the token in the link is the key):

| Link | Page | What the client does |
|---|---|---|
| `/discovery/<token>` | `src/client/DiscoveryPage.jsx` | Reads the "ספרינט תכנון ומיפוי" page, picks a meeting time from the `office@` calendar and adds participants, then pays (Grow widget, through Toro) |
| `/deal/<token>` | `src/client/DealPage.jsx` | 1. approves the work order and payment schedule (can correct company details) 2. reads and signs the agreement 3. saves a card for the standing order (can skip and come back) |
| `/card/<token>` | `src/client/CardPage.jsx` | Saves or replaces the card of a standing order |

`vercel.json` rewrites the three paths to `contracts/client.html` (a second Vite entry next to the admin
`index.html`); `tools/dev.mjs` does the same locally.

## Flows

**Spec request.** Sales enters the client, the price (with an optional price before discount, shown struck
through) and the responsible team lead, salesperson and office manager → link (email / WhatsApp / copy). The
client picks a meeting time first. The free times are the configured hours, minus busy times in the
availability calendars (settings "בדיקת זמינות מול", `yariv@` by default; when connected) and times booked or held here: two suggestions per day (from 10:00
and from 12:30), with every other free time under "שעות נוספות" and later days under "תאריכים נוספים". The picked time
is held for the client for 30 minutes (`api/_lib/discovery-book.js`), and no invite goes out yet. Then the
client pays in the page through Toro's existing `grow/proAlgorithm/createPaymentLink`, with the request's id
as the link id. Toro's existing payment report (`/api/pay/paid`) marks it paid, which books the held time:
the calendar event with a Meet link (Google sends the invitations) and our confirmation email, with the
team lead's call the day before, what to prepare, and the responsible people. A hold that ran out still
becomes a booking when nobody took the time; otherwise the client picks again from the same link. The
existing Caspit invoice goes out as for any payment. The amount comes from the browser, so a payment below
the price (VAT included) is not marked paid: the office gets a "תשלום חלקי" email and can mark it paid by
hand (which also books the held time). Holds and bookings are taken one at a time, so two clients cannot
take overlapping times. When the calendar is not connected, the confirmation email carries an `.ics` invite
instead. The calendar is reached directly from the site when `GOOGLE_CALENDAR_CREDENTIALS` is set in Vercel
(`api/_lib/calendar.js`), otherwise through Toro.

**Key lines at the top of the spec request page.** On the request form sales types in a few words what the
client wants solved ("להוציא כתבי כמויות של ברזל") and presses "כתיבת משפטים". Claude (`api/_lib/ai-pitch.js`,
through `/api/sales/pitch`) returns three headline options and three supporting lines; sales picks a headline
and edits or removes lines before saving. They replace the page's two standard opening lines (`pitch` on the
request; what sales typed stays internal). Only the problem text is sent to the API, never the client's name or
details. Without `ANTHROPIC_API_KEY` the lines can still be typed by hand.

**The spec in the contract (Appendix B).** On the deal form sales attaches the Canva PDF and picks which of its
pages go into the contract (`contracts/src/pages/sales/SpecPagePicker.jsx`). The PDF is read in the browser:
thumbnails, plus each page's text, which Claude reads (`api/_lib/ai-spec-pages.js`, through
`/api/sales/spec-pages`) to preselect the proposal-summary page and the hours-estimate page. Without
`ANTHROPIC_API_KEY`, or when it fails, the first and last pages are preselected. Only the picked pages are
uploaded (`data.project.specPages` keeps their numbers in the original, `specPageCount` its length). On signing,
the signed PDF gets an Appendix B page that says the hours are an estimate and the price is fixed, then the
spec pages, each with a strip added under it saying the same (`api/_lib/spec-pdf.js`); the spec file's
SHA-256 goes on the verification page. The client's "לצפייה באפיון" link opens the same stamped pages.

**Spec request arranged outside the page.** Two switches on the request (both on by default, also editable
later under "עדכון ידני"): whether the client books the meeting on the page, and whether they pay on it.
Booking off: sales types the date, time and length. No invite is sent. The time is shown on the client's
page and is not offered to other clients. Two typed-in meetings may share a time. A time the client
already booked on the page can't be switched to manual. Payment off: sales picks how the client pays
(transfer, Bit, card outside the page, check, cash, other), whether it was paid already (with the date),
and a note. Marking it paid works like "סימון כשולם": a held time is booked and the office gets the "שולם"
email, which says no invoice was issued automatically. A manual payment can be set back to unpaid; a Grow
payment can't. With booking on and payment off, the client's chosen time is booked at once (no hold). Moving
the payment off the page while the client holds a time books that time.

**Deal.** Sales enters the client, project, price, every payment (exact date, amount before VAT and method:
transfer, check or card; the first is the deposit; a quick split fills the table and the form shows what is
missing or over the price), the day a courier collects the checks, monthly service and standing order, and
Appendix A. The client page shows each payment with its method, the bank details, and for checks how many to
prepare, for what amounts including VAT, and the pickup date. The signer may add an ID number (optional). Deals
made before this keep their deposit % and equal installments counted from the approval date.

**The new-deal form shows each part as one line** (client, key lines, project, price and payments, monthly
service, terms in the agreement) with "ערוך" to open it; only the spec PDF and what is still missing (no client
email, no price, the monthly service) are open from the start. A new deal starts filled: the client from the CRM card
and `/api/sales/known`, the payments as the deposit (`depositPercent`) and `installments` monthly payments, the rates
and service components from the settings, and the project's name, when left empty, from the client's name. The first
monthly charge date has no default: sales picks it in every deal with a service, and the form says so until it is. The invite always copies the
sales person (their CRM address, or the one this browser remembers) and texts only the client's own mobile, with a
switch. Only what breaks the deal stops it: the client's email, the price, payments that add up to it, the regular
monthly price, the first charge date and (with an introductory price) a switch date after it, when there is a service. A bad mobile, tax id or contact email is left out with a
warning and the client fills it on their page. Sending asks once only when the client sees neither a spec nor a
published film. Editing an existing deal opens every part. The client approves the order, which freezes the schedule from that day and emails the
payment details to their accounting. The client then signs. The PDF is generated and stored with a
SHA-256 of everything signed, a copy is emailed, and the standing order is created waiting for a card.
Saving the card is a separate last step, so the signed agreement is kept even if the client stops there.
"הפרויקט התחיל" in the admin sets the first charge of deals made before first charge dates existed (start of work +
included months, on the billing day) and emails the client.

**The monthly service** (`data.service`, `sales/service.js` in the form). There is no free period: the service is
charged from the first charge date (`standingOrder.startDate`). Sales types two prices before VAT: an optional
introductory price with the date the regular price starts, and the regular price, with no end
(`{ v: 2, periods: [{ until, price }, { months: null, price }] }`, the first left out without an introductory price). A
charge due before that date is at the introductory price, one due on it or after at the regular price; the standing
order keeps the date (`schedule: [{ until, amount }, { months: null, amount }]`, `sales-calc.js chargeAmountFor`), and a
charge retried after the switch keeps the price of its first attempt's due date (`billing.js nextChargeAmount`). The
order page, the client's page (Hebrew and English), the order email, the card emails and the PDF show both prices with
VAT and the switch date. With the service off there is no standing order: the server turns its switch off
(`deal.js cleanDealData`), creates no subscription (`billing.js createDealSubscription`) and the client's page asks
for no card. Deals made before keep their periods counted in months and the service included in the project price
until the first charge, word for word in the agreement, and their standing orders price by charge count as before. The
form shows such a deal's service as it was sent and changes it only when sales re-enters it, saying what changes (the
included period removed, the new first charge date, the prices) in the part and again before saving.

**Demo film on the order page.** Part of the deal form ("סרטון דמו בעמוד ההזמנה", after the project), so the film is ready
when the deal is created: a new deal's film is a draft (`sales.film_drafts`, `?draft=`) that creating the deal moves
into it before the invite goes out, shown to the client from the start (drafts left behind are deleted after 14
days). Sales can also make the film before there is a deal, on the client's card in the CRM (`/sales/film`): that
draft knows its client (`film.crmClientId`), is kept, and moves into the client's next deal. It stays on the deal screen for later changes. Sales uploads the demo (one
HTML file of any practical size: gzipped in the browser and sent, stored and served in 3MB parts, up to 200MB
gzipped) and the client's logo. "יצירת הסרטון" sends the demo's source to Claude (embedded images and long data
runs replaced by markers; a source still over about 850k tokens loses long strings and style sheets, then the
middle of its longest scripts, each marked, and is never refused). Claude maps every screen, tab and step of the
demo and writes a script that goes through all of them to the final screen, usually 6 to 16 scenes: a caption
each, and clicks, typing, drags, highlights and camera zooms by CSS selector (`api/_lib/demo-film.js`; a 550KB
demo is about 175k input tokens, about $0.90 the first time and about $0.10 for a correction within 5 minutes,
which reads the source from Claude's cache; the deal screen shows each request's tokens and cost). Captions name
what the scene shows and nothing more ("הפקת כתב כמויות בצורה אוטומטית"): no assumptions about the client's staff
or way of working, no comparisons, benefits or praise. Right after Claude writes it, the film is checked on the
screen: it plays at 3x without the opening or the reading pauses, and the actions that failed go back to Claude
by themselves, up to twice, then it is checked again. Sales can also write Claude notes on what to change
("הערות ל-Claude"); they go with the script and any failures in the same correction. The film plays at 1.5x: the demo's own clock (timers, animation frames, CSS animations) runs faster inside the frame, so its animations and the script stay in step; "לנסות בעצמכם" sets it back to 1. The client page plays the real demo in a
frame with a driver script added when it is served (`/api/sales/deal-file?kind=demo`, gzipped, sandboxed by its
`Content-Security-Policy: sandbox allow-scripts` header). A demo stored in more than one part cannot come in one
answer: the page fetches its parts (`&part=0..n-1`, and `&part=scripts` for the shim and the driver), puts it
together, and plays it from memory in a frame sandboxed by its attribute. A cursor moves and acts, the caption
shows under it, then the client can watch again or try the demo. On a phone (a player under 700px wide) the
camera follows the cursor at 2x, and each scene opens on the whole screen. Sales watches it on the deal screen
first; actions that did not play are listed with the notes box. Captions and the full script are editable. A ready video (MP4/WebM/MOV, up to 60MB, uploaded and served in 2.5MB parts because Vercel takes
4.5MB per request) replaces the film when there is one, and shows at once. Before it uploads, the screen checks that
the browser can show its first frame: a phone's HEVC or a MOV in a codec Chrome lacks is stopped with a note to
export it again as H.264 (it would upload and then play black for the client too). The page preview of a new deal
shows the film made in the form (`filmDraft` with `?preview=page`; its files are read with the sales person's
ticket, as the client's link does not exist yet). Each caption stays at least as long as it takes to read (about 18
characters a second, never under 2.4 seconds), whatever the scene's actions took; on a phone the caption sits
under the frame instead of over it. Otherwise nothing shows until "מוצג ללקוח" is on. Under it: the
client logos the site shows (`assets/img/clients`) and "הצטרפו ללקוחות שלנו / ובואו נהפוך את החלום למציאות".
The client's logo is part of the demo, not a sticker: Claude also picks where a logo sits in the demo (script
`brand`: the header or sidebar logo, or the product name it stands before), and the player puts the client's
logo there before the film starts, matched to the bar (a dark mark on a transparent background turns white on a
dark bar, a logo with a white background blends into a light one). A demo with no such place shows the logo with
the captions; an uploaded video opens with the logo, which fades once it plays.
Stored in `sales.deals.film`, outside the approved order and the signed snapshot.

**Deal signed outside the link.** On a new deal, switching off "הלקוח מאשר וחותם דרך הקישור" gives a shorter
form (no Appendix A): the signing date, the signed contract (PDF or photo, up to 3MB; it can also be uploaded
later), and at the end the order confirmation email ("אישור הזמנה", `dealOrderMail`) with the signed contract
attached or not. The deal is saved approved and signed (`sign_mode = 'manual'`). The schedule is frozen from the
signing date. The standing order is created waiting for a card, and the confirmation email carries the card link.
A deal already sent through the link can be closed the same way ("הלקוח חתם מחוץ לקישור"). If the client
already approved the order there, the approved schedule is kept. The deal screen can replace the contract
file and send the confirmation again. Every deal also has an internal note on how the client pays or paid.

**Standing orders.** Toro charges due orders every morning at 08:00 (Israel time): the token charge goes
through Grow, then the existing Caspit invoice is emailed to the client. A failed charge is retried after
2 days, three times, then the order stops as "failed" and the office is emailed. Charges fall on the
billing day: a start date moves forward to it, and after a pause or failed attempts the next charge is
the next billing day (missed months are not charged one after another). A charge Toro took but never
reported stays "בתהליך" and blocks the order; after 30 minutes the admin can mark it "נגבה" (after
checking Grow) or "לא נגבה" (charged again in the next run). The admin can pause,
resume, cancel, edit the amounts or dates, charge now, and send the card link. A schedule is counted in charges
(`[{ months|null, amount }]`) or, for a deal's introductory price, priced by date (`[{ until, amount }, { months: null,
amount }]`); the admin refuses any other shape (`sales-calc.js scheduleError`). "Charge now" makes the next charge due
today, so an introductory price applies to it when today is before the switch date.

## Toro (cars-server, `proAlgoSales/`, new code only)

The site asks Toro to act by id; Toro reads the details back from `https://www.pro-algo.com/api/...`.
The site trusts Toro's calls by its IP (`api/_lib/toro.js`), the same as `/api/pay/paid`.

| Toro endpoint | Does |
|---|---|
| `POST /proAlgoSales/mail { id }` | fetches `/api/outbox/item`, sends through Brevo, reports to `/api/outbox/result` |
| `POST /proAlgoSales/calendar/busy`, `GET /calendar/status` | free/busy of `developers@` (only while `GOOGLE_CALENDAR_CREDENTIALS` is not set) |
| `POST /proAlgoSales/calendar/book { bookingId }` | creates the event (the same, only without the key) |
| `POST /proAlgoSales/card/createProcess { subscriptionId }` | Grow page that saves a card without charging |
| `POST /proAlgoSales/grow/notifyCard` | Grow's callback → `/api/billing/card` |
| `POST /proAlgoSales/billing/run` | charges what `/api/billing/due` hands out, invoices, reports to `/api/billing/result` (Toro's own 08:00 cron) |

## The CRM, the ROI plan, text messages

- **From a client's card in the CRM** (Pro-Quote, a Base44 app): the card opens these screens in a frame,
  at `/contracts/sales/discovery/new`, `/contracts/sales/deals/new` or an existing document's screen, with
  `#ct=<ticket>&p=<the client's details>` after the address. The CRM signs the ticket for the sales person
  (`api/_lib/crm.js`); the page keeps it in memory and sends it as `X-Crm-Ticket` with every request, since a
  browser does not send the sign-in cookie from inside another site's frame. A ticket opens the sales screens
  only (spec requests, deals, their files, the settings to read), names the sales person in the history, and
  carries their email for "send to myself". Changing the settings or the agreement's text needs the admin
  sign-in or a ticket the CRM marked as a manager's. `vercel.json` lets `/contracts`, `/discovery/` and
  `/deal/` be framed by `*.base44.app` and `*.base44.com` only; add the CRM's own domain there if it has one.
- **A new form starts filled:** `p` carries the card's contact, company, email, phone, tax id, the contact's
  role, the other contact people and (for a deal) the price and the monthly price. The deal form takes the
  signer's role from the role, the accounts contact from the contact whose role says accounts (הנהלת חשבונות,
  כספים, CFO...), and the regular monthly price from the monthly price. Then both forms ask
  `/api/sales/known` (by the card's id and the client's addresses) for what the client's newest deal (signed
  first) and spec request (paid first) already hold, and fill only the fields still empty, address and
  authorized contact included; the form says which document it filled from. The spec request's "what the
  client wants to solve" also carries over to the deal's key lines.
- **After "create", the toast says whether the email and the text message went out.** A failed email shows in
  red with Toro's reason; the document's history lists every email with its status.
- **The client's stage in the CRM moves by itself:** creating a spec request or a deal, the client's first
  visit, a payment, a booked meeting, an approval, a signature and a cancellation are each reported to
  `CRM_EVENTS_URL` (the CRM's `salesEvent` function) with the document's `crm_client_id`. A report that did
  not arrive is in the document's history as "הסטטוס ב-CRM לא התעדכן"; the document itself is never held back.
- **The card's list:** the CRM's server reads a client's documents from `POST /api/crm/docs { clientId, emails }`
  (Bearer `CRM_LINK_SECRET`).
- **Missed calls:** the CRM's server sends incoming calls nobody answered to `POST /api/crm/missed-calls`
  (same Bearer), and they are emailed to the two addresses fixed in that file, through the same outbox.
- **Who gets the link:** the forms and "שליחה ללקוח" on a document's screen take `to` (more of the client's
  addresses), `cc` (the sender), `sms` (mobiles), `skipMain` and `emailOff`. Text messages go through InforU
  the way Toro sends them (`api/_lib/sms.js`), and are kept in `sales.sms`.
- **Preview:** `POST /api/sales/discovery?preview=1` and `POST /api/sales/deals?preview=page` answer the
  client's page for what is in the form, saving nothing; the page is shown at `/discovery/preview` or
  `/deal/preview`. A saved document's own link with `?peek=1`, opened by someone working in the system, does
  not count as the client's visit.
- **The ROI plan** (the live tool, proalgo-live, writes it during the sales call): a spec request keeps its
  link (`roi`), and shows it on the client's page unless sales turned that off. With it, the key lines are
  written from the plan and the call (`api/_lib/live.js` reads them from the tool's server).
- **The agreement's text:** a manager edits the text every new deal gets at `/contracts/sales/agreement`
  (kept in `sales.settings`, key `agreement`), and one deal's own text in that deal's form
  (`data.agreement`: clause texts replaced, special clauses added as a last section). A deal can be edited
  until the client signs; if they already approved the order, the edit takes the approval back and they
  approve again.

## What has to be set up once

- **The CRM link:** in Vercel (landing-page-build → Settings → Environment Variables): `CRM_LINK_SECRET` =
  a long random value, the same one set in the CRM (Base44 secrets) and in the live tool's Vercel project;
  `CRM_EVENTS_URL` = the address of the CRM's `salesEvent` function. Optional: `LIVE_URL` (the live tool,
  default `https://proalgo-live.vercel.app`), `SALES_PUBLIC_URL` (default `https://www.pro-algo.com`).
- **Text messages:** `INFORU_TOKEN` = the InforU token Toro's server has under the same name. Optional:
  `SMS_SENDER`, the sender name the client sees (default `Toro Israel`, the name the account already sends under from Toro).

- **Calendar (directly from the site):**
  1. In Google Cloud, in a project of Pro Algo's own account: enable the Google Calendar API, create a
     service account, and download its JSON key.
  2. In the pro-algo.com Google Workspace admin console (Security → API controls → Domain-wide
     delegation): add the service account's client id with the scope `https://www.googleapis.com/auth/calendar`.
  3. In Vercel (landing-page-build → Settings → Environment Variables): `GOOGLE_CALENDAR_CREDENTIALS` =
     the whole JSON file. Redeploy.

  The calendar that organizes the meetings is the one on the settings screen (`office@pro-algo.com`);
  free/busy is read from "בדיקת זמינות מול" (`yariv@pro-algo.com`), each calendar as its own user. Its
  "בדיקת חיבור ליומן" button shows whether it works. Until then booking works with `.ics` invites.
- **Key lines and spec pages (Claude):** in Vercel (landing-page-build → Settings → Environment Variables):
  `ANTHROPIC_API_KEY` = a key from console.anthropic.com. Redeploy. Optional `ANTHROPIC_MODEL` replaces the
  default model (`claude-opus-5-5`).
- **Grow card saving:** the Grow account must allow token payments (Get Token Only and charging a saved
  token). If Grow gives a separate page code for it, set `PRO_ALGO_GROW_TOKEN_PAGE_CODE` in Toro.
- **Settings screen:** bank account, the company signer's name and signature image, the accounting contact.

## Agreement versions

The agreement text is `api/_lib/agreement-v1.js` (from the Word file), `agreement-v2.js`, which
`tools/sales/agreement_v2_from_v1.py` builds from v1 by exact replacements, `agreement-v3.js`, which
`tools/sales/agreement_v3_from_v2.py` builds from v2 the same way, `agreement-v4.js`, which
`tools/sales/agreement_v4_from_v3.py` builds from v3, `agreement-v5.js`, which
`tools/sales/agreement_v5_from_v4.py` builds from v4, and `agreement-v6.js` (current), which
`tools/sales/agreement_v6_from_v5.py` builds from v5, so each script is the full list of differences.
v4 (12.1, new 12.5): the company accompanies and gives a working tool, a qualified person on the client's side
checks and approves, no liability for a third party's claim. v5 (12.4): a reference to the wrong clause, in the words about lost data, is
taken out. A new deal is saved with its version (`data.agreementVersion`), and a signed one keeps it. v6 (6.2, 9.2, 10.2): the license holds only while the
monthly fee is paid, with no commitment period, and cancelling the project is until the final delivery; "{{serviceTerms}}"
and "{{licenseTerm}}" are filled per deal (`deal.js licenseTerms`), also for an order with no monthly service. v6 is for
deals made from 2026-12-30 on. Deals sent before and not signed yet get v5, also ones made on v4 or before versions were kept. Signed ones from before v4, and unsigned ones from then
whose own changes are in clause 12, stay on v3, and the oldest on v2. A manager's edit belongs to the version it was
made on; an edit made on an earlier version carries over to the current one with the changed clauses put in it.
v3 (clauses 5.2–5.4, 9.2א) describes payments set one by one: each with its date, amount and method, checks
collected on the pickup day in the order. Deals made before that (deposit % and equal installments) keep v2. A deal shows its version until it is signed; the signed text is frozen in its snapshot.
In v2, clause 6.2 names the first charge date that sales sets on the deal ("{{firstChargeDate}}"). In v3, clauses 6.2,
6.3 and 12.3 are filled per deal (`deal.js serviceTerms`): "{{serviceStart}}" (the first charge date; the prices and the
switch date are in the order details), "{{aiReviewIncluded}}" and "{{liabilityIncluded}}" (the period included in the project price, empty
for deals with the introductory price; deals made before get the words they were sent with).
A manager's edit of the current version's text (see above) keeps the version's name; the signed PDF prints the
date of that edit next to it.

## Database

`db/migrations/004_sales.sql` (`sales.*`), `005_billing.sql` (`billing.*`), `006`–`016`, run by
`tools/migrate.mjs` in the Vercel build. Files (signatures, signed PDFs, specs, invoices) are in `sign.files`.

## Tests

`npm test` (dates, business days, amounts); `node tests/e2e-sales.mjs http://localhost:5175` (the whole
flow against a local server and database); `node tests/e2e-sales-edge.mjs http://localhost:5175`
(underpayment, overlapping holds and bookings, billing dates, a stuck charge); `node tests/e2e-sales-manual.mjs http://localhost:5175`
(spec requests and deals entered by hand); `node tests/e2e-service-intro.mjs http://localhost:5175` (the monthly service
with an introductory price: the form's rules, the charges before and after the switch, a retry, the service off, a deal
made before); `tests/e2e-toro.mjs` (site + Toro module together). `npm test` passes `tests/` as a directory, which
Node 22 does not run; `node --test tests/*.test.mjs` does.
