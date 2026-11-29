"""Static site generator for buildalgo.co.il.

Reads src/*.html fragments and data/*.json, writes a complete static site to dist/.
URLs mirror the previous Base44 site (/About, /Blog, /BlogPostPage?slug=...) so search
engines see the same addresses.

Run: python tools/build.py
"""
import html
import json
import os
import re
import shutil
import urllib.parse
from datetime import date, datetime

import markdown

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "src")
DATA = os.path.join(ROOT, "data")
DIST = os.path.join(ROOT, "dist")
# "/<repo>" when served from a GitHub Pages project site, "" on a real domain (Netlify, custom domain)
BASE = os.environ.get("BASE_PATH", "").rstrip("/")
DEFAULT_SITE = "https://www.buildalgo.co.il"
# each domain is its own Vercel project on this repo: SITE_URL=https://www.pro-algorithm.co.il gives that
# deployment its own canonical, sitemap, robots, og:url and schema
SITE = os.environ.get("SITE_URL", DEFAULT_SITE).rstrip("/")
TODAY = date.today().isoformat()

# data/site.json: everything that appears in more than one place (contact, sister sites, nav, products, stats)
with open(os.path.join(DATA, "site.json"), encoding="utf-8") as _f:
    S = json.load(_f)
SITES = S["sites"]
PRODUCTS = S["products"]

ORG = {
    "name": "Pro Algorithm",
    "name_he": "פרו אלגוריתם",
    **S["contact"],
    "social": {
        "facebook": "https://www.facebook.com/people/%D7%A4%D7%A8%D7%95-%D7%90%D7%9C%D7%92%D7%95%D7%A8%D7%99%D7%AA%D7%9D/61579382173682/",
        "instagram": "https://www.instagram.com/pro.algorithm/",
        "linkedin": "https://www.linkedin.com/company/pro-algorithm",
        "tiktok": "https://www.tiktok.com/@pro.algorithm",
        "youtube": "https://www.youtube.com/@ProAlgorithm-israel",
    },
}

# same IDs as the previous buildalgo.co.il site
TRACKING = {
    "ga4": "G-YKK2W4RD2V",
    "fb_pixel": "915447618249159",
    "hotjar": 6744736,
}

KEYWORDS = "חברת AI, חברת בינה מלאכותית, פתרונות AI לעסקים, סוכני AI, AI Agents, אוטומציה חכמה, הטמעת AI בארגונים, Generative AI, פיתוח מערכות AI, בינה מלאכותית לבנייה, BIM, Revit, AutoCAD, פיתוח אפליקציות, פיתוח מערכת SaaS"

CATS = {
    "ai": ("בינה מלאכותית ולמידת מכונה", "AI & Machine Learning"),
    "algorithms": ("אלגוריתמים", "Algorithms"),
    "web-development": ("פיתוח ווב", "Web Development"),
    "technology": ("טכנולוגיה", "Technology"),
}

# Hebrew tags (blog posts, team units) -> English; tags already in English need no entry
TAGS_EN = {
    "פיתוח תוכנה": "Software development", "אוטומציה": "Automation", "פיתוח אפליקציות": "App development",
    "בנייה": "Construction", "נדלן": "Real estate", "מחקר": "Research", "אלגוריתמים": "Algorithms",
    "צח דבוש": "Tzach Dabush", "אבטחה": "Security", "פיתוח אתרים": "Web development",
    "בינה מלאכותית": "Artificial intelligence", "קידום אתרים": "SEO", "בית תוכנה": "Software house",
    "ישראל": "Israel", "היי-טק": "High tech", "בחירת ספק": "Choosing a vendor", "אפליקציות מובייל": "Mobile apps",
    "מחירים": "Pricing", "עלויות": "Costs", "אפליקציות": "Apps", "אפיון": "Specification",
    "פיתוח מערכות": "Systems development", "טיפים": "Tips",
    "ענן": "Cloud", "ניהול לקוחות": "Account management", "מסירה": "Delivery", "ארגונים": "Enterprise",
    "מגזר ציבורי": "Public sector", "תפעול": "Operations", "כספים": "Finance",
}

HE_MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"]
EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

FAQ = [
    ("אילו פתרונות AI אתם מפתחים?",
     "סוכני AI (כמו Pro Agent, שעובד בתוך AutoCAD), מודלי למידת מכונה ו-GNN ייעודיים, מנועי בקרת איכות מבוססי AI, אוטומציה חכמה של תהליכים עסקיים, והטמעת AI בארגון עם מהנדס AI שמוצב אצל הלקוח.",
     "What AI solutions do you build?",
     "AI agents (such as Pro Agent, which works inside AutoCAD), purpose-built machine learning and GNN models, AI-driven quality control engines, intelligent business process automation, and AI implementation with an AI engineer embedded with the client."),
    ("איך מתחילים פרויקט AI בארגון?",
     "בדרך כלל בספרינט אבחון: ממפים את התהליכים והנתונים, מזהים איפה AI ואוטומציה יחזירו את ההשקעה ובונים מפת דרכים ברורה. אנו מציעים פגישת ייעוץ חינם להתאמת הפתרון הנכון עבורכם.",
     "How do you start an AI project in an organization?",
     "Usually with a discovery sprint: we map the processes and data, identify where AI and automation will pay back, and build a clear roadmap. We offer a free consultation to find the right solution for you."),
    ("מה כולל פרויקט AI אצלכם?",
     "אפיון ומיפוי תהליכים, פיתוח המודלים או הסוכנים, פיתוח המערכת שסביבם (UX/UI, Frontend ו-Backend), בדיקות QA, הטמעה בארגון, ותמיכה ותחזוקה שוטפת. הכל תחת קורת גג אחת.",
     "What does an AI project with you include?",
     "Specification and process mapping, building the models or agents, developing the system around them (UX/UI, frontend and backend), QA, rollout in the organization, and ongoing support and maintenance. All under one roof."),
    ("במה אתם שונים מחברות AI אחרות?",
     "אנחנו לא עוצרים במודל. יש לנו מומחיות עומק בעולמות התכנון, השרטוט וה-BIM: מודלי GNN לתכנון פנים, סוכן AI שעובד בתוך AutoCAD ומוצרים ייעודיים לענף הבנייה, וגם את היכולת לבנות ולהטמיע את המערכת המלאה בארגון.",
     "What makes you different from other AI companies?",
     "We don't stop at the model. We have deep expertise in planning, drafting and BIM: GNN models for interior planning, an AI agent that works inside AutoCAD and dedicated products for the construction industry, plus the ability to build and deploy the complete system in the organization."),
    ("כמה עולה לפתח אפליקציה?",
     "מחיר פיתוח אפליקציה נע בין 50,000 ל-500,000 ש״ח, תלוי במורכבות, פלטפורמות (iOS/Android), עיצוב ותכונות נדרשות. אנו מציעים הצעת מחיר מותאמת אישית לכל פרויקט.",
     "How much does it cost to develop an app?",
     "App development costs range from $15,000 to $150,000, depending on complexity, platforms (iOS/Android), design and required features. We offer a tailored quote for every project."),
    ("כמה זמן לוקח לפתח אפליקציה?",
     "פיתוח אפליקציה בסיסית לוקח 2-3 חודשים, אפליקציה בינונית 3-6 חודשים, ואפליקציה מורכבת 6-12 חודשים. אנו עובדים בשיטת Agile עם עדכונים שוטפים.",
     "How long does it take to develop an app?",
     "A basic app takes 2-3 months, a medium app 3-6 months, and a complex app 6-12 months. We work in Agile with regular updates."),
    ("האם אתם מפתחים גם מערכות SaaS?",
     "כן. אנו מתמחים בפיתוח מערכות SaaS בהתאמה אישית לעסקים: מערכות ענן עם מודל מנויים, סקלביליות גבוהה ותמיכה מלאה.",
     "Do you also develop SaaS systems?",
     "Yes. We specialize in custom SaaS development: cloud systems with subscription models, high scalability and full support."),
    ("האם אתם עובדים עם עסקים קטנים?",
     "בהחלט. אנו עובדים עם עסקים בכל גודל, מסטארטאפים ועד ארגונים גדולים, עם פתרונות מותאמים לכל תקציב.",
     "Do you work with small businesses?",
     "Absolutely. We work with businesses of every size, from startups to large enterprises, with solutions for every budget."),
]


# ---------------------------------------------------------------- helpers

def esc(s):
    return html.escape(s or "", quote=True)


def load(name):
    with open(os.path.join(DATA, f"{name}.json"), encoding="utf-8") as f:
        return json.load(f)


def read_src(name):
    with open(os.path.join(SRC, name), encoding="utf-8") as f:
        return f.read()


def rebase(text):
    """Prefix root-relative URLs (href/src/action attributes, CSS url(), import()) with BASE."""
    if not BASE:
        return text
    return re.sub(r'((?:href|src|action)="|url\(["\']?|import\(")/(?!/)', lambda m: m.group(1) + BASE + "/", text)


def write(rel, content):
    path = os.path.join(DIST, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(rebase(content))


def img(rel):
    return f"/assets/img/{rel}" if rel else "/assets/img/brand/og.jpg"


def fmt_date(iso, lang="he"):
    if not iso:
        return ""
    d = datetime.fromisoformat(iso[:10])
    if lang == "he":
        return f"{d.day} ב{HE_MONTHS[d.month - 1]} {d.year}"
    return f"{EN_MONTHS[d.month - 1]} {d.day}, {d.year}"


def en(text):
    """data-en attribute: the English replacement swapped in by main.js."""
    return f' data-en="{esc(text)}"' if text else ""


def en_attr(name, text):
    """data-en-alt / data-en-label: English alt or aria-label swapped in by main.js."""
    return f' data-en-{name}="{esc(text)}"' if text else ""


def post_url(p):
    # the static file itself: on GitHub Pages /BlogPostPage?slug= is only a noindex JS redirect
    return post_file(p)


def post_file(p):
    return f"/blog/{p['id']}"


def ld(obj):
    return '<script type="application/ld+json">' + json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "</script>"


def md(text, drop_title=None):
    text = (text or "").replace("\r\n", "\n").strip()
    lines = text.split("\n")
    if lines and lines[0].startswith("# "):
        lines = lines[1:]
    out = markdown.markdown("\n".join(lines), extensions=["tables", "fenced_code", "sane_lists"])
    # headings: the page already has the H1
    out = re.sub(r"<h1>(.*?)</h1>", r"<h2>\1</h2>", out)
    out = re.sub(r'<a href="(https?://[^"]+)">', r'<a href="\1" target="_blank" rel="noopener">', out)
    out = out.replace("<table>", '<div class="table-wrap"><table>').replace("</table>", "</table></div>")
    return out


def meta_desc(p):
    """Search snippet: the excerpt, or the article's opening when the excerpt is too thin."""
    ex = (p.get("excerpt_he") or "").strip()
    if len(ex) >= 90:
        return ex
    body = re.sub(r"^#.*$", "", p.get("content_he") or "", flags=re.M)
    body = re.sub(r"[*_`>|]|\[([^\]]+)\]\([^)]+\)", r"\1", body)
    body = " ".join(body.split())
    text = (ex + " " + body).strip() if ex and not body.startswith(ex) else body
    if len(text) <= 158:
        return text
    cut = text[:155].rsplit(" ", 1)[0]
    return cut.rstrip(",.:;") + "…"


def read_minutes(text):
    words = len(re.findall(r"\S+", text or ""))
    return max(1, round(words / 200))


# ---------------------------------------------------------------- layout

NAV_BY_KEY = {n["key"]: n for n in S["nav"]}
NAV = [(n["href"], n["key"], n["he"]) for n in S["nav"] if n["key"] != "nav.contact"]


def nav_link(key, cls=""):
    n = NAV_BY_KEY[key]
    return f'<a {cls}href="{n["href"]}" data-i18n="{key}">{n["he"]}</a>'


def domain(url):
    return urllib.parse.urlparse(url).netloc.removeprefix("www.")


def tracking_head():
    t = TRACKING
    return f"""
  <!-- Google tag (GA4) -->
  <script async src="https://www.googletagmanager.com/gtag/js?id={t['ga4']}"></script>
  <script>window.dataLayer=window.dataLayer||[];function gtag(){{dataLayer.push(arguments);}}gtag('js',new Date());gtag('config','{t['ga4']}');</script>
  <!-- Meta Pixel -->
  <script>!function(f,b,e,v,n,t,s){{if(f.fbq)return;n=f.fbq=function(){{n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)}};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','{t['fb_pixel']}');fbq('track','PageView');</script>
  <!-- Hotjar -->
  <script>(function(h,o,t,j,a,r){{h.hj=h.hj||function(){{(h.hj.q=h.hj.q||[]).push(arguments)}};h._hjSettings={{hjid:{t['hotjar']},hjsv:6}};a=o.getElementsByTagName('head')[0];r=o.createElement('script');r.async=1;r.src=t+h._hjSettings.hjid+j+h._hjSettings.hjsv;a.appendChild(r);}})(window,document,'https://static.hotjar.com/c/hotjar-','.js?sv=');</script>"""


def tracking_body():
    t = TRACKING
    return f"""<noscript><img height="1" width="1" style="display:none" alt="" src="https://www.facebook.com/tr?id={t['fb_pixel']}&amp;ev=PageView&amp;noscript=1"></noscript>"""


def org_schema():
    return {
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "Organization",
                "@id": f"{SITE}/#organization",
                "name": "Pro Algorithm - חברת בינה מלאכותית",
                "alternateName": ["פרו אלגוריתם", "Pro Algorithm"],
                "url": SITE,
                "logo": f"{SITE}/assets/img/brand/icon-512.png",
                "image": f"{SITE}/assets/img/brand/og.jpg",
                "description": "חברת AI ישראלית שמפתחת ומטמיעה פתרונות בינה מלאכותית לארגונים: סוכני AI, מודלים ייעודיים ואוטומציה חכמה של תהליכים, עם מומחיות עומק בתכנון, בנייה ואדריכלות.",
                "slogan": "חברת AI לארגונים. דיוק ברמת השרטוט.",
                "knowsAbout": ["Artificial Intelligence", "AI Agents", "Generative AI", "Large Language Models", "Machine Learning",
                               "Graph Neural Networks", "Natural Language Processing", "Intelligent Process Automation",
                               "AI Implementation", "BIM", "AutoCAD", "Revit"],
                "email": ORG["email"],
                "telephone": ORG["office_phone_intl"],
                "address": {"@type": "PostalAddress", "addressCountry": "IL"},
                "contactPoint": [{
                    "@type": "ContactPoint", "telephone": ORG["phone_intl"], "email": ORG["email"],
                    "contactType": "sales", "areaServed": "IL", "availableLanguage": ["Hebrew", "English"],
                }],
                "sameAs": list(ORG["social"].values()) + [SITES["buildalgo"], SITES["proalgo"]],
                "founder": [{"@type": "Person", "name": "נועד ג'ורנו", "jobTitle": "CEO"},
                            {"@type": "Person", "name": "צח דבוש", "jobTitle": "CTO", "url": SITES["tzach"]}],
            },
            {
                "@type": "ProfessionalService",
                "@id": f"{SITE}/#business",
                "name": "Pro Algorithm",
                "description": "פיתוח והטמעה של פתרונות AI לארגונים: סוכני AI, אוטומציה חכמה, מערכות מבוססות בינה מלאכותית ו-AI לבנייה ואדריכלות.",
                "image": f"{SITE}/assets/img/brand/og.jpg",
                "url": SITE,
                "telephone": ORG["office_phone_intl"],
                "email": ORG["email"],
                "priceRange": "$$",
                "address": {"@type": "PostalAddress", "addressCountry": "IL"},
                "openingHoursSpecification": [{
                    "@type": "OpeningHoursSpecification",
                    "dayOfWeek": ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday"],
                    "opens": "09:00", "closes": "18:00",
                }],
                "parentOrganization": {"@id": f"{SITE}/#organization"},
            },
            {
                "@type": "WebSite",
                "@id": f"{SITE}/#website",
                "name": "Pro Algorithm",
                "url": SITE,
                "inLanguage": "he-IL",
                "publisher": {"@id": f"{SITE}/#organization"},
            },
        ],
    }


