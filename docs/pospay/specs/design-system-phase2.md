# Spec: design system, phase 2 (product shell and rollout)
> Scoped source for [LANG](../../modules/localization/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Apply the phase 1 identity to the tenant app and super admin. Keep the existing routes, access checks, workflows and money calculations. Ship one pull request per slice. The landing page is phase 3.

## Decisions

- **Activation.** Extend the synchronous head script in `src/app/layout.tsx`. Before first paint, set `data-theme="pospay"` on `<html>` for `/c/<slug>` and its descendants, `/sys-control` and its descendants, and clean URLs on a tenant subdomain. Use segment boundaries and the same configured domains and reserved subdomains as `src/middleware.ts`. A cashier can open `tenant.<base-domain>/pos` directly. A pathname-only `/c/` check misses that visit.
- **Navigation.** Use the same route decision in a root client component that reconciles the attribute in a layout effect on navigation, including Back and Forward. Give the product and `/design-system` one owner for the attribute so preview cleanup cannot restore stale state. The preview keeps its own direction, language and colour controls. Keep light/dark selection independent of product activation, including when local storage is unavailable. The root layout needs no `headers()` call, so activation adds no request-time dependency to the landing page.
- **Off switch.** `NEXT_PUBLIC_POSPAY_PHASE2` controls the product scope and the available new shells together. It is on by default (owner, 2026-12-03: "شغل الثيم بصورة افتراضية"); only `NEXT_PUBLIC_POSPAY_PHASE2=0` selects legacy chrome and styling. This is a build-time flag. Keep a tested flag-off build available for immediate redeployment. A running build will not pick up an environment edit. Keep swept styles scoped and verify the off build throughout rollout.
- **Token bridge.** In the product scope, map legacy canvas, content, text, borders, navbar, sidebar, action and status variables to their `--pp-*` roles. Cover both light and `.dark`. Preserve the HSL-channel format of variables consumed as `hsl(var(...))`. Keep hard-coded legacy dark overrides working on unswept screens. The `.dark .bg-white` rule is at `src/app/globals.css:359`.
- **Bare elements.** The owner's browser spike found mixed colours but usable screens with the scope on. Bare inputs and selects lost their edges and padding, and table cells lost padding. Restrict the old unlayered element rules to the legacy scope. Replace the phase 1 `revert-layer` block with low-specificity, scoped defaults for buttons, controls, focus, tables, row hover and headings. Give raw fields a visible control border and cells logical padding. SDK parts and explicit utilities must still win. Keep native select, checkbox and radio affordances.
- **SDK parity.** Replace the scoped effect of `UI-SDK TRIAL PARITY CORRECTIONS` with token styles for the existing Button, Input and Label wrappers. Retain legacy parity outside the scope. Restore the SDK button hit area suppressed by `content: none`. Verify at least 44 × 44px for interactive targets on phone and tablet, including fine-pointer tablets. Adjacent hit areas must not overlap. Keep wrapper props, refs, variants, loading and form submission behaviour.
- **Fonts.** Serve the Arabic subset of IBM Plex Sans Arabic from `public/fonts/ibm-plex-sans-arabic/` as the `"PosPay Arabic"` face with an Arabic-only `unicode-range`, and put it first in `--pp-font-sans`, then Inter. Latin glyphs fall through to Inter, Arabic glyphs never reach Inter's generated Arial fallback. Two approaches failed in the browser: `next/font/google` emits a Latin Plex face even with `subsets: ['arabic']`, and `adjustFontFallback: false` on Inter is ignored by Turbopack, which both `next dev` and `next build` use in Next 16.
- **Tables on phone.** Owner rule, 2026-12-03: below 768px every table keeps all its columns and scrolls sideways inside its own box, with smaller text (cells 12px, headers 11px, no wrapping). Never a card list. P2.1 applies this to bare tables in the scoped base layer; `ResponsiveTable` and `data-table` had no consumers and P2.4a removed them (PM decision, 2026-12-03), so no table has a card view.
- **Navigation data.** The shell adapts `MODULE_TABS`, `isModuleTabVisible`, `getModuleFromPathname`, `isDetailPage` and `getModuleSidebar` with the current business type, role and `useModuleAccess` result. Resolve string icons through `ICON_MAP`. Keep business-specific tab labels, `getTerms` labels, section order, tenant-prefixed links and query strings. The data has 13 module tabs and flat sections of links. Do not infer children or add preview-only actions.
- **Access.** Keep permission logic in its current owners. `useModuleAccess` fetches `/api/module-access`. It allows access while loading, defaults missing entries to enabled and returns false on fetch failure. Preserve those distinctions. Dashboard, detail pages, unmapped routes and modules with empty sections get the rail and top bar only, with no empty sidebar column or dead sidebar toggle. On phone the menu still opens the visible modules.
- **Shell boundaries.** Keep the tenant layout's existing auth, tenant, setup and session branches and provider placement. Login, locked and setup routes receive the theme and retain their minimal layouts. Preserve the optional detail-panel slot for screens with a selected record. Existing detail URLs keep rendering their pages.

## Tenant shell

`src/app/c/[slug]/layout.tsx` is the sole tenant layout. It reads `x-pathname` and currently renders a sticky `h-12` Navbar, `ConditionalSidebar`, three banners and a `p-5` content wrapper. `ConditionalSidebar` delegates to `ModuleSidebar`, which is 220px wide from `lg` and otherwise uses the drawer state in `SidebarProvider`, mounted by `ClientProviders`. Use one navigation state per shell.

| Current item | Phone · 390px | Tablet · 820 / 1024px | Desktop · 1440px |
|---|---|---|---|
| Module switcher, dashboard link | One top-bar menu opens module rail and pages in a drawer | Persistent rail, active module opens sidebar overlay | 52px rail, active module's 240px collapsible sidebar |
| CompanySwitcher | Drawer header | Top bar, inline start | Top bar beside breadcrumb |
| GlobalSearch | Labelled search icon opens real search | Centred search, collapses to icon if needed | Centred search field |
| AlertBell | Drawer utility | Rail footer | Rail footer |
| Help, version and search shortcut | Drawer utility | Rail footer | Rail footer |
| ThemeToggle | Compact actions | Top-bar actions | Top-bar actions |
| User menu, settings, activity log, logout | Drawer footer | Rail footer | Rail footer |
| MoreVertical compact menu | Top-bar overflow for secondary actions | Overflow where actions do not fit | Direct actions |
| Staff Chat and unread count, connection status, Report Bug | Compact actions | Top-bar actions or overflow | Top-bar actions |
| SystemAnnouncement, TrialBanner, StorageBanner | Main, above content, in current order | Same | Same |
| ChatHub, ToastProvider | One tenant-level mount each on the normal shell | Same | Same |

Keep `handleThemeChange` and its `PUT /api/account/preferences` for light, dark and system. Preserve search and bug-report shortcuts, chat unread state, logout broadcasting and the company switch destination. The current compact search expands a plain input. Wire the compact trigger to `GlobalSearch` so it returns results. Keep the toast mount on each minimal branch that already has one.

| Width | Layout |
|---|---|
| Below 768px | Rail and sidebar leave the page. One drawer opens from inline start. Detail opens as a full-width sheet. Stack stats and forms. Tables become cards or scroll inside their own container. |
| 768–1279px | Rail stays visible. Sidebar starts collapsed and overlays content. Detail slides over from inline end. Use two columns where space permits. Keep important table columns visible. |
| From 1280px | Rail, sidebar, content and optional 320px detail panel sit side by side. Top bar is 52px high. Collapsing the sidebar returns its width to content. |

Use `md:` and `xl:` for shell transitions, container queries for reusable content, `min-w-0` for tracks and `dvh` for full-height areas. Allow the rail's module list to scroll vertically while its utilities remain reachable. Drawers close on selection, Escape and backdrop, contain keyboard focus and return focus to the trigger. Close overlays when crossing breakpoints. No sideways page scroll.

**POS focus mode.** Apply only to the register at `/pos`. `src/app/c/[slug]/pos/page.tsx:1527` currently subtracts 48px from `100vh` and cancels the layout padding with `-m-5`. The selling sidebar still consumes space at `lg`. Give the register a full-bleed, unpadded content slot in a `100dvh` shell. Let the top bar and visible banners take their actual height, then give the register the remaining space with `min-h-0` and internal scrolling. Hide the module sidebar. Recommend hiding the rail too, with navigation available from the menu. The owner may retain the rail at tablet and desktop widths. Keep the legacy layout path usable when the flag is off. Check other pages that cancel `p-5` before changing the normal content gutter.

## Super admin

`src/app/sys-control` has 13 pages including login. The protected layout currently contains 11 horizontal navigation links, `AdminSessionTimer`, the admin email, a POST logout form and `max-w-7xl` content. Keep `validateAdminSession()` and `getAdminFromSession()` on the server. Login stays outside protected chrome.

Reuse the shell frames with a separate admin navigation array. Show only the active rail group's menu by default. Its section can collapse or reopen by keyboard or touch. Tablet selection dismisses the overlay. Phone selection closes the drawer. Put the session timer in the top bar and keep identity and logout reachable at every width.

| Group | Destinations |
|---|---|
| Overview | Dashboard |
| Companies | Companies, only if approved and shipped |
| Accounts | Users |
| Subscriptions | Subscriptions |
| Support | Messages, including the conversation route, Notifications, Send Email |
| System | Settings with its existing tabs, Audit Logs, Error Logs |
| Billing | Payments and Pricing until the subscription PR removes them |

Restyle the dashboard's existing revenue cards, stat tiles, subscribers by tier, storage warnings, pending deposits and newest accounts. Preserve the server-side Drizzle queries, values and actions. Keep the Active Coupons count as a non-interactive tile. `/sys-control/coupons` has no page. Coupon management already exists in Settings. Restyle the other admin pages, including login, settings and billing, without changing their workflows.

**Optional Companies page.** Add a protected, read-only list with one row per tenant. Left join `subscriptions.tenant_id` to `tenants.id`. The subscription key is unique. Show company name, tenant status, subscription status, `trial_ends_at` and `current_period_end`. Label missing dates or subscriptions explicitly. Keep `tenants.plan_expires_at` distinct from the subscription period end. Use existing columns in `src/lib/db/schema.ts`. Activation, stop and period changes belong to the subscription PR.

## Files

Paths marked new are proposed. Existing files and counts below refer to the pre-rollout tree.

| Change | File | Purpose |
|---|---|---|
| Change | `src/app/layout.tsx`, `src/app/globals.css`, `src/app/pospay-theme.css` | First paint, font variables, token bridge, raw elements and SDK parity |
| New | `src/lib/navigation/product-theme.ts`, `src/components/providers/ProductThemeScope.tsx` | Shared route decision and client navigation sync |
| Change | `src/components/design-system/ThemeScope.tsx`, `src/app/design-system/page.tsx` | Share scope ownership and font setup with the preview |
| Change | `src/app/c/[slug]/layout.tsx`, `src/components/layout/Navbar.tsx` | Select tenant chrome and reuse its working actions |
| New | `src/components/pospay/TenantShell.tsx` | Adapt current navigation, banners, actions and content modes |
| Change | `src/components/pospay/shell/{IconRail,AppSidebar,TopBar,DetailPanel,AppShell}.tsx` | Real links and actions, responsive layout, drawers and focus |
| Change | `src/app/c/[slug]/pos/page.tsx` | Register sizing and scroll ownership |
| Change | `src/components/ui/`, `src/components/pospay/PageTabs.tsx` as needed | Shared component styling and verified consumers |
| Change | `src/app/sys-control/(protected)/layout.tsx`, `src/app/sys-control/` pages | Admin chrome, dashboard, other admin screens and login |
| New | `src/components/pospay/AdminShell.tsx`, `src/lib/navigation/admin-sidebar.ts` | Admin shell adapter and grouped links |
| New, optional | `src/app/sys-control/(protected)/companies/page.tsx` | Protected company list |
| Change | `src/app/c/[slug]/` pages and their components under `src/components/` | Module palette, direction and responsive sweeps |
| Change / new | `eslint.config.mjs`, rule under `eslint-rules/` | Reject new raw palette classes in swept files |
| Change | `docs/pospay/DESIGN_SYSTEM.md` | Record shipped scope, compatibility rules and shell behaviour |

## Rollout

One PR per row. Estimates count touched files, including related tests. Each implementation PR follows `docs/pospay/PIPELINE.md`. Standard review means the four stage 6 gates and independent, read-only stage 7 review. Big slices also get stage 3 plan critique. **Full** adds plan critique and stage 7b cross-family debate on findings for money or security work. Rerun gates after fixes. The orchestrator reviews and commits.

There are 633 `.tsx` files under `src/app` and `src/components`. `src/components/ui` has 40 top-level `.tsx` files. Three wrap the SDK and 37 do not. The count of 38 other implementation files includes `index.ts`, the barrel. There is no `ui/tabs.tsx`. Use the existing PosPay `PageTabs` where its contract fits.

Direct `from '@/components/ui/…'` importing-file counts under `src` are toast 231, loading-spinner 114, modal 83, pagination 68, confirm-modal 52, form-elements 48, document-comments 24, page-header 23, detail-page-actions 16, button 15, alert-modal 13 and link-field 12. Another 37 files import the barrel. `confirm-modal` re-exports `ConfirmDialog` from `dialog`. Change the implementation once and retain both entry points.

| Slice | Scope and files | Est. | Risk / review | Done |
|---|---|---:|---|---|
| P2.1 | Root scope, flag, preview coordination, CSS bridge, the Arabic font files under `public/fonts/` and the phone table rule for bare tables | 7–12 | High cascade exposure. Full for register and payment consumers | Flag-on and flag-off builds pass first-paint, bare-element, font and portal checks. Existing layouts still render. |
| P2.2 | Tenant layout, shell frames, navbar actions, drawer, panel slot and POS focus | 12–22 | High. Full for POS and permission-sensitive navigation | Menu inventory and access match baseline. All minimal branches work. Register sale, payment and receipt complete on the local fixture. |
| P2.3 | `ui` toast, spinner, modal/dialog/confirm/alert, pagination, form-elements, page-header, Button/Input/Label, badge and card | 14–23 | High fan-out. Full for payment forms and confirmations | Preserve exports, dismissal, focus return, toast count, form errors, submit/pending behaviour and pagination. Exercise real callers and barrel imports. |
| P2.4 | Remaining `ui` files, including document-comments, detail-page-actions, link-field, data-table, ResponsiveTable, select variants, editable grids and form-sheet. Check tab consumers | 19–32 | High for editable money grids. Full | Account for each remaining file. Verify keyboard selection, async options, edit/save/cancel, table overflow and sheets in real screens. |
| P2.5 | Admin config, frames, dashboard and all admin pages. Include Companies only after owner decision | 16–24 | High. Full for admin access and billing | Every configured link resolves. Login, session expiry, logout, settings tabs and billing actions work. Coupons tile has no dead link. Optional list handles missing subscriptions. |

P2.3 and P2.4 move the listed `src/components/ui` parts onto ui-sdk (owner rule, 2026-12-03: every front-end task converts what it touches to ui-sdk). Each part keeps its file, exports, props and behaviour, so callers do not change; inside, it renders `@ui-sdk/react/*` parts styled by the `--ui-*` tokens. Parts with no ui-sdk counterpart keep their markup and take `pp` utilities. One part per commit, so a regression can be traced and reverted. Module sweeps (P2.6 onward) convert whatever else their screens touch. Use the `ui-sdk` skill and installed SDK docs.

P2.3 also takes over two items moved out of P2.1: replacing the UI-SDK TRIAL PARITY block through tokens and restoring the SDK's 44px coarse-pointer hit area, because both belong to the Button, Input and Label wrappers it converts.

### Module sweeps

Under `src/app/c` and `src/components`, `.tsx` file counts by literal are `bg-white` 327, `bg-gray-` 373, `text-gray-` 384, `border-gray-` 311, `bg-blue-` 328, `text-blue-` 277 and `dark:` 293. A file can count in several columns. These are baseline search terms, including non-colour `dark:` matches, not a complete palette rule.

The checklist counts below cover all **207 tenant `page.tsx` files**. “Flagged / pages” counts pages containing any baseline literal. Ownership follows the first matching entry in the current route map, before the dealership-specific display override. For example, Buying owns two `/reports` routes. Assign shared components once, then check their consumers in every affected module. Estimates include those components.

| Slice | Module and files | Flagged / pages | Est. | Risk / review and acceptance check |
|---|---|---:|---:|---|
| P2.6 | Selling, including POS, sales and customers | 6 / 10 | 12–30 | High, full. Register, cart, tender, totals and receipt match baseline. Introduce the lint guard here. |
| P2.7 | Stock, including items, transfers and takes | 15 / 16 | 18–35 | Medium, standard. Check quantities, filters and stock forms. Full for valuation or money screens. |
| P2.8 | Buying, including purchases, suppliers and mapped reports | 8 / 13 | 12–28 | High, full. Check purchase documents, amounts and confirmations. |
| P2.9 | Accounting and its reports | 67 / 67 | 70–95 | High, full. Check debit/credit columns, entries, payments and report totals. |
| P2.10 | HR, including payroll | 11 / 11 | 13–25 | High, full. Check payroll tables, amounts and payslips. |
| P2.11 | Reports and activity log | 1 / 2 | 3–10 | Full for financial reports. Check filters, totals and long rows. |
| P2.12 | Settings and files | 26 / 29 | 30–50 | High, full. Check role/module configuration, forms and print previews. |
| P2.13 | Restaurant | 12 / 13 | 16–35 | Full for orders and money screens. Check order, kitchen and table layouts. |
| P2.14 | Auto Service, including work orders | 10 / 12 | 14–30 | Full for estimates and billed work. Check detail layout and dealership access to shared routes. |
| P2.15 | Dealership | 15 / 16 | 18–38 | High, full. Check inventory, sales, financing and payments. |
| P2.16 | My Portal | 5 / 5 | 6–14 | Full for personal pay data. Check self-service visibility and amount columns. |
| P2.17 | Barcode & Labels | 4 / 6 | 6–14 | Medium, standard. Check label previews, print dimensions and scanner input. |
| P2.18 | Dashboard | 1 / 1 | 3–10 | Full for money tiles. Check tile values, links and stacking. |
| P2.19 | Unmapped tenant routes: root, chat, forgot-password, locked, login and setup | 5 / 6 | 7–18 | High, full for auth and setup. Check redirects, minimal chrome and chat. |

For each sweep, attach the route and component checklist with before/after counts. Inspect every page, including zero-match pages, for other palette families, inline colours, physical directions and overflow. Replace raw UI colours with semantic `pp` roles. Test any intentional print colour separately. Extend the lint guard to the swept paths, including module-owned components and routes outside the module's namesake folder. Done means every counted page is checked, no unexplained palette matches remain, and a new hard-coded palette class fails lint in that scope.

## Verification and risks

- **Database target.** Authenticated browser checks need a seeded, disposable local PostgreSQL instance with test tenants, roles and an admin. Check the effective `DATABASE_URL` before starting the app. Keep credentials out of logs. `CLAUDE.md` describes local setup, but `PIPELINE.md` prohibits station agents from running `db:migrate`, `db:push`, `db:seed*` or `drizzle-kit` against any database. Use an already provisioned local fixture or have its owner supply one. Database-backed automated tests use PGlite. If the fixture is missing, record the browser checks as pending.
- **Flash and rollback.** On a cold load with hydration delayed, inspect `<html>` and the first visible frame for tenant login, clean subdomain `/pos`, local `/c/<slug>/pos`, admin login and protected admin. Exercise preview, landing and account transitions, Back/Forward and company switching. Verify `.dark` survives scope changes, the landing route retains its build classification, and the off build restores legacy chrome.
- **CSS and portals.** Repeat the owner's spike with scope on/off in light/dark. Check bare fields, select arrow, checkbox, table cells, headings, SDK controls, modal, menu and toast, including computed edges, padding and focus. Check text contrast ≥4.5:1 and control edges ≥3:1. Verify status text and destructive actions remain distinguishable.
- **Responsive and RTL.** Check every changed screen at 390, 820, 1024 and 1440px in light/dark and LTR/RTL. Use a test-only `<html dir="rtl" lang="ar">` switch and Arabic sample names alongside Latin SKUs, phone numbers and amounts. Reverse directional icons only. Isolate LTR codes and phone numbers with `bdi`. Keep Arabic currency outside an LTR isolate around the amount. Inspect rendered fonts, tab order, sheet placement and print output where applicable. Translation is separate.
- **Geometry.** Assert document scroll width does not exceed viewport width with drawers closed and open. Scroll wide tables locally. Test touch hit areas, neighbouring targets, focus restoration, short viewport heights and reduced motion. On POS, open the on-screen keyboard and show banners while verifying that cart totals and payment actions stay reachable.
- **Access and workflow parity.** Compare old/new links and destinations for owner, restricted role, disabled module, fetch failure and business-specific modules. Test direct detail links and browser history. Verify unauthenticated and cross-company redirects, locked/setup paths, admin session expiry and POST logout. Compare money values, submitted payloads and receipts on the same disposable fixture.
- **Delivery gates.** Run `npx tsc --noEmit --incremental false -p .`, `npx eslint .`, `npm run validate:migrations` and `npx jest --ci` before review. Attach the width, direction and theme results to each implementation PR.

## Owner decisions

Decided 2026-12-03: the owner chose the recommended option for all three.

| Decision | Chosen | Alternative | Why |
|---|---|---|---|
| Switch strategy | Enable the bridged theme across tenant and admin together after P2.1 checks | Opt in one module at a time | A single document scope covers shared controls and portals. The bridge addresses the specific regressions seen in the spike. |
| POS focus rail | Hide the rail at every width and keep a menu trigger | Retain the rail on tablet and desktop | The cashier gets more room for the cart and tender, especially at 820px. |
| Companies page | Include the read-only list in P2.5 | Deliver it with the subscription PR | Existing columns support the list, and the admin can inspect trial and period dates without adding lifecycle actions. |

## Out of scope

- Landing page redesign, reserved for phase 3.
- Rename to `pospay.systems`, Gulf-only currencies and translation.
- Subscription policy and enforcement. The owner has chosen a one-month free trial, lock after trial and super-admin reactivation for a chosen period.
- Removal of PayHere, bank deposits, tiers, coupons and pricing. Keep those workflows until the separate subscription PR.
- Schema changes, migrations and migration numbering.
- Changes to the 14px root font size.
