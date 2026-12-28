# Feature Specification: PosPay Mobile (037)

**Feature Branch** — `mobile/pospay-app`

**Created** — 2026-12-27

**Status** — Android demo prerelease in progress; owner decision 2026-12-28.

## Active scope: isolated Android beta

This section governs the prerelease. The full V1.0 requirements below remain a separate final-release record, not prerequisites for this demo. Use [the three approved phases](plan.md#android-demo-delivery) and [beta tasks](tasks.md#android-demo-tasks).

A new demo owner registers and receives an independent store and branch. Staff join by scoped invitation. Authorized cashiers open a shift, select demo products and quantities, complete simulated payment, receive a clearly labeled demo receipt and close the shift. Each confirmation records one sale and one stock deduction. Use the existing bilingual Android phone/tablet client, appearance choices and PosPay identity.

Only the isolated service at https://api.pospay.systems and its separate PostgreSQL database are in scope. No production accounts, records, credentials, sales or database connections. No outbound email, real charges, hardware certification, iOS or production deployment. Deliver a release-signed APK and SHA-256 as a GitHub prerelease, never a debug or local QA build.

**Full V1.0 input (deferred)** — Deliver PosPay on Android and iOS phones and tablets. Let owners and staff use their existing accounts and live business data through familiar workflows adapted for touch, with device camera, printing and secure storage support. This is a Heavy station covering authentication, permissions, tenant isolation, money and stock.

## V1.0 scope

The owner selected **Capacitor V1.0** for Android and iOS. Ship the same touch-first experience on both platforms, not a shortcut to the website. Even without a connection, a clean launch must show the installed bilingual start screen without exposing prior private records or permitting offline sales. Use existing accounts, live records and business rules without changing desktop behavior. Admit only approved device actions and keep mobile credentials private. See the [implementation plan](plan.md) for the client and server boundary. No separate native rewrite, React Native migration or V2/V3 work is part of this release.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Sign in and reach authorized work (P1)

As an owner or staff member, I want to use my PosPay account on mobile and reach the company, branch and workspace I can use.

**Why this priority** — Every mobile workflow depends on establishing the user's current access.

**Independent test** — Use seeded accounts and memberships and a test inbox. Register as an owner, accept an invitation as each kind of invitee, reset a password and check all four landing destinations without making a sale.

1. **Given** a new owner eligible under the existing subscription rules, **when** they register and create a company, **then** the same account and company are available on mobile and web. Ineligible creation follows the existing subscription rules. (FR-002)
2. **Given** a valid branch-scoped invitation, **when** a new invitee confirms a new password or an existing invitee proves their current password, **then** the intended access becomes available to that account. (FR-003–FR-004)
3. **Given** accounts with zero, one or multiple eligible contexts, **when** they sign in or switch context, **then** the app requests a selection only where there is a choice and exposes only current, authorized work. (FR-005–FR-006)

### User Story 2 - Complete and recover a sale (P1)

As a cashier, I want to open my shift, ring up a sale and know whether payment was recorded when the connection drops, so I can avoid collecting twice.

**Why this priority** — An uncertain outcome can cause duplicate collection, stock movement and incorrect shift balances.

**Independent test** — Use a seeded branch, register, cashier and catalog. Open a shift, complete a sale with each configured tender type, interrupt a confirmation, then count and close the shift. Use an authorized supervisor and a separate unpaid cart to test sell-permission revocation.

1. **Given** an authorized cashier with an open shift, **when** they confirm a valid sale, **then** the invoice, stock and shift reflect one sale and the accepted tender amounts. (FR-008, FR-011–FR-013)
2. **Given** a lost confirmation response, **when** the app reconnects, **then** it automatically checks the outcome of that same operation and prevents repeat collection while the outcome is unresolved. (FR-009–FR-010)
3. **Given** a cashier with an unpaid cart, **when** sell permission is revoked, **then** the cart is locked and review is limited to an authorized supervisor in the same branch. (FR-007)

### User Story 3 - Reverse a sale within the original tender limits (P1)

As a staff member with return permission, I want to find an invoice and make a linked full or partial return so that payment, stock and shift records stay accurate.

**Why this priority** — A return affects money, stock and the original invoice.

**Independent test** — Seed a paid invoice and a prior partial refund. Use accounts with and without return permission to exercise invoice lookup, full and partial returns, and a refund that exceeds the original tender's remaining amount.

1. **Given** an eligible invoice, **when** authorized staff confirm a valid full or partial return, **then** it links to the original invoice and reflects the permitted remaining amount per tender. (FR-013–FR-014)
2. **Given** an out-of-scope invoice, missing permission or an amount above the refundable balance, **when** staff attempt the return, **then** the server refuses it without creating a refund or changing stock or money records. (FR-006, FR-014)

### User Story 4 - Run the workflows for my business activity (P2)

As a staff member, I want my business's daily work available on mobile so I can serve customers away from the desktop.

**Why this priority** — Each activity has workflows beyond generic checkout.

**Independent test** — Seed one authorized workspace per activity with the relevant catalog, table, appointment, work order or vehicle fixtures. Demonstrate each activity independently using its own data.

1. **Given** a retail or supermarket workspace, **when** a cashier rings a quick sale, **then** they can issue its receipt. (FR-015, FR-019–FR-020)
2. **Given** a restaurant workspace, **when** staff enter dine-in, takeout and delivery orders, **then** they can manage tables, route and manage kitchen work, manage delivery and split an eligible bill. (FR-016)
3. **Given** a salon, workshop or dealership workspace, **when** authorized staff perform the supported activity workflow, **then** the appointment, work order or vehicle sale appears in the same business records used on web. (FR-017)

### User Story 5 - Manage staff, stock and customer balances (P2)

As an authorized manager or operator, I want to perform daily oversight and operational work from a phone or tablet.

**Why this priority** — Managers and staff need to settle routine branch work without returning to a desktop.

**Independent test** — Seed authorized and restricted users, stock, a customer balance and recorded sales in two branches. Use those fixtures to demonstrate role and branch changes, reports, stock work and debt collection without completing a new sale.

1. **Given** the required permissions, **when** a manager reviews role permissions, updates eligible staff assignments or opens a branch/day report, **then** the app shows the resulting access or the relevant sales, shifts and invoices. (FR-003, FR-018)
2. **Given** permitted catalog, stock and customer records, **when** staff maintain prices, count or move stock, or collect customer debt, **then** the shared records reflect the action and collection produces a receipt. (FR-013, FR-018–FR-020)

### User Story 6 - Use and install the app on supported devices (P2)

As a phone or tablet user, I want a touch-friendly app in my language and theme that can use my supported scanner and printer, and that I can install through the approved mobile release channel.

**Why this priority** — Device fit, usable peripherals and reliable upgrades determine whether staff can use the app on shift.

**Independent test** — Use existing invoices and kitchen tickets on Android and iOS phones and tablets. Check installation and upgrade on the planned channels, app-icon appearance, both languages and themes, scanning, and printing without new transactions.

1. **Given** a supported device and a configured peripheral, **when** staff scan an item or print a document, **then** the app recognizes the item or delivers the correct document and destination without duplicating business work. (FR-019–FR-021)
2. **Given** the device locale, saved account preference and display settings, **when** a user launches or adjusts the app, **then** language, direction, touch layout and theme follow their effective choices. (FR-022–FR-024)
3. **Given** an approved release candidate and the relevant channel access, **when** a user installs or upgrades, **then** the app launches and can reopen the same PosPay account and live records. (FR-025–FR-028)

### Edge Cases

- A revoked account, company, branch or permission invalidates stale screens, links, actions and cached data on the next server validation. Account or context switching hides records from the prior context.
- If connectivity drops before confirmation, the cart stays a local draft. If it drops during confirmation, the app resolves the existing operation before allowing any further collection for it.
- An external terminal may show success while the app cannot determine the transaction outcome. This needs authorized manual review when its status remains unresolved. Payment must not be collected again in the meantime.
- A printer may accept a job before its connection drops. An uncertain print outcome is shown to staff and does not automatically send a second copy. A deliberate reprint is marked.
- Subscription ineligibility, denied device permissions and unsupported hardware must give a usable explanation. Camera denial leaves keyboard scanning or manual item entry available.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001 — Platforms and shared work.** The app MUST launch for Android and iOS together on phones and tablets, using the same PosPay accounts and live business records as the web. Supported workflows MUST retain familiar web behavior adapted for touch and provide native camera, printing and secure storage capabilities. All existing business roles may use mobile within their permissions. Platform super-admin functions are outside mobile scope.
- **FR-002 — Owner onboarding and sign-in.** Owners MUST be able to register with email and password and then create a company under PosPay's existing subscription eligibility and billing rules. Existing users MUST be able to sign in with their existing email and password. Email and password are the only sign-in method. Every account MUST be able to reset its password via an email link.
- **FR-003 — Staff access and contact details.** An authorized manager MUST be able to inspect the actual permissions of the role being assigned, assign only branches they are allowed to assign and then send an email invitation. Managers with the appropriate scope MUST be able to set or omit a contact number for themselves or staff. Phone-number login is deferred until number verification is supported.
- **FR-004 — Invitation acceptance.** On first login from the invitation link, a new invitee MUST choose a password and enter it twice with matching values. An existing PosPay user MUST prove their current password through the invitation flow without a password reset. A mismatched password, invalid invitation or wrong account MUST grant no membership.
- **FR-005 — Context and landing.** The app MUST ask the user to choose a company or branch only when more than one authorized option exists at that level. A sole eligible option is selected automatically. An authorized cashier lands in POS, a manager with summary access lands on the permitted summary, other users with workspace access land in their permitted role workspace, and users with no operational access land in account only.
- **FR-006 — Scope, sessions and private data.** The server MUST enforce current tenant, company, branch and action permissions for all mobile reads, writes and direct URLs. Revoked or expired access MUST be denied on the next server validation. Sign-out and user, company or branch switches MUST hide previous-context screens and cached data from the new context, including via back navigation. The app MUST protect persisted session credentials and private local data using native secure storage capabilities.
- **FR-007 — Unpaid cart after sell revocation.** When a cashier loses sell permission, an unpaid cart MUST be locked against cashier editing or checkout. Only a currently authorized supervisor for the same branch may review it. This rule applies when access is revalidated after reconnecting.
- **FR-008 — Local drafts and confirmation.** Mobile offline use MUST be limited to a local, unconfirmed draft, including in restaurant workspaces where web station 006 applies. Offline operations cannot collect payments, confirm sales, issue final invoices or receipts, send kitchen work or queue business writes for later replay. Before confirmation the server MUST revalidate current permission, prices and stock. Material changes require review before confirmation, and invalid access or stock blocks confirmation.
- **FR-009 — Ambiguous confirmation.** After an interrupted confirmation, the app MUST automatically check the same operation when it reconnects and show its authoritative outcome when available. It MUST block repeat collection while the outcome is uncertain and prevent duplicate transaction effects from retries, repeated taps or reconnects, including invoices, tender records, cash movements, stock, ledger and automatic business print or kitchen work as applicable.
- **FR-010 — Unresolved external payment.** If an externally collected payment cannot be resolved when the confirmation outcome is checked, the app MUST flag it for authorized manual review, preserve the available reference and block repeat collection on that operation until it is resolved.
- **FR-011 — Registers and shifts.** Authorized staff MUST be able to open, count and close shifts according to the existing web rules. Cash movements require an open shift. The expected drawer amount reflects cash actually kept, accounting for change and cash returns, and each cash movement is counted once.
- **FR-012 — Tender recording.** At checkout, users MUST be able to record all tender types configured for the current workspace, including cash, KNET, card, credit (on account) and mixed tenders where configured. For externally taken payments, the app records successful completion and its reference. Initiating a payment-gateway transaction for a sale is outside scope.
- **FR-013 — Money correctness.** Sales, collection and refunds MUST use GCC currencies only, with KWD as the default. Monetary records retain exact scale-3 precision. Each line is rounded half-up to the currency minor unit (KWD, BHD and OMR at three decimal places, SAR, AED and QAR at two). The server MUST compute authoritative totals and refuse mismatches. Cash movements MUST post at most once to the ledger and exactly once when auto-posting is on. Customer overpayments go to Customer Advances and MUST NOT over-reduce the receivable.
- **FR-014 — Linked returns.** Users with applicable permission MUST be able to make full or partial returns linked to an in-scope original invoice. Cumulative refunds MUST stay within the amount received for each affected tender. Denied, invalid or repeated confirmations MUST NOT create duplicate or unauthorized money or stock effects.
- **FR-015 — Retail and supermarket.** Authorized staff in both activities MUST be able to make a quick sale and produce a receipt.
- **FR-016 — Restaurant.** Authorized staff MUST be able to handle dine-in and takeout orders, manage tables, route kitchen items and manage kitchen work, manage delivery orders and split a bill under the existing restaurant rules.
- **FR-017 — Salon, workshop and dealership.** Salon staff MUST be able to create and edit appointments, sell services and products, and link a service invoice to its appointment and performer. Workshop staff MUST be able to open, execute and invoice work orders. Dealership staff MUST be able to maintain vehicle files and make a vehicle sale. Each action is permission-scoped and updates the same business records as web.
- **FR-018 — Day-to-day operations.** Authorized users MUST be able to manage team roles and branch assignments, view sales and shift reports by branch and day and inspect invoices, create and edit catalog items and prices, inspect balances by warehouse, count, adjust and transfer stock, create and edit customer profiles, view purchase history and customer statements and collect debt with a receipt. Purchase and manufacturing workflows and editing customer credit limits or blocking settings are deferred. The specified workflows define first-release coverage. Full web parity is outside scope.
- **FR-019 — Item entry.** Users MUST be able to enter items using the native camera, a compatible external keyboard-mode scanner or manual entry. An unreadable barcode or denied camera access MUST leave the other supported input methods usable.
- **FR-020 — Print paths and routing.** Users MUST be able to print using compatible 58 mm and 80 mm LAN ESC/POS thermal printers, compatible Bluetooth printers, system printing including AirPrint, and PDF output. Receipts and kitchen tickets MUST support automatic or manual printing according to branch settings and destination. Reprints MUST be marked and MUST NOT repeat business effects. Ambiguous printer delivery MUST NOT trigger an automatic duplicate print job.
- **FR-021 — Embedded Android POS peripherals.** Integrated Android POS printers and scanners require physical certification per model before they can be claimed as supported. Model-specific certification MUST NOT block delivery to supported Android and iOS phones and tablets.
- **FR-022 — Language and regional formats.** On first use, the device locale selects Arabic or English with Arabic as fallback. A saved account language takes precedence once available, and the user's manual choice can update that preference. Every mobile screen MUST work in Arabic RTL and English LTR with translated UI text, Latin digits and Gregorian dates, following the tenant's date, clock and time-zone settings.
- **FR-023 — Layout and theme.** Every new or changed mobile screen MUST work at 390, 820, 1024 and 1440 px in both layout directions without horizontal page scrolling. Phone and tablet touch targets MUST be at least 44 px, including at 1024 px. Phone tables MUST keep all columns and scroll within the table when needed, using smaller text. Theme MUST follow the system by default and offer manual Light and Dark choices.
- **FR-024 — Brand assets and launcher appearance.** The app MUST use the simpler P as its launcher icon and the patterned P with the PosPay wordmark for welcome and login. The mobile launcher artwork MUST have a transparent foreground around the retained inner artwork and MUST NOT bake in any background tile, including the original cream rectangle. Platform-required masks, backplates and opaque compositions are permitted. Actual wallpaper transparency is outside the requirement. The original brand assets MUST be preserved. Verify the installed home-screen appearance on both platforms in light and dark modes.
- **FR-025 — Android signing.** Android release signing MUST use a new owner-controlled signing key, stored and backed up outside the repository. Key material MUST NOT be committed or disclosed.
- **FR-026 — Android distribution.** From the first approved Android release, a signed APK and its checksum MUST be publicly available through a stable latest-release reference on GitHub Releases for `lolotam/POSPAY_NEW`. Verify clean installation and in-place signed upgrade on supported Android phones and tablets. When a newer approved Android version is available, the app MUST show a non-blocking notice and offer a trusted download link. Installation is optional and user-confirmed; deferral MUST NOT interrupt an invoice or shift.
- **FR-027 — iOS distribution.** The first iOS channel MUST be TestFlight for iPhone and iPad, subject to verified signing and build access. Verify installation and upgrade on both device classes. Public App Store distribution is deferred.
- **FR-028 — Release authority.** Publishing, uploading release assets or builds, new spend and production actions MUST wait for separate explicit owner approval. Release preparation and review convey no authorization for those actions.

### Development and release criteria (FR-028)

**Development:** Each platform requires its own foundation checks, native build and virtual-device execution to start module work. Android does not wait for Mac access. Missing physical devices do not block coding. Each slice retains its own dependencies, independent tests and reviews.

**Final release:** Each platform candidate must additionally pass physical phone and tablet checks on that platform, required printer and scanner tests, security and financial checks, signing and upgrade verification, and applicable delivery gates. A development pass is not approval to upload, publish, spend or change production. Model-specific embedded peripheral certification remains separate under FR-021.

### Key Entities

- **PosPay account, membership and invitation** — A shared identity, invited role and assigned company/branch access, with a saved language preference and optional contact details.
- **Mobile session** — An opaque mobile-only credential kept by native secure storage. Server-side session state identifies the account and permits current authorization and revocation checks for each scoped operation.
- **Company, branch and subscription eligibility** — The business scope a user may select, its branches and the existing eligibility to create or activate a company.
- **Register, shift, draft and confirmation** — A cashier's branch-scoped work, including local unpaid items, authoritative confirmation outcome and any unresolved operation awaiting review.
- **Invoice, tender, return and customer balance** — Linked business records for the sale, amounts received, refunds, receivables and advances.
- **Activity records** — Catalog items and stock, restaurant tables and kitchen or delivery orders, salon appointments, workshop orders and dealership vehicle files.
- **Print destination and job** — A branch's intended receipt or kitchen output and its delivery or reprint state.
- **Distribution artifact** — A signed build delivered through the approved channel, with a published APK checksum for Android.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001** — The acceptance runs cover Android phone, Android tablet, iPhone and iPad. All four device classes use the same account and see the same authorized records as web. Both platforms meet the same first-release scope.
- **SC-002** — All configured role cases pass, including all four landing outcomes. Across two companies and two branches, direct URLs, revocation and switching tests disclose zero unauthorized records and permit zero unauthorized writes.
- **SC-003** — For each confirmation scenario (disconnect before submission, disconnect after recording, repeated retry, and unresolved external payment), acceptance shows zero duplicate collections, invoices, tender records, stock movements, ledger effects and automatic jobs. Each confirmed cash movement is counted once.
- **SC-004** — All five named tender cases and all six GCC currencies pass the applicable money checks. Both full and partial returns respect the balance of each original tender. Closing counts match the shift's expected cash or show the actual variance under existing rules.
- **SC-005** — Acceptance demonstrates every listed activity workflow across all six activities and each daily-operations category, including testing at least one denied action in each category.
- **SC-006** — Every changed screen passes all eight width-and-direction combinations. Phone and tablet targets measure at least 44 px, including at 1024 px. Both platform icons pass light and dark home-screen checks. All listed print and entry paths pass on compatible equipment, with no duplicate business effect from any reprint or interrupted print attempt.
- **SC-007** — After authorization and access verification, clean installs and upgrades pass on all four device classes. The approved public APK checksum matches the signed file from the stable latest-release reference.

## Assumptions

### Owner decision record

| Date and source | Decision | Trace |
| --- | --- | --- |
| 2026-12-27, owner (card) | Android and iOS together for phones and tablets, with shared web accounts and live data, touch adaptation and native device capabilities. Existing business roles participate. Platform super-admin is excluded. | FR-001 |
| 2026-12-27, owner (card) | Owner registration followed by eligible company creation, permission and branch review before email invite, separate new and existing invitee password flows, email-only sign-in and recovery, optional contact numbers and deferred phone login. Select eligible context only when needed and apply role-based landing and current scope. | FR-002–FR-007 |
| 2026-12-27, owner (card) | Local drafts only offline. Revalidate on confirmation, recover the same operation after interruption, and route unresolved external payments to manual review. Use web shift behavior, configured tenders, external payment recording, GCC money and permission-based linked returns. | FR-008–FR-014 |
| 2026-12-27, owner (card) | Cover all six activity workflows and the listed team, reporting, stock and customer tasks. Defer purchases, manufacturing and changing credit limits or blocking settings. Full web parity is outside scope. | FR-015–FR-018 |
| 2026-12-27, owner (card) | Use camera, external scanner or manual item entry, specified print routes and branch rules, and physical certification per embedded Android model. Support both directions, required widths, phone/tablet touch sizing, language and theme choices. Use the simpler P launcher icon and patterned P plus PosPay for welcome and login. | FR-019–FR-024 |
| 2026-12-27, owner (message) | The app icon should appear without a background on mobile home screens. | FR-024 |
| 2026-12-27, owner (card) | Use owner-controlled signing and a signed public Android APK with checksum from the first approved release and a non-blocking update prompt with optional installation. TestFlight serves iPhone and iPad. Public App Store distribution is deferred. Any publish, upload, spend or production action needs later explicit approval. | FR-025–FR-028 |
| 2026-12-27, owner (message) | Adopt Capacitor V1.0 with a mobile-specific touch UI and native plugins, keeping the approved scope. Proceed through Spec Kit into parallel implementation; this is not release approval. | FR-001, FR-006, FR-008, FR-019–FR-028 |
| 2026-12-28, owner (message) | Separate development from final release. Replace the physical-device prerequisite for 037-B with software, build and virtual-device checks. Retain physical verification for release and separate publication approval. | FR-028, SC-001–SC-007 |
| 2026-12-28, owner (message) | Finish Android first and publish only the final tested, signed APK and SHA-256 on GitHub Releases after all Android gates. Defer iOS until Mac access; do not treat it as passed. | FR-025–FR-028 |
| 2026-12-28, owner (message) | An independently verified Android prerelease may precede the final release. It must use the live approved service, pass phone and tablet emulator checks, be release-signed and published explicitly as a GitHub prerelease with SHA-256. No QA or debug build. Physical acceptance remains mandatory for final release. | FR-025, FR-026, FR-028 |

### PM assumptions and dependencies

Mobile access to company data requires a verified account link. Staff who only have legacy company credentials complete the invitation and account-link flow before using that company on mobile. No role is excluded by this prerequisite.

| Date and source | Working assumption or dependency |
| --- | --- |
| 2026-12-27, PM | Use a transparent foreground without the source rectangle. A platform may require a separate backplate or an opaque final icon; verify actual home screens, not just exported art. |
| 2026-12-27, PM | Existing web subscription rules, role and branch permissions, money rules and activity behavior are the reference for shared workflows. Their availability in the target environment must be verified during planning. |
| 2026-12-27, PM | An acceptance run needs non-production accounts, an invitation/reset inbox, scoped live-data fixtures, test terminals or known external references, compatible peripherals and the four device classes. Use physical devices for home-screen, peripheral and installation checks. |
| 2026-12-27, PM | Apple Developer Program membership was stated. Signing and build access for TestFlight are unverified. Verify access before promising an upload or external availability. |
| 2026-12-27, PM | The owner supplies or controls release credentials and the backup outside the repository. Prepare channel checks separately from approval to publish, upload, spend or change production. |

The [acceptance matrix](acceptance.md) maps scenarios to the functional requirements.