def breadcrumb(items):
    return {
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        "itemListElement": [
            {"@type": "ListItem", "position": i + 1, "name": name, "item": SITE + url}
            for i, (name, url) in enumerate(items)
        ],
    }


def header(current):
    links = []
    for href, key, label in NAV:
        cur = ' aria-current="page"' if href == current else ""
        links.append(f'<a href="{href}" data-i18n="{key}"{cur}>{label}</a>')
    return f"""<header class="header" id="top">
    <div class="wrap header__bar">
      <a class="logo" href="/" aria-label="Pro Algorithm, דף הבית" data-i18n-attr="aria-label:home.label">
        <img src="/assets/img/brand/logo-white-480.png" alt="Pro Algorithm" width="180" height="22">
      </a>
      <nav class="nav" id="nav" aria-label="ראשי" data-i18n-attr="aria-label:nav.label">
        {''.join(links)}
        {nav_link("nav.contact", 'class="nav__cta" ')}
      </nav>
      <div class="header__actions">
        <button class="lang" type="button" data-lang-toggle aria-label="Switch to English">EN</button>
        <a class="btn btn--primary btn--sm" href="/Contact" data-i18n="cta.talk">דברו איתנו</a>
        <button class="menu-btn" type="button" aria-expanded="false" aria-controls="nav" aria-label="תפריט" data-i18n-attr="aria-label:nav.menu"><i class="ph ph-list" aria-hidden="true"></i></button>
      </div>
    </div>
  </header>"""


QUICK_LINKS = [
    ("פתרונות AI לעסקים", "AI Solutions for Business", "/Expertise"),
    ("סוכני AI", "AI Agents", "/Products#agent"),
    ("פיתוח אפליקציות", "App Development", "/Contact"),
    ("בינה מלאכותית", "Artificial Intelligence", "/BlogPostPage?slug=" + urllib.parse.quote("בינה-מלאכותית-לעסקים-2024")),
    ("אוטומציה לעסקים", "Business Automation", "/BlogPostPage?slug=" + urllib.parse.quote("אוטומציה-לעסקים-2025")),
    ("נדל\"ן", "Real Estate", SITES["buildalgo"]),
    ("בנייה ואדריכלות", "Construction & Architecture", SITES["buildalgo"]),
    ("SaaS", "SaaS", "/BlogPostPage?slug=" + urllib.parse.quote("פיתוח-saas-2025")),
    ("MVP", "MVP", "/BlogPostPage?slug=" + urllib.parse.quote("פיתוח-mvp-2025")),
    ("אבטחת מידע", "Information Security", "/BlogPostPage?slug=" + urllib.parse.quote("אבטחת-מידע-2025")),
    ("פיתוח אתרים", "Website Development", "/BlogPostPage?slug=" + urllib.parse.quote("פיתוח-אתרים-2025-מדריך-מקיף")),
    ("CRM", "CRM Systems", "/BlogPostPage?slug=" + urllib.parse.quote("מערכות-crm-2025")),
    ("pro-algo", "pro-algo", SITES["proalgo"]),
    ("CNN ורשתות נוירונים", "CNN & Neural Networks", SITES["tzach"]),
    ("NLP", "NLP", SITES["tzach"]),
    ("חברת בינה מלאכותית", "AI Company", "/About"),
    ("פודקאסט טכנולוגיה", "Tech Podcast", "/Podcast"),
]


def footer():
    ql = []
    for he, en_, href in QUICK_LINKS:
        ext = ' target="_blank" rel="noopener"' if href.startswith("http") else ""
        ql.append(f'<li><a href="{href}"{ext}{en(en_)}>{esc(he)}</a></li>')
    s = ORG["social"]
    social = "".join(
        f'<a href="{s[k]}" target="_blank" rel="noopener" aria-label="{label}"><i class="ph ph-{icon}" aria-hidden="true"></i></a>'
        for k, label, icon in [("linkedin", "LinkedIn", "linkedin-logo"), ("facebook", "Facebook", "facebook-logo"),
                               ("instagram", "Instagram", "instagram-logo"), ("youtube", "YouTube", "youtube-logo"),
                               ("tiktok", "TikTok", "tiktok-logo")]
    )
    sep = "\n            "
    company = sep.join(f"<li>{nav_link(k)}</li>" for k in ("nav.about", "nav.expertise", "nav.demos", "nav.events", "nav.blog", "nav.podcast", "nav.contact"))
    products = sep.join(f'<li><a href="/Products#{p["key"]}">{p["name"]}</a></li>' for p in PRODUCTS)
    sites = sep.join(f'<li><a href="{u}" target="_blank" rel="noopener">{domain(u)}</a></li>' for u in SITES.values())
    return f"""<footer class="footer">
    <div class="wrap">
      <div class="footer__grid">
        <div class="footer__brand">
          <img src="/assets/img/brand/logo-white-480.png" alt="Pro Algorithm" width="160" height="20" loading="lazy" style="height:20px;width:auto">
          <p data-i18n="foot.about">חברת AI ישראלית שמפתחת ומטמיעה בינה מלאכותית, סוכני AI ומוצרים לעולמות התכנון, הבנייה והארגונים.</p>
          <div class="footer__social">{social}</div>
        </div>
        <div>
          <h2 class="footer__h" data-i18n="foot.company">החברה</h2>
          <ul>
            {company}
          </ul>
        </div>
        <div>
          <h2 class="footer__h" data-i18n="foot.products">מוצרים</h2>
          <ul>
            {products}
          </ul>
        </div>
        <div>
          <h2 class="footer__h" data-i18n="foot.contact">יצירת קשר</h2>
          <ul>
            <li><a class="ltr" href="mailto:{ORG['email']}">{ORG['email']}</a></li>
            <li><a class="ltr" href="tel:{ORG['phone_intl']}">{ORG['phone']}</a></li>
            <li><a href="{ORG['whatsapp']}" target="_blank" rel="noopener" data-i18n="contact.wa">שיחה בוואטסאפ</a></li>
          </ul>
          <h2 class="footer__h footer__h--gap" data-i18n="foot.sites">האתרים שלנו</h2>
          <ul>
            {sites}
          </ul>
        </div>
      </div>
      <div class="footer__quick">
        <h2 class="footer__h" data-i18n="foot.quick">קישורים מהירים</h2>
        <ul>{''.join(ql)}</ul>
      </div>
      <div class="footer__bottom">
        <span{en(f"© {date.today().year} Pro Algorithm. All rights reserved.")}>© {date.today().year} Pro Algorithm. כל הזכויות שמורות.</span>
        <a href="/AccessibilityStatement" data-i18n="foot.a11y">הצהרת נגישות</a>
      </div>
    </div>
  </footer>"""


def floating():
    return f"""<a class="fab fab--wa" href="{ORG['whatsapp']}" target="_blank" rel="noopener" aria-label="וואטסאפ" data-i18n-attr="aria-label:fab.wa" data-track="whatsapp"><i class="ph ph-whatsapp-logo" aria-hidden="true"></i></a>
  <button class="fab fab--a11y" type="button" data-a11y-toggle aria-expanded="false" aria-controls="a11y" aria-label="תפריט נגישות" data-i18n-attr="aria-label:a11y.title"><i class="ph ph-person-arms-spread" aria-hidden="true"></i></button>
  <div class="a11y" id="a11y" role="dialog" aria-label="תפריט נגישות" data-i18n-attr="aria-label:a11y.title" hidden>
    <div class="a11y__head"><strong data-i18n="a11y.title">תפריט נגישות</strong><button type="button" class="a11y__close" data-a11y-close aria-label="סגירה" data-i18n-attr="aria-label:a11y.close"><i class="ph ph-x" aria-hidden="true"></i></button></div>
    <div class="a11y__row"><span data-i18n="a11y.size">גודל טקסט</span><div class="a11y__steps"><button type="button" data-a11y="font-down" aria-label="הקטנת טקסט" data-i18n-attr="aria-label:a11y.smaller">A-</button><button type="button" data-a11y="font-up" aria-label="הגדלת טקסט" data-i18n-attr="aria-label:a11y.larger">A+</button></div></div>
    <button type="button" class="a11y__opt" data-a11y="contrast" aria-pressed="false" data-i18n="a11y.contrast">ניגודיות גבוהה</button>
    <button type="button" class="a11y__opt" data-a11y="links" aria-pressed="false" data-i18n="a11y.links">הדגשת קישורים</button>
    <button type="button" class="a11y__opt" data-a11y="readable" aria-pressed="false" data-i18n="a11y.font">גופן קריא</button>
    <button type="button" class="a11y__opt" data-a11y="motion" aria-pressed="false" data-i18n="a11y.motion">עצירת אנימציות</button>
    <button type="button" class="a11y__reset" data-a11y="reset" data-i18n="a11y.reset">איפוס הגדרות</button>
    <a class="a11y__link" href="/AccessibilityStatement" data-i18n="foot.a11y">הצהרת נגישות</a>
  </div>"""


def page(path, *, title, desc, body, title_en, desc_en="", nav=None, og_image=None, og_type="website",
         schemas=(), canonical=None, keywords=KEYWORDS, extra_head="", robots="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1"):
    canonical = canonical or (SITE + (path if path != "/" else ""))
    og_image = og_image or f"{SITE}/assets/img/brand/og.jpg"
    schema_tags = "\n  ".join(ld(s) for s in [org_schema(), *schemas])
    return f"""<!doctype html>
<html lang="he" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>{esc(title)}</title>
  <meta name="description" content="{esc(desc)}">
  <meta name="keywords" content="{esc(keywords)}">
  <meta name="robots" content="{robots}">
  <meta name="title-en" content="{esc(title_en)}">
  {f'<link rel="canonical" href="{esc(canonical)}">' if path != "/404" else ""}
  <meta name="theme-color" content="#0a0c0f">
  <meta name="geo.region" content="IL">
  <meta name="geo.placename" content="Israel">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black">
  <meta name="apple-mobile-web-app-title" content="Pro Algorithm">
  <meta property="og:type" content="{og_type}">
  <meta property="og:site_name" content="Pro Algorithm - חברת בינה מלאכותית">
  <meta property="og:title" content="{esc(title)}">
  <meta property="og:description" content="{esc(desc)}">
  <meta property="og:url" content="{esc(canonical)}">
  <meta property="og:image" content="{esc(og_image)}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:locale" content="he_IL">
  <meta property="og:locale:alternate" content="en_US">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:site" content="@proalgorithm">
  <meta name="twitter:creator" content="@proalgorithm">
  <meta name="twitter:title" content="{esc(title)}">
  <meta name="twitter:description" content="{esc(desc)}">
  <meta name="twitter:image" content="{esc(og_image)}">
  <meta name="twitter:url" content="{esc(canonical)}">
  <link rel="icon" type="image/png" sizes="32x32" href="/assets/img/brand/icon-32.png">
  <link rel="apple-touch-icon" href="/assets/img/brand/icon-180.png">
  <link rel="manifest" href="/manifest.json">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400&amp;family=IBM+Plex+Sans+Hebrew:wght@300;400;500;600&amp;family=IBM+Plex+Sans:wght@300;400;500;600&amp;display=swap" rel="stylesheet">
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@phosphor-icons/web@2.1.1/src/regular/style.css">
  <link rel="stylesheet" href="/assets/css/style.css">
  {extra_head}
  {schema_tags}
  {tracking_head()}
</head>
<body>
  {tracking_body()}
  <a class="skip" href="#main" data-i18n="skip">דלגו לתוכן</a>

  {header(nav)}

  <main id="main">
{body}
  </main>

  {footer()}

  {floating()}

  <script src="/assets/js/i18n.js" defer></script>
  <script src="/assets/js/main.js" defer></script>
</body>
</html>
"""


