# P2.5: super admin on the PosPay design system
> Scoped source for [ADMIN](../../modules/platform/README.md). Preserve clauses and exceptions. Dates, old status, draft numbers and suggested commands are local to this record. See [current evidence](../../management/PROJECT-STATUS.json).
Slice P2.5 of `design-system-phase2.md`. It moves the platform super-admin area
(`src/app/sys-control/**`) onto the PosPay shell, tokens and ui-sdk parts. It is a restyle and a
re-frame: no query, value, payload, permission or session rule changes.

## What the slice adds

| Part | File | Notes |
|---|---|---|
| Navigation config | `src/lib/navigation/admin-sidebar.ts` | `ADMIN_NAV_GROUPS`, `isAdminHrefActive`, `getAdminNavGroup`, `getAdminNavItem`. |
| Shell | `src/components/pospay/AdminShell.tsx` | Composes `IconRail`, `AppSidebar`, `SidebarSections`, `TopBar` and the ui-sdk `Drawer`. |
| Companies list | `src/app/sys-control/(protected)/companies/page.tsx`, `src/lib/admin/companies.ts` | Read only. |

### Navigation groups

| Group | Destinations |
|---|---|
| Overview | Dashboard `/sys-control` |
| Companies | Companies `/sys-control/companies` |
| Accounts | Users `/sys-control/users` |
| Subscriptions | Subscriptions `/sys-control/subscriptions` |
| Support | Messages, Notifications, Send Email |
| System | Settings, Audit Logs, Error Logs |
| Billing | Payments, Pricing |

A test asserts that every configured `href` has a `page.tsx`. `/sys-control` is active only on the
exact path; every other entry is active on its own path and on paths below it, so
`/sys-control/messages/<id>` keeps Support active.

### Shell layout

| Width | Layout |
|---|---|
| Below 768px | No rail and no sidebar. A menu button opens a start-side drawer with every group, the admin email and the logout form. |
| 768px to 1279px | Icon rail. Choosing the active group, or the top-bar toggle, opens the sidebar as an overlay. Escape, the backdrop or a link closes it. |
| 1280px and up | Icon rail and a sticky sidebar that shows the active group. The collapsed state is remembered in `localStorage` (`pospay.admin.sidebar.collapsed`). |

The top bar carries the breadcrumb, one `AdminSessionTimer`, the admin email (1280px and up) and
the logout form (768px and up). The admin area has no search, so the shell passes an empty `search`
slot to `TopBar`.

### What stays on the server

`(protected)/layout.tsx` is still an async server component. It calls `validateAdminSession()`,
redirects to `/sys-control/login` without a session, reads the admin with `getAdminFromSession()`,
and only then renders the client shell. Logout is still a plain HTML form that posts to
`/api/sys-control/auth/logout`. The login page is outside the shell.

### Companies list

One row per tenant. `subscriptions` is left-joined on `subscriptions.tenant_id = tenants.id`, which
is unique, so a tenant appears once whether or not it has a subscription. The query selects named
columns only (the displayed ones, plus `plan` and `created_at`), never the whole row.

| Column | Source | When missing |
|---|---|---|
| Company | `tenants.name`, `tenants.slug` | |
| Company status | `tenants.status` | |
| Subscription status | `subscriptions.status` | "No subscription" |
| Trial ends | `subscriptions.trial_ends_at` | "No trial date" |
| Current period ends | `subscriptions.current_period_end` | "No period end" |
| Plan expires (company) | `tenants.plan_expires_at` | "Not set" |

A trial or period date in the past is shown in the danger colour. The page has no actions and no
pagination. The page checks the admin session itself as well as relying on the layout.

## Decisions taken in this slice

- **Admin shell is its own component.** `TenantShell.tsx` is off limits to this slice, so
  `AdminShell` repeats its drawer, tablet-overlay and close-on-navigation logic instead of sharing
  it. Extracting the shared part is a follow-up for whoever next owns `TenantShell`.
- **No shared shell part changed.** `IconRail`, `AppSidebar`, `TopBar` and `PageTabs` are used as
  they are.
- **`AdminSessionTimer` gained one optional prop**, `tone?: 'default' | 'inverse'`. The legacy
  chrome passes `inverse` to keep the chip readable on its dark header.
- **The session warning is a ui-sdk `Dialog`.** It used to be a hand-made overlay that would sit
  under the shell's overlays. Closing it by the button, Escape or the backdrop resets the client
  timer, as the button did before. The server still expires the session on its own clock. The
  dialog renders into `<body>`, because the shell marks its content `inert` while the tablet
  overlay is open and a dialog rendered in place would inherit that.
- **`pointerdown` counts as activity** for the session timer, next to `mousedown`, `keydown`,
  `scroll` and `touchstart`. A ui-sdk modal layer cancels an outside press before it becomes
  `mousedown`, so dismissing a dialog would otherwise stop counting.
- **Tabs own their panels.** Payments, Settings, Send Email and the subscription period dialog pass
  `panels` to `PageTabs`; an inactive panel is unmounted, as the old conditional rendering did.
- **Filters.** The bank-deposit status filter (four choices) is a ui-sdk segmented control. The
  PayHere filter (five) and the subscription filter (six) stay on `PageTabs`, since the segmented
  control is for two to four choices.
- **Main actions are ink.** Each view's main button uses `data-variant="primary"`.
- **Hand-made modals became `Modal` from `@/components/ui/modal`** (payment review, subscription
  override, subscription period and the other admin dialogs). Escape now closes them.
- **Active Coupons tile.** The count stays; the link to the non-existent `/sys-control/coupons` is
  removed. Coupons are managed in Settings.
- **Flag off (`NEXT_PUBLIC_POSPAY_PHASE2=0`).** The legacy header and link row come back. Page
  bodies keep the `pp` utilities, which resolve because the tokens are defined on `:root`; the old
  page styling is not restored. This matches the tenant sweeps.

## Still hand-written

Native `<select>`, checkbox, radio, date and file inputs in the admin pages keep their native
elements and take token colours from the scoped base layer. They move to ui-sdk when the select
and form wrappers of P2.4 are available.

## Known gaps

- Pending bank deposits and newest accounts on the dashboard remain lists, not tables.
- The Companies list is not paginated.
- `src/components/ui/modal.tsx` still carries raw palette classes, `vh` and a physically placed
  close button; it belongs to P2.3.
- Tabs are under 44px tall on touch devices; the height lives in the shared `PageTabs` and theme.
- The coupon activate toggle can be pressed twice before the list refreshes. It could before this
  slice too.
- A ui-sdk tab panel sets its own font size and 12px top padding, so text that inherits its size
  inside a panel follows the panel. Not yet checked in a browser.
