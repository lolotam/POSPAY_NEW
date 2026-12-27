# Landing page (Phase 3)
> Scoped source for [WEB](../../modules/public-site/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Status: spec, written before the build. One pull request.

Owner request (2026-12-03): take the colour palette, the "soul" and the scroll-animation style of
https://bajri.app/, look at competitor pages for section ideas, build the PosPay landing page around
"multi tenants, multi business", and generate the assets with Higgsfield.

## Phase 3 home revision (2026-12-12)

This revision supersedes the original home composition in sections 6 and 7. The owner requested a
responsive ScrollCraft treatment that shows how a multi-company POS serves different businesses
and departments. The English and Arabic home pages share one implementation. Existing marketing
routes, app authentication, tenant data and subscription terms remain outside the change.

- Lead with the 45-second Arabic PosPay film, the product name and both existing actions.
  Use a still poster before playback. Let visitors start with a specific business, switch on
  captions, adjust sound and watch the seven moving scenes together at the end. The original
  music and effects belong to the film. No automatic sound or external embeds.
  ScrollCraft moves the framing independently of playback. A visitor can watch without scrolling.
  The salon scene shows a shared service. Keep reservations and waiting-room screens out of
  current product claims.
- Connect one login to four example companies and show the address, currency and business type of
  each. Keep the established story order of salon, restaurant, laundry, retail, supermarket,
  auto service and dealership. The salon links to a dedicated page. Laundry stays on the home page.
  Laundry illustrates a retail counter. Let visitors switch between each photo and a sample
  screen. Use different checkout catalogs for salons, laundries and retail stores. Match the
  other four activities to a kitchen display, inventory, work orders and a sales pipeline.
  The available company types live in
  `src/lib/constants/business-types.ts`.
- Follow the trades with selectable department previews. Match payroll runs and slips to
  `hr/payroll-runs`, IT to `settings/module-access` and `activity-log`, and marketing to
  `settings/loyalty`, `settings/gift-cards` and `customers` under `src/app/c/[slug]/`. Use static
  examples and never fetch company data for a public preview. With scripting disabled, show
  all seven department examples in reading order.
- Keep the currency example, language comparison, setup steps, FAQ and registration links.
  Use the existing motion components and CSS timeline support. Touch and reduced-motion visitors
  can reach each trade without pinning.

Verify playback, captions, sound and chapter seeking as well as all seven trade previews,
the detail destinations and each department tab. Check desktop and phone in both languages
and include reduced motion and script-disabled passes.

### ScrollCraft delivery revision

The café counter frames a native video player. A static poster, a volume control and chapter
shortcuts let visitors choose when and where to begin. Preload no video on the home page.
The player uses a single on-demand 16:9 master on phones and desktops. The four-company
ledger pairs each workspace with its own trade photograph.

Use the supplied MIT-licensed ScrollCraft runtime for the home story. Keep it local to this
route and clean up its listeners and animation frame work on navigation. The page must still
read in order with scripting disabled or reduced motion enabled. Reserve the sticky treatment
for taller desktops with precise pointing devices. Mobile gets its own image crop and a normal
reading flow. The home page retains all seven trade toggles and seven department panels.

## Phase 3 salon page (2026-12-13)

The salon gets the first dedicated industry story in this revision. Use the same public shell and
language switch as the rest of the site. Link the page from the solutions navigation and salon
preview, and offer a way into it from the film. Both /salon and /en/salon need a localized title,
canonical link and sitemap entry. Keep existing business type pages and the laundry preview intact.

A short silent shot from the existing film introduces a two-stylist service. The shared-service
calculator uses fictional data and integer fils. A 30.000 KWD service split 60/40 earns 3.600 KWD
at 20% for the first stylist and 1.200 KWD at 10% for the second. A 6.000 KWD retail line is outside
both service-only plans. Returning the service leaves 6.000 KWD in sales and zero commission.
Make the share, personal rates, price, product and return controls available on desktop and mobile.
Show enough detail to distinguish the sale share from the commission rate.

This is an illustrative fixed-rate scenario. It does not read customer data, post a sale, update
stock or prepare a payroll transfer. Keep the public copy within the documented scope of salon
stages 4.1 to 4.5 and the existing loyalty, customer and staff features. Use the existing registration
and contact destinations. Do not present the waiting room experiment, future bookings, direct bank
exports or automated commission-to-payroll posting as current features.

## 1. Scope

- `src/app/(landing)/**` and `src/components/landing/**`: home (main deliverable), features, pricing,
  about, contact, the five business-type pages (retail, restaurant, supermarket, auto-service,
  dealership), privacy and terms (new frame and typography only).
- Remove upstream branding from those two trees: Retail Smart ERP names, `retailsmarterp` URLs, the
  upstream phone number and street address, PayHere and LKR wording, the Unsplash hero photo.
- Not in scope, listed as follow-ups in section 12: root-layout metadata, `src/components/ui/logo.tsx`,
  `llms.txt`, sitemap, robots, the OG image route, the login and register screens.

Files outside the two trees that this PR touches, and why:

| File | Change |
|---|---|
| `src/lib/navigation/product-theme.ts` (+ its test) | Landing paths join the PosPay scope, see section 5 |
| `public/landing/**` | New assets |
| `docs/pospay/specs/landing-page.md` | This file |

## 2. What bajri.app does (read 2026-12-04, built-in browser, 1024 and 1440 wide)

Palette, from its `:root` variables. They are the values our tokens already hold:

| bajri | Value | PosPay token |
|---|---|---|
| `--ink` | `#182033` | `--pp-fg`, `--pp-primary` |
| `--accent` / `--accent-2` / `--accent-dark` | `#d64020` / `#f0643e` / `#a92f18` | `--pp-accent`, dark accent, `--pp-accent-hover` |
| `--ink-soft` / `--muted` | `#3f4a5f` / `#596579` | `--pp-fg-soft`, `--pp-fg-muted` |
| `--bg` / `--surface` | `#f7f8fa` / `#ffffff` | `--pp-bg`, `--pp-surface` |
| `--navy` | `#111b2e` | dark `--pp-paper` |
| `--gold` / `--signal` | `#d99a3a` / `#3159c7` | `--pp-gold`, `--pp-info` |
| section paper | `#fbf7f1` | `--pp-paper` |

Only in bajri, used as section bands: warm papers `#f7f3ea`, `#f6f0e6`, `#f4eee2`; cool grey
`#f3f6fa`; red contact band `#c8381b`; footer `#09111f`.

Type: display face Cairo 900 with tight tracking (h1 92px at 1440 wide, 65px at 1024, letter-spacing
about -0.055em; section h2 56px, weight 800); body Tajawal 16px. Hero eyebrow 13px, lead 23px.

Rhythm: every band is one viewport tall on desktop (768px at 1024x768, 900px at 1440x900) and the
background changes with each band: paper, navy demo band, grey, paper, white, paper, red, navy footer.
Fixed translucent nav about 66px high with a scroll-progress line.

Motion (GSAP 3 + ScrollTrigger; ten live triggers read from `ScrollTrigger.getAll()`):

| Pattern | Trigger | Values |
|---|---|---|
| Section head reveal | `top 82%` | opacity 0 to 1, y 40 to 0, about 0.9s, ease-out; reverses on leave |
| Heading parallax | `top bottom` to `bottom top`, scrub 1.2 | the big section title drifts sideways while the band crosses the viewport |
| Card group | `top 72%` | three cards rise with a stagger; the featured one ends 16px higher |
| Final band | `top 65%` | contents rise with a 0.1s stagger |
| Scene exchange | IntersectionObserver + 1.8s interval | product scenes cross-fade while visible; coarse pointers and reduced motion get a static first scene |
| Marquee | CSS keyframes | duplicated track, linear, reversed second row |
| Micro | CSS keyframes | stroke draw, pulse dots, small "print in" and "push in" entrances |

Not reproduced: the design session's note describes a desktop scene pinned with `position: sticky`
and scrubbed. The stylesheet has sticky rules (`.sg-pin .sg-frame`), but at 1024 and 1440 wide no
element was sticky and no trigger had `pin`; the scenes exchanged on a timer. We build the pinned
scene anyway (section 6, S3) because it carries our story; it is our design, credited to the note.

What we take: the palette (already ours), full-height alternating bands, the oversized tight
headline, the reveal / parallax / stagger vocabulary and its timings, the progress line, the
marquee, the red closing band. What we do not take: its text, images, logos, client names, fonts,
section names, layout, the intro curtain and the Three.js orbit.

## 3. Competitor pages: ideas taken

Source: the design session's read of Foodics, Rewaa, Qoyod, Daftra, Loyverse, Lightspeed, Square for
Restaurants and Odoo POS (shared note `competitor-landing-research.md`, 2026-12-03).

| Idea | From | Where it lands |
|---|---|---|
| Business-type picker near the top | Daftra, Rewaa, Square, Loyverse | S3, the pinned five-type scene |
| "Everything from one place" as the promise | Daftra, Rewaa | Hero and S2 |
| Capability facts in place of a customer-logo strip | (we have no customers to show) | Hero marquee |
| Free start, no card, repeated top and bottom | Rewaa, Qoyod, Loyverse, Odoo | Hero and final band |
| No price numbers on the landing page; a trial offer instead | most of the eight | S7 |
| FAQ accordion before the final CTA | Qoyod, Daftra, Loyverse, Lightspeed | S8 |

Not taken: merchant counters and testimonials (no real numbers or quotes exist; the upstream
testimonials are removed), compliance logos, hardware and integration strips, offline and KNET claims.

## 4. Languages and routes

- Arabic is the default language: Arabic at `/`, `/features`, …; English at `/en`, `/en/features`, ….
  (Decision L1 for the owner; the build keeps the choice in one constant and in thin route files, so
  swapping the default is a file move.)
- No middleware change. Each English route is a thin `page.tsx` under `src/app/(landing)/en/` that
  renders the same component with `locale="en"` and exports its own metadata with
  `alternates.languages`.
- `src/components/landing/i18n/`: `types.ts` (the dictionary shape), `ar.ts`, `en.ts`, and
  `locale.ts` (`localeFromPathname`, `localizedHref`, `otherLocaleHref`). A unit test checks that both
  dictionaries have the same keys and that no value is empty.
- Direction on first paint: `LandingShell` renders `<div class="lp-root" lang dir>` on the server, so
  every landing element is laid out in the right direction before any script runs. A small client
  component then mirrors `lang` and `dir` onto `<html>` (for ui-sdk popups, which portal to `<body>`)
  and restores them on leave. The root layout's `<html lang="en">` in the server HTML is a follow-up.
- Arabic text is real Arabic, not transliteration. Numbers and money stay left to right; phone
  numbers and emails go in `<bdi dir="ltr">`; `124.500 د.ك` is plain text (DESIGN_SYSTEM, "Right to left").

## 5. Palette, type and theme scope

- No token changes. The landing uses `pp` utilities; band colours that tokens do not cover are landing
  variables in `src/components/landing/landing.css`, defined on `.lp-root`:

| Variable | Light | Dark | Use |
|---|---|---|---|
| `--lp-paper` | `var(--pp-paper)` | same token | Hero, S3, S7 |
| `--lp-paper-2` | `#f6f0e6` | `#0d1524` | S5, FAQ |
| `--lp-cool` | `#f3f6fa` | `#0b1220` | S4 |
| `--lp-ink-band` | `#182033` | `#0a101c` | S2, footer; text on it is always light |
| `--lp-accent-band` | `#c8381b` | `#a92f18` | Final band; text on it is always white (5.0:1 light, 7.9:1 dark) |

- Dark mode: supported through the tokens (the boot script adds `.dark` from the system setting).
  The two fixed bands keep light text in both schemes. Checked once at 1440 in dark.
- Type: our fonts, not bajri's. Display `clamp(36px, 6.4vw, 88px)`, weight 700, letter-spacing
  `-0.035em` for Latin and `0` for Arabic (Plex Arabic joins letters; negative tracking breaks them),
  line-height 1.04 Latin / 1.25 Arabic. Section h2 `clamp(28px, 4vw, 56px)`. Lead 18 to 22px. Body 16px
  on the landing (the app's 13px density is for work screens).
- Theme scope: the landing routes carry `html[data-theme="pospay"]`. Without it the ui-sdk parts take
  the SDK's default look and the legacy bare-element rules in `globals.css` restyle `button`, `h1`,
  `input`. `product-theme.ts` gets `isLandingPath` (exact list of landing paths, with and without the
  `/en` prefix), used by `isPospayThemeRoute` and mirrored in the boot script; the unit test covers
  both. The landing is scoped whatever the phase-2 flag says, like the preview.
- The old `.landing-*` rules in `globals.css` become unused; removing them is a follow-up for the
  design session (that file is theirs).

## 6. Home page sections

Each band is `min-height: 100svh` from 1024px up (content height below), with the nav offset.

| # | Band | Content | Motion |
|---|---|---|---|
| S0 | Nav | Wordmark, Solutions menu (five types), Features, Pricing, Contact, language switch, Sign in, "Start free month". 64px, translucent surface, hairline on scroll, progress line. Phone: menu button opens a ui-sdk Dialog sheet | Progress line scrubs with page scroll |
| S1 | Hero, paper | Eyebrow "POS + ERP for the Gulf"; headline "One system. Every company you run."; lead naming the five types, KWD to the fils, Arabic and English; primary CTA to register, secondary to features; trust line "First month free · No card". Visual: the `hero-counter` image in a rounded frame with a live DOM receipt card (`124.500 KWD`) and a company-switch chip overlapping it. Under it a marquee of capability facts | Headline lines rise in sequence on load (CSS, 0.7s, 80ms stagger); the two overlapping cards drift at different parallax speeds; marquee |
| S2 | Many companies, ink band | "One account. Many companies." One account card at the top connects by drawn lines to four company cards, each with its own address `name.pospay.systems`, business type, currency and a lock icon ("its own data"). Copy: one login, a company per business, data kept apart per company | Lines draw (stroke-dashoffset) and cards rise with a stagger as the band enters; the heading drifts sideways (parallax scrub) |
| S3 | Five business types, paper | Pinned scene. Left: step list of the five types with a progress rail. Right: the active type's image, a small mock of its key screen (existing `mockups/*`), three claims from that type's page, link "See PosPay for retail". Order: retail, restaurant, supermarket, auto service, dealership | Desktop, fine pointer, no reduced motion: the stage is `position: sticky` inside a 500svh track; scroll progress picks the active scene and cross-fades (opacity and 24px y). Otherwise: five stacked cards, each revealing on entry. Step buttons scroll to their scene |
| S4 | Exact Gulf money, cool | "To the fils." A large amount counts up to `1,284.750 KWD`; beside it a receipt whose lines add up exactly in three decimals; chips for KWD, SAR, AED, QAR, BHD, OMR with their decimals (3 for KWD, BHD, OMR; 2 for the others). Copy: one currency per company, set when it is created | Digits roll once on entry; receipt lines "print in" with a stagger |
| S5 | Arabic first, paper 2 | "Arabic first. English when you want it." The same landing card shown twice, right to left and left to right, with a switch the visitor can use. Copy speaks about this site and the product direction only (see claims, section 9) | The two cards slide in from opposite inline sides; the switch flips them |
| S6 | Modules, white | "One ledger behind every till." Tabs: POS, Inventory, Accounting, HR and payroll, Dashboard, each with its existing mock and the existing feature bullets | Tab panel cross-fades; group reveal |
| S7 | Start, paper | Three steps (create your account, add your company and pick its type, start selling) and the offer card (section 8) | Steps reveal with a stagger; the offer card ends 12px higher |
| S8 | FAQ, paper 2 | Six questions, ui-sdk Accordion | Reveal |
| S9 | Final band, accent | "Open your first company today." CTA to register and to contact | Contents rise with a 0.1s stagger at `top 65%`; heading parallax |
| S10 | Footer, ink | Wordmark, page links, language switch, contact emails from `src/lib/config/contact.ts`, copyright with the current year. No phone, no street address until the owner supplies them | None |

## 7. Motion plan

Library: none added. `framer-motion` 12 is already a dependency of the landing; we use only
`useScroll`, `useTransform`, `useSpring`, `MotionConfig` and `motion.div`, and only for the three
scrubbed effects (progress line, heading parallax, pinned scene). Everything else is CSS driven by one
IntersectionObserver hook. GSAP is not added: it would be a second animation runtime for effects the
existing one covers.

| Primitive | File | How |
|---|---|---|
| `Reveal`, `RevealGroup` | `landing/motion/Reveal.tsx` | IntersectionObserver (`rootMargin: 0px 0px -18% 0px`, once) sets `data-shown`; CSS transitions opacity and `translateY(40px)` over 0.9s with `--pp-ease-out`; children take `--lp-i` for an 80ms stagger |
| `ParallaxHeading` | `landing/motion/ParallaxHeading.tsx` | `useScroll` on the band, `translateX` from -60px to 60px (20px under 768px), mirrored in RTL, spring-smoothed |
| `PinnedScenes` | `landing/motion/PinnedScenes.tsx` | sticky stage + `useScroll` progress to active index; falls back to the stacked layout |
| `ScrollProgress` | `landing/motion/ScrollProgress.tsx` | `scaleX` from page progress, origin at the inline start |
| `Marquee` | `landing/motion/Marquee.tsx` | CSS keyframes on a duplicated track, paused when off screen or on hover; direction follows `dir` |
| `CountUp` | `landing/motion/CountUp.tsx` | one `requestAnimationFrame` run on entry, fixed-width tabular digits |

Rules:

- Reduced motion: `MotionConfig reducedMotion="user"` wraps the landing; `Reveal` content is visible
  from the start (no transform, no transition); the pinned scene uses the stacked layout; the marquee
  is a static wrapped row; `CountUp` shows the final value.
- No layout shift: only `opacity` and `transform` animate. Hidden-until-revealed content keeps its
  box. Every image has `width` and `height`. The count-up reserves the final width.
- No JavaScript, no blank page: reveal styles apply only under `.lp-js`, a class set by an inline
  script in the shell, so content is visible if scripts fail.
- Phone: nothing is pinned, nothing scrubs except the progress line; reveals travel 24px instead of
  40px; no animation delays reading by more than 0.3s.
- The old `motion.tsx` (762 lines, 30 helpers) is deleted with its users.

## 8. Offer and pricing copy (needs the owner's confirmation)

Three sources disagree: the code (three tiers priced in LKR, "Free Forever"), the project manager's
brief (self-registration, one free month without a card, then the company is locked with its data
kept and the super admin activates it), and the design session's note of the owner's 2026-12-03
message (one yearly subscription sold by phone; remove the subscription page).

What this PR builds, in one place (`offer` in the dictionaries) so it can be swapped:

- Owner update, 2026-12-13. The first month is free, followed by one annual plan at
  50.000 KWD. The home offer and pricing page show this price in Arabic and English.
  This replaces the earlier instruction to omit the price. Display KWD amounts to three decimals.
- Offer card and `/pricing`: "Your first month is free. No card." then, as policy and not as a system
  behaviour: continued use needs an active yearly subscription that our team activates; a company
  without one may be paused; we aim to notify the account before the data of a paused company is
  removed. No day counts. CTA "Start free month" (register) and "Talk to us" (contact).
  Why not "your data stays": `src/app/api/cron/enforce-subscriptions/route.ts` locks a company whose
  trial or paid period ended and deletes a locked company after its deletion date, and
  `src/app/api/account/companies/route.ts` creates the first company active with no trial end. The
  lifecycle is a later PR and an owner decision; the site must not promise more than the code does.
- `/pricing` stops calling `/api/public/pricing-tiers` and stops converting currencies. The tier
  cards, the comparison table and `useCurrencyDisplay` leave the landing.
- "Free Forever" and "first company free forever" are removed (they contradict the model above).
- The project manager's note of the owner's decision, 2026-12-04:
  pricing is one yearly offer sold by phone with a call / WhatsApp CTA, no plan table and no checkout.
  The offer card and `/pricing` therefore show "Call us" and "WhatsApp" buttons when
  `NEXT_PUBLIC_SALES_PHONE` / `NEXT_PUBLIC_SALES_WHATSAPP` are set (read in one landing helper, never
  hard-coded), and fall back to "Talk to us" (the contact page) when they are not. No number exists in
  the repo today, so the fallback is what ships until the owner supplies one.

## 9. Product claims

Owner rule (PRD_GAP_ANALYSIS section 9): keep the existing claims, add none.

- Kept as they are: the module and feature bullets of the current pages, including the ones the gap
  analysis lists as not built (attendance, leave, split payments).
- New wording, each backed by the code or an owner decision: many companies under one account with
  separate data (tenancy and RLS); a subdomain per company (middleware); five business types; six
  Gulf currencies, one per company, KWD with three decimals (money module, merged 2026-12-03).
- "Arabic first" describes this site. The app has no translation layer yet (DESIGN_SYSTEM, "Right to
  left"), so S5 says "Arabic and English on this site today; the app's Arabic interface is being
  built" and does not show an Arabic app screen as if it shipped. Flagged to the owner (decision C1).
- Removed because nothing backs them: customer counts, testimonials with names, uptime figures,
  "Free Forever", competitor comparisons, compliance and data-centre statements. Not added: offline
  mode, KNET, hardware lists.
- Privacy and terms (owner decision C2, 2026-12-04): real first-draft pages in Arabic and English,
  our own wording, structured after how Gulf POS/ERP SaaS products lay theirs out (Foodics, Qoyod,
  Rewaa, Daftra were read for section structure only). Legal entity name, governing law (Kuwait, to
  be confirmed), courts, registered address and phone are placeholders in one object,
  `src/lib/config/legal.ts`. Service providers are named by category, never by vendor; no
  certifications, uptime, data-centre or statute claims. The pages have not been reviewed by a lawyer.
- No mention of the product's history or origin anywhere on the landing site (owner decision C2):
  no earlier product or company name, country, processor name, old phone numbers, emails or URLs, no
  founding claims. Origin text outside the landing folders is listed in the PR as a follow-up.

## 10. Assets

Generated with Higgsfield (GPT Image 2.6, medium quality, 2k). Balance 3,000 credits; one image costs
1.75 credits; six images with up to three tries each is at most about 32 credits. No video loops in
this PR: the motion is DOM and CSS, and a loop would cost page weight for no story value.

Art direction: warm daylight on paper-toned surfaces, ink-navy shadows, one vermilion object per
frame, shallow depth of field, objects and hands only. No faces, no logos, no brand-name products, no
text or numbers in the image (the page is bilingual and puts its own DOM text on top).

| File (`public/landing/`) | Subject | Ratio |
|---|---|---|
| `hero-counter` | Shop counter with a tablet stand (blank screen), card reader, receipt printer | 3:2 |
| `type-retail` | Boutique shelf and counter | 4:3 |
| `type-restaurant` | Kitchen pass with plates and an order rail | 4:3 |
| `type-supermarket` | Checkout belt with produce | 4:3 |
| `type-auto-service` | Workshop bay, car on a lift, tool cart | 4:3 |
| `type-dealership` | Showroom floor, car under soft light (no badge) | 4:3 |

Delivery: AVIF and WebP at 800w and 1600w, quality tuned to stay under 120 KB (800w) and 260 KB
(1600w), served through `<picture>` with explicit dimensions; only the hero is `fetchpriority="high"`,
the rest `loading="lazy"`. Alt text for both languages lives in the dictionaries. Everything else
(wordmark, connection lines, icons, receipt, cards) is SVG or DOM.

## 11. Components and ui-sdk

New parts come from ui-sdk where it has one:

| Need | Part |
|---|---|
| CTA and nav buttons | `@ui-sdk/react/button` (`primary`, `accent`, `secondary`, `ghost`; `lg` for CTAs), rendered as links through `render` |
| Module tabs (S6) | `@ui-sdk/react/tabs` |
| FAQ (S8) | `@ui-sdk/react/accordion` |
| Phone menu | `@ui-sdk/react/dialog` |
| Solutions menu | `@ui-sdk/react/menu` |
| Contact form | `field`, `input`, `textarea`, `select`, `button` |
| Language switch | `@ui-sdk/react/segmented-control` if it accepts links, else two links styled as one |

Hand-written, because ui-sdk has no such part: the motion primitives, the band and section frame,
the pinned scene, the marquee, the receipt and company cards, `Wordmark` (a landing-local text
wordmark; `src/components/ui/logo.tsx` still draws the upstream mark and is not ours to edit).

The exact part names are checked against `node_modules/@ui-sdk/react/docs` before use; if a part is
missing the table above is corrected in the PR body's ui-sdk line.

Shared system for the other pages: `PageHero`, `Band`, `SectionHead`, `FeatureGrid`, `OfferCard`,
`FaqList`, `FinalBand`. The five business-type pages become one `BusinessTypePage` fed by a content
entry per type (hero, image, mock, feature groups and FAQ taken from today's pages).

`ContactModal` and `LegalModal` users outside the landing (`(auth)/login`, `(auth)/register`) keep
working: any landing component they import keeps its export and props.

## 12. Checks, tests and follow-ups

Checks before the PR: home page at 390, 820 and 1440 in Arabic and English, plus 1024 once; no
horizontal page scroll; touch targets at least 44px below 1280px; reduced motion; dark at 1440; the
four gates.

Tests (Jest): dictionary parity; `locale.ts` helpers; `isLandingPath` and the boot script copy; a
scan that fails if `src/app/(landing)` or `src/components/landing` contains
`retail ?smart`, `retailsmarterp`, `payhere`, `LKR`, `Rs `, `+94`, `Sri Lanka` or `unsplash`.

Follow-ups, not in this PR: root-layout metadata and `<html lang>`; `logo.tsx`, icons and favicon;
`llms.txt` routes; sitemap, robots and breadcrumbs for the `/en` routes; the OG image route; the
unused `.landing-*` rules in `globals.css`; Arabic for login and register; real phone, address and
legal entity.