# ---------------------------------------------------------------- shared blocks

def contact_form(source):
    # posted as JSON to the contact API the previous buildalgo site used; it accepts exactly name, phone and email
    return f"""<form class="form reveal" data-form data-endpoint="{ORG['form_api']}" novalidate>
          <input type="hidden" name="source" value="{source}">
          <p class="hp" aria-hidden="true"><label>Leave empty <input name="bot-field" tabindex="-1" autocomplete="off"></label></p>
          <div class="field">
            <label for="f-name-{source}" data-i18n="form.name">שם מלא</label>
            <input id="f-name-{source}" name="name" autocomplete="name" required>
            <span class="err" data-err="name"></span>
          </div>
          <div class="field">
            <label for="f-phone-{source}" data-i18n="form.phone">טלפון</label>
            <input id="f-phone-{source}" name="phone" type="tel" autocomplete="tel" required dir="ltr">
            <span class="err" data-err="phone"></span>
          </div>
          <div class="field field--full">
            <label for="f-email-{source}" data-i18n="form.email">אימייל</label>
            <input id="f-email-{source}" name="email" type="email" autocomplete="email" required dir="ltr">
            <span class="err" data-err="email"></span>
          </div>
          <div class="form__foot">
            <button class="btn btn--primary" type="submit"><span data-i18n="form.send">שליחת פנייה</span><i class="ph ph-arrow-left" aria-hidden="true"></i></button>
            <span class="form__status" data-status role="status" aria-live="polite"></span>
            <span class="form__note" data-i18n="form.note">נחזור אליכם תוך יום עסקים אחד.</span>
          </div>
        </form>"""


def contact_info():
    return f"""<div class="contact__info">
            <a href="mailto:{ORG['email']}" data-track="email"><i class="ph ph-envelope-simple" aria-hidden="true"></i><span class="ltr">{ORG['email']}</span></a>
            <a href="tel:{ORG['phone_intl']}" data-track="phone"><i class="ph ph-phone" aria-hidden="true"></i><span class="ltr">{ORG['phone']}</span></a>
            <a href="{ORG['whatsapp']}" target="_blank" rel="noopener" data-track="whatsapp"><i class="ph ph-whatsapp-logo" aria-hidden="true"></i><span data-i18n="contact.wa">שיחה בוואטסאפ</span></a>
          </div>"""


def stats_cells():
    return "\n          ".join(
        f'<div class="stat"><div class="stat__n">{s["n"]}<sup>+</sup></div><div class="stat__l" data-i18n="{s["i18n"]}">{s["he"]}</div></div>'
        for s in S["stats"])


PRODUCT_ICONS = {"agent": "robot", "superposition": "stack-simple", "cursor": "cursor-click",
                 "sign": "signature", "time": "clock-countdown"}


def product_cubes():
    groups = S["product_groups"]
    return "\n          ".join(
        f'<li><a class="pcube" href="/Products#{p["key"]}">'
        f'<span class="pcube__top"><i class="ph ph-{PRODUCT_ICONS.get(p["key"], "cube")}" aria-hidden="true"></i><span class="pcube__group" data-i18n="{p["group"]}">{groups[p["group"]]}</span></span>'
        f'<span class="pcube__name">{p["name"]}</span>'
        f'<span class="pcube__desc" data-i18n="{p["i18n"]}">{p["tagline"]}</span>'
        f'<span class="pcube__foot"><span class="pcube__domain">{domain(p["url"]) if "url" in p else ""}</span><i class="ph ph-arrow-left pcube__arrow" aria-hidden="true"></i></span>'
        f'</a></li>'
        for p in PRODUCTS)


def client_wall(clients, heading=True):
    logos = [c for c in clients if c.get("image")]
    li = lambda c, hidden="": f'<li{hidden}><img src="{img(c["image"])}" alt="{"" if hidden else esc(c["name_he"])}"{"" if hidden else en_attr("alt", c.get("name_en"))} loading="lazy" decoding="async" width="180" height="80"></li>'
    # two rows; each repeats its logos (aria-hidden) so the mobile marquee loops seamlessly
    half = (len(logos) + 1) // 2
    items = "".join(
        f'<ul class="logo-row{" logo-row--rev" if i else ""}">{"".join(map(li, row))}{"".join(li(c, " aria-hidden=\"true\"") for c in row)}</ul>'
        for i, row in enumerate((logos[:half], logos[half:])) if row)
    head = '<h2 class="clients__label" data-i18n="clients.title">ארגונים שבוחרים לעבוד איתנו</h2>' if heading else ""
    return f"""<section class="clients" aria-label="לקוחות" data-i18n-attr="aria-label:clients.label">
      <div class="wrap">
        {head}
        <div class="logo-wall">{items}</div>
      </div>
    </section>"""


def press_feature(p):
    """The article written about us, set apart above the industry coverage."""
    return f"""
        <a class="press-feature reveal" href="{esc(p['url'])}" target="_blank" rel="noopener">
          <span class="press-feature__mark" aria-hidden="true">”</span>
          <span class="press-feature__meta"><span class="press-feature__badge" data-i18n="press.about">כתבה עלינו</span><span class="ltr">{esc(p['outlet'])}</span><time datetime="{p['date']}"{en(fmt_date(p['date'], 'en'))}>{fmt_date(p['date'])}</time></span>
          <span class="press-feature__title"{en(p.get('title_en'))}>{esc(p['title'])}</span>
          <span class="press-feature__body"{en(p.get('body_en'))}>{esc(p['body'])}</span>
          <span class="press-card__more"><span data-i18n="press.read">לכתבה המלאה</span><i class="ph ph-arrow-up-left" aria-hidden="true"></i></span>
        </a>"""


def press_block(press):
    feature = "".join(press_feature(p) for p in press if p.get("featured"))
    press = [p for p in press if not p.get("featured")]
    cards = "".join(f"""
          <li><a class="press-card" href="{esc(p['url'])}" target="_blank" rel="noopener">
            <span class="press-card__logo"><img src="{img(p['logo'])}" alt="{esc(p['outlet'])}" loading="lazy" width="120" height="40"></span>
            <span class="press-card__title"{en(p.get('title_en'))}>{esc(p['title'])}</span>
            <span class="press-card__body"{en(p.get('body_en'))}>{esc(p['body'])}</span>
            <span class="press-card__more"><span data-i18n="press.read">לכתבה המלאה</span><i class="ph ph-arrow-up-left" aria-hidden="true"></i></span>
          </a></li>""" for p in press)
    return f"""<section class="section section--tight" id="press">
      <div class="wrap">
        <div class="section__head reveal">
          <h2 class="h2" data-i18n="press.title">AI בעולם האדריכלות, <span class="thin">בכלי התקשורת המובילים.</span></h2>
          <p{en(f"A feature about us in Bizportal, plus {len(press)} articles in Globes, Calcalist, ynet, mako, Walla and Nadlan Center about the technology we build and the future of real estate.")}>כתבה עלינו בביזפורטל, ועוד {len(press)} כתבות בגלובס, כלכליסט, ynet, mako, וואלה ומרכז הנדל"ן על הטכנולוגיה שאנחנו מפתחים ועל עתיד הנדל"ן.</p>
        </div>{feature}
        <ul class="press-grid reveal">{cards}
        </ul>
      </div>
    </section>"""


def episode_card(p, big=False):
    t_en = p.get("title_en") or ""
    d_en = p.get("desc_en") or ""
    meta, meta_en = (" · ".join(x for x in [fmt_date(p.get("date"), lang), p.get("duration") or ""] if x) for lang in ("he", "en"))
    kind = "short" if p.get("short") else "full"
    return f"""<article class="ep{' ep--big' if big else ''}" data-track-cat="{p['track']}">
            <button class="ep__media" type="button" data-yt="{p['id']}" data-short="{str(p.get('short')).lower()}" aria-label="ניגון: {esc(p['title_he'])}"{en_attr("label", t_en and "Play: " + t_en)}>
              <img src="{img(p.get('thumb'))}" alt="" loading="lazy" decoding="async" width="640" height="360">
              <span class="ep__play"><i class="ph ph-play" aria-hidden="true"></i></span>
              <span class="ep__kind" data-i18n="pod.{kind}">{'קצר' if kind == 'short' else 'פרק מלא'}</span>
            </button>
            <div class="ep__body">
              <h3{en(t_en)}>{esc(p['title_he'])}</h3>
              <p{en(d_en)}>{esc(p.get('desc_he'))}</p>
              <div class="ep__meta"{en(meta_en)}>{esc(meta)}</div>
            </div>
          </article>"""


def podcast_teaser(pods):
    full = [p for p in pods if not p.get("short")][:1]
    rest = [p for p in pods if p not in full][:3]
    return f"""<section class="section section--tight" id="podcast">
      <div class="wrap">
        <div class="section__head reveal">
          <h2 class="h2" data-i18n="pod.title">מדברים אלגוריתמים, <span class="thin">בטון ועסקים.</span></h2>
          <p data-i18n="pod.lead">שיחות עומק עם מנהלי הנדסה, אדריכלים, יועצים ומפתחי AI, על המקום שבו הטכנולוגיה פוגשת את העולם האמיתי.</p>
        </div>
        <div class="pod-feature reveal">
          {''.join(episode_card(p, big=True) for p in full)}
          <div class="pod-list">{''.join(episode_card(p) for p in rest)}</div>
        </div>
        <div class="section__more reveal"><a class="btn btn--ghost" href="/Podcast"><span data-i18n="pod.all">לכל הפרקים</span><i class="ph ph-arrow-left" aria-hidden="true"></i></a></div>
      </div>
    </section>"""


def post_card(p):
    cat_he, cat_en = CATS.get(p["category"], CATS["technology"])
    return f"""<article class="post-card" data-cat="{p['category']}">
            <a href="{post_url(p)}" class="post-card__link">
              <span class="post-card__img"><img src="{img(p.get('image'))}" alt="{esc(p.get('image_alt_he') or p['title_he'])}"{en_attr("alt", p.get('image_alt_en') or p['title_en'])} loading="lazy" decoding="async" width="1200" height="675"></span>
              <span class="post-card__meta"><span{en(cat_en)}>{esc(cat_he)}</span><time datetime="{(p['created'] or '')[:10]}"{en(fmt_date(p['created'], 'en'))}>{fmt_date(p['created'])}</time></span>
              <span class="post-card__title"{en(p['title_en'])}>{esc(p['title_he'])}</span>
              <span class="post-card__excerpt"{en(p['excerpt_en'])}>{esc(p['excerpt_he'])}</span>
            </a>
          </article>"""


def demo_card(x):
    thumb = f"/catalog/{x['slug']}/thumb.svg"
    has_thumb = os.path.exists(os.path.join(ROOT, "catalog", x["slug"], "thumb.svg"))
    return f"""<article class="post-card demo-card" data-cat="{esc(x['discipline'])}">
            <a href="/catalog/{x['slug']}/" class="post-card__link">
              <span class="post-card__img">{f'<img src="{thumb}" alt="" loading="lazy" decoding="async" width="1200" height="675">' if has_thumb else ''}<span class="demo-card__play"><i class="ph ph-hand-pointing" aria-hidden="true"></i><span data-i18n="demos.try">נסו בעצמכם</span></span></span>
              <span class="post-card__meta"><span{en(x.get('discipline_en'))}>{esc(x['discipline'])}</span><span class="ltr">{esc(x['tool'])}</span></span>
              <span class="post-card__title"{en(x.get('title_en'))}>{esc(x['title'])}</span>
              <span class="post-card__excerpt"{en(x.get('tagline_en'))}>{esc(x['tagline'])}</span>
            </a>
          </article>"""


def demos_teaser():
    demos = live_demos()
    return f"""<section class="section section--tight demos" id="demos">
      <div class="wrap">
        <div class="section__head reveal">
          <div>
            <p class="live-badge"><span class="live-badge__dot" aria-hidden="true"></span><span{en(f"{len(demos)} examples from our projects")}>{len(demos)} דוגמאות מפרויקטים</span></p>
            <h2 class="h2" data-i18n="demos.title">מה אפשר לבנות? <span class="thin">תרגישו את זה בידיים.</span></h2>
          </div>
          <p data-i18n="demos.lead">כל דוגמה מבוססת על מערכת שפיתחנו לחברה בענף הבנייה ועובדת על שרטוט אמיתי. פתחו אחת ועבדו איתה כאן בדפדפן.</p>
        </div>
        <div class="post-grid reveal">{''.join(demo_card(x) for x in demos[:6])}</div>
        <div class="section__more reveal"><a class="btn btn--primary" href="/catalog/"><span data-i18n="demos.all">לכל הדוגמאות</span><i class="ph ph-arrow-left" aria-hidden="true"></i></a></div>
      </div>
    </section>"""


