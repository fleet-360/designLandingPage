Copied as is to the root of dist/ by tools/build.py (`copy_static`): files that other systems link to by
a fixed address and that must not move.

| File | Linked from |
| --- | --- |
| `.well-known/apple-developer-merchantid-domain-association` | Apple, verifying www.pro-algo.com for Apple Pay in Grow's payment window. Grow's production file, byte for byte, from developers.grow.business/reference/sdk-apple |
| `images/logo/Vertical-logo-white.png` | Toro's Pro Algorithm receipt email (cars-server `services/mail/mails/paymentRecivedAiAdvisor.mail.js`) |
| `orbach-halevi-2027/index.html` | The 2027 offer and yearly Gantt sent to Orbach Halevi Architects (`/orbach-halevi-2027`). Self-contained, images inline, noindex |
| `orbach-halevi-mamad/index.html` | Protected-spaces demo for Orbach Halevi Architects (`/orbach-halevi-mamad`). Self-contained, noindex |
| `orbach-halevi-superposition/` | Short Superposition tutorial video for Orbach Halevi Architects (`/orbach-halevi-superposition`): page, MP4 and poster. noindex |
| `gdi-electric-2027/index.html` | The AI rollout offer and Gantt sent to G.D.I Electric (`/gdi-electric-2027`). Self-contained, images inline, noindex |
| `gdi-takeoff-demo/` | Electrical takeoff demo for G.D.I Electric: Yishkar and Golf Caesarea tenders (`/gdi-takeoff-demo`). Page plus `lib/` (pdf.js) and `samples/` (sheet images for the lab view). noindex |
| `tzamir-2027/index.html` | The AI rollout offer and Gantt sent to Tzamir Architects (`/tzamir-2027`). Self-contained, images inline, noindex |
