# Landing page research (input for Phase 3)
> Scoped source for [WEB](../../modules/public-site/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Research done during design-system phase 1 (2026-12-02/03). It was kept in session notes, which are
gone; this file is the surviving copy. It is input for the Phase 3 spec, not the spec itself.

## Owner direction already given

- Palette and the scroll-animation style come from bajri.app; the story is PosPay's own
  (multi-tenant, five business types, POS + inventory + accounting + HR, KWD/Gulf, Arabic and
  English). Do not copy bajri's copy, logo, images, videos, client logos, section names or fonts.
- Every claim must be true of the product: check `docs/pospay/PRD_GAP_ANALYSIS.md`; keep the
  existing claims the owner decided to keep.
- Respect `prefers-reduced-motion`, responsive at 390/820/1024/1440 in RTL and LTR, sane performance
  (no heavy JS for simple reveals).
- Imagery: generate with the Higgsfield MCP tools. Check the balance and estimate the cost, and tell
  the owner the expected credit spend before a large batch. Store assets under `public/`.
- Pricing: one yearly subscription sold by phone (owner, 2026-12-03), so the pricing block is a
  single offer with a call / WhatsApp CTA, not plan cards.
- The landing uses the phase 1 tokens: `--pp-paper` (`#fbf7f1`) for paper sections and
  `--pp-gold` (`#d99a3a`) for landing-only decoration (`docs/pospay/DESIGN_SYSTEM.md`).

## bajri.app: motion and structure

Source: an owner-supplied scrape (`F:\Downloads\agent-result.json`, 2026-12-03) plus a browser
probe. Libraries seen: GSAP + ScrollTrigger (no Lenis, Framer or Three.js used for the reveals).

- Scroll reveals: opacity 0→1, y 40→0, `power3.out`, 0.9s, ScrollTrigger start `top 82%`,
  `toggleActions: play none none reverse`.
- Heading parallax: horizontal scrub, -80→+80px (20 for small titles), `top bottom`→`bottom top`,
  scrub 1.2.
- Pinned product scene (desktop): sticky panel, trigger section `top top`→`bottom bottom`, scrub 1,
  three scenes cross-fading with overlap, last scene holds.
- Same scene on mobile / coarse pointer: no pin; 0.28s cross-fade, autoplay every 6s only while
  ≥25% visible, a manual tap pauses autoplay for 12s.
- Pricing cards: opacity 0 / y 60 → 0, 0.95s, featured card ends at y -16, trigger `top 72%`.
- Final CTA: reveals at `top 65%`, 0.85s, stagger 0.1; decorative particles desktop only.
- Marquee: duplicated track, linear, pauses when hidden / out of view / toggled; starts paused
  under reduced motion.
- Micro-keyframes: SVG stroke draw (`stroke-dashoffset` 1→0, 0.9s `cubic-bezier(.16,.7,.22,1)`),
  dial-in (scale .92→1, 0.65s `cubic-bezier(.16,.8,.24,1)`), print-in (y 12%→0, 0.36s), modal open
  (380ms `cubic-bezier(.22,1,.36,1)`: opacity, y 20→0, scale .93→1), close 200ms ease-in.
- Reduced motion or GSAP not ready: `html.motion-fallback`, first scene shown, marquee paused.
- Shell: fixed 66px translucent nav (`rgba(255,253,249,.96)`), scroll-progress bar (scaleX),
  content edge `clamp(18px, 4.5vw, 84px)`, ~720px bands on desktop, CTA 45px high / 5px radius,
  shadows `0 10px 30px rgba(24,32,51,.07)` and `0 28px 80px rgba(24,32,51,.13)`.
- Section rhythm: warm paper (`#fbf7f1`, `#f7f3ea`, `#f6f0e6`) → navy demo band (`#182033`) →
  cool grey (`#f3f6fa`) → white → red contact band (`#c8381b`).
- Extra palette values: bright `#ee5129`, red `#c8381b`, warn `#c98a1a`, bg-2 `#edf1f6`,
  surface-warm `#fff9f3`, navy-2 `#182942`, rule `#cec7bb`. Body text `#182033` on `#f7f8fa`.
- Heading: 82px, weight 900, tight tracking (-0.055em).

### Decisions taken for PosPay (from the phase 1 work)

- Keep our own fonts (Inter + IBM Plex Sans Arabic); weight 700 with tight tracking for display.
- The English view is real LTR (bajri keeps RTL in English; we do not).
- No Three.js canvas, no intro dialog.
- GSAP + ScrollTrigger would be a new dependency and needs a line in the Phase 3 spec. A CSS /
  IntersectionObserver version of the reveals is the fallback if the owner prefers no dependency.

## Competitor landing pages

Read: Foodics, Rewaa, Qoyod, Daftra, Loyverse, Lightspeed, Square for Restaurants (truncated), Odoo
POS. Not read: Zid POS, Salla POS, Ordable, Tap, UPayments POS.

| Product | Market | Hero pattern (paraphrased) | Notable device |
|---|---|---|---|
| Foodics | GCC + Egypt, F&B | Future of POS and restaurant management | Per-country phone numbers and pricing pages; waiter app, kitchen/customer displays |
| Rewaa | KSA | Run your sales from one screen | Live invoice/sales counters; searchable business-type box |
| Qoyod | KSA | Safe e-invoicing, ZATCA phase 2 ready | Readiness calculator; simulated compliance checklist |
| Daftra | Egypt, KSA, UAE, Jordan | Everything from one place, 50+ activities | Industry picker above the fold; compliance logos by country |
| Loyverse | Global | Free POS that runs the whole business | Business types grouped as food, retail, services |
| Lightspeed | N. America | Growth tailored to the visitor | Multi-step demo form; competitor comparison pages |
| Square for Restaurants | US | Refreshingly easy restaurant tech | Video tiles; restaurant sub-type selector |
| Odoo POS | Global | [Product] made for [audience] | "First app free" pricing; app-suite cross-sell |

Recurring sections, most common first: social-proof counters (6/8), business-type picker (7/8),
integrations (7/8), testimonials, repeated trial CTA, compliance block (MENA accounting products),
hardware/devices, FAQ, offline-mode claim. Prices are almost never shown as numbers.

Gulf messaging angles: compliance (no Kuwait e-invoicing mandate was found; do not copy ZATCA
framing), local presence and phone numbers, one screen for many branches, fast start, Arabic-native
RTL, local payments (KNET), responsive support (WhatsApp), trust through scale.

### Suggested section order for PosPay

Each item marked VERIFY must be checked against the product before it ships.

1. Hero: the promise (POS plus ERP, KWD, Arabic and English), CTA, language switch.
2. Trust strip: real customers only; otherwise capability facts.
3. Business-type switcher: retail, restaurant, supermarket, auto service, dealership, each with its
   own flow (the differentiator versus F&B-only products).
4. Core POS in action: checkout, receipts, split bills (restaurant), job card (auto).
5. Inventory and purchasing.
6. Accounting and HR/payroll: one ledger behind the till, KWD exact to the fils.
7. Multi-branch and multi-company (VERIFY consolidated cross-company reporting).
8. Kuwait fit: KWD, Arabic RTL, local payments (VERIFY KNET or any gateway actually integrated).
9. Reliability and security: tenant isolation, backups (VERIFY offline POS, tested hardware).
10. Pricing: the single yearly offer with call / WhatsApp.
11. Testimonials and FAQ (VERIFY real quotes only).
12. Final CTA.

## Reference images

- Owner's dashboard references (shell look, not the landing): `F:\Dev\Worktrees\POSPAY_NEW\_design-refs\dashboard-light.png`
  and `dashboard-dark.png` (local files, outside the repo).
- No landing reference screenshots were saved. Re-probe bajri.app in the browser if needed.