def load_conferences():
    """data/conferences.json, each with is_past set against today's date, upcoming first."""
    confs = sorted(load("conferences"), key=lambda c: c["date"])
    for c in confs:
        c["is_past"] = c["date"] < TODAY
    return [c for c in confs if not c["is_past"]] + [c for c in reversed(confs) if c["is_past"]]


def conf_date(c):
    d = datetime.fromisoformat(c["date"])
    return f"""<span class="conf__date"><time datetime="{c['date']}T{c['time']}"><span class="conf__day">{d.day}</span><span class="conf__month"{en(EN_MONTHS[d.month - 1] + " " + str(d.year))}>{HE_MONTHS[d.month - 1]} {d.year}</span></time><span class="conf__time ltr">{c['time']}</span></span>"""


def conf_status(c):
    return ('<span class="conf__status conf__status--past" data-i18n="conf.past">התקיים</span>' if c["is_past"]
            else '<span class="conf__status" data-i18n="conf.open">ההרשמה פתוחה</span>')


def conf_slide(c):
    return f"""<li class="conf-slide">
            <a class="conf{' conf--past' if c['is_past'] else ''}" href="/Conferences#{c['key']}">
              <span class="conf__head">{conf_date(c)}<i class="ph ph-{c['icon']} conf__icon" aria-hidden="true"></i></span>
              {conf_status(c)}
              <span class="conf__audience"{en(c['audience_en'])}>{esc(c['audience'])}</span>
              <span class="conf__title"{en(c['title_en'])}>{esc(c['title'])}</span>
              <span class="conf__more"><span data-i18n="{'conf.recap' if c['is_past'] else 'conf.save'}">{'מה היה בכנס' if c['is_past'] else 'שריינו מקום'}</span><i class="ph ph-arrow-left" aria-hidden="true"></i></span>
            </a>
          </li>"""


def conferences_teaser():
    confs = load_conferences()
    return f"""<section class="section section--tight" id="conferences">
      <div class="wrap">
        <div class="section__head reveal">
          <h2 class="h2" data-i18n="conf.title">כנסים וימי עיון: <span class="thin">AI לכל עולם בבנייה.</span></h2>
          <p data-i18n="conf.lead">מפגשי בוקר לקבוצות קטנות, כל פעם לתחום אחר בענף. מציגים עבודות מפרויקטים ועונים על שאלות.</p>
        </div>
        <div class="carousel reveal" data-carousel>
          <ul class="carousel__track" data-carousel-track>
          {''.join(conf_slide(c) for c in confs)}
          </ul>
          <div class="carousel__nav">
            <button type="button" class="carousel__btn" data-carousel-prev aria-label="הקודם" data-i18n-attr="aria-label:carousel.prev"><i class="ph ph-arrow-right" aria-hidden="true"></i></button>
            <button type="button" class="carousel__btn" data-carousel-next aria-label="הבא" data-i18n-attr="aria-label:carousel.next"><i class="ph ph-arrow-left" aria-hidden="true"></i></button>
            <a class="btn btn--ghost" href="/Conferences"><span data-i18n="conf.all">לכל הכנסים</span><i class="ph ph-arrow-left" aria-hidden="true"></i></a>
          </div>
        </div>
      </div>
    </section>"""





UNITS = [
    ("cpu", "unit.ai", "AI ומדעי הנתונים", "AI & Data Science",
     "חוקרים ומפתחים בתחומי רשתות נוירונים, GNN, NLP ולמידת מכונה, מהמחקר ועד מודל בייצור.",
     "Researchers and engineers in neural networks, GNN, NLP and machine learning, from research to production.",
     ["GNN", "NLP", "ML", "אוטומציה"]),
    ("code", "unit.rnd", "מחקר ופיתוח", "Research & Development",
     "צוותי Full-Stack ו-Backend שבונים את התשתית שעליה רצים פתרונות ה-AI: מערכות ענן, SaaS ואפליקציות Web בסטנדרט ארגוני.",
     "Full-stack and backend teams building the foundation AI solutions run on: cloud, SaaS and web systems to enterprise standards.",
     ["React", "Node.js", "ענן", "DevOps"]),
    ("buildings", "unit.bim", "BIM וטכנולוגיה לבנייה", "BIM & Construction Tech",
     "מומחי Revit, AutoCAD, Dynamo ו-Grasshopper שמפתחים תוספים, אוטומציות ומוצרים לענף התכנון.",
     "Revit, AutoCAD, Dynamo and Grasshopper specialists building add-ins, automation and products for planning.",
     ["Revit", "AutoCAD", "Dynamo", "IFC"]),
    ("handshake", "unit.cs", "הצלחת לקוחות", "Customer Success",
     "ניהול קשרי לקוחות אסטרטגיים וליווי צמוד לאורך כל חיי הפרויקט, מהאפיון ועד התפעול השוטף.",
     "Strategic account management and close support across the project lifecycle, from specification to operations.",
     ["ניהול לקוחות", "מסירה"]),
    ("chart-line-up", "unit.sales", "מכירות ופיתוח עסקי", "Sales & Business Development",
     "בניית שותפויות עם ארגונים, רשויות וחברות בנייה, והתאמת הפתרון הנכון לכל לקוח.",
     "Building partnerships with enterprises, public bodies and construction firms, and matching the right solution to each.",
     ["ארגונים", "מגזר ציבורי"]),
    ("gear-six", "unit.ops", "תפעול וכספים", "Operations & Finance",
     "תיאום מערכי עבודה, תהליכי תפעול וניהול כספי מקצה לקצה, שמאפשרים לקבוצה לגדול בביטחון.",
     "Workflow coordination, operations and end-to-end financial management that let the group scale with confidence.",
     ["תפעול", "כספים"]),
]

LEADERS = ("noad", "tzach")


def leader_line(t, big=False):
    bio = f'<p{en(t["bio_en"])}>{esc(t["bio_he"])}</p>' if big else ""
    return f"""<article class="leader-t{' leader-t--big' if big else ''} reveal">
            <img class="leader-t__img" src="{img(t['image'])}" alt="{esc(t['name_he'])}, {esc(t['role'])}"{en_attr("alt", f"{t['name_en']}, {t['role']}")} width="720" height="720" loading="lazy" decoding="async">
            <div class="leader-t__body">
              <div class="leader-t__role">{esc(t['role'])}</div>
              <h3{en(t['name_en'])}>{esc(t['name_he'])}</h3>
              {bio}
            </div>
          </article>"""


def units_grid():
    cells = []
    for icon, key, he, en_, p_he, p_en, tags in UNITS:
        tg = "".join(f"<li{en(TAGS_EN.get(x))}>{esc(x)}</li>" for x in tags)
        cells.append(f"""<article class="unit reveal">
            <i class="ph ph-{icon}" aria-hidden="true"></i>
            <h3{en(en_)}>{esc(he)}</h3>
            <p{en(p_en)}>{esc(p_he)}</p>
            <ul class="unit__tags">{tg}</ul>
          </article>""")
    return f'<div class="units">{"".join(cells)}</div>'


def org_block(team):
    lead = [t for t in team if t["key"] in LEADERS]
    return f"""<section class="section" id="leadership">
      <div class="wrap">
        <div class="section__head reveal">
          <h2 class="h2" data-i18n="org.title">ארגון אחד. <span class="thin">שש דיסציפלינות.</span></h2>
          <p data-i18n="org.lead">מהנדסים, חוקרי AI, מומחי BIM ואנשי תפעול, שמנוהלים כמו ארגון ופועלים במהירות של צוות מיוחד.</p>
        </div>
        <div class="leaders-t">{''.join(leader_line(t) for t in lead)}</div>
        {units_grid()}
        <div class="section__more reveal"><a class="btn btn--ghost" href="/About"><span data-i18n="org.more">על החברה</span><i class="ph ph-arrow-left" aria-hidden="true"></i></a></div>
      </div>
    </section>"""


def faq_block():
    items = "".join(f"""
          <details class="faq__item">
            <summary><span{en(q_en)}>{esc(q)}</span><i class="ph ph-plus" aria-hidden="true"></i></summary>
            <p{en(a_en)}>{esc(a)}</p>
          </details>""" for q, a, q_en, a_en in FAQ)
    return f"""<section class="section section--tight" id="faq">
      <div class="wrap faq">
        <h2 class="h2 reveal" data-i18n="faq.title">שאלות <span class="thin">נפוצות.</span></h2>
        <div class="faq__list reveal">{items}
        </div>
      </div>
    </section>"""


def faq_schema():
    return {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        "mainEntity": [{"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a, *_ in FAQ],
    }


def video_schema(p):
    o = {
        "@context": "https://schema.org",
        "@type": "VideoObject",
        "name": p["title_he"],
        "description": p.get("desc_he") or p["title_he"],
        "thumbnailUrl": f"https://i.ytimg.com/vi/{p['id']}/hqdefault.jpg",
        "embedUrl": f"https://www.youtube.com/embed/{p['id']}",
        "contentUrl": f"https://www.youtube.com/watch?v={p['id']}",
        "publisher": {"@id": f"{SITE}/#organization"},
    }
    if p.get("date"):
        o["uploadDate"] = p["date"]
    return o


def page_hero(title_html, lead, i18n_title, i18n_lead, crumbs=None):
    bc = ""
    if crumbs:
        parts = []
        for i, (label, href, key) in enumerate(crumbs):
            k = f' data-i18n="{key}"' if key else ""
            parts.append(f'<a href="{href}"{k}>{esc(label)}</a>' if href else f'<span aria-current="page"{k}>{esc(label)}</span>')
        sep = '<i class="ph ph-caret-left" aria-hidden="true"></i>'
        bc = f'<nav class="crumbs" aria-label="פירורי לחם" data-i18n-attr="aria-label:crumb.label">{sep.join(parts)}</nav>'
    return f"""<section class="phero">
      <div class="wrap">
        {bc}
        <h1 class="reveal" data-i18n="{i18n_title}">{title_html}</h1>
        <p class="reveal" data-i18n="{i18n_lead}">{lead}</p>
      </div>
    </section>"""


# ---------------------------------------------------------------- pages

def build_home(d):
    body = read_src("home.html")
    body = (body.replace("{{CLIENTS}}", client_wall(d["clients"]))
                .replace("{{PRESS}}", press_block(d["press"]))
                .replace("{{PODCASTS}}", podcast_teaser(d["podcasts"]))
                .replace("{{DEMOS}}", demos_teaser())
                .replace("{{CONFERENCES}}", conferences_teaser())
                .replace("{{ORG}}", org_block(d["team"]))
                .replace("{{FAQ}}", faq_block())
                .replace("{{CONTACT_FORM}}", contact_form("home"))
                .replace("{{CONTACT_INFO}}", contact_info())
                .replace("{{STATS}}", stats_cells())
                .replace("{{PRODUCT_CUBES}}", product_cubes()))
    services = {
        "@context": "https://schema.org", "@type": "ItemList", "name": "שירותי Pro Algorithm",
        "itemListElement": [
            {"@type": "Service", "position": i + 1, "name": n, "provider": {"@id": f"{SITE}/#organization"}}
            for i, n in enumerate(["פתרונות AI ומערכות חכמות בהתאמה אישית", "סוכני AI ואוטומציה חכמה של תהליכים",
                                   "בינה מלאכותית לבנייה ואדריכלות (GNN, ML, BIM)", "הטמעת AI בארגונים",
                                   "ספרינט אבחון AI", "צוותי פיתוח מנוהלים והשמת מתכנתים"])
        ],
    }
    write("index.html", page(
        "/", nav=None,
        title="חברת AI לארגונים | סוכני AI, אוטומציה חכמה ובינה מלאכותית לבנייה - Pro Algorithm",
        title_en="Pro Algorithm | Enterprise AI company: AI agents, intelligent automation and AI for construction",
        desc="Pro Algorithm היא חברת AI ישראלית שמפתחת ומטמיעה בינה מלאכותית בארגונים: סוכני AI, אוטומציה חכמה של תהליכים ומערכות מבוססות AI, עם מומחיות עומק בבנייה ואדריכלות.",
        body=body, schemas=[faq_schema(), services],
        extra_head='<link rel="preload" as="image" href="/assets/img/brand/logo-white-480.png">',
    ))


def fill_products(body):
    """{{key.field}} for every product field in site.json, plus {{key.domain}} and {{prod.gN}}."""
    for p in PRODUCTS:
        for field, val in ({**p, "domain": p["url"].split("://")[1].rstrip("/")} if "url" in p else p).items():
            if isinstance(val, str):
                body = body.replace("{{%s.%s}}" % (p["key"], field), val)
    for g, he in S["product_groups"].items():
        body = body.replace("{{%s}}" % g, he)
    return body


def build_products(d):
    body = fill_products(read_src("products.html"))
    items = [(p["name"], p["key"]) for p in PRODUCTS]
    schema = {
        "@context": "https://schema.org", "@type": "ItemList", "name": "מוצרי Pro Algorithm",
        "itemListElement": [
            {"@type": "SoftwareApplication", "position": i + 1, "name": n, "applicationCategory": "BusinessApplication",
             "operatingSystem": "Web, Windows", "url": f"{SITE}/Products#{k}", "publisher": {"@id": f"{SITE}/#organization"}}
            for i, (n, k) in enumerate(items)
        ],
    }
    write("Products.html", page(
        "/Products", nav="/Products",
        title="מוצרים | Pro Algorithm - סוכן AI ל-AutoCAD והשוואת שרטוטים",
        title_en="Products | Pro Algorithm",
        desc="חמשת המוצרים של Pro Algorithm: Pro Agent, סוכן AI בתוך AutoCAD שעובד גם מתוך Claude, השוואת שרטוטים וסופרפוזיציה, סימון חדרים ב-AutoCAD ו-Revit, החתמה דיגיטלית וניהול שעות.",
        body=body, schemas=[schema, breadcrumb([("בית", "/"), ("מוצרים", "/Products")])],
    ))


def build_mcp(d):
    """/AutoCADMCP: guide for connecting Pro Agent to Claude (the connector is a way to use Pro Agent, not a product)."""
    agent = next(p for p in PRODUCTS if p["key"] == "agent")
    body = fill_products(read_src("mcp.html"))
    howto = {
        "@context": "https://schema.org", "@type": "HowTo", "name": f"חיבור {agent['name']} ל-Claude",
        "step": [{"@type": "HowToStep", "position": i + 1, "name": n} for i, n in enumerate([
            "מתקינים את Pro Agent, מריצים PROALGO ב-AutoCAD ונכנסים עם חשבון החברה",
            "פותחים Settings ואז Connectors ב-Claude", "לוחצים Add custom connector",
            f"מדביקים את כתובת השרת {agent['mcp_server']}", "לוחצים Connect ונכנסים עם אותו חשבון חברה",
            "מפעילים את המחבר בשיחה חדשה"])],
    }
    write("AutoCADMCP.html", page(
        "/AutoCADMCP", nav="/Products",
        title=f"חיבור {agent['name']} ל-Claude | מדריך התקנה | Pro Algorithm",
        title_en=f"Connect {agent['name']} to Claude | Setup guide | Pro Algorithm",
        desc="מדריך צעד אחר צעד לחיבור Pro Agent ל-Claude ול-Claude Code: התקנת התוסף ב-AutoCAD, הוספת מחבר מותאם, אישור הגישה, הפעלה בשיחה ופתרון בעיות.",
        body=body, schemas=[howto, breadcrumb([("בית", "/"), ("מוצרים", "/Products"), (agent["name"], "/Products#agent"), ("חיבור ל-Claude", "/AutoCADMCP")])],
    ))


def build_about(d):
    team = d["team"]
    lead = [t for t in team if t["key"] in LEADERS]
    leaders = "".join(leader_line(t, big=True) for t in lead)
    body = page_hero("חברת בינה מלאכותית <span class=\"thin\">עם עומק הנדסי.</span>",
                     "Pro Algorithm מפתחת ומטמיעה פתרונות AI לארגונים: סוכני AI, מודלים ייעודיים ואוטומציה חכמה, לצד המערכות והאפליקציות שמביאות אותם לעבודה היומיומית.",
                     "about.title", "about.lead", [("בית", "/", "crumb.home"), ("אודות", None, "nav.about")])
    body += f"""
    <section class="section section--tight">
      <div class="wrap split">
        <div class="reveal">
          <h2 class="h3" data-i18n="about.mission.t">המשימה שלנו</h2>
          <p class="big" data-i18n="about.mission.p">להפוך בינה מלאכותית ליתרון תפעולי מדיד: פחות עבודה ידנית, החלטות מהירות יותר ותהליכים שמשתפרים מתוך הנתונים של הארגון עצמו.</p>
        </div>
        <div class="reveal">
          <h2 class="h3" data-i18n="about.vision.t">החזון שלנו</h2>
          <p class="big" data-i18n="about.vision.p">להוביל ארגונים לעבודה מבוססת בינה מלאכותית, עם מערכות שמבינות את התחום לעומק, נמדדות בתוצאות עסקיות ורצות בייצור מדי יום.</p>
        </div>
      </div>
    </section>

    <section class="section section--tight">
      <div class="wrap">
        <div class="stats reveal">
          {stats_cells()}
          <div class="stat"><div class="stat__n">100%</div><div class="stat__l" data-i18n="about.uptime">זמינות למערכות בייצור</div></div>
        </div>
      </div>
    </section>

    <section class="section" id="leadership">
      <div class="wrap">
        <div class="section__head reveal">
          <h2 class="h2" data-i18n="about.lead.t">הנהלת <span class="thin">הקבוצה.</span></h2>
          <p data-i18n="about.lead.p">הנהלה שמחברת בין אסטרטגיה עסקית, עומק טכנולוגי ושירות ברמה של ארגון.</p>
        </div>
        <div class="leaders-t leaders-t--big">{leaders}</div>
      </div>
    </section>

    <section class="section section--tight" id="team">
      <div class="wrap">
        <div class="section__head reveal">
          <h2 class="h2" data-i18n="org.title">ארגון אחד. <span class="thin">שש דיסציפלינות.</span></h2>
          <p data-i18n="about.team.p">חוקרי AI, מהנדסים ומומחי תחום שעובדים כצוות אחד, מהמחקר ועד מערכת שרצה בייצור.</p>
        </div>
        {units_grid()}
      </div>
    </section>

    {client_wall(d['clients'])}

    <section class="section section--tight">
      <div class="wrap cta-band reveal">
        <h2 class="h2" data-i18n="cta.band.t">בואו נבנה את <span class="thin">יתרון ה-AI שלכם.</span></h2>
        <a class="btn btn--primary" href="/Contact"><span data-i18n="cta.meeting">קבעו פגישת אסטרטגיית AI</span><i class="ph ph-arrow-left" aria-hidden="true"></i></a>
      </div>
    </section>"""
    about_schema = {
        "@context": "https://schema.org", "@type": "AboutPage", "name": "אודות Pro Algorithm", "url": f"{SITE}/About",
        "mainEntity": {"@id": f"{SITE}/#organization"},
    }
    people_schema = {
        "@context": "https://schema.org", "@type": "ItemList", "name": "הנהלת Pro Algorithm",
        "itemListElement": [
            {"@type": "Person", "position": i + 1, "name": t["name_he"], "jobTitle": t["role"],
             "image": SITE + img(t["image"]), "worksFor": {"@id": f"{SITE}/#organization"}}
            for i, t in enumerate(lead)
        ],
    }
    write("About.html", page(
        "/About", nav="/About",
        title="אודות | Pro Algorithm - חברת בינה מלאכותית לארגונים",
        title_en="About | Pro Algorithm, an enterprise AI company",
        desc="הכירו את Pro Algorithm: חברת AI ישראלית שמפתחת ומטמיעה סוכני AI, מודלים ייעודיים ואוטומציה חכמה לארגונים, עם עומק הנדסי בתכנון, בנייה ואדריכלות. הכירו את ההנהלה והצוות.",
        body=body, schemas=[about_schema, people_schema, breadcrumb([("בית", "/"), ("אודות", "/About")])],
    ))


# AI services first; the keys (and #exp-N anchors) stay as they were
EXPERTISE = [
    ("code", "exp.1", "פתרונות AI ומערכות חכמות בהתאמה אישית",
     "מערכות מבוססות בינה מלאכותית, אוטומציה חכמה וסוכני AI, משולבים באפליקציות Web ו-SaaS מקצה לקצה, מאפיון ועד הטמעה בשטח.",
     ["אפליקציות Web ו-React מקצה לקצה עם AI מובנה", "מערכות SaaS מבוססות AI", "אוטומציה חכמה וסוכני AI מוטמעים"]),
    ("cpu", "exp.5", "הטמעת AI בארגונים",
     "תוכנית של הכשרה, מיפוי ואוטומציה בשטח למפעלים ולעיריות, עם מהנדס AI שמוצב אצל הלקוח ומוביל את ההטמעה עד לתוצאה מדידה.",
     ["הכשרה ומיפוי תהליכים", "אוטומציה בשטח למפעלים ועיריות", "מהנדס AI מוצב אצל הלקוח"]),
    ("compass-tool", "exp.6", "ספרינט אבחון AI",
     "תהליך ממוקד של ניתוח דרישות ומיפוי תהליכים, שמזהה היכן AI ואוטומציה ייצרו את הערך הגבוה ביותר ומסתיים במפת דרכים ברורה, במספר רמות היקף לפי גודל הפרויקט.",
     ["ניתוח דרישות ומיפוי תהליכים", "מפת דרכים ל-AI ואוטומציה", "רמות היקף מותאמות לגודל הפרויקט"]),
    ("buildings", "exp.4", "פתרונות BIM לבנייה ואדריכלות",
     "השמת מומחי Revit, AutoCAD, Dynamo ו-Grasshopper אצל הלקוח, כולל פיתוח תוספים ואוטומציות מותאמות לתהליכי העבודה.",
     ["מומחי Revit, AutoCAD, Dynamo ו-Grasshopper", "פיתוח תוספים מותאמים", "אוטומציות ייעודיות לתהליכים"]),
    ("users-three", "exp.2", "צוות פיתוח מנוהל",
     "שלושה מסלולים גמישים לפרויקטי AI ומערכות: מתכנת יחיד, מתכנת ועוד ראש צוות, או צוות פיתוח מלא שמנוהל מקצה לקצה כולל DevOps ואבטחת מידע.",
     ["מתכנת יחיד ועד צוות מלא", "ניהול מקצה לקצה", "כולל DevOps ואבטחת מידע"]),
    ("user-plus", "exp.3", "מתכנתים לפי דרישה",
     "השמת מפתחי Web, React, QA ו-DevOps אצלכם או מרחוק, לפי היקף ומסלול העסקה גמיש: שעתי, חלקי או מלא.",
     ["מפתחי Web, React, QA ו-DevOps", "אצלכם או מרחוק", "העסקה גמישה: שעתי, חלקי או מלא"]),
]


def build_expertise(d):
    rows = []
    for icon, key, t, p, bullets in EXPERTISE:
        lis = "".join(f'<li data-i18n="{key}.b{i + 1}">{esc(b)}</li>' for i, b in enumerate(bullets))
        rows.append(f"""
        <article class="svc reveal" id="{key.replace('.', '-')}">
          <i class="ph ph-{icon}" aria-hidden="true"></i>
          <div>
            <h2 data-i18n="{key}.t">{esc(t)}</h2>
            <p data-i18n="{key}.p">{esc(p)}</p>
          </div>
          <ul>{lis}</ul>
        </article>""")
    body = page_hero("בינה מלאכותית <span class=\"thin\">בקנה מידה של ארגון.</span>",
                     "פתרונות AI מותאמים, סוכנים חכמים, אוטומציה של תהליכים והטמעת AI בארגון, לצד צוותי הפיתוח ומומחי ה-BIM שהופכים אותם למערכות שעובדות בשטח.",
                     "exp.title", "exp.lead", [("בית", "/", "crumb.home"), ("מומחיות", None, "nav.expertise")])
    body += f"""
    <section class="section section--tight">
      <div class="wrap svcs">{''.join(rows)}
      </div>
    </section>

    <section class="section section--tight">
      <div class="wrap">
        <div class="section__head reveal">
          <h2 class="h2" data-i18n="exp.core.t">המומחיות <span class="thin">שלנו.</span></h2>
          <p data-i18n="exp.core.p">שלוש יכולות ליבה שעליהן נשען כל פרויקט: המודלים, האלגוריתמים והמערכות שמביאות אותם לייצור.</p>
        </div>
        <div class="trio reveal">
          <div><h3 data-i18n="exp.c2.t">בינה מלאכותית ולמידת מכונה</h3><p data-i18n="exp.c2.p">למידת מכונה, רשתות נוירונים, GNN, NLP ו-Generative AI מבוסס מודלי שפה, מהמחקר ועד מודל שרץ בייצור.</p></div>
          <div><h3 data-i18n="exp.c3.t">פיתוח אלגוריתמים</h3><p data-i18n="exp.c3.p">אלגוריתמים מתקדמים שמתוכננים ומותאמים על ידי צוות הפיתוח שלנו ליעילות מקסימלית.</p></div>
          <div><h3 data-i18n="exp.c1.t">מערכות ואפליקציות מבוססות AI</h3><p data-i18n="exp.c1.p">אפליקציות עסקיות שמביאות את המודלים לעבודה היומיומית, עם קוד איכותי ואספקה מהירה.</p></div>
        </div>
      </div>
    </section>

    <section class="section section--tight">
      <div class="wrap cta-band reveal">
        <h2 class="h2" data-i18n="exp.cta">רוצים לשמוע איך זה נראה <span class="thin">אצלכם?</span></h2>
        <a class="btn btn--primary" href="/Contact"><span data-i18n="cta.quote">קבלו הצעת מחיר</span><i class="ph ph-arrow-left" aria-hidden="true"></i></a>
      </div>
    </section>"""
    schema = {
        "@context": "https://schema.org", "@type": "ItemList", "name": "תחומי המומחיות של Pro Algorithm",
        "itemListElement": [
            {"@type": "Service", "position": i + 1, "name": t, "description": p, "provider": {"@id": f"{SITE}/#organization"}, "areaServed": "IL"}
            for i, (_, _, t, p, _) in enumerate(EXPERTISE)
        ],
    }
    write("Expertise.html", page(
        "/Expertise", nav="/Expertise",
        title="פתרונות AI לארגונים | סוכני AI, אוטומציה חכמה והטמעת AI - Pro Algorithm",
        title_en="AI Solutions | AI agents, intelligent automation and AI implementation | Pro Algorithm",
        desc="פתרונות AI מותאמים לעסקים, סוכנים חכמים ואוטומציה של תהליכים, הטמעת AI בארגונים עם מהנדס AI אצל הלקוח, ספרינט אבחון AI, פתרונות BIM וצוותי פיתוח מנוהלים.",
        body=body, schemas=[schema, breadcrumb([("בית", "/"), ("מומחיות", "/Expertise")])],
    ))


def build_blog(d):
    posts = d["posts"]
    filters = [("all", "הכל", "All")] + [(k, v[0], v[1]) for k, v in CATS.items()]
    btns = "".join(
        f'<button type="button" class="chip{" is-on" if k == "all" else ""}" data-filter="{k}" aria-pressed="{"true" if k == "all" else "false"}"{en(e)}>{esc(h)}</button>'
        for k, h, e in filters
    )
    body = page_hero("הבלוג של <span class=\"thin\">Pro Algorithm.</span>",
                     "תובנות, מדריכים ומחקר על בינה מלאכותית, אלגוריתמים, פיתוח מערכות וטכנולוגיה לענף הבנייה.",
                     "blog.h1", "blog.h1lead", [("בית", "/", "crumb.home"), ("בלוג", None, "nav.blog")])
    body += f"""
    <section class="section section--tight">
      <div class="wrap">
        <div class="chips" role="group" aria-label="סינון לפי קטגוריה" data-i18n-attr="aria-label:blog.filter">{btns}</div>
        <div class="post-grid post-grid--all" data-posts>{''.join(post_card(p) for p in posts)}</div>
      </div>
    </section>"""
    schema = {
        "@context": "https://schema.org", "@type": "Blog", "name": "הבלוג של Pro Algorithm", "url": f"{SITE}/Blog",
        "publisher": {"@id": f"{SITE}/#organization"}, "inLanguage": "he-IL",
        "blogPost": [{"@type": "BlogPosting", "headline": p["title_he"], "url": SITE + post_url(p),
                      "datePublished": p["created"], "image": SITE + img(p.get("image"))} for p in posts],
    }
    write("Blog.html", page(
        "/Blog", nav="/Blog",
        title="בלוג | מאמרים על בינה מלאכותית, אוטומציה ואלגוריתמים - Pro Algorithm",
        title_en="Blog | Pro Algorithm",
        desc="מאמרים ומדריכים מקצועיים על בינה מלאכותית ואוטומציה לעסקים, אלגוריתמים, פיתוח מערכות ו-SaaS, אבטחת מידע וטכנולוגיה לבנייה ואדריכלות.",
        body=body, schemas=[schema, breadcrumb([("בית", "/"), ("בלוג", "/Blog")])],
    ))


def build_posts(d):
    posts = d["posts"]
    for p in posts:
        cat_he, cat_en = CATS.get(p["category"], CATS["technology"])
        content_he = md(p["content_he"])
        content_en = md(p["content_en"]) if p.get("content_en") else ""
        related = [x for x in posts if x["category"] == p["category"] and x["id"] != p["id"]][:3]
        if len(related) < 3:
            related += [x for x in posts if x["id"] != p["id"] and x not in related][: 3 - len(related)]
        tags = "".join(f'<li{en(TAGS_EN.get(t))}>{esc(t)}</li>' for t in p.get("tags") or [])
        url = SITE + post_url(p)
        body = f"""
    <article class="article">
      <header class="article__head wrap">
        <nav class="crumbs" aria-label="פירורי לחם" data-i18n-attr="aria-label:crumb.label"><a href="/" data-i18n="crumb.home">בית</a><i class="ph ph-caret-left" aria-hidden="true"></i><a href="/Blog" data-i18n="nav.blog">בלוג</a><i class="ph ph-caret-left" aria-hidden="true"></i><span{en(cat_en)}>{esc(cat_he)}</span></nav>
        <h1{en(p['title_en'])}>{esc(p['title_he'])}</h1>
        <p class="article__lead"{en(p['excerpt_en'])}>{esc(p['excerpt_he'])}</p>
        <div class="article__meta"><span data-i18n="blog.by">צוות Pro Algorithm</span><time datetime="{(p['created'] or '')[:10]}"{en(fmt_date(p['created'], 'en'))}>{fmt_date(p['created'])}</time><span>{read_minutes(p['content_he'])} <span data-i18n="blog.min">דק׳ קריאה</span></span></div>
      </header>
      <figure class="article__img wrap"><img src="{img(p.get('image'))}" alt="{esc(p.get('image_alt_he') or p['title_he'])}"{en_attr("alt", p.get('image_alt_en') or p['title_en'])} width="1200" height="675" fetchpriority="high"></figure>
      <div class="wrap article__grid">
        <div class="prose" data-prose>{content_he}</div>
        <aside class="article__aside">
          <div class="aside-card">
            <h2 data-i18n="blog.cta.t">מתכננים פרויקט?</h2>
            <p data-i18n="blog.cta.p">נשמח לשמוע על האתגר שלכם ולהציע דרך לפתרון.</p>
            <a class="btn btn--primary btn--sm" href="/Contact"><span data-i18n="cta.talk">דברו איתנו</span><i class="ph ph-arrow-left" aria-hidden="true"></i></a>
          </div>
          {f'<ul class="tags">{tags}</ul>' if tags else ''}
        </aside>
      </div>
      {f'<template data-prose-en>{content_en}</template>' if content_en else ''}
    </article>

    <section class="section section--tight">
      <div class="wrap">
        <h2 class="h2 reveal" data-i18n="blog.related">מאמרים <span class="thin">נוספים.</span></h2>
        <div class="post-grid reveal" style="margin-top:48px">{''.join(post_card(x) for x in related)}</div>
      </div>
    </section>"""
        schema = {
            "@context": "https://schema.org", "@type": "BlogPosting",
            "headline": p["title_he"], "description": meta_desc(p), "image": SITE + img(p.get("image")),
            "datePublished": p["created"], "dateModified": p["updated"], "inLanguage": "he-IL",
            "author": {"@type": "Organization", "name": "Pro Algorithm", "url": SITE},
            "publisher": {"@id": f"{SITE}/#organization"},
            "mainEntityOfPage": {"@type": "WebPage", "@id": url},
            "keywords": ", ".join(p.get("tags") or []), "articleSection": cat_he,
        }
        html_doc = page(
            post_url(p), nav="/Blog", canonical=url, og_type="article",
            title=f"{p['title_he']} | בלוג Pro Algorithm", title_en=f"{p['title_en'] or p['title_he']} | Pro Algorithm Blog",
            desc=meta_desc(p), og_image=SITE + img(p.get("image")),
            keywords=", ".join(p.get("tags") or []) or KEYWORDS,
            body=body,
            schemas=[schema, breadcrumb([("בית", "/"), ("בלוג", "/Blog"), (p["title_he"], post_url(p))])],
            extra_head=f'<meta property="article:published_time" content="{p["created"]}">\n  <meta property="article:modified_time" content="{p["updated"]}">\n  <meta property="article:section" content="{esc(cat_he)}">',
        )
        write(post_file(p).lstrip("/") + ".html", html_doc)


def build_podcast(d):
    pods = d["podcasts"]
    feat = [p for p in pods if not p.get("short")]
    tracks = [("construction", "בנייה, אדריכלות ו-AI", "Construction, architecture and AI"),
              ("business", "טכנולוגיה, פיתוח ועסקים", "Technology, development and business")]
    sections = []
    for key, he, en_ in tracks:
        items = [p for p in pods if p["track"] == key]
        sections.append(f"""
    <section class="section section--tight">
      <div class="wrap">
        <h2 class="h2 reveal"{en(en_)}>{esc(he)}</h2>
        <div class="ep-grid reveal">{''.join(episode_card(p) for p in items)}</div>
      </div>
    </section>""")
    body = page_hero("פודקאסט <span class=\"thin\">Pro Algorithm.</span>",
                     "סרטונים, שיחות עומק וטיפים מעולם הטכנולוגיה, הפיתוח, ה-AI והנדל\"ן.",
                     "pod.h1", "pod.h1lead", [("בית", "/", "crumb.home"), ("פודקאסט", None, "nav.podcast")])
    body += f"""
    <section class="section section--tight">
      <div class="wrap">
        <div class="ep-grid ep-grid--feature reveal">{''.join(episode_card(p, big=True) for p in feat[:2])}</div>
      </div>
    </section>
    {''.join(sections)}
    <section class="section section--tight">
      <div class="wrap cta-band reveal">
        <h2 class="h2" data-i18n="pod.yt">כל הפרקים <span class="thin">בערוץ היוטיוב שלנו.</span></h2>
        <a class="btn btn--primary" href="{ORG['social']['youtube']}/videos" target="_blank" rel="noopener"><span data-i18n="pod.sub">לערוץ ביוטיוב</span><i class="ph ph-youtube-logo" aria-hidden="true"></i></a>
      </div>
    </section>"""
    write("Podcast.html", page(
        "/Podcast", nav="/Podcast",
        title="פודקאסט | שיחות על AI, טכנולוגיה ועסקים - Pro Algorithm",
        title_en="Podcast | Pro Algorithm",
        desc="הפודקאסט של Pro Algorithm: שיחות עומק, סרטונים וטיפים על בינה מלאכותית, טכנולוגיה ופיתוח, אדריכלות, נדל\"ן ועסקים.",
        body=body, schemas=[*(video_schema(p) for p in pods), breadcrumb([("בית", "/"), ("פודקאסט", "/Podcast")])],
    ))


def build_contact(d):
    body = page_hero("בואו נבנה את <span class=\"thin\">יתרון ה-AI שלכם.</span>",
                     "ספרו לנו על הארגון ועל התהליך שאתם רוצים לשנות. צוות ה-AI שלנו יחזור אליכם תוך יום עסקים אחד.",
                     "contact.h1", "contact.h1lead", [("בית", "/", "crumb.home"), ("צור קשר", None, "nav.contact")])
    body += f"""
    <section class="section section--tight">
      <div class="wrap contact">
        <div class="reveal">
          {contact_info()}
          <dl class="spec" style="margin-top:48px">
            <div><dt data-i18n="contact.hours">שעות פעילות</dt><dd data-i18n="contact.hours.v">ראשון עד חמישי, 09:00 עד 18:00</dd></div>
            <div><dt data-i18n="contact.office">משרד</dt><dd class="ltr"><a href="tel:{ORG['office_phone_intl']}">{ORG['office_phone']}</a></dd></div>
          </dl>
        </div>
        {contact_form('contact-page')}
      </div>
    </section>"""
    schema = {"@context": "https://schema.org", "@type": "ContactPage", "name": "צור קשר", "url": f"{SITE}/Contact",
              "mainEntity": {"@id": f"{SITE}/#organization"}}
    write("Contact.html", page(
        "/Contact", nav="/Contact",
        title="צור קשר | פגישת אסטרטגיית AI והצעת מחיר - Pro Algorithm",
        title_en="Contact | Book an AI strategy meeting | Pro Algorithm",
        desc=f"צרו קשר עם Pro Algorithm לפגישת היכרות והצעת מחיר לפתרונות AI, סוכנים חכמים, אוטומציה של תהליכים ומערכות לבנייה ואדריכלות. {ORG['email']} | {ORG['phone']}",
        body=body, schemas=[schema, breadcrumb([("בית", "/"), ("צור קשר", "/Contact")])],
    ))


def build_accessibility(d):
    body = page_hero("הצהרת <span class=\"thin\">נגישות.</span>",
                     "Pro Algorithm מחויבת להנגשת האתר לכל המשתמשים.",
                     "acc.h1", "acc.h1lead", [("בית", "/", "crumb.home"), ("הצהרת נגישות", None, "foot.a11y")])
    body += f"""
    <section class="section section--tight">
      <div class="wrap prose prose--page" data-prose>
        <h2>ההתחייבות שלנו</h2>
        <p>Pro Algorithm מחויבת לספק אתר נגיש לקהל הרחב ביותר האפשרי, ללא קשר לנסיבות ויכולות. אנו שואפים לעמוד בתקן הישראלי 5568 ובהנחיות WCAG 2.1 ברמה AA של ארגון W3C.</p>
        <p>הנחיות אלו מסבירות כיצד להפוך תוכן אינטרנט לנגיש יותר לאנשים עם מוגבלויות, ואנו מאמינים שהן גם הופכות את האתר שלנו לידידותי יותר עבור כולם.</p>
        <h2>תקני נגישות</h2>
        <ul>
          <li>עמידה בהנחיות WCAG 2.1 ברמה AA לנגישות אינטרנט</li>
          <li>תמיכה בניווט מקלדת בכל האתר, כולל קישור "דלגו לתוכן"</li>
          <li>תאימות לקוראי מסך ומבנה HTML סמנטי</li>
          <li>ניגודיות צבעים שעומדת ביחס 4.5:1 לפחות לטקסט רגיל</li>
          <li>כיבוד הגדרת "הפחתת תנועה" של מערכת ההפעלה</li>
        </ul>
        <h2>תפריט הנגישות באתר</h2>
        <ul>
          <li>הגדלה והקטנה של גודל הטקסט</li>
          <li>מצב ניגודיות גבוהה</li>
          <li>הדגשת קישורים</li>
          <li>גופן קריא</li>
          <li>עצירת אנימציות</li>
        </ul>
        <h2>הסדרי נגישות ויצירת קשר</h2>
        <p>אם נתקלתם במחסום נגישות באתר, או אם אתם זקוקים לסיוע בגישה לתוכן כלשהו, פנו אלינו ונעבוד איתכם כדי לספק את המידע או השירות באמצעים חלופיים.</p>
        <ul>
          <li>אימייל: <a href="mailto:{ORG['email']}">{ORG['email']}</a></li>
          <li>טלפון: <a href="tel:{ORG['phone_intl']}" dir="ltr">{ORG['phone']}</a></li>
        </ul>
        <p>נגיב לפניות נגישות תוך 5 ימי עסקים.</p>
        <p class="muted">עדכון אחרון: {fmt_date(TODAY)}</p>
      </div>
      <template data-prose-en>
        <h2>Our commitment</h2>
        <p>Pro Algorithm is committed to providing a website that is accessible to the widest possible audience, regardless of circumstances or abilities. We aim to meet Israeli Standard 5568 and the W3C's WCAG 2.1 guidelines at level AA.</p>
        <p>These guidelines explain how to make web content more accessible to people with disabilities, and we believe they also make our site friendlier for everyone.</p>
        <h2>Accessibility standards</h2>
        <ul>
          <li>Conformance with WCAG 2.1 level AA web accessibility guidelines</li>
          <li>Keyboard navigation across the whole site, including a "Skip to content" link</li>
          <li>Screen reader compatibility and semantic HTML structure</li>
          <li>Color contrast of at least 4.5:1 for body text</li>
          <li>Respect for the operating system's "reduce motion" setting</li>
        </ul>
        <h2>The site's accessibility menu</h2>
        <ul>
          <li>Increase and decrease text size</li>
          <li>High contrast mode</li>
          <li>Highlight links</li>
          <li>Readable font</li>
          <li>Stop animations</li>
        </ul>
        <h2>Accessibility arrangements and contact</h2>
        <p>If you run into an accessibility barrier on the site, or need help accessing any content, contact us and we will work with you to provide the information or service through alternative means.</p>
        <ul>
          <li>Email: <a href="mailto:{ORG['email']}">{ORG['email']}</a></li>
          <li>Phone: <a href="tel:{ORG['phone_intl']}" dir="ltr">{ORG['phone']}</a></li>
        </ul>
        <p>We respond to accessibility requests within 5 business days.</p>
        <p class="muted">Last updated: {fmt_date(TODAY, 'en')}</p>
      </template>
    </section>"""
    write("AccessibilityStatement.html", page(
        "/AccessibilityStatement", nav=None,
        title="הצהרת נגישות | Pro Algorithm", title_en="Accessibility Statement | Pro Algorithm",
        desc="הצהרת הנגישות של Pro Algorithm: עמידה בתקן 5568 ו-WCAG 2.1 AA, תפריט נגישות, ופרטי יצירת קשר לפניות נגישות.",
        body=body, schemas=[breadcrumb([("בית", "/"), ("הצהרת נגישות", "/AccessibilityStatement")])],
    ))


def build_404():
    body = """
    <section class="phero phero--404">
      <div class="wrap">
        <p class="err-code">404</p>
        <h1 data-i18n="nf.t">העמוד לא נמצא.</h1>
        <p data-i18n="nf.p">ייתכן שהקישור השתנה. אפשר לחזור לדף הבית או לחפש בבלוג.</p>
        <div class="hero__cta" style="margin-top:32px">
          <a class="btn btn--primary" href="/"><span data-i18n="nf.home">לדף הבית</span><i class="ph ph-arrow-left" aria-hidden="true"></i></a>
          <a class="btn btn--ghost" href="/Blog" data-i18n="nav.blog">בלוג</a>
        </div>
      </div>
    </section>"""
    write("404.html", page("/404", title="העמוד לא נמצא | Pro Algorithm", title_en="Page not found | Pro Algorithm",
                           desc="העמוד שחיפשתם לא נמצא.", body=body, robots="noindex, follow"))


def build_blogpostpage_fallback(d):
    """/BlogPostPage?slug=... works on any host: Netlify rewrites it, others hit this page."""
    mapping = {}
    for p in d["posts"]:
        for s in (p["slug_he"], p["slug_en"]):
            if s:
                mapping[s] = BASE + post_file(p)
    body = f"""
    <section class="phero"><div class="wrap"><h1>טוען מאמר…</h1><p><a href="/Blog">לכל המאמרים</a></p></div></section>
    <script>(function(){{var m={json.dumps(mapping, ensure_ascii=False)};var s=new URLSearchParams(location.search).get('slug')||'';location.replace(m[s]||m[decodeURIComponent(s)]||'{BASE}/Blog');}})();</script>"""
    write("BlogPostPage.html", page("/BlogPostPage", title="בלוג | Pro Algorithm", title_en="Blog | Pro Algorithm",
                                    desc="הבלוג של Pro Algorithm", body=body, canonical=f"{SITE}/Blog", robots="noindex, follow"))


# addresses of the previous buildalgo.co.il site (its vercel.json short links and blog posts) -> where that content lives now
# "post:<slug_en>" resolves to that post's page
LEGACY = {
    "gnn": "post:graph-neural-networks-architectural-ai",
    "בינה-מלאכותית": "post:graph-neural-networks-architectural-ai",
    "אדריכלות": "post:graph-neural-networks-architectural-ai",
    "הנדסה": "/#construction",
    "construction": "/#construction",
    "בנייה": "/#construction",
    "תכנון": "/#construction",
    "build": "/#construction",
    "bim": "/#construction",
    "revit": "/#construction",
    "automation": "/#construction",
    "אוטומציה": "/#construction",
    "pro-algorithm": "post:buildalgo-ai-construction-real-estate",
    "פרו-אלגוריתם": "post:buildalgo-ai-construction-real-estate",
    "real-estate": "post:buildalgo-ai-construction-real-estate",
    "נדלן": "post:buildalgo-ai-construction-real-estate",
    "pro-algo": "post:pro-algorithm-boutique-software-house",
    "contact": "/Contact",
    "blog": "/Blog",
    "podcast": "/Podcast",
    # lowercase variants of the routes: Vercel ignores _redirects and its own redirects match paths
    # case-insensitively (/about -> /About would loop), so they get redirect pages like the rest
    "about": "/About",
    "expertise": "/Expertise",
    "products": "/Products",
    "conferences": "/Conferences",
    "autocadmcp": "/AutoCADMCP",
    "mcp": "/AutoCADMCP",
    "accessibilitystatement": "/AccessibilityStatement",
    "accessibility-statement": "/AccessibilityStatement",
    "accessibility": "/AccessibilityStatement",
    "home": "/",
    "Home": "/",
    "landingpage": "/",
    "LandingPage": "/",
    "landing-page": "/",
    "media": "/#press",
    "מגורים": "/",
    "blog/gnn-autonomous-planning": "post:graph-neural-networks-architectural-ai",
    "blog/hybrid-quality-control": "/#construction",
    "blog/dwg-to-bim-transformation": "/#construction",
    "blog/pro-algorithm-main-site": "post:buildalgo-ai-construction-real-estate",
    "blog/pro-algorithm-software-house": "post:pro-algorithm-boutique-software-house",
    "blog/tzach-dabush-portfolio": "post:tzach-dabush-ai-nlp-research",
}


def build_legacy_redirects(d):
    """GitHub Pages has no server-side redirects, so each old address gets a redirect page.
    It goes in <path>/index.html: a folder can't clash with Contact.html on a case-insensitive disk."""
    by_slug = {p["slug_en"]: post_file(p) for p in d["posts"] if p.get("slug_en")}
    for path, target in LEGACY.items():
        if target.startswith("post:"):
            target = by_slug.get(target[5:], "/Blog")
        write(f"{path}/index.html", f"""<!doctype html>
<html lang="he">
<head>
  <meta charset="utf-8">
  <title>Pro Algorithm</title>
  <meta name="robots" content="noindex">
  <link rel="canonical" href="{esc(SITE + target)}">
  <meta http-equiv="refresh" content="0; url={esc(BASE + target)}">
</head>
<body><a href="{esc(target)}">{esc(SITE + target)}</a></body>
</html>
""")


def build_meta_files(d):
    posts = d["posts"]
    urls = [("/", "1.0", TODAY), ("/About", "0.8", TODAY), ("/Expertise", "0.8", TODAY), ("/Products", "0.9", TODAY), ("/AutoCADMCP", "0.7", TODAY),
            ("/Blog", "0.8", posts[0]["updated"][:10] if posts else TODAY), ("/Podcast", "0.7", TODAY),
            ("/Contact", "0.8", TODAY), ("/AccessibilityStatement", "0.3", TODAY), ("/catalog/", "0.8", TODAY),
            ("/Conferences", "0.7", TODAY)]
    urls += [(f"/catalog/{x['slug']}/", "0.6", TODAY) for x in live_demos()]
    urls += [(post_url(p), "0.6", (p["updated"] or TODAY)[:10]) for p in posts]
    xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for u, pr, lm in urls:
        xml.append(f"  <url><loc>{esc(SITE + (u if u != '/' else '/'))}</loc><lastmod>{lm}</lastmod><priority>{pr}</priority></url>")
    xml.append("</urlset>")
    write("sitemap.xml", "\n".join(xml) + "\n")
    write("robots.txt", f"User-agent: *\nAllow: /\nDisallow: /contracts/\nDisallow: /api/\n\nSitemap: {SITE}/sitemap.xml\n")

    write("manifest.json", json.dumps({
        "name": "Pro Algorithm", "short_name": "Pro Algorithm", "lang": "he", "dir": "rtl",
        "start_url": "/", "display": "standalone", "background_color": "#0a0c0f", "theme_color": "#0a0c0f",
        "icons": [{"src": "/assets/img/brand/icon-192.png", "sizes": "192x192", "type": "image/png"},
                  {"src": "/assets/img/brand/icon-512.png", "sizes": "512x512", "type": "image/png"}],
    }, ensure_ascii=False, indent=2))

    # Netlify: keep every old URL alive
    # set www.buildalgo.co.il as the primary domain in Netlify; it redirects the apex itself
    lines = ["# Generated by tools/build.py", ""]
    lines.append("# blog posts keep their original /BlogPostPage?slug= address (rewrite, not redirect)")
    for p in posts:
        for s in {p["slug_he"], p["slug_en"]} - {""}:
            enc = urllib.parse.quote(s)
            lines.append(f"/BlogPostPage slug={enc} {post_file(p)} 200")
            if enc != s:
                lines.append(f"/BlogPostPage slug={s} {post_file(p)} 200")
    lines += ["", "# lowercase and legacy variants of the old routes",
              "/about /About 301", "/blog /Blog 301", "/contact /Contact 301", "/expertise /Expertise 301",
              "/podcast /Podcast 301", "/products /Products 301", "/conferences /Conferences 301", "/autocadmcp /AutoCADMCP 301", "/mcp /AutoCADMCP 301",
              "/accessibilitystatement /AccessibilityStatement 301",
              "/accessibility-statement /AccessibilityStatement 301", "/accessibility /AccessibilityStatement 301",
              "/blog-post-page /BlogPostPage 301", "/blogpostpage /BlogPostPage 301",
              "/LandingPage / 301", "/landingpage / 301", "/landing-page / 301", "/home / 301", "/Home / 301",
              "/index.html / 301"]
    lines += ["", "# payment pages (same rewrites as vercel.json)",
              "/pay /payment 200", "/תשלום /payment 200", "/pay-link /payment-link 200", "/create-payment-link /payment-link 200"]
    write("_redirects", "\n".join(lines) + "\n")

    # Vercel ignores _redirects: the old /BlogPostPage?slug= addresses get real 308s in vercel.json (rewritten
    # here, commit it). Each slug both decoded and percent-encoded, longest first, so the rule holds whether
    # Vercel matches `value` exactly or as an unanchored regex.
    src = "/(BlogPostPage|blogpostpage|blog-post-page)"
    slugs = sorted(((s, post_file(p)) for p in posts for s in {p["slug_he"], p["slug_en"]} - {""}), key=lambda x: (-len(x[0]), x[0]))
    gen = [{"source": src, "has": [{"type": "query", "key": "slug", "value": v}], "destination": dest, "permanent": True}
           for s, dest in slugs for v in dict.fromkeys((s, urllib.parse.quote(s)))]
    vercel = os.path.join(ROOT, "vercel.json")
    with open(vercel, encoding="utf-8") as f:
        cfg = json.load(f)
    redirects = [r for r in cfg["redirects"] if r["source"] != src] + gen
    body = json.dumps({**cfg, "redirects": []}, ensure_ascii=False, indent=2)  # one redirect per line
    body = body.replace('"redirects": []', '"redirects": [\n    ' + ",\n    ".join(json.dumps(r, ensure_ascii=False) for r in redirects) + "\n  ]")
    with open(vercel, "w", encoding="utf-8", newline="\n") as f:
        f.write(body + "\n")

    write("_headers", """/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: SAMEORIGIN
  Permissions-Policy: camera=(), microphone=(), geolocation=()

/assets/*
  Cache-Control: public, max-age=31536000, immutable

/*.html
  Cache-Control: public, max-age=0, must-revalidate
""")


def copy_assets():
    """css/js as-is; images: only the optimized files pages actually reference."""
    dst = os.path.join(DIST, "assets")
    src = os.path.join(ROOT, "assets")
    for sub in ("css", "js"):
        shutil.copytree(os.path.join(src, sub), os.path.join(dst, sub), dirs_exist_ok=True)
        for n in os.listdir(os.path.join(dst, sub)):
            p = os.path.join(dst, sub, n)
            if BASE and os.path.isfile(p):
                with open(p, encoding="utf-8") as f:
                    t = f.read()
                with open(p, "w", encoding="utf-8", newline="\n") as f:
                    f.write(rebase(t))
    for folder in ("blog", "podcast", "clients", "press", "leaders"):
        os.makedirs(os.path.join(dst, "img", folder), exist_ok=True)
        for n in os.listdir(os.path.join(src, "img", folder)):
            if n.endswith(".webp"):
                shutil.copy2(os.path.join(src, "img", folder, n), os.path.join(dst, "img", folder, n))
    os.makedirs(os.path.join(dst, "img", "brand"), exist_ok=True)
    for n in ("icon-32.png", "icon-180.png", "icon-192.png", "icon-512.png", "logo-white-480.png", "og.jpg", "hero-construction.webp"):
        shutil.copy2(os.path.join(src, "img", "brand", n), os.path.join(dst, "img", "brand", n))
    # browsers ask for /favicon.ico regardless of the <link rel=icon>
    from PIL import Image
    Image.open(os.path.join(src, "img", "brand", "icon-192.png")).save(
        os.path.join(DIST, "favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48)])


def copy_catalog():
    """Interactive demos under /catalog/<slug>/ (each its own page on the shared shell in catalog/shell/), copied as-is.
    Demo pages mark where the site's tracking goes with <!--tracking-->."""
    dst = os.path.join(DIST, "catalog")
    shutil.copytree(os.path.join(ROOT, "catalog"), dst, dirs_exist_ok=True, ignore=shutil.ignore_patterns("*.md"))
    for base, _, files in os.walk(dst):
        for n in files:
            if not n.endswith(".html"):
                continue
            p = os.path.join(base, n)
            with open(p, encoding="utf-8") as f:
                t = orig = f.read()
            t = t.replace(DEFAULT_SITE + "/", SITE + "/")  # demo pages hard-code their canonical and og:image
            if "<!--tracking-->" in t:
                t = t.replace("<!--tracking-->", tracking_head(), 1)
                t = re.sub(r"<body([^>]*)>", lambda m: m.group(0) + "\n" + tracking_body(), t, count=1)
            if t == orig:
                continue
            with open(p, "w", encoding="utf-8", newline="\n") as f:
                f.write(t)


def copy_static():
    """static/ goes to the root of dist/ as is: files other systems link to by a fixed address
    (see static/README.md)."""
    shutil.copytree(os.path.join(ROOT, "static"), DIST, dirs_exist_ok=True, ignore=shutil.ignore_patterns("*.md"))


def build_payment():
    """Payment pages from pay/: /pay (payment.html, customer checkout) and /pay-link (payment-link.html, internal
    link generator). Their files go under /pay-assets/, not /assets/, which is cached as immutable: pay-config.js
    changes on every build. /pay and /pay-link are rewrites in vercel.json and _redirects. See pay/README.md."""
    import pay_config
    src = os.path.join(ROOT, "pay")
    for n in ("payment.html", "payment-link.html"):
        with open(os.path.join(src, n), encoding="utf-8") as f:
            write(n, f.read())
    shutil.copytree(os.path.join(src, "assets"), os.path.join(DIST, "pay-assets"), dirs_exist_ok=True)
    pay_config.write(os.path.join(DIST, "pay-assets", "pay-config.js"))


def live_demos():
    return [x for x in load("demos") if os.path.exists(os.path.join(ROOT, "catalog", x["slug"], "index.html"))]


def build_catalog():
    demos = live_demos()
    cats = list(dict.fromkeys((x["discipline"], x.get("discipline_en")) for x in demos))
    chips = "".join(
        f'<button type="button" class="chip{" is-on" if k == "all" else ""}" data-filter="{esc(k)}" aria-pressed="{"true" if k == "all" else "false"}"{en(e)}>{esc(h)}</button>'
        for k, h, e in [("all", "הכל", "All")] + [(c, c, e) for c, e in cats]
    )

    body = page_hero("קטלוג <span class=\"thin\">אינטראקטיבי.</span>",
                     "דוגמאות עבודה ממערכות שפיתחנו לחברות בענף הבנייה. כל אחת פועלת על שרטוט אמיתי, ואפשר לנסות אותה כאן בדפדפן.",
                     "catalog.h1", "catalog.lead", [("בית", "/", "crumb.home"), ("דמו חי", None, "nav.demos")])
    body += f"""
    <section class="section section--tight">
      <div class="wrap">
        <div class="chips" role="group" aria-label="סינון לפי תחום" data-i18n-attr="aria-label:catalog.filter">{chips}</div>
        <div class="post-grid post-grid--all" data-posts>{''.join(demo_card(x) for x in demos)}</div>
      </div>
    </section>
    <section class="section" id="contact">
      <div class="wrap contact">
        <div class="reveal">
          <h2 class="h2" data-i18n="catalog.cta">רוצים לראות את זה <span class="thin">על השרטוטים שלכם?</span></h2>
          {contact_info()}
        </div>
        {contact_form("catalog")}
      </div>
    </section>"""
    schema = {
        "@context": "https://schema.org", "@type": "CollectionPage", "name": "קטלוג אינטראקטיבי | Pro Algorithm",
        "url": f"{SITE}/catalog/", "inLanguage": "he-IL",
        "hasPart": [{"@type": "WebPage", "name": x["title"], "url": f"{SITE}/catalog/{x['slug']}/"} for x in demos],
    }
    write("catalog/index.html", page(
        "/catalog/", nav="/catalog/",
        title="קטלוג אינטראקטיבי: דמואים חיים של תוספי AutoCAD ו־Revit | Pro Algorithm",
        title_en="Interactive catalog | Pro Algorithm",
        desc="דמואים אינטראקטיביים של מוצרי Pro Algorithm על שרטוטים אמיתיים: חזיתות, מטבחים, שינויי דיירים, חשמל, אינסטלציה, מגדלי אקרו, השוואת שרטוטים וכתבי כמויות.",
        body=body, schemas=[schema, breadcrumb([("בית", "/"), ("קטלוג", "/catalog/")])],
    ))


def build_conferences():
    confs = load_conferences()
    demos = {x["slug"]: x for x in live_demos()}

    def row(c):
        topics = "".join(f"<li{en(t_en)}>{esc(t)}</li>" for t, t_en in zip(c["topics"], c["topics_en"]))
        links = "".join(f'<a class="chip" href="/catalog/{s}/"{en(demos[s].get("discipline_en"))}>{esc(demos[s]["discipline"])}</a>' for s in c["demos"] if s in demos)
        speakers = "".join(
            f'<li><strong{en(sp["name_en"])}>{esc(sp["name"])}</strong><span{en(sp["role_en"])}>{esc(sp["role"])}</span></li>'
            for sp in c.get("speakers", []))
        place = (f'<span{en(c["place_en"])}>{esc(c["place"])}</span>' if c.get("place")
                 else '<span data-i18n="conf.place.tba">המיקום יישלח לנרשמים</span>')
        if c["is_past"]:
            cta = (f'<a class="btn btn--ghost" href="{esc(c["url"])}" target="_blank" rel="noopener"><span data-i18n="conf.site">לעמוד הכנס</span><i class="ph ph-arrow-up-left" aria-hidden="true"></i></a>'
                   if c.get("url") else "")
        elif c.get("register_url"):  # registration handled on the conference's own page (and its CRM flow)
            cta = f'<a class="btn btn--primary" href="{esc(c["register_url"])}" target="_blank" rel="noopener"><span data-i18n="conf.save">שריינו מקום</span><i class="ph ph-arrow-up-left" aria-hidden="true"></i></a>'
        else:
            cta = '<a class="btn btn--primary" href="#register"><span data-i18n="conf.save">שריינו מקום</span><i class="ph ph-arrow-left" aria-hidden="true"></i></a>'
        return f"""
        <article class="event{' event--past' if c['is_past'] else ''} reveal" id="{c['key']}">
          <div class="event__when">
            {conf_date(c)}
            <i class="ph ph-{c['icon']} conf__icon" aria-hidden="true"></i>
          </div>
          <div class="event__body">
            <div class="event__tags">{conf_status(c)}<span class="event__audience"{en(c['audience_en'])}>{esc(c['audience'])}</span></div>
            <h3{en(c['title_en'])}>{esc(c['title'])}</h3>
            <p class="event__lead"{en(c['lead_en'])}>{esc(c['lead'])}</p>
            <ul class="event__topics">{topics}</ul>
            {f'<ul class="event__speakers">{speakers}</ul>' if speakers else ''}
            <dl class="event__facts">
              <div><dt data-i18n="conf.where">מיקום</dt><dd>{place}</dd></div>
              <div><dt data-i18n="conf.format">מתכונת</dt>{f'<dd{en(c.get("format_en"))}>{esc(c["format"])}</dd>' if c.get("format") else '<dd data-i18n="conf.format.v">בוקר עיון, הרצאות ושולחן עגול</dd>'}</div>
            </dl>
            {f'<div class="event__demos"><span data-i18n="conf.demos">דמואים קשורים:</span>{links}</div>' if links else ''}
            <div class="event__cta">{cta}</div>
          </div>
        </article>"""

    upcoming = [c for c in confs if not c["is_past"]]
    past = [c for c in confs if c["is_past"]]
    body = page_hero("כנסים וימי עיון <span class=\"thin\">על AI בבנייה.</span>",
                     "מפגשי בוקר לקבוצות קטנות של אנשי מקצוע, כל פעם לתחום אחר בענף. מציגים עבודות מפרויקטים ועונים על שאלות.",
                     "conf.h1", "conf.h1lead", [("בית", "/", "crumb.home"), ("כנסים", None, "nav.events")])
    body += f"""
    <section class="section section--tight">
      <div class="wrap">
        <h2 class="h2 reveal events__h" data-i18n="conf.next">הכנסים <span class="thin">הקרובים.</span></h2>
        <div class="events">{''.join(row(c) for c in upcoming)}
        </div>
      </div>
    </section>
    {f'''<section class="section section--tight">
      <div class="wrap">
        <h2 class="h2 reveal events__h" data-i18n="conf.prev">כנסים <span class="thin">שהתקיימו.</span></h2>
        <div class="events">{''.join(row(c) for c in past)}
        </div>
      </div>
    </section>''' if past else ''}
    <section class="section" id="register">
      <div class="wrap contact">
        <div class="reveal">
          <h2 class="h2" data-i18n="conf.reg.t">שריינו מקום <span class="thin">סביב השולחן.</span></h2>
          <p class="contact__lead" data-i18n="conf.reg.p">השאירו פרטים ונחזור אליכם עם הזמנה לכנס בתחום שלכם. מספר המקומות בכל מפגש מוגבל.</p>
          {contact_info()}
        </div>
        {contact_form("conferences")}
      </div>
    </section>"""
    events = [{
        "@context": "https://schema.org", "@type": "Event", "name": c["title"], "description": c["lead"],
        "startDate": f"{c['date']}T{c['time']}",
        "eventStatus": "https://schema.org/EventScheduled",
        "eventAttendanceMode": "https://schema.org/OfflineEventAttendanceMode",
        "location": {"@type": "Place", "name": c.get("place") or "ישראל",
                     "address": {"@type": "PostalAddress", "streetAddress": c.get("place", ""), "addressCountry": "IL"}},
        "organizer": {"@id": f"{SITE}/#organization"},
        "url": f"{SITE}/Conferences#{c['key']}",
    } for c in confs]
    write("Conferences.html", page(
        "/Conferences", nav="/Conferences",
        title="כנסים וימי עיון על AI בבנייה, אדריכלות ותכנון מערכות | Pro Algorithm",
        title_en="Conferences on AI in construction | Pro Algorithm",
        desc="כנסים וימי עיון של Pro Algorithm על הטמעת AI בענף הבנייה: אדריכלים, מתכנני חשמל ואינסטלציה (MEP), קבלנים ויזמים, קונסטרוקציה ויצרנים. מספר המקומות מוגבל.",
        body=body, schemas=[*events, breadcrumb([("בית", "/"), ("כנסים", "/Conferences")])],
    ))


def main():
    # clear files but tolerate folders held open by OneDrive or the preview server
    if os.path.exists(DIST):
        for base, dirs, files in os.walk(DIST, topdown=False):
            for f in files:
                os.remove(os.path.join(base, f))
            for d_ in dirs:
                try:
                    os.rmdir(os.path.join(base, d_))
                except OSError:
                    pass
    d = {k: load(k) for k in ("team", "clients", "press", "posts", "podcasts")}
    copy_assets()
    copy_catalog()
    copy_static()
    build_payment()
    build_home(d)
    build_products(d)
    build_mcp(d)
    build_about(d)
    build_expertise(d)
    build_blog(d)
    build_posts(d)
    build_podcast(d)
    build_contact(d)
    build_accessibility(d)
    build_404()
    build_blogpostpage_fallback(d)
    build_legacy_redirects(d)
    build_catalog()
    build_conferences()
    build_meta_files(d)
    n = sum(len(f) for _, _, f in os.walk(DIST))
    print(f"built {n} files into dist/ ({len(d['posts'])} posts, {len(d['podcasts'])} episodes)")


if __name__ == "__main__":
    main()
