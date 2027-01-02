# Salon • testing and repair field guide | دليل اختبار الصالون وإصلاح الأعطال

Follow the owner [core status and four journeys](../../../../SALON-CORE-STATUS.md) with the browser and tools available in Codex, Claude Code or T3. Reuse applicable evidence, test missing behavior and keep device, appearance and nonessential performance acceptance for its later stage.

[Start](#start) · [17 phases](#phases) · [Login](#login) · [Tools and models](#tools) · [Evidence and fixes](#fixes) · [Delivery](#delivery) · [All source tasks](#tasks) · [Execution queue](#units) · [Requirements](#rules) · [Scenarios](#scenarios) · [Tests](#tests) · [API](#api) · [Runs](#runs)

<a id="start"></a>
## Start with a safe working day

**28 December 2026.** Main at inspection was [4a701e2c](https://github.com/lolotam/POSPAY_NEW/commit/4a701e2c2acf4fe57953a9cdb2b7e7fad9e70672). 12 phases partial, five held, 0/17 signed off, 0/68 acceptance checks recorded, 0/9 packages accepted. The financial concurrency test remains red. Keep production, real payments, payroll and migration operations outside this exercise.

**ابدأ هنا** — اختار المرحلة من الجدول. افتح الرابط بصلاحية مناسبة، وسجّل النتيجة الفعلية بعد إعادة تحميل الصفحة. استخدم شركة تجريبية معزولة وبيانات وهمية. ما تدخلش بيانات حقيقية ولا تبعت رابط دفع. أي خطوة مش متاحة تسجّلها مع سبب التعطّل.

1. Confirm an isolated tenant, candidate SHA, outbound denial, resettable test data, business date, time zone, branch and role. A hostname, successful login or green CI alone cannot establish isolation. Until confirmed use links for navigation only. Do not change a real business.
2. Use the six early walkthroughs 01, 02, 03, 04, 07 and 13. Prepare the roster in 10 before testing appointment availability. Add 05, 08, 09 and 10 once prerequisites exist. Finance 06, 11 and 12 needs a controlled build with the relevant corrections. Use 00 to reconcile evidence and 14–16 for final acceptance.
3. Keep records in the [existing activity log](WORK-LOG.md), [run ledger](SALON-TESTING.md), [finding register](SALON-DEFECTS.md) and [decision record](SALON-ACCEPTANCE.md). Use a private working copy for check marks. A blank box is a procedure to execute, never a claim that a feature is absent. Case suffixes below locate steps within existing contracts.
4. For a failure, keep the first reproduction, save sanitized evidence, isolate the cause, add a failing regression, correct only the verified fault, then repeat independently. A failed financial or isolation assertion stops affected writes. Continue unrelated read-only checks.

### Reusable fixture

| Object | Example in disposable data | Control |
|---|---|---|
| Tenant and staff | Salon QA, branches A and B, second isolated tenant, Sara and Mona | Owner, manager, receptionist, cashier, employee, accountant and branch-limited identities in distinct sessions |
| Customers | Synthetic A and B, no real phone or mailbox | Same display name in second tenant and a branch-restricted control |
| Services | Cut 10.000 KWD / 30 min, colour 25.000 / 60, nails 15.000 / 45 | 10-minute preparation gap on cut, inactive service, shampoo SKU 5.000 with counted stock |
| Finance | Trial plan 20%, deposit 3.000, gift issue 10.000 | Explicit fee/tax settings, synthetic drawer and accounts, no live gateway or notifications |
| Clock | Roster 09:00–17:00 local time with normal working days | Overnight shift on another day, approved absence, location denial, expired QR |

Use a unique run suffix. Save original counts and balances. Change one variable at a time. For retries keep the same operation identity, then compare with a genuinely new operation. Cleanup is limited to disposable fixtures through their approved teardown. Never erase live records or rewrite journals.

<a id="login"></a>
## Login and access

[Website](https://www.pospay.systems/) · [Salon](https://www.pospay.systems/salon) · [Account sign-in](https://app.pospay.systems/login) · [Register](https://app.pospay.systems/register) · [Companies](https://app.pospay.systems/account) · [Create salon](https://app.pospay.systems/account/companies/new?type=salon)

Tenant links below use the example host supplied for navigation. Substitute the authorized QA host when appropriate. Company screens use the subdomain without the internal /c/[slug] prefix. For salons use /service-appointments, /settings/commission-plans and /settings/salon-statements. Legacy /appointments, /settings/commissions and /my/commissions may be deliberately denied. Features depend on subscription, company type and grants. Record the expected access before testing a denial.

- [ ] Have the operator sign in privately or request a private secret card only when necessary. Keep passwords, OTPs, tokens, cookies, session state, account IDs, customer details and private screenshots out of Git, model prompts, PRs and chat. Pause recording during login.
- [ ] Start a clean profile per actor. Confirm the company, active branch, date, language and role after redirect. Reload, navigate back, expire the session, sign out, then test the old deep link. No cross-session data should reappear.
- [ ] Test invalid credentials once with a designated dummy account. Expect a safe error and no authenticated data. Exercise disabled staff, a revoked grant and a branch-limited user with approved fixtures only. Check server responses and persistent state as well as menu visibility.
- [ ] Reuse [E2E fixtures](../../../../e2e/fixtures/auth.ts) and [Playwright configuration](../../../../playwright.config.ts). Exercise loginAsTestUser for UI and loginViaApi for setup, then tenantUrl for scoped routes. API login cannot certify the UI login journey. Use [smoke](../../../../e2e/tests/smoke/auth.spec.ts), [registration](../../../../e2e/tests/ui-workflows/00-register-login.spec.ts) and [API authentication](../../../../e2e/tests/critical/api-auth.spec.ts) as separate controls.

<a id="tools"></a>
## Tools, MCP and model choices

The session inventory is a capability list. Check access, tool visibility, privacy and existing quota in the chosen session. Browser profiles may be separate. No new accounts, spend or production access are implied.

| Use | Available path | Evidence or limit |
|---|---|---|
| Guided walkthrough | T3 Preview first. Check preview_status, open or select the authorized tab, snapshot, act, wait, resize, verify and record where permitted | Keep operator control. Use one writer per session. T3 profiles need individual sign-in. |
| Repeated journeys | Playwright test runner and Playwright MCP when permitted | Save locators by role/label, assert post-refresh state and side effects. Use existing steps in CI. |
| Diagnosis | Chrome DevTools MCP where supported | Inspect console, network, timing, CSS, traces, memory and Lighthouse. Compare the same seed and build. Never log authorization or sensitive bodies. |
| Devices | T3 device_list, device_open and device_screenshot | Android phone and tablet emulators seen. iOS simulator unavailable on this Windows host. Camera, real GPS and physical timing need devices. |
| Code and data | Git, TypeScript, ESLint, Jest, PGlite, PostgreSQL 18.7, project migration checks | Use sandbox fixtures only. Native concurrent connections are required to prove lock ordering. |
| Team and delivery | T3 task and thread controls, PR read, checks, CI logs, Cockpit for supported saved quotas, GitHub Actions | No automatic admission, issue publication or expenses. Separate code authors and reviewers. Read-only Dokploy metadata only when specifically authorized. |
| Optional automation | Existing POSPAY MCP/runner tools | Live authenticated writes are unproven here. Interactive work uses the [existing workflow](../../../../agents/shared/WORKFLOW.md) without requiring a broker. |

<details>
<summary>Browser and diagnostic tool inventory for this session</summary>

**Playwright MCP** (25)

`browser_click`, `browser_close`, `browser_console_messages`, `browser_drag`, `browser_drop`, `browser_emulate_media`, `browser_evaluate`, `browser_file_upload`, `browser_fill_form`, `browser_find`, `browser_handle_dialog`, `browser_hover`, `browser_navigate`, `browser_navigate_back`, `browser_network_request`, `browser_network_requests`, `browser_press_key`, `browser_resize`, `browser_run_code_unsafe`, `browser_select_option`, `browser_snapshot`, `browser_tabs`, `browser_take_screenshot`, `browser_type`, `browser_wait_for`.

**Chrome DevTools MCP** (38)

`click`, `close_page`, `drag`, `emulate`, `evaluate_script`, `fill`, `fill_form`, `get_console_message`, `get_css_styles`, `get_devtools_comments`, `get_network_request`, `handle_dialog`, `hover`, `lighthouse_audit`, `list_console_messages`, `list_network_requests`, `list_pages`, `navigate_page`, `new_page`, `open_devtools`, `performance_analyze_custom_track`, `performance_analyze_insight`, `performance_start_trace`, `performance_stop_trace`, `press_key`, `resize_page`, `resolve_devtools_comment`, `reveal_in_devtools`, `screencast_start`, `screencast_stop`, `select_page`, `set_logpoints`, `take_heapsnapshot`, `take_screenshot`, `take_snapshot`, `type_text`, `upload_file`, `wait_for`.

**T3 Preview** (12)

`preview_act`, `preview_dialog`, `preview_evaluate`, `preview_navigate`, `preview_open`, `preview_recording_start`, `preview_recording_stop`, `preview_resize`, `preview_set_appearance`, `preview_snapshot`, `preview_status`, `preview_wait_for`.

**T3 device tools** (4)

`device_close`, `device_list`, `device_open`, `device_screenshot`.

**T3 PR and CI** (9)

`pull_request_create`, `pull_request_list`, `pull_request_merge`, `pull_request_read`, `pull_request_respond`, `pull_request_review`, `pull_request_update`, `ci_logs`, `ci_rerun`.

Use only the necessary authorized subset. Raw script execution, heap snapshots and network bodies may expose sensitive data. A listed command does not grant permission. Use private request_secret only when a private login is required. No agent session inherits authentication by assumption.

</details>

### Task routing

Use [model pool](../../../../agents/shared/MODEL-POOL.json), [routing](../../../../agents/shared/MODEL-ROUTING.md) and [delivery policy](../../../delivery-pipeline.md). PM coordinates. Agent 1 covers D2/T4 new work, Agent 2 covers D1/T1/T2/T3 existing behavior. T1 rechecks history, T2 checks existing flows, T3 independently tests D1, T4 independently tests D2. Never self-approve. The role listed against a unit is a planning assignment.

| Provider and model | Suggested bounded use |
|---|---|
| OpenCode · zai-coding-plan/glm-5.3-flash | Default delegated checks at High under the owner preference. Verify tool support first. |
| OpenCode · opencode-go/glm-5.3-flash | Same family alternative only when allowed by the active pool and account. |
| OpenCode · opencode-go/deepseek-v4.1-flash | Eligible debugging and implementation, or independent test design outside its implementation family |
| Claude-compatible · glm-5.4 | Difficult fixes and plan analysis at High within approved routing |
| Codex · gpt-6.2-sol, gpt-6.3-astra | Multi-step investigation, coordination, scoped checks and eligible independent review |
| Antigravity · gemini-4-neon | Cross-family review, QA where tools and data handling are approved |

The policy also names gemini-pro-orchestrator-neon, gemini-4-hydrogen and gemini-helium for specific roles. Confirm current eligibility before use. Do not auto-select GPT-6.2 Astra, anonymous/free routes, unapproved providers or paid upgrades. Medium by default, High maximum, preserve mandatory High and Fast or the approved provider-managed speed. Different providers of GLM are one family. On quota exhaustion preserve evidence, stop the prior writer and hand off once. No price ranking follows from a catalog. Run repeatable Playwright checks without per-click inference. Send minimal sanitized failures for diagnosis.

### Reproduction commands

Read [testing](../../../engineering/TESTING.md), [quality gates](../../../../agents/shared/QUALITY-GATES.md) and the relevant suite first. Use an isolated environment with test credentials supplied outside Git. Verify database destination, setup and teardown ownership and network isolation before invoking a test. Do not point setup at a public host. Check the matching Playwright project using --list. A zero-match run is not a pass.

~~~text
git status --short --branch
git rev-parse HEAD
python -B docs/management/execution/check_docs.py
npx playwright test --list
npm run test:e2e:smoke
npx playwright test e2e/tests/service-appointments.spec.ts --workers=1 --trace retain-on-failure
npx playwright show-report
npx jest --runInBand --runTestsByPath src/lib/commissions/engine/__tests__/invoice-discount.test.ts
npx tsc --noEmit --incremental false -p .
npx eslint .
npm run validate:migrations
~~~

Playwright defaults to TEST_BASE_URL or localhost:3000, one worker, list and HTML reports, screenshot only on failure, video retained on failure, trace on first retry, two retries on CI and zero locally. A first local failure may have no trace. Enable a focused trace for safe fixtures. Keep raw traces, screenshots, network logs, videos and reports private. Redact identifiers before sharing excerpts.

<a id="fixes"></a>
## Evidence and repair loop

For each applicable UI case run Arabic RTL and English LTR with the same fixtures at 390, 820, 1024 and 1440 px. Cover empty, loading, denied, invalid input, cancel, double click, success, refresh, browser back, unsaved edits, retry and stale forms. Check keyboard, focus return, touch targets, screen reader labels and errors, contrast, large rows and scrolling. Inspect console and network, request count, HTTP status, accessibility, storage after logout, transfer size, route JS and cold/warm latency. Compare with the approved budget or record the delta for a decision.

1. Record the exact base, tested head, browser, test role and environment. Reproduce against the baseline where safe. Distinguish historical, newly introduced, fixture failure and unconfirmed suspicion.
2. Define a failing case with the independent test author. Run the positive, rejection, boundary, race, retry and rollback paths. For money check exact currency precision, both sides of every voucher and unchanged balances on refusal.
3. Confirm file ownership. Fix the smallest cause, retain the regression and verify adjacent consumers. Preserve tenant and branch filters, grants, transaction order, idempotency and audit records. Never relax assertions to obtain green.
4. Independent QA repeats the original case and a negative control on the candidate. Use PASS, FAIL, BLOCKED, NOT RUN or INCONCLUSIVE. Document any N/A. FIXED is an implementation claim. VERIFIED requires independent evidence. DONE requires the applicable acceptance and integration.
5. On failure link the existing defect or file a local record. Reopen with steps and evidence. Follow applicable CI, reviews and approval before integrating. Stop affected financial actions on imbalance. Do not auto-revert other work.

~~~text
Run ID / phase / original task / execution unit / requirement / case
Date, time zone, start, end, duration / actor, model, provider / role / reviewer
Base SHA / candidate SHA / integrated SHA / branch / clean or patch digest
Environment / locale / viewport / browser or device / fixture code / preconditions
Steps / expected outcome / observed UI, API, database and GL / result / skips and reason
Sanitized console, HTTP status, screenshot, video, trace, timing and cleanup references
Defect ID / severity and impact / reproducible baseline / developer / proposed correction
Fix commit / independent retest and control / PR / CI / remaining hold / owner decision / next step
~~~

<a id="phases"></a>
## Phase selector

Read each row as a procedure. Historical paths count at least one file pass in the original run batch. The same file can support several phases. Primary source tasks count once. Shared rows inherit requirements without duplicating IDs.

| Phase | Lead | Source checked | Earlier file passes | State |
|---|---|---:|---:|---|
| [00 Evidence and ownership • مراجعة الأدلة](#p00) | PM | 14/14 | 3/4 | PARTIAL |
| [01 Company setup • إعداد الصالون](#p01) | Agent 2 / T2 | shared | 14/14 | PARTIAL |
| [02 Services and customers • الخدمات والعملاء](#p02) | Agent 2 / T2 | shared | 5/5 | PARTIAL |
| [03 Staff files • ملفات الموظفين](#p03) | Agent 2 / T2 | 0/86 | 23/23 | PARTIAL |
| [04 Appointments • الزيارات](#p04) | Agent 2 / D1 + independent T3 | 40/50 | 19/19 | PARTIAL |
| [05 Waitlist and deposits • الانتظار والعربون](#p05) | Agent 2 / T2 | 91/95 | 49/50 | HELD |
| [06 POS, gifts and settlement • الكاشير والهدايا](#p06) | Agent 2 / D1 + independent T3 | 10/10 | 6/6 | PARTIAL |
| [07 Commission engine • العمولات](#p07) | Agent 2 / T2 | shared | 70/70 | PARTIAL |
| [08 Commission statements • كشوف العمولات](#p08) | Agent 2 / T2 | 0/57 | 74/75 | PARTIAL |
| [09 Attendance and location • الحضور والموقع](#p09) | Agent 2 / T2 | 165/184 | 73/75 | PARTIAL |
| [10 Shifts, leave and overtime • الورديات والإجازات](#p10) | Agent 2 / D1 + independent T3 | 79/84 | 111/114 | PARTIAL |
| [11 Payroll and advances • الرواتب والسلف](#p11) | Agent 2 / T2 | 37/77 | 27/27 | HELD |
| [12 Accounting • المحاسبة والتقارير](#p12) | Agent 2 / T2 | shared | 2/2 | PARTIAL |
| [13 UI, permissions and performance • الواجهة والصلاحيات](#p13) | Agent 2 / T2 | 22/22 | 14/14 | PARTIAL |
| [14 Integrated day • تجربة يوم كامل](#p14) | Agent 2 / T2 | 10/10 | 0/7 | HELD |
| [15 Physical acceptance • أجهزة فعلية](#p15) | Agent 2 / T2 + operator | 1/2 | 3/4 | HELD |
| [16 Closure • الإغلاق النهائي](#p16) | PM | 0/3 | 0/1 | HELD |

469/694 checked in source. 600 with historical implementation signals, 47 partial, 43 unresolved and four blocked. 161 unchecked rows have implementation evidence. 344/352 mapped test paths had at least one pass in the initial 41 runs. None of these ratios establishes integrated acceptance.

<a id="p00"></a>
## 00 · Evidence and ownership • مراجعة الأدلة

**SAL-P00-MAP** · PM · P2 · PARTIAL · SALQA<br>
Prerequisites — source snapshot<br>
Source — [04-SALON.md](../../../../docs/pospay/handoff/04-SALON.md) · 033:T006, 033:T009, 033:T013, 033:T014<br>
[Status](phases/00-discovery/STATUS.md) · [Tasks](phases/00-discovery/TASKS.md) · [Testing](phases/00-discovery/TESTING.md) · [Review](phases/00-discovery/REVIEW.md) · [Acceptance](phases/00-discovery/ACCEPTANCE.md) · [Top](#phases)

**Success condition.** Match nine task files to registry units and original line numbers. Retain substituted proof with its stated limits.

- [ ] **00.01 Snapshot** — Resolve all nine task sources, amendments and historical station records at the named revision. Compare file hashes after LF normalization and join every task to its unit. **Verify** — Drift is reported with path and revision. Six 033 checkbox changes stay separate from operational status.
- [ ] **00.02 Disposition** — Inspect 033 T006, T009, T013, T014, T032 and T068. Record the dated substitute or rerun and surviving condition. **Verify** — A checked historical row does not waive current operator, device, provider or review holds.
- [ ] **00.03 Negative control** — Compare a receipt for another head and a scenario linked only by package name. **Verify** — Neither earns a verified result. Escalate missing clauses to PM with source lines.

**Edge cases** — A checked replacement receipt cannot prove a fresh provider run or a live device.

**Recorded evidence** — Six source/registry differences. T006, T009, T013, T014, T032 and T068 carry historical disposition.

**Next check** — Cross-check the 96 source digests and retain the actual source evidence for each substitution. PM must disposition historical holds. No new feature inferred.

**Paths needing current evidence** — e2e/tests/salon/phase4-closure.spec.ts

**Source queue** — [Primary rows](#task0) · [Execution units](#units0)

<a id="p01"></a>
## 01 · Company setup • إعداد الصالون

**SAL-P01-ACCESS** · Agent 2 / T2 · P2 · PARTIAL · SALQA, HR<br>
Prerequisites — 00, account and tenant fixtures<br>
Source — [page.tsx](../../../../src/app/c/%5Bslug%5D/setup/page.tsx) · 033:T110, 011:FR-001<br>
[Status](phases/01-foundation-setup/STATUS.md) · [Tasks](phases/01-foundation-setup/TASKS.md) · [Testing](phases/01-foundation-setup/TESTING.md) · [Review](phases/01-foundation-setup/REVIEW.md) · [Acceptance](phases/01-foundation-setup/ACCEPTANCE.md) · [Top](#phases)

[/login](https://test-test.pospay.systems/login) · [/setup](https://test-test.pospay.systems/setup) · [/dashboard](https://test-test.pospay.systems/dashboard) · [/settings](https://test-test.pospay.systems/settings) · [/settings/branches](https://test-test.pospay.systems/settings/branches) · [/settings/staff](https://test-test.pospay.systems/settings/staff) · [/settings/role-permissions](https://test-test.pospay.systems/settings/role-permissions)

**Success condition.** Sign in via account, create a disposable salon, complete setup twice and compare defaults, roles and sidebar with a restricted second branch.

- [ ] **01.01 Onboard** — Use a disposable salon tenant. Save name, KWD, time zone and defaults, complete setup, refresh and sign back in. **Verify** — One company, correct salon menus, persisted settings and no duplicate defaults when resuming.
- [ ] **01.02 Branches** — Create A and B, assign limited staff to A, switch as owner, then disable the unused QA branch and reopen the editor. **Verify** — Authorized branches remain selectable after save and reload. Disabled branches cannot reappear as valid operational choices.
- [ ] **01.03 Entitlements** — Compare owner, cashier, receptionist and expired subscription fixtures. Try a bookmarked manager page as a limited user. **Verify** — No protected data or mutation after revocation, branch switch or expired entitlement.

**Edge cases** — Inactive subscription, disabled branch, copied deep link or foreign slug must not grant access.

**Recorded evidence** — setup02 and setupServiceAccess on 56d90481 cover seed, navigation, revocation, access and setup contracts. Browser roles still open.

**Next check** — Exercise owner, receptionist, cashier, disabled branch and direct URL denial in disposable tenants. Authenticated browser roles and setup fixtures. No confirmed product fix.

**Source queue** — [Primary rows](#task1) · [Execution units](#units1)

<a id="p02"></a>
## 02 · Services and customers • الخدمات والعملاء

**SAL-P02-CAT** · Agent 2 / T2 · P2 · PARTIAL · BOOK, COMM<br>
Prerequisites — 01, catalog, price and customer grants<br>
Source — [page.tsx](../../../../src/app/c/%5Bslug%5D/items/page.tsx) · 015:FR-001, 033:T110<br>
[Status](phases/02-services-customers/STATUS.md) · [Tasks](phases/02-services-customers/TASKS.md) · [Testing](phases/02-services-customers/TESTING.md) · [Review](phases/02-services-customers/REVIEW.md) · [Acceptance](phases/02-services-customers/ACCEPTANCE.md) · [Top](#phases)

[/categories](https://test-test.pospay.systems/categories) · [/items](https://test-test.pospay.systems/items) · [/customers](https://test-test.pospay.systems/customers) · [/settings/loyalty](https://test-test.pospay.systems/settings/loyalty) · [/settings/warehouses](https://test-test.pospay.systems/settings/warehouses) · [/stock-movements](https://test-test.pospay.systems/stock-movements)

**Success condition.** Create a timed service and customer in A. Check buffer, assigned staff, exact displayed price and repeated search before booking.

- [ ] **02.01 Catalogue** — Create hair and nails categories, three services and a tracked shampoo. Configure eligible staff, duration, price and buffer where exposed. **Verify** — Reopen the saved entry and compare search, appointment picker and POS. A service alone must not decrement the shampoo.
- [ ] **02.02 Validation** — Test blank required input, negative price, disabled service, unavailable employee and a stale editor after another price update. **Verify** — Errors identify the field or conflict. No invalid sale or silent stale overwrite. Preserve the accepted price policy.
- [ ] **02.03 Customer** — Create A, edit and search by name and test phone. Exercise a duplicate, a restricted profile, recorded history and a second tenant. **Verify** — Follow the approved uniqueness policy. The correct customer owns each visit. No foreign history or cross-branch customer selection.

**Edge cases** — Inactive service, unavailable staff and B-only customer must not enter A. Reopen stale price before save.

**Recorded evidence** — setup02 and setupServiceAccess on 56d90481 exercise catalog flags, authorization, request replay and customer policies. Browser privacy still open.

**Next check** — Test inactive service, unavailable staff, foreign customer and cross-branch access in list, edit and checkout. Signed-in test data. No verified new defect.

**Source queue** — [Primary rows](#task2) · [Execution units](#units2)

<a id="p03"></a>
## 03 · Staff files • ملفات الموظفين

**SAL-P03-FILE** · Agent 2 / T2 · P2 · PARTIAL · HR<br>
Prerequisites — 01, HR scope, isolated object storage<br>
Source — [access.ts](../../../../src/lib/staff-documents/access.ts) · 010:FR-001, 010:SC-001<br>
[Status](phases/03-staff-management/STATUS.md) · [Tasks](phases/03-staff-management/TASKS.md) · [Testing](phases/03-staff-management/TESTING.md) · [Review](phases/03-staff-management/REVIEW.md) · [Acceptance](phases/03-staff-management/ACCEPTANCE.md) · [Top](#phases)

[/hr](https://test-test.pospay.systems/hr) · [/hr/employees](https://test-test.pospay.systems/hr/employees) · [/hr/staff-documents](https://test-test.pospay.systems/hr/staff-documents) · [/settings/staff](https://test-test.pospay.systems/settings/staff) · [/settings/role-permissions](https://test-test.pospay.systems/settings/role-permissions)

**Success condition.** Upload two valid synthetic documents, renew one and check private access, expiry reminder and preserved other document.

- [ ] **03.01 Staff** — Create Sara and Mona with different grants. Associate login and branch, edit and disable a disposable staff record. **Verify** — Historical links survive. A disabled or out-of-scope employee cannot receive a new unauthorized assignment.
- [ ] **03.02 Documents** — Upload synthetic PDF and image, verify metadata, renew with new expiry, replace and delete test copies. Try invalid type and over-limit files. **Verify** — Only authorized current versions are accessible. Denied uploads leave no partial record. Retain audit evidence without personal files.
- [ ] **03.03 Reminders** — Use expired, due today and future documents. Run the sanctioned scheduler in a sandbox twice and inspect delivery to a fake sink. **Verify** — Due and renewed records follow the configured schedule without duplicate notifications. Verify storage separately from mock checks.
- [ ] **03.04 Permissions** — Revoke HR during read and race deletion with retrieval. Compare identical names in different tenants. **Verify** — No late access grant, public storage URL or cross-tenant document exposure.

**Edge cases** — Revoke HR, change company, race removal with download and reject invalid media. Do not attach private objects.

**Recorded evidence** — SALON413 is shared with attendance. staff03gl12 adds 295 staff checks in 15 files at 56d90481 including mock storage, expiry and cleanup.

**Next check** — Upload, renew, replace and delete synthetic documents. Deny revoked access and test reminder delivery and latency. Controlled storage, operator and scheduler receipts. Mock success cannot prove delivery.

**Source queue** — [Primary rows](#task3) · [Execution units](#units3)

<a id="p04"></a>
## 04 · Appointments • الزيارات

**SAL-P04-CLEAN** · Agent 2 / D1 + independent T3 · P1 · PARTIAL · BOOK<br>
Prerequisites — 02, 03, attendance calendar<br>
Source — [create.ts](../../../../src/lib/appointments/booking/create.ts) · 015:SC-002, 033:T104, 033:T105<br>
[Status](phases/04-appointments-booking/STATUS.md) · [Tasks](phases/04-appointments-booking/TASKS.md) · [Testing](phases/04-appointments-booking/TESTING.md) · [Review](phases/04-appointments-booking/REVIEW.md) · [Acceptance](phases/04-appointments-booking/ACCEPTANCE.md) · [Top](#phases)

[/service-appointments](https://test-test.pospay.systems/service-appointments) · [/attendance/roster](https://test-test.pospay.systems/attendance/roster) · [/customers](https://test-test.pospay.systems/customers) · [/items](https://test-test.pospay.systems/items) · [/pos](https://test-test.pospay.systems/pos)

**Success condition.** Race overlapping reservations and a work-order writer. Verify exactly one blocking interval survives, adjacent slots, rollback and idempotent retry.

- [ ] **04.01 Book** — Publish the roster from the UI. Schedule A with Sara at 10:00 for 30 minutes plus 10 minutes preparation. Confirm and reload. **Verify** — Verify 10:30 service end and 10:40 availability with the chosen setup. Compare staff calendar and agenda.
- [ ] **04.02 Conflict** — Try Sara at 10:15, during the buffer and at the release boundary. Compare available Mona at 10:15. Change the default buffer after booking. **Verify** — Reject real overlaps. Verify the saved appointment against the approved buffer rule. Record any undocumented retroactive effect.
- [ ] **04.03 Move** — Change time and employee, add a second service, reschedule two appointments in opposite directions. Invalidate leave or branch access between preview and save. **Verify** — Commit revalidates availability and permissions. No stranded slot, duplicate visit or deadlock.
- [ ] **04.04 Arrival** — Check conversion before arrival, record arrival, send once to POS, revisit and inspect employee, customer, price and commission after sale. **Verify** — No premature POS link. No duplicate draft, sale or extra commission on retry. Exercise the custom manager role.
- [ ] **04.05 Recovery** — Cancel and inspect released time, simulate payroll closing in an isolated test and retry after release. **Verify** — One useful localized message for the 503 case. Preserve teardown FK order and prove no retained synthetic tenants.

**Edge cases** — Leave or roster change between preview and commit must not corrupt the calendar. Inspect tenant cleanup separately.

**Recorded evidence** — Initial 29 fixture failures. Repaired · 37 pass / 0 fail / 0 skipped. Negative exclusion control · 1 pass / 0 fail / 0 skipped. Restored · 8 pass / 0 fail / 0 skipped.

**Next check** — Walk buffer edits on existing bookings, no POS link before arrival, shift publication, commission after sale and custom manager rights. Repeat move and cancel in both locales. T068 evidence correction is included in this branch. Browser and independent disposition open.

**Source queue** — [Primary rows](#task4) · [Execution units](#units4)

<a id="p05"></a>
## 05 · Waitlist and deposits • الانتظار والعربون

**SAL-P05-HOLD** · Agent 2 / T2 · P1 · HELD · DEP<br>
Prerequisites — 04, shifts, PAY, OQ-12 loopback substitutes<br>
Source — [transaction.ts](../../../../src/lib/appointments/deposits/transaction.ts) · 016:T075, 016:T076, 033:T032, 033:T033<br>
[Status](phases/05-waitlist-deposits/STATUS.md) · [Tasks](phases/05-waitlist-deposits/TASKS.md) · [Testing](phases/05-waitlist-deposits/TESTING.md) · [Review](phases/05-waitlist-deposits/REVIEW.md) · [Acceptance](phases/05-waitlist-deposits/ACCEPTANCE.md) · [Top](#phases)

[/service-appointments](https://test-test.pospay.systems/service-appointments) · [/pos](https://test-test.pospay.systems/pos) · [/sales](https://test-test.pospay.systems/sales)

**Success condition.** Promote once, collect cash and mock link separately, move East to West, preserve original collection branch and settle, refund or forfeit once.

- [ ] **05.01 Promotion** — Add B while full, repeat the same waitlist request, propose a slot, record consent, confirm from two operators and cancel a separate request. **Verify** — One promotion and one booking. No duplicate notification or accidental outbound message.
- [ ] **05.02 Collection** — Collect 3.000 on a 10.000 visit in an open synthetic shift. Retry, close the shift during another collection, try an over-quote amount and stale terms. **Verify** — 7.000 due with no additional taxes or fees. No duplicated liability, stale amount or overcollection.
- [ ] **05.03 Refund** — Cancel before and after the policy cutoff. Compare original tender, approved credit, insufficient drawer, uncertain payout and repeated reference. **Verify** — Apply the signed disposition. Limit to unreturned balance. Reconcile uncertain payouts before retry and preserve original voucher.
- [ ] **05.04 No-show** — Race two no-show decisions with arrival. Reuse a cancelled payment link and deliver a duplicate webhook only in the authorized isolated simulator. **Verify** — One valid outcome and one financial effect. Cover four named negatives and 1024 px operator journey. Require fresh OQ-12 scope before external-flow simulation.

**Edge cases** — Duplicate webhook, cancelled link, stale quote, close-shift race or two no-show writers must not duplicate liability.

**Recorded evidence** — Deposit PG · 47 pass / 0 fail / 0 skipped. JOB #37c did not waive T033.

**Next check** — Repeat promotion, cancellation, payout method, excess and no-show in the controlled operator matrix, including 1024 px. Scoped OQ-12 and operator receipts. Actual provider acceptance stays separate under PM-B6.

**Paths needing current evidence** — e2e/tests/salon/deposits.spec.ts

**Source queue** — [Primary rows](#task5) · [Execution units](#units5)

<a id="p06"></a>
## 06 · POS, gifts and settlement • الكاشير والهدايا

**SAL-P06-GIFT** · Agent 2 / D1 + independent T3 · P1 · PARTIAL · SALQA, COMM<br>
Prerequisites — 01, 02, PAY, GL, customer credit, inventory<br>
Source — [route.ts](../../../../src/app/api/sales/route.ts) · 033:T070, 033:FR-012, 033:FR-013<br>
[Status](phases/06-pos-sales-payments/STATUS.md) · [Tasks](phases/06-pos-sales-payments/TASKS.md) · [Testing](phases/06-pos-sales-payments/TESTING.md) · [Review](phases/06-pos-sales-payments/REVIEW.md) · [Acceptance](phases/06-pos-sales-payments/ACCEPTANCE.md) · [Top](#phases)

[/pos](https://test-test.pospay.systems/pos) · [/sales](https://test-test.pospay.systems/sales) · [/settings/gift-cards](https://test-test.pospay.systems/settings/gift-cards) · [/pos/daily-summary](https://test-test.pospay.systems/pos/daily-summary) · [/accounting/journal-entries](https://test-test.pospay.systems/accounting/journal-entries)

**Success condition.** Keep gift face 10.999 KWD separate from credited cash excess 0.236. Sum 11.235, no duplicate revenue, balance wallet and advances exactly once.

- [ ] **06.01 Checkout** — Open a synthetic till. Sell service alone, stock alone and both. Compare fixed and percentage discounts, receipt preview, partial and full returns and void. **Verify** — Tender equals invoice due. Stock, service earnings, wallet, tax, drawer and journals change once. Retry uses the same operation identity.
- [ ] **06.02 Issuance** — Try a line discount on issuance, a gift-only invoice discount and an amount above ordinary net. Repeat with a scanned card and a stale catalogue. **Verify** — Reject before writes. Check GIFT_LINE_DISCOUNT and DISCOUNT_EXCEEDS_REGULAR_NET on the applicable API paths. Redemption is a separate operation.
- [ ] **06.03 Allocation** — Issue 10.000 plus 20.000 ordinary with 10% invoice discount. Also try a free ordinary line and a 0.001 rounding residual. **Verify** — Discount 2.000, due 28.000 before other tax and fees. Full face liability. Zero discount or remainder on issuance, no phantom VAT on free items.
- [ ] **06.04 Tax** — Sell 10.999 face plus 2.000 regular less 1.000 at 5% exclusive ordinary tax. Trace the posted document and its reversal. **Verify** — 10.999 liability, 1.000 income and 0.050 VAT. Verify both journal legs, posting date, returns and commission allocation.
- [ ] **06.05 Excess** — Retain 0.236 on a 10.999 gift with 11.235 tender. Repeat with a 0.750 fee and 11.985 cash. **Verify** — Retained amount is an advance once. Fee receivable debit and credit each 0.750, net zero. No fee receivable on the gift voucher.
- [ ] **06.06 Bank** — Change the mapped bank account to an ineligible type between validation and lock in a disposable two-session fixture. Repeat unchanged. **Verify** — Refuse the changed account without a substitute, wallet, sale or journal side effect. Unchanged mapping succeeds.
- [ ] **06.07 Concurrency** — Reproduce the split settlement test at restaurant-bill-split-concurrency.pg.test.ts line 297 on native PG 18.7 with two distinct backend PIDs. Trace sales and restaurant_orders waits including the deferred FK. **Verify** — P1 open. Establish one safe lock order, preserve integrity and re-run the full 16 split cases plus six deposit cases independently. Never drop an FK, lock or assertion to hide failure.

**Edge cases** — Replay, insufficient advance configuration, foreign customer, ordinary change, disabled auto-post and void. Test mixed sale separately.

**Recorded evidence** — On 56d90481 UTC 40/40, adjacent 181/181 and PG checkout 6/6 passed. Later two-connection PG 18.7 retained bank regression failed on that revision. Local locked-row correction passed this pair. See the test ledger. Pre-push discount cases 573/573. PG 21/22 with a split gateway deadlock also present in the 56d90481 control (15/16).

**Next check** — Repeat two-connection settlement, GL, retries, gift-only refusal, mixed tax, returns, void and browser checkout on the same candidate. P1 split-payment failure, branch-only changes and a new review decision. Do not deploy.

**Source queue** — [Primary rows](#task6) · [Execution units](#units6)

<a id="p07"></a>
## 07 · Commission engine • العمولات

**SAL-P07-RULE** · Agent 2 / T2 · P2 · PARTIAL · COMM<br>
Prerequisites — 02, 03, 06, HR and GL<br>
Source — [page.tsx](../../../../src/app/c/%5Bslug%5D/settings/commission-plans/page.tsx) · 003:FR-001, 033:T088<br>
[Status](phases/07-commission-engine/STATUS.md) · [Tasks](phases/07-commission-engine/TASKS.md) · [Testing](phases/07-commission-engine/TESTING.md) · [Review](phases/07-commission-engine/REVIEW.md) · [Acceptance](phases/07-commission-engine/ACCEPTANCE.md) · [Top](#phases)

[/settings/commission-plans](https://test-test.pospay.systems/settings/commission-plans) · [/settings/commission-service-overrides](https://test-test.pospay.systems/settings/commission-service-overrides) · [/settings/salon-statements](https://test-test.pospay.systems/settings/salon-statements) · [/accounting/reports/sales-by-staff](https://test-test.pospay.systems/accounting/reports/sales-by-staff)

**Success condition.** Configure effective plan and service override. Sell with two staff, verify each earned share and a partial refund against frozen basis.

- [ ] **07.01 Plan** — Create and activate a 20% ordinary net plan for Sara. Sell eligible services 10, 25 and 15 with no other adjustments. **Verify** — Earnings 2.000, 5.000 and 3.000. Total 10.000 KWD. Capture source sales and effective plan version.
- [ ] **07.02 Overrides** — Compare fixed fee, no commission, percentage and fallback on a service. Change effective date, split performers and repeat with ordinary discount plus issuance. **Verify** — Use the effective rule and accepted split. No duplicated or unallocated fils, retroactive rewrite or gift share of invoice discount.
- [ ] **07.03 Reversal** — Repeat a return after the original statement closes. Try a stale version save, a missing plan and a revoked branch grant. **Verify** — One authorized clawback under the approved timing rule. No double earnings or silent stale change.

**Edge cases** — Stale editor version, missing plan, replayed reversal and cross-branch grant must not duplicate or leak earnings.

**Recorded evidence** — comm78 on 56d90481 exercises engine and event paths. No live approval or payout inferred. On 56d90481 the shared comm78 and commissionUI08 runs passed 415 and 179 cases respectively.

**Next check** — Test rounding, plan changes, stale inputs and late clawback on a sale with gift and ordinary lines. Depends on checkout and GL. No independent feature cut from the shared work.

**Source queue** — [Primary rows](#task7) · [Execution units](#units7)

<a id="p08"></a>
## 08 · Commission statements • كشوف العمولات

**SAL-P08-NET** · Agent 2 / T2 · P1 · PARTIAL · SALON, COMM<br>
Prerequisites — 07, GL, 11 integration<br>
Source — [page.tsx](../../../../src/app/c/%5Bslug%5D/settings/salon-statements/page.tsx) · 003:SC-001, 003:FR-001<br>
[Status](phases/08-commission-statements/STATUS.md) · [Tasks](phases/08-commission-statements/TASKS.md) · [Testing](phases/08-commission-statements/TESTING.md) · [Review](phases/08-commission-statements/REVIEW.md) · [Acceptance](phases/08-commission-statements/ACCEPTANCE.md) · [Top](#phases)

[/settings/salon-statements](https://test-test.pospay.systems/settings/salon-statements) · [/accounting/commission-settlements](https://test-test.pospay.systems/accounting/commission-settlements) · [/accounting/reports/sales-by-staff](https://test-test.pospay.systems/accounting/reports/sales-by-staff)

**Success condition.** Sum earnings 12.500 and 8.250 less 2.750 to net 18.000 KWD. Approve once, reconcile payment, cancellation and employee view.

- [ ] **08.01 Reconcile** — Select employee, month and currency. Prepare draft, inspect opening balance, sales and clawbacks, then compare CSV and PDF where enabled. **Verify** — 12.500 + 8.250 − 2.750 = 18.000 KWD before carry. No unexpected users, mixed currencies or missing rows.
- [ ] **08.02 Approval** — Approve one disposable statement. Retry from stale draft, use restricted finance role and repeat during financial close. **Verify** — Only current authorized version can advance. No double booking or hidden ledger mutation.
- [ ] **08.03 Payment** — Compare the settlement queue and payroll allocation on separate eligible fixtures. Try duplicate payment, late reversal and no-activity month. **Verify** — Only one consumer of the same balance. Correct carry and paid state, explicit handling of reversals and empty periods.

**Edge cases** — Different currency, branch-limited user, stale approval and closed year must not alter another period.

**Recorded evidence** — SALON46 on migrated database · 10 pass / 0 fail / 0 skipped including authorization and GL. On 56d90481 the shared comm78 and commissionUI08 runs passed 415 and 179 cases respectively.

**Next check** — Verify PDF, CSV, reversal, duplicate payment and closed period behavior. Demonstrate 12.500 + 8.250 − 2.750 = 18.000 KWD. Migrated fixture resolved setup failure. Signed-in export, settlement and payroll proof remain.

**Paths needing current evidence** — e2e/tests/salon-commission-statements.spec.ts

**Source queue** — [Primary rows](#task8) · [Execution units](#units8)

<a id="p09"></a>
## 09 · Attendance and location • الحضور والموقع

**SAL-P09-CLOCK** · Agent 2 / T2 · P1 · PARTIAL · ATT<br>
Prerequisites — 03, branch time zone and OQ-10<br>
Source — [page.tsx](../../../../src/app/c/%5Bslug%5D/attendance/page.tsx) · 011:SC-001, 012:SC-001, 033:T100<br>
[Status](phases/09-attendance-location/STATUS.md) · [Tasks](phases/09-attendance-location/TASKS.md) · [Testing](phases/09-attendance-location/TESTING.md) · [Review](phases/09-attendance-location/REVIEW.md) · [Acceptance](phases/09-attendance-location/ACCEPTANCE.md) · [Top](#phases)

[/attendance](https://test-test.pospay.systems/attendance) · [/attendance/display](https://test-test.pospay.systems/attendance/display) · [/attendance/settings](https://test-test.pospay.systems/attendance/settings) · [/attendance/roster](https://test-test.pospay.systems/attendance/roster) · [/attendance/results](https://test-test.pospay.systems/attendance/results) · [/attendance/manager-correction](https://test-test.pospay.systems/attendance/manager-correction) · [/attendance/past-corrections](https://test-test.pospay.systems/attendance/past-corrections)

**Success condition.** Clock in and out with fresh QR and accurate coordinates at boundary. Compare server time, branch and rest-day rules.

- [ ] **09.01 Clock** — Configure a test location, publish a roster and show rotating QR on another device. Scan as Sara and then Mona. Clock out under valid conditions. **Verify** — Server time, staff and branch agree with results. Two eligible employees may use the same rotating code. One employee retry does not duplicate attendance.
- [ ] **09.02 Boundaries** — Exercise stale QR, wrong branch, missing camera, GPS refusal, inaccurate position and points just inside and outside the amended OQ-10 threshold. **Verify** — Use the amended location contract, record distance, accuracy and radius. Refusal creates no false clock entry. Keep coordinates private.
- [ ] **09.03 Recovery** — Interrupt the connection after submitting, restore it and compare results. Test simultaneous retries, replacement of first location and an overnight record. **Verify** — At most one committed event per intent. Verify the 100 repeated/concurrent trials and 30-employee shared-network case on bounded fixtures.
- [ ] **09.04 Corrections** — Record a gap, submit a correction with a reason and compare the previous record and results. Race against payroll locking and permission removal. **Verify** — Audit preserves actor and old/new state. No writes to a protected period. Capture attendance bundle, handler, privacy and QR regression receipts.

**Edge cases** — Reject reused identity, stale code, wrong branch and location refusal. Two eligible employees may share a rotating code.

**Recorded evidence** — SALON413 · 38 pass / 0 fail / 0 skipped. Period locks · 5 pass / 0 fail / 0 skipped. JOB #35e is historical.

**Next check** — Test denial, QR reuse, location edge, server time and correction read-back in browser. Keep phone clocks in P15. Real clock evidence deferred. Source notes alone cannot prove physical timing.

OQ-10 location examples with radius 100 m and a fresh reading. Accept at 100 m distance with 50 m accuracy, or at 40 m with 60 m accuracy. Reject at 41 m with 60 m accuracy. Reject nonpositive accuracy, accuracy above 150 m and timestamps beyond ±30 s. See [FR-010](../../../../specs/012-salon-location-shifts-lateness/spec.md).

**Paths needing current evidence** — e2e/tests/attendance/salon-qr-attendance.spec.ts, src/components/attendance/__tests__/presentation.test.ts

**Source queue** — [Primary rows](#task9) · [Execution units](#units9)

<a id="p10"></a>
## 10 · Shifts, leave and overtime • الورديات والإجازات

**SAL-P10-RACE** · Agent 2 / D1 + independent T3 · P1 · PARTIAL · LEAVE, ATT<br>
Prerequisites — 09, payroll periods and manager grants<br>
Source — [leave-decisions.pg.test.ts](../../../../src/lib/leave/__tests__/leave-decisions.pg.test.ts) · 013:FR-046, 013:SC-001, 033:T097<br>
[Status](phases/10-shifts-leave-overtime/STATUS.md) · [Tasks](phases/10-shifts-leave-overtime/TASKS.md) · [Testing](phases/10-shifts-leave-overtime/TESTING.md) · [Review](phases/10-shifts-leave-overtime/REVIEW.md) · [Acceptance](phases/10-shifts-leave-overtime/ACCEPTANCE.md) · [Top](#phases)

[/attendance/roster](https://test-test.pospay.systems/attendance/roster) · [/leave](https://test-test.pospay.systems/leave) · [/leave/allowances](https://test-test.pospay.systems/leave/allowances) · [/leave/requests](https://test-test.pospay.systems/leave/requests) · [/leave/overtime](https://test-test.pospay.systems/leave/overtime) · [/leave/period](https://test-test.pospay.systems/leave/period)

**Success condition.** Submit across month boundary, skip rest date, race approval and overtime against payroll in both orders. Verify balance and period lock.

- [ ] **10.01 Roster** — Publish, change and inspect a daytime shift. Compare a cross-midnight shift, rest days across month end and hidden branch publication. **Verify** — Authorized employee sees the published roster. Conflicting overlaps are rejected. Calendar availability follows actual shifts.
- [ ] **10.02 Balance** — Give 10 working days and submit two chargeable days. Approve in one case, reject in another and cancel per policy. **Verify** — 8 days after the valid debit. Rejection has no debit. Eligible reversal restores the correct balance once.
- [ ] **10.03 Race** — Submit more than allowed, run two decisions against one request and revoke a manager during approval. Test processing, submitted and cancelled payroll. **Verify** — At most one authorized decision and debit, correct period protection and consistent employee notifications.
- [ ] **10.04 Overtime** — Request two hours. Approve and reject separate examples. Resubmit one and inspect review period, payslip inputs and UI. **Verify** — Only eligible accepted hours appear once. Compare the same tenant and period after refresh. Recheck 0176 artifacts and the real tenant logging pool.

**Edge cases** — Revoked approver, concurrent debit, protected period or cancelled payroll must preserve expected status and ledger.

**Recorded evidence** — Initial PG · 78 pass / 7 fail / 0 skipped. After test harness correction · 85 pass / 0 fail / 0 skipped.

**Next check** — Repeat concurrent approval and debit, cancellations, cross-month rest days and revoked-manager cases via an authenticated journey. Shared T068 correction is included in this branch. Test harness repair is not final workflow acceptance.

**Paths needing current evidence** — e2e/tests/attendance/salon-qr-attendance.spec.ts, e2e/tests/salon/leave-overtime-t097.spec.ts, src/components/attendance/__tests__/presentation.test.ts

**Source queue** — [Primary rows](#task10) · [Execution units](#units10)

<a id="p11"></a>
## 11 · Payroll and advances • الرواتب والسلف

**SAL-P11-PAY** · Agent 2 / T2 · P1 · HELD · PAYROLL<br>
Prerequisites — 08, 10, HR, GL<br>
Source — [page.tsx](../../../../src/app/c/%5Bslug%5D/hr/payroll-runs/page.tsx) · 032:T041, 033:T068, 033:T069<br>
[Status](phases/11-payroll-advances/STATUS.md) · [Tasks](phases/11-payroll-advances/TASKS.md) · [Testing](phases/11-payroll-advances/TESTING.md) · [Review](phases/11-payroll-advances/REVIEW.md) · [Acceptance](phases/11-payroll-advances/ACCEPTANCE.md) · [Top](#phases)

[/hr/salary-structures](https://test-test.pospay.systems/hr/salary-structures) · [/hr/payroll-runs](https://test-test.pospay.systems/hr/payroll-runs) · [/hr/salary-slips](https://test-test.pospay.systems/hr/salary-slips) · [/hr/employee-advances](https://test-test.pospay.systems/hr/employee-advances) · [/my](https://test-test.pospay.systems/my) · [/my/salary-slips](https://test-test.pospay.systems/my/salary-slips) · [/my/advances](https://test-test.pospay.systems/my/advances)

**Success condition.** Preview a scoped period, confirm absences, deduct an advance and include approved commission once. Submit, cancel and rerun, verify slip and ledger.

- [ ] **11.01 Phase A** — On approved staging compare HR, employee and PDF in Arabic and English with and without structure, covering all eight combinations. **Verify** — Expected net 325.000 − 10.000 − 10.000 + 1.250 = 306.250 KWD. Check displayed components, RTL and privacy. Staging unavailable at capture.
- [ ] **11.02 Draft** — Compare absence, overtime, advances, late corrections and approved commission in one eligible period. Preview, submit, cancel and recalculate in sandbox. **Verify** — Each input belongs to one employee, currency and period. No stale source, duplicate slip, double settlement or cross-tenant access.
- [ ] **11.03 F5** — Force reversal failure, late write refusal and closed-year rejection in isolated tests, then retry a valid cancellation. Compare both GL legs and event order. **Verify** — On failure roll back cancellation and journal together. Emit no activity before commit. Successful reversal matches the original and occurs once.
- [ ] **11.04 Supervision** — Run the named supervised PG barriers and void controls on the candidate. Reconcile 032:T041 process evidence and 033:T069. **Verify** — Retain 52 interleavings separately from earlier runs. Local F5 approval cannot replace staging or recreate a pre-implementation debate.

**Edge cases** — Reject stale source, duplicate slip, cross-tenant access, revoked approval and competing leave, advance or commission.

**Recorded evidence** — On d23c3d33 F5 passed 28 local checks, 52 supervised interleavings and two PG void checks. Both reviewers approved F5. T069/T041 remain on hold.

**Next check** — Compare HR, employee and PDF in AR and EN, with and without structure. Repeat rollback, swapped reversal legs, event timing and 52 interleavings on integration. Staging unavailable. F5 approval covers the patch only. T069 remains separate.

**Source queue** — [Primary rows](#task11) · [Execution units](#units11)

<a id="p12"></a>
## 12 · Accounting • المحاسبة والتقارير

**SAL-P12-BOOKS** · Agent 2 / T2 · P1 · PARTIAL · COMM, PAYROLL, DEP<br>
Prerequisites — 05, 06, 08, 11, GL<br>
Source — [auto-post.ts](../../../../src/lib/accounting/auto-post.ts) · 003:SC-001, 033:T110<br>
[Status](phases/12-accounting-reports/STATUS.md) · [Tasks](phases/12-accounting-reports/TASKS.md) · [Testing](phases/12-accounting-reports/TESTING.md) · [Review](phases/12-accounting-reports/REVIEW.md) · [Acceptance](phases/12-accounting-reports/ACCEPTANCE.md) · [Top](#phases)

[/accounting](https://test-test.pospay.systems/accounting) · [/accounting/chart-of-accounts](https://test-test.pospay.systems/accounting/chart-of-accounts) · [/accounting/journal-entries](https://test-test.pospay.systems/accounting/journal-entries) · [/accounting/general-ledger](https://test-test.pospay.systems/accounting/general-ledger) · [/accounting/reports/trial-balance](https://test-test.pospay.systems/accounting/reports/trial-balance) · [/accounting/reports/profit-and-loss](https://test-test.pospay.systems/accounting/reports/profit-and-loss) · [/accounting/reports/daily-sales](https://test-test.pospay.systems/accounting/reports/daily-sales) · [/accounting/reports/sales-by-staff](https://test-test.pospay.systems/accounting/reports/sales-by-staff) · [/accounting/reports/service-revenue](https://test-test.pospay.systems/accounting/reports/service-revenue) · [/accounting/reports/sales-by-customer](https://test-test.pospay.systems/accounting/reports/sales-by-customer) · [/accounting/reports/cash-flow](https://test-test.pospay.systems/accounting/reports/cash-flow)

**Success condition.** Tie cash, card, deposit, wallet, commission, payroll and returns to reports. Check debit equals credit by voucher, currency and branch.

- [ ] **12.01 Close** — Match sales, services, stock items, deposits, retained wallet amounts, VAT, gifts and receipts to cash and bank by source ID and branch. **Verify** — Trial balance debits equal credits. Revenue excludes issuance liability. Compare drawer, daily report, service revenue, customer and staff filters.
- [ ] **12.02 People** — Trace the same commission, advance deduction, payroll posting and void in GL, cash flow and profit and loss. **Verify** — Exact KWD scale and one journal effect per eligible event. Reversal points to the original voucher and uses the approved date.
- [ ] **12.03 Failure** — Exercise missing accounts, closed year, competing cancel, duplicate callback, period cutoff and cross-tenant export denial. **Verify** — No partial document, orphan balance or foreign rows. Repeat on an integrated candidate before sign-off.

**Edge cases** — Closed year, missing account, competing cancel or unbalanced voucher must roll back the entire transaction.

**Recorded evidence** — On 56d90481 gl12gift56 passed 15 native PG checks and staff03gl12 passed 17 report and GL checks. Migrated SALON46 is prior evidence.

**Next check** — Check exact debit/credit, reversal once, missing configuration, closed year and reports on the integrated revision. Depends on the financial and payroll candidates. No combined receipt.

**Source queue** — [Primary rows](#task12) · [Execution units](#units12)

<a id="p13"></a>
## 13 · UI, permissions and performance • الواجهة والصلاحيات

**SAL-P13-VIEW** · Agent 2 / T2 · P2 · PARTIAL · SALQA, ATT<br>
Prerequisites — 01–12 affected pages, production build<br>
Source — [page.tsx](../../../../src/app/c/%5Bslug%5D/service-appointments/page.tsx) · 033:T085, 033:T093, 013:FR-046<br>
[Status](phases/13-ui-security-performance/STATUS.md) · [Tasks](phases/13-ui-security-performance/TASKS.md) · [Testing](phases/13-ui-security-performance/TESTING.md) · [Review](phases/13-ui-security-performance/REVIEW.md) · [Acceptance](phases/13-ui-security-performance/ACCEPTANCE.md) · [Top](#phases)

[/dashboard](https://test-test.pospay.systems/dashboard) · [/settings](https://test-test.pospay.systems/settings) · [/settings/staff](https://test-test.pospay.systems/settings/staff) · [/settings/role-permissions](https://test-test.pospay.systems/settings/role-permissions)

**Success condition.** Measure each affected target, tab order, focus trap and error live region. Capture AR and EN layout, console, network and bundle delta.

- [ ] **13.01 Access** — Use the seven roles separately. Compare menu, direct link, revoked grant, expired session, cross-branch data and a fresh sign-in. **Verify** — UI and server deny unauthorized actions. No personal or financial data survives a tenant switch.
- [ ] **13.02 Display** — Run the common locale and viewport matrix on agenda, modals, tables, forms, empty lists, long Arabic names and error banners. **Verify** — No clipped actions, hidden focus, duplicate messages, inaccessible controls or missing labels. Recheck keyboard and touch.
- [ ] **13.03 Performance** — Compare repeat navigation, network errors, API counts, transferred JS, rendering, memory growth and interaction timing cold and warm. **Verify** — Attach comparable measurements, investigate act warnings, record production-build checks where applicable. No unapproved budget or fabricated threshold.

**Edge cases** — Revoke permission mid-session, retry without sensitive data and reject stale submissions. Verify no overflow at small widths.

**Recorded evidence** — Navigation suite 245 and access 45 at 572c28de. No current device acceptance.

**Next check** — Record console, network, translation, RTL/LTR and measured bundle and interaction timing at 390/820/1024/1440 widths. Build and isolated browser walkthrough still required.

**Source queue** — [Primary rows](#task13) · [Execution units](#units13)

<a id="p14"></a>
## 14 · Integrated day • تجربة يوم كامل

**SAL-P14-DAY** · Agent 2 / T2 · P1 · HELD · SALQA<br>
Prerequisites — 01–13, controlled PostgreSQL and local substitutes<br>
Source — [phase4-closure.spec.ts](../../../../e2e/tests/salon/phase4-closure.spec.ts) · 033:T106, 033:T110, 033:FR-021<br>
[Status](phases/14-integrated-testing/STATUS.md) · [Tasks](phases/14-integrated-testing/TASKS.md) · [Testing](phases/14-integrated-testing/TESTING.md) · [Review](phases/14-integrated-testing/REVIEW.md) · [Acceptance](phases/14-integrated-testing/ACCEPTANCE.md) · [Top](#phases)

[/dashboard](https://test-test.pospay.systems/dashboard) · [/service-appointments](https://test-test.pospay.systems/service-appointments) · [/pos](https://test-test.pospay.systems/pos) · [/pos/daily-summary](https://test-test.pospay.systems/pos/daily-summary)

**Success condition.** Trace a staff day from roster and booking to sale, tender, deposit, commission and payroll. Match every seeded balance and event count.

- [ ] **14.01 Morning** — On one isolated combined SHA set up A and B, deny outbound effects, open till, clock in, register customer, book and collect synthetic deposit. **Verify** — Keep linked opaque IDs. Confirm displayed price, deposit liability and second-tenant denial. Stop external-flow simulation without fresh OQ-12 authority.
- [ ] **14.02 Service** — Receive, convert once, sell service plus product, settle balance and calculate earnings. Promote a separate waitlist customer and cancel a separate visit. **Verify** — Trace stock, earnings and drawer. Repeat gift issuance, return and no-show on independent fixtures.
- [ ] **14.03 Evening** — Clock out, submit leave, close shift, prepare statements, preview payroll, reconcile reports and export with the authorized roles. **Verify** — Reconcile the entire day. Repeat both locales and run seven named browser suites. Catch retries, skips, leaked data and orphan fixtures.

**Edge cases** — Disallow external network, real customer data, replay side effects, skipped cases and leaked fixture state.

**Recorded evidence** — JOB #37b/c 9/9 and 56/56 historical. Current closure runtime requires verified outbound denial.

**Next check** — Run the seven named browser suites as applicable across both locales with two tenants. Reconcile sale, deposit, commission, payroll and teardown. No common candidate or current OQ-12 release and outbound-denial evidence.

**Paths needing current evidence** — e2e/tests/attendance/salon-qr-attendance.spec.ts, e2e/tests/salon-commission-statements.spec.ts, e2e/tests/salon/deposits.spec.ts, e2e/tests/salon/leave-overtime-t097.spec.ts, e2e/tests/salon/phase4-closure.spec.ts, e2e/tests/salon/staff-file-t096.spec.ts, e2e/tests/salon/stations-48-410-t089.spec.ts

**Source queue** — [Primary rows](#task14) · [Execution units](#units14)

<a id="p15"></a>
## 15 · Physical acceptance • أجهزة فعلية

**SAL-P15-PHONE** · Agent 2 / T2 + operator · P1 · HELD · ATT, SALQA<br>
Prerequisites — 09, OQ-10, operator and two physical phones<br>
Source — [page.tsx](../../../../src/app/c/%5Bslug%5D/attendance/page.tsx) · 033:T100, 033:T101, 011:SC-001, 012:SC-001<br>
[Status](phases/15-device-acceptance/STATUS.md) · [Tasks](phases/15-device-acceptance/TASKS.md) · [Testing](phases/15-device-acceptance/TESTING.md) · [Review](phases/15-device-acceptance/REVIEW.md) · [Acceptance](phases/15-device-acceptance/ACCEPTANCE.md) · [Top](#phases)

[/attendance](https://test-test.pospay.systems/attendance) · [/attendance/display](https://test-test.pospay.systems/attendance/display) · [/attendance/results](https://test-test.pospay.systems/attendance/results)

**Success condition.** Time armed in and out through visible confirmation separately per platform and action. 011 SC-001 starts at valid QR presentation (95% within 10s). 012 SC-001 starts at scan initiation (at least 19/20 within 15s). Keep denominators separate.

- [ ] **15.01 Set up** — Use physical iPhone Safari and Android per action. Record build, browser version, date, network, lighting, operator and run ID. Arm timing before presentation and scan. **Verify** — Capture both start instants separately. Emulators and server-only evidence do not certify camera, GPS or human timing.
- [ ] **15.02 Timing** — Complete the required attempts separately per platform and action. Record every error, denial, retry and elapsed time. **Verify** — 011 needs 95% within 10 seconds from QR presentation. 012 needs 19/20 within 15 seconds from scan initiation per action. Never pool clocks or devices.
- [ ] **15.03 Recovery** — Deny camera and location, restore permission, lose network and retry safely. If applicable print a synthetic receipt on the actual printer. **Verify** — No duplicate clock. Verify the printed amount, Arabic alignment and legibility. Collect operator sign-off. Timing deferred to pre-launch, still open.

**Edge cases** — Reject camera and GPS, retry safely, test real receipt printer if used. Prior refusal evidence does not prove timing.

**Recorded evidence** — Prior refusal receipts do not close the armed stopwatch requirement.

**Next check** — Arm both clocks before each action. Record versions, attempts and failures on physical iPhone Safari and Android. Obtain operator signatures. Devices and operator. Timing deferred to pre-launch, never waived.

**Paths needing current evidence** — e2e/tests/attendance/salon-qr-attendance.spec.ts

**Source queue** — [Primary rows](#task15) · [Execution units](#units15)

<a id="p16"></a>
## 16 · Closure • الإغلاق النهائي

**SAL-P16-GATE** · PM · P1 · HELD · SALQA<br>
Prerequisites — 00–15, CI and owner dispositions<br>
Source — [tasks.md](../../../../specs/033-salon-phase4-e2e-closure/tasks.md) · 033:T116, 033:T117, 033:T118, 033:FR-024<br>
[Status](phases/16-final-closure/STATUS.md) · [Tasks](phases/16-final-closure/TASKS.md) · [Testing](phases/16-final-closure/TESTING.md) · [Review](phases/16-final-closure/REVIEW.md) · [Acceptance](phases/16-final-closure/ACCEPTANCE.md) · [Top](#phases)

**Success condition.** Match journal lineage and drift, required checks, independent reviews and accepted evidence to a common release candidate.

- [ ] **16.01 T116** — Compare migration numbering, SQL, journal, snapshot chain, clean generation, timing and authorized installed ledger evidence. **Verify** — 193 numbered files and 68 linked snapshots in the snapshot. Explain the 84 historical timestamp warnings. Never rewrite applied migrations.
- [ ] **16.02 T117** — Collect independent dispositions, full applicable tests, defects, CI and exact integration head. Resolve each P0/P1 or hold the affected delivery. **Verify** — Old review, a skipped mandatory test or a different SHA cannot count. Check all nine package decisions and their cross-module dependencies.
- [ ] **16.03 T118** — Reconcile Item 22, operator/device coverage, PM-TEST-002 and B7. Confirm G8 separately before any production trigger. **Verify** — Signed scope identifies residual risk, approver, SHA, date, rollback and follow-up. No release or automatic deployment from this checklist.

**Edge cases** — Missing proof, stale head, open mandatory failure or skipped required case holds acceptance. Never infer deployment from merge.

**Recorded evidence** — 193 migrations numbered, clean generation and 68 linked snapshots. Historical timestamp warnings, open T116–118.

**Next check** — Recheck journal, snapshots, drift, reviews and CI on the integrated candidate. Record owners and any explicit scoped exceptions. No release approval. A deployment-triggering merge requires scoped G8 separately.

**Paths needing current evidence** — e2e/tests/salon/phase4-closure.spec.ts

**Source queue** — [Primary rows](#task16) · [Execution units](#units16)

<a id="delivery"></a>
## Repair queue and delivery controls

| Slice | Tested evidence | Pending action |
|---|---|---|
| [PR #552 (SAL-P04-CLEAN / SAL-P10-RACE)](https://github.com/lolotam/POSPAY_NEW/pull/552) | 29 booking fixture failures, then 37/37 after UOM cleanup. One control and eight repeated booking passes overlap. Leave failures 7/85, then 85/85 with tenant helper fixes. | R4 at 2ed3e8c3 split on stale T068 evidence. Reconcile records here, keep review pending per owner. Verify the new CI head. |
| [PR #553 (SAL-P06-GIFT)](https://github.com/lolotam/POSPAY_NEW/pull/553) | 56d90481 had earlier CI, then a confirmed bank reclassification regression. Branch correction 59ea6a43 contains the 20-file tested patch. The three local batches before commit yielded 573/573. | The older 1.000 liability gap and 0.524 VAT omission drove the gift decision. Keep split settlement red on both the prior branch and patched fixture. Validate branch and browser independently before seeking another round. |
| [PR #555 (033 T069 F5)](https://github.com/lolotam/POSPAY_NEW/pull/555) | At d23c3d33 two reviewers approved the F5 change. 28 + 52 + 2 = 82. | Phase A staging and T041 evidence remain distinct. Do not credit local testing as staging. |
| 033:T033, T069, T100, T116, T117, T118 | Six open source decisions among 118 rows | Respectively deposit operator evidence, payroll adoption, physical timing, migration evidence, independent closure and PM Item 22. |

**Publication boundary.** The owner requested topic branches only, with further review, merge and production deferred. The [trace snapshot](TRACEABILITY.json) and [earlier disposition](SALON-STATUS.md) describe their original evidence cutoff. The 20 paths listed as local at that time are committed on the gift branch and the 100 documentation and planning changes are included alongside this guide. Never transfer an earlier check or approval to a new SHA. Capture the exact PR head from GitHub on each retest.

| Decision | Required evidence |
|---|---|
| SALON-ACCEPT / BOOK-ACCEPT / DEP-ACCEPT | Connected setup and sales, calendar and shift handoff, deposit controls and operator acceptance. DEP also needs PAY-ACCEPT. PM-B6 owns actual provider acceptance. |
| COMM-ACCEPT / HR-ACCEPT / ATT-ACCEPT | Commission settlement and GL-ACCEPT, staff privacy with ACL-ACCEPT and FILE-ACCEPT, location and timing receipts. |
| LEAVE-ACCEPT / PAYROLL-ACCEPT / SALQA-ACCEPT | Protected-period concurrency, payslip parity, advances and all station evidence. |
| PM-TEST-002 / PM-B7 | Adopt 52 supervised payroll interleavings with tested head and cleanup evidence, record real device timing and reconcile the six source decisions. B7 requires all nine package outcomes and PM-TEST-002. |

Use the approved pospay remote, lead commits and PM migration allocation. G4 requires scoped review, applicable native PostgreSQL 18.7 verification, ci-gate and no open hold. CI A targets related changes, B covers critical and ambiguous changes with full Jest and C records integrated regression. Full product evidence remains separate from documentation checks. Medium and Heavy need two independent outside-family reviews on the same head. Heavy needs prior debate. The fourth shared round on the fixture and gift branches is consumed. Request authority before any further round. G8 separately protects production including automatic deployment and migrations. Maintain [recovery instructions](../../../../agents/shared/RECOVERY.md). Never treat a green PR as permission to deploy.

<a id="tasks"></a>
## Original work by phase and subphase

694 unique source rows. Expand a group or search by ID. The text column preserves the task line in readable form. Follow its link for continuations, amendments and historical qualifications. Earlier instructions in excerpts are historical evidence subject to the current policy. I = implementation signal, P = partial, U = unresolved, B = recorded block. The source check mark and current verification are independent. Reconcile before assigning work. Shared phases reuse other primary rows.

<a id="task0"></a>
### SAL-P00-MAP · 14 primary rows · [Walkthrough](#p00)


<details>
<summary>033 · Phase 1 — Setup</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [033:T001](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L57) | yes | I | Implement the revision record in specs/033-salon-phase4-e2e-closure/quickstart.md. Verify clean head, branch ownership, journal tail and changes since the audit in specs/033-salon-phase4-e2e-closure/research.md. Record the actual revision on each receipt per data-model.md ClosureEvidence.baselineSha. | X-SALQA-033-T001 |
| [033:T002](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L58) | yes | I | &#91;P&#93; Check station boundaries and prerequisite decisions in specs/033-salon-phase4-e2e-closure/contracts/closure-contracts.md against specs/016-salon-waitlist-deposit-noshow/tasks.md and specs/032-salon-payroll/tasks.md. | X-SALQA-033-T001 |
| [033:T003](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L59) | yes | I | &#91;P&#93; Read the installed Next.js and ui-sdk guides and inventory only touched controls. (FR-022) — Closed 2026-12-26: verified next@16.4.6 and @ui-sdk/react@0.1.0-beta.23 in node_modules/next/package.json and node_modules/@ui-sdk/react/package.json. | X-SALQA-033-T001 |
| [033:T004](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L63) | yes | P | Obtain independent analysis, plan critique and PM disposition of blockers for specs/033-salon-phase4-e2e-closure/plan.md before releasing affected slices. | X-SALQA-033-T004 |

</details>


<details>
<summary>033 · Phase 2 — Foundational gates and recovery</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [033:T005](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L71) | yes | I | Register dated approvals, active holds, writer scope, PM migration queue, supervisor and reviewer availability in specs/033-salon-phase4-e2e-closure/owner-questions.md. Do not release unrelated holds. | X-SALQA-033-T005 |
| [033:T006](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L72) | yes | B | &#91;HOLD&#93; &#91;GATED: OQ-03&#93; Reconcile biom5z5ca with its operator and record terminal status and artefacts in specs/033-salon-phase4-e2e-closure/owner-questions.md without resubmission. — 2026-12-27. Closed by owner-approved substitution. See substitute evidence. The original receipt remains unavailable. | SALQA-033-T006 |
| [033:T007](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L73) | yes | P | &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; Preserve and compare all 17 files in specs/033-salon-phase4-e2e-closure/research.md against fresh main, assign the sole 032 integration writer and verify the source stays untouched. — Closed via PR #425 (81c2eb2cb): the 17-file inventory (7 modified, 10 untracked) in research.md was integrated on the single branch feat/032-payroll-foundation-v2, rebased onto main after 0185_restaurant_service_charge (PR #429 ca49aa6b). Not re-verified from the repository: that the source worktree stayed untouched. | X-SALQA-033-T007 |
| [033:T008](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L74) | yes | I | &#91;HOLD&#93; &#91;GATED: OQ-05&#93; Obtain PM sequence and predecessor identity for drizzle/0186_salon_payroll.sql and drizzle/meta/0186_snapshot.json (both provisional per Draft PR #425 @ 662b8552 until PM assignment; historical placeholder 0185 now claimed by Restaurant 019 in PR #429 ca49aa6b) in drizzle/meta/_journal.json before accepting any draft migration. — Closed via PR #425 (81c2eb2cb): PM-assigned slot 0186_salon_payroll (journal index 186, after 0185_restaurant_service_charge, PR #429 ca49aa6b); drizzle/meta/0185_snapshot.json id equals drizzle/meta/0186_snapshot.json prevId (21f0db62-fc5f-4587-abe7-ffc68b874947). Re-confirmed at the final product SHA in QA JOB #37c: 189 files 0000..0188, validate-migration-numbers.js EXIT=0, drizzle-kit check EXIT=0 (WARN_0188_COUNT=0). | X-SALQA-033-T008 |
| [033:T009](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L75) | yes | P | &#91;HOLD&#93; &#91;GATED: OQ-04&#93; Reconcile credit-lines and credit-gift independently under 43/44, preserve all 27 paths, isolate the five deltas and record explicit predicate and assertion releases in specs/033-salon-phase4-e2e-closure/owner-questions.md. — 2026-12-27. Closed by owner-approved substitution. See substitute evidence. The original receipt remains unavailable. | X-SALQA-033-T009 |
| [033:T010](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L76) | yes | I | &#91;HOLD&#93; &#91;GATED: OQ-06&#93; Reserve src/app/api/sales/route.ts and src/app/api/__tests__/r36-knet-bank-only.pglite.test.ts with Payments, Inventory and Restaurant. Record writer order and handoff heads. — Closed: sole-writer lock #3 on src/app/api/sales/route.ts; writer order PR #448 (652633434, branched from 55dd9ed62) then PR #449 (b2b3e8ab9, branched from 65263343); released after PR #449 merged. Neither PR edited src/app/api/__tests__/r36-knet-bank-only.pglite.test.ts; CI green on both heads. | X-SALQA-033-T010 |
| [033:T011](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L77) | yes | I | &#91;HOLD&#93; &#91;GATED: OQ-01&#93; Register the isolated targets, PG18 supervisor, race windows and cleanup boundaries against specs/033-salon-phase4-e2e-closure/quickstart.md before any live run. — Closed 2026-12-23..2026-12-24: OQ-01 isolated PostgreSQL 18.7 targets, T3-QA-Test-Runner supervisor, race windows, and cleanup boundaries verified across PG 18.7 Jobs #1 (93c428be), #4 (run SHA e84f5596, merged via PR #420 2c9b80bd), #20b (9ab510da), #21c (9ab510da), #25 (618ba775), and #28 (c6ad6885); TEARDOWN_OK=True, PORTS_LISTEN_FREE=True. | X-SALQA-033-T010 |
| [033:T012](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L78) | yes | I | &#91;HOLD&#93; &#91;GATED: OQ-11&#93; Confirm the existing 010 AC19 under 010 SC-008, 016 FR-017 and 016 FR-024 scope in specs/033-salon-phase4-e2e-closure/owner-questions.md before reopening 016 T051 and 016 T065. | X-SALQA-033-T010 |

</details>


<details>
<summary>033 · Phase 3 — US1 · Close the deposit day (P1, Track 1, MVP)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [033:T013](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L86) | yes | B | &#91;US1&#93; &#91;HOLD&#93; &#91;GATED: OQ-09&#93; Receive boundaryCheck03 and integrate actual steps, fixture bounds, omitted STEP-07 and revision into specs/033-salon-phase4-e2e-closure/quickstart.md. Do not redispatch. (FR-005 SC-001) — 2026-12-27. Closed by owner-approved substitution. See browser evidence. The original receipt remains unavailable. | SALQA-033-T013 |
| [033:T014](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L87) | yes | B | &#91;US1&#93; &#91;HOLD&#93; &#91;GATED: OQ-09&#93; Receive waitlistSequence03 and integrate 01/03/02, separate CASE-18 and uncovered steps into specs/033-salon-phase4-e2e-closure/quickstart.md. Deduplicate against the previous receipt. (FR-005 SC-001) — 2026-12-27. Closed by owner-approved substitution. See browser evidence. The original receipt remains unavailable. | S-SALQA-033-T014 |

</details>

<a id="task1"></a>
### SAL-P01-ACCESS · 0 primary rows · [Walkthrough](#p01)

Shared scope under SALQA, HR. Capture fresh owner, cashier, receptionist and branch-limited journeys through dashboard and setup. Confirm entitlement and direct URL denial separately.

<a id="task2"></a>
### SAL-P02-CAT · 0 primary rows · [Walkthrough](#p02)

Shared scope under BOOK, COMM. Prove service vs stock item handling and customer privacy with fresh list, editor and POS journeys.

<a id="task3"></a>
### SAL-P03-FILE · 86 primary rows · [Walkthrough](#p03)


<details>
<summary>010 · Phase 1 — Setup</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [010:T001](../../../../specs/010-salon-staff-file/tasks.md#L50) | no | U | Verify the dated owner and PM decisions across specs/010-salon-staff-file/spec.md, plan.md, research.md, data-model.md, quickstart.md, all six contracts and this task set. Confirm C01 and H01–H06 have explicit implementation and test coverage. Record the actual platform dependency and PM migration assignment when available. | X-HR-010-T001 |
| [010:T002](../../../../specs/010-salon-staff-file/tasks.md#L51) | no | U | &#91;P&#93; Verify dependencies against package.json and jest.config.js. Read .agents/skills/ui-sdk/SKILL.md, node_modules/@ui-sdk/react/docs/llms.txt, relevant headings in node_modules/@ui-sdk/react/docs/core.md, node_modules/@ui-sdk/react/docs/rendering.md and installed Next.js App Router page and route-handler guides under node_modules/next/dist/docs/. | X-HR-010-T001 |
| [010:T003](../../../../specs/010-salon-staff-file/tasks.md#L52) | no | I | &#91;P&#93; Prepare synthetic document fixtures in src/test-utils/file-fixtures.ts, including valid formats, malformed signatures, MIME conflicts, missing extensions and size boundaries. Establish the two-company identities, shared account, storage fixtures and controlled clocks in quickstart.md §3. | HR-010-T003 |
| [010:T083](../../../../specs/010-salon-staff-file/tasks.md#L53) | no | P | &#91;US4&#93; Before changing cascadeDeleteTenant, track_storage or shared storage lifecycle behavior, write and run a baseline regression in src/lib/billing/__tests__/delete-tenant-staff-documents.pglite.test.ts using the existing migrated schema and normal triggers. Exercise a real cascade with tracked data and two companies. Confirm track_storage remains enabled. Record the actual failure or successful baseline independently of the new staff-document schema. | X-HR-010-T083 |

</details>


<details>
<summary>010 · Phase 2 — Foundational prerequisites</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [010:T004](../../../../specs/010-salon-staff-file/tasks.md#L63) | no | I | &#91;P&#93; Write failing migration tests in src/lib/db/__tests__/migration-salon-staff-documents.pglite.test.ts covering replay, enum values, defaults, checks, indexes, year range, object key integrity, exact MIME/extension pairs, size range, composite FKs, current-row and delivery uniqueness, forced RLS, policy predicates, DML grants and prohibited privileges. Verify unchanged unrelated attachment behavior. | X-HR-010-T004 |
| [010:T005](../../../../specs/010-salon-staff-file/tasks.md#L64) | no | I | &#91;P&#93; Write failing authorization tests in src/lib/auth/__tests__/staff-document-permissions.pglite.test.ts for default roles, unrelated permissions, built-in overrides, custom-role inheritance, reset, cache invalidation, owner semantics, module closure, active actor and membership, company scope and salon availability. Cover all eight FreshPermissionRefusalCode values against the mapping in contracts/list-staff.md. | X-HR-010-T004 |
| [010:T006](../../../../specs/010-salon-staff-file/tasks.md#L65) | no | I | &#91;P&#93; Write failing accounting tests in src/lib/staff-documents/__tests__/storage.pglite.test.ts covering effective caps, unavailable authoritative data, exact deltas, usage-row locking, rollback, recalculation and existing trigger privileges. | X-HR-010-T004 |
| [010:T007](../../../../specs/010-salon-staff-file/tasks.md#L66) | no | I | &#91;P&#93; Write failing publication tests in src/lib/staff-documents/__tests__/reminders.pglite.test.ts covering recipient integrity, atomic inbox publication, rollback, delivery uniqueness, dismissal independence and exact cleanup. Reject unknown keys, rendered persistence, invalid parameters, missing and surplus properties, wrong types, threshold mismatch, nulls, arrays, empty values and values exceeding 500 characters. Cover the general 500-character boundary separately from the threshold allowlist. | X-HR-010-T004 |
| [010:T008](../../../../specs/010-salon-staff-file/tasks.md#L67) | no | I | &#91;P&#93; Establish only necessary multi-connection quota and recalculation races in src/lib/staff-documents/__tests__/concurrency.pg.test.ts. Document why PGlite cannot reproduce each selected race. | X-HR-010-T008 |
| [010:T084](../../../../specs/010-salon-staff-file/tasks.md#L71) | no | P | &#91;US4&#93; Review the T083 result and coordinate with the platform lead before touching track_storage, src/lib/files/storage.ts, src/lib/files/storage-lifecycle.ts, src/lib/utils/file-cleanup.ts or related shared lifecycle behavior. PR #167 (007, slice 1, ticket A) does not change the cascade or track_storage. If T083 reproduces the defect, implement the smallest necessary correction in src/lib/billing/delete-tenant.ts or the pending M-413 migration. Preserve billing checks, lock order and normal trigger behavior. If the platform PR merges first, rebase before modifying overlapping helpers. Rerun T083 without disabling any trigger. Record a passing baseline without speculative trigger changes when no defect is reproduced. | X-HR-010-T084 |
| [010:T009](../../../../specs/010-salon-staff-file/tasks.md#L79) | no | I | Define staff_document_type and staff_documents in src/lib/db/schema.ts. Implement the canonical field constraints, defaults, indexes and relationships in data-model.md §§2–3 for staff_documents.id, staff_documents.tenant_id, staff_documents.user_id, staff_documents.document_type, staff_documents.expires_on, staff_documents.object_key, staff_documents.mime_type, staff_documents.extension, staff_documents.file_size, staff_documents.uploaded_by and staff_documents.uploaded_at. | X-HR-010-T009 |
| [010:T010](../../../../specs/010-salon-staff-file/tasks.md#L80) | no | I | Define staff_document_reminders in src/lib/db/schema.ts according to data-model.md §4 for staff_document_reminders.id, staff_document_reminders.tenant_id, staff_document_reminders.document_id, staff_document_reminders.recipient_user_id, staff_document_reminders.recipient_account_id, staff_document_reminders.threshold_days, staff_document_reminders.notification_id, staff_document_reminders.message_key, staff_document_reminders.message_params and staff_document_reminders.delivered_at. Implement the fixed key and parameter constraints. Preserve evidence independently of inbox dismissal. | X-HR-010-T009 |
| [010:T011](../../../../specs/010-salon-staff-file/tasks.md#L81) | no | I | Create the single PM-numbered migration in drizzle/&lt;PM-number&gt;_salon_staff_documents.sql, matching drizzle/meta/&lt;PM-number&gt;_snapshot.json and contiguous drizzle/meta/_journal.json entry. Implement data-model.md §§2–6, named constraints, indexes, standard forced tenant RLS, DML grants and revocations. Include no independent transaction boundaries, attachment changes, restrictive policies or unrelated backfills. | X-HR-010-T009 |
| [010:T012](../../../../specs/010-salon-staff-file/tasks.md#L82) | no | I | Extend the pending M-413 migration with transactional retained-byte accounting and both storage recalculation function definitions. Implement data-model.md §5 tenant_usage.file_storage_bytes with exact integer changes, final cap enforcement, consistent locking and preserved unrelated contributions. Incorporate the tested minimal storage-trigger correction from T084 when required. Preserve function privileges. | X-HR-010-T009 |
| [010:T013](../../../../specs/010-salon-staff-file/tasks.md#L83) | no | I | Implement atomic publication and matching cleanup triggers in drizzle/&lt;PM-number&gt;_salon_staff_documents.sql according to data-model.md §5 for account_notifications.id, account_notifications.account_id, account_notifications.type, account_notifications.title, account_notifications.message, account_notifications.link, account_notifications.is_read, account_notifications.read_at, account_notifications.metadata and account_notifications.created_at. Store translation keys and validated parameters only. Validate recipient and revision integrity, derive the fixed destination, pin privileged search paths, qualify references and revoke direct execution from PUBLIC and app_user. | X-HR-010-T013 |
| [010:T014](../../../../specs/010-salon-staff-file/tasks.md#L84) | no | I | Add manageStaffDocuments to src/lib/auth/roles.ts and map it to hr in src/lib/auth/require-fresh-permission.ts. Apply data-model.md §5 for role_permission_overrides.permission_key, role_permission_overrides.role, role_permission_overrides.custom_role_id, role_permission_overrides.is_granted and module_access.module_key. Preserve owner behavior, override precedence, resets and refresh. | X-HR-010-T013 |
| [010:T015](../../../../specs/010-salon-staff-file/tasks.md#L85) | no | I | Implement shared access and feature types in src/lib/staff-documents/access.ts and src/lib/staff-documents/types.ts. Apply authWithCompany, tenant wrappers, requireCompanyScreen(scopeOf(session)), current actor and membership checks, fresh permission, enabled HR and salon availability. Implement one exhaustive typed adapter for the eight refusal codes in contracts/list-staff.md. Preserve COMPANY_SCOPE_REQUIRED as reason and reject unauthorized work before protected processing. | X-HR-010-T013 |
| [010:T016](../../../../specs/010-salon-staff-file/tasks.md#L86) | no | U | Verify the complete pending migration against the migration, RLS, grants and accounting suites. Run npm run db:generate and confirm no unintended schema differences. Rerun T004–T008 and the normal-trigger baseline. Confirm all applicable foundational tests pass. | X-HR-010-T016 |

</details>


<details>
<summary>010 · Phase 3 — User Story 1 — Maintain staff documents (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [010:T017](../../../../specs/010-salon-staff-file/tasks.md#L100) | no | I | &#91;P&#93; &#91;US1&#93; Write failing tests in src/lib/staff-documents/__tests__/expiry.test.ts for all five statuses, D values 31, 30, 29, 8, 7, 6, 1, 0 and −1, Gregorian years 0001–9999, invalid year 0000, impossible dates, leap years, month-end, year-end, midnight, daylight-saving transitions and Asia/Kuwait fallback. | X-HR-010-T017 |
| [010:T018](../../../../specs/010-salon-staff-file/tasks.md#L101) | no | I | &#91;P&#93; &#91;US1&#93; Write failing validation tests in src/lib/staff-documents/__tests__/upload-validation.test.ts covering the complete quickstart §6 matrix, actual byte limits, B3 detection, canonical JPEG aliases, MIME conflict, extension mismatch, duplicate fields, extra files and prohibited caller-controlled fields. | X-HR-010-T017 |
| [010:T019](../../../../specs/010-salon-staff-file/tasks.md#L102) | no | I | &#91;P&#93; &#91;US1&#93; Write failing two-tenant persistence tests in src/lib/staff-documents/__tests__/documents.pglite.test.ts for active user-only filing, independent types, historical expiry, missing payroll profiles, branch changes, occupied slots, duplicate submissions, inactive staff, foreign identifiers and reload persistence. | X-HR-010-T017 |
| [010:T020](../../../../specs/010-salon-staff-file/tasks.md#L103) | no | I | &#91;P&#93; &#91;US1&#93; Write failing tests in src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts for all three initial contracts, deterministic pagination, search, filters, response projections, two slots, successful creation, no-store caching and refusal before multipart. Exercise all eight shared refusal mappings on selection, current file and upload. | X-HR-010-T017 |
| [010:T021](../../../../specs/010-salon-staff-file/tasks.md#L104) | no | I | &#91;P&#93; &#91;US1&#93; Extend src/lib/staff-documents/__tests__/storage.pglite.test.ts with failing application checks for authoritative quota, 402 STORAGE_LIMIT, unavailable information, exact retained bytes and cache invalidation. Run both attachment rollout settings. Assert private-attachments transport only, no public URL generation, no public write fallback, no generic deduplication and distinct objects for identical bytes across tenants. | X-HR-010-T021 |
| [010:T022](../../../../specs/010-salon-staff-file/tasks.md#L105) | no | I | &#91;P&#93; &#91;US1&#93; Write failing reconciliation tests in src/lib/staff-documents/__tests__/cleanup.pglite.test.ts for interrupted uploads, uncertain commits, busy locks, last-modified age, referenced content, invalid or foreign ownership, bounded 500-object pages, continuation persistence and retryable storage errors. | X-HR-010-T021 |
| [010:T023](../../../../specs/010-salon-staff-file/tasks.md#L106) | no | I | &#91;P&#93; &#91;US1&#93; Write failing upload-audit tests in src/lib/staff-documents/__tests__/audit.pglite.test.ts for tenant-qualified actor, revision, action, timestamp, null generic fields, privacy and rollback. | X-HR-010-T021 |
| [010:T024](../../../../specs/010-salon-staff-file/tasks.md#L107) | no | I | &#91;P&#93; &#91;US1&#93; Write failing tests in src/lib/navigation/__tests__/staff-documents.test.ts for salon availability, Employees entry, effective overrides, document-only HR landing, company scope, module closure, unresolved permissions and unchanged unrelated navigation. | X-HR-010-T021 |
| [010:T025](../../../../specs/010-salon-staff-file/tasks.md#L108) | no | I | &#91;P&#93; &#91;US1&#93; Write failing component tests in src/app/c/&#91;slug&#93;/hr/staff-documents/__tests__/StaffFile.test.tsx covering Arabic and English, staff selection, inactive state, independent slots, filing workflow, tenant formatting, textual statuses, loading, empty, unauthorized, unavailable, validation and successful states. | HR-010-T025 |
| [010:T026](../../../../specs/010-salon-staff-file/tasks.md#L116) | no | I | &#91;US1&#93; Implement strict Gregorian civil-date parsing and tenant-local status calculation in src/lib/staff-documents/expiry.ts. Reuse src/i18n/formatting.ts and src/lib/utils/date-format.ts. Implement data-model.md §§3 and 7 for staff_documents.expires_on. Apply the 30-day display window independently of reminders. | X-HR-010-T026 |
| [010:T027](../../../../specs/010-salon-staff-file/tasks.md#L117) | no | I | &#91;US1&#93; Implement strict list, identifier and upload schemas in src/lib/validation/schemas/staff-documents.ts. Reuse validateFile and B3 with required extension matching. Preserve INVALID_FILE_TYPE and FILE_TYPE_MISMATCH. Apply data-model.md §3 for staff_documents.document_type, staff_documents.expires_on, staff_documents.file_size, staff_documents.mime_type and staff_documents.extension. | X-HR-010-T026 |
| [010:T028](../../../../specs/010-salon-staff-file/tasks.md#L118) | no | I | &#91;US1&#93; After T084 coordination, implement private storage in src/lib/staff-documents/storage.ts, src/lib/files/r2.ts and applicable shared storage adapters. Implement data-model.md §3 staff_documents.object_key. Generate immutable UUID-based private keys, support key-only writes without public URL generation, ensure identical behavior for both rollout states and exclude the namespace from public storage, deduplication and unrelated slug deletion. | X-HR-010-T026 |
| [010:T029](../../../../specs/010-salon-staff-file/tasks.md#L119) | no | I | &#91;US1&#93; Implement bounded reconciliation in src/lib/staff-documents/cleanup.ts and paged object listing in src/lib/files/r2.ts. Apply data-model.md §9 with last-modified information, 500-object pages, a conservative background age, bounded storage requests and shared advisory locks. Preserve ambiguous, busy, referenced and foreign objects. Integrate final platform cleanup through T086. | X-HR-010-T026 |
| [010:T030](../../../../specs/010-salon-staff-file/tasks.md#L120) | no | I | &#91;US1&#93; Implement transaction-aware auditing in src/lib/staff-documents/audit.ts using applicable conventions from src/lib/files/audit.ts. Follow data-model.md §5 for file_audit_logs.tenant_id, file_audit_logs.user_id, file_audit_logs.file_id, file_audit_logs.file_name, file_audit_logs.action, file_audit_logs.details and file_audit_logs.created_at. Propagate failures. | X-HR-010-T030 |
| [010:T031](../../../../specs/010-salon-staff-file/tasks.md#L121) | no | I | &#91;US1&#93; Implement tenant-qualified staff selection, current slots and initial filing in src/lib/staff-documents/documents.ts. Reuse effective cap and quota infrastructure. Lock the staff row, confirm active staff and missing slot, perform uncached projected usage checks, stage private bytes and insert the revision and audit atomically. Integrate immediate reminders through T053. | X-HR-010-T030 |
| [010:T032](../../../../specs/010-salon-staff-file/tasks.md#L122) | no | I | &#91;US1&#93; Implement src/app/api/hr/staff-documents/route.ts, src/app/api/hr/staff-documents/&#91;userId&#93;/route.ts and initial POST in src/app/api/hr/staff-documents/&#91;userId&#93;/upload/route.ts. Enforce the shared mapping, bounded form handling, deterministic pagination, safe projections, explicit tenant conditions and private no-store headers. | X-HR-010-T030 |
| [010:T033](../../../../specs/010-salon-staff-file/tasks.md#L123) | no | I | &#91;US1&#93; Integrate effective company-only navigation in src/lib/navigation/module-sidebar.ts, src/lib/workspace/shortcut-catalog.ts, src/components/pospay/TenantShell.tsx, src/components/layout/ModuleSidebar.tsx, src/components/layout/Navbar.tsx, src/app/c/&#91;slug&#93;/hr/employees/page.tsx and src/app/c/&#91;slug&#93;/settings/role-permissions/page.tsx. Support a document-only HR landing without a new module flag. | X-HR-010-T030 |
| [010:T034](../../../../specs/010-salon-staff-file/tasks.md#L124) | no | I | &#91;US1&#93; Add localized permission, navigation, type, status, upload and refusal messages in messages/ar/staff.json, messages/en/staff.json, messages/ar/nav.json, messages/en/nav.json, messages/ar/settings.json and messages/en/settings.json. | HR-010-T034 |
| [010:T035](../../../../specs/010-salon-staff-file/tasks.md#L125) | no | I | &#91;US1&#93; Build src/app/c/&#91;slug&#93;/hr/staff-documents/page.tsx and src/app/c/&#91;slug&#93;/hr/staff-documents/StaffFile.tsx using CompanyScopeGuard, effective permissions and ui-sdk. Implement paginated selection, upload, independent slots, accessible textual states, Gregorian dates, Latin digits, tenant formatting, internal table scrolling and required touch targets. | HR-010-T034 |
| [010:T036](../../../../specs/010-salon-staff-file/tasks.md#L126) | no | I | &#91;US1&#93; Register the first three handlers as C in src/lib/branches/scope-coverage.ts. Register only genuine new system callers. Regenerate src/lib/navigation/company-only.ts through scripts/generate-company-only.mjs. Keep ordinary staff handlers outside system and raw database allowlists. | HR-010-T034 |
| [010:T037](../../../../specs/010-salon-staff-file/tasks.md#L127) | no | U | &#91;US1&#93; Rerun T017–T025 and execute quickstart.md §§4–6 and the status portion of §11. Verify all valid associations, all refused files, zero retained invalid charges and SC-001 timing across at least ten representative trials with individual durations. | X-HR-010-T037 |

</details>


<details>
<summary>010 · Phase 4 — User Story 2 — Review documents securely (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [010:T038](../../../../specs/010-salon-staff-file/tasks.md#L137) | no | I | &#91;P&#93; &#91;US2&#93; Extend src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts with failing download tests for valid and inactive subjects, all eight fresh-permission refusals, exact bytes, generated filenames, content length, MIME, no-store, nosniff, missing and foreign identifiers, stale links, revocation, both privacy rollout states, missing objects and audit failure. | X-HR-010-T038 |
| [010:T039](../../../../specs/010-salon-staff-file/tasks.md#L138) | no | I | &#91;P&#93; &#91;US2&#93; Write failing isolation tests in src/app/api/hr/staff-documents/__tests__/generic-files.pglite.test.ts for list, search, preview, retrieval, linking, copying, movement, deletion, thumbnails, collections, versions and restoration. Verify no generic row is created during ordinary filing and no private namespace reuse is permitted. | X-HR-010-T038 |
| [010:T040](../../../../specs/010-salon-staff-file/tasks.md#L139) | no | I | &#91;P&#93; &#91;US2&#93; Extend src/lib/auth/__tests__/staff-document-permissions.pglite.test.ts with operation-level tests for ordinary employees, unrelated permissions, revoked overrides, disabled modules, inactive actors, membership changes, scoped actors and unavailable station context. | X-HR-010-T038 |
| [010:T041](../../../../specs/010-salon-staff-file/tasks.md#L140) | no | I | &#91;P&#93; &#91;US2&#93; Extend src/lib/staff-documents/__tests__/audit.pglite.test.ts with failing download tests requiring a committed audit before byte release and no successful audit after failed object retrieval. | X-HR-010-T038 |
| [010:T042](../../../../specs/010-salon-staff-file/tasks.md#L141) | no | I | &#91;P&#93; &#91;US2&#93; Extend src/app/c/&#91;slug&#93;/hr/staff-documents/__tests__/StaffFile.test.tsx with failing download, revoked access, unavailable content, inactive review and localized recovery tests. | X-HR-010-T042 |
| [010:T043](../../../../specs/010-salon-staff-file/tasks.md#L149) | no | I | &#91;US2&#93; Implement protected retrieval in src/lib/staff-documents/documents.ts, storage.ts, access.ts and audit.ts. Resolve tenant/user/revision together, validate the private key, buffer bounded content, recheck permission and current revision and commit the download audit before releasing bytes. | HR-010-T043 |
| [010:T044](../../../../specs/010-salon-staff-file/tasks.md#L150) | no | I | &#91;US2&#93; Implement src/app/api/hr/staff-documents/&#91;userId&#93;/&#91;documentId&#93;/download/route.ts using the common authorization adapter and download contract. Return generated filenames, canonical MIME, length, private no-store and nosniff. Return controlled JSON failures without exposed storage locators. Register disposition C. | HR-010-T043 |
| [010:T045](../../../../specs/010-salon-staff-file/tasks.md#L151) | no | I | &#91;US2&#93; Integrate authenticated downloads and accessible recovery in src/app/c/&#91;slug&#93;/hr/staff-documents/StaffFile.tsx, messages/ar/staff.json and messages/en/staff.json. Preserve confidential behavior in applicable storage and attachment access integrations. Regenerate company-only navigation. | HR-010-T043 |
| [010:T046](../../../../specs/010-salon-staff-file/tasks.md#L152) | no | U | &#91;US2&#93; Rerun T038–T042 and execute quickstart.md §§7–8 and 14. Require passing private-only tests with rollout enabled and disabled, distinct objects, immediate revocation and zero unauthorized application disclosure. Record bucket/CDN policy separately under Not verified. Do not change production configuration. | X-HR-010-T046 |

</details>


<details>
<summary>010 · Phase 5 — User Story 3 — Receive advance expiry alerts (P2)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [010:T047](../../../../specs/010-salon-staff-file/tasks.md#L162) | no | I | &#91;P&#93; &#91;US3&#93; Extend src/lib/staff-documents/__tests__/expiry.test.ts with failing tests for independent thresholds, previously delivered thresholds, ordinary progression, late uploads, D = 1 immediately before midnight, a date transition before publication and suppression at D ≤ 0. | X-HR-010-T047 |
| [010:T048](../../../../specs/010-salon-staff-file/tasks.md#L163) | no | I | &#91;P&#93; &#91;US3&#93; Extend src/lib/staff-documents/__tests__/reminders.pglite.test.ts with failing tests for upload-time evaluation at 7, 6 and 1 days, no direct cron dependency, both outstanding thresholds, immediate publication rollback, distinct recipient accounts, fresh overrides, scope, active membership, account linkage, disabled HR, inactive subjects, unavailable companies, absent recipients, later eligibility, offline persistence, retries, restart, reading and dismissal. | X-HR-010-T047 |
| [010:T049](../../../../specs/010-salon-staff-file/tasks.md#L164) | no | I | &#91;P&#93; &#91;US3&#93; Write failing tests in src/app/api/cron/__tests__/staff-document-expiry.pglite.test.ts for authentication before work, rejected processing overrides, ascending (tenant_id, id) order, batches of 500, at least 1,001 documents in A plus B, persisted continuation, crash before commit, replay after commit, sweep restart, failed-tenant continuation and bounded cleanup. Instrument separate withTenant contexts and assert no cross-tenant document or recipient reads. Verify narrow system callers, reserved progress protection, aggregate-only responses and post-commit refresh. | X-HR-010-T047 |
| [010:T050](../../../../specs/010-salon-staff-file/tasks.md#L165) | no | I | &#91;P&#93; &#91;US3&#93; Write failing tests in src/components/account/__tests__/staff-document-notification.test.tsx and the account notification read integration exercised by src/lib/staff-documents/__tests__/reminders.pglite.test.ts for persisted translation keys, exact safe parameters, read-time language changes, Arabic fallback, malformed-descriptor handling, unchanged unrelated notifications, minimal realtime payloads, expected-company verification and fresh destination authorization. | X-HR-010-T047 |
| [010:T051](../../../../specs/010-salon-staff-file/tasks.md#L166) | no | I | &#91;P&#93; &#91;US3&#93; Extend src/lib/staff-documents/__tests__/concurrency.pg.test.ts wherever genuine independent transactions are required. Prove overlapping scheduler and upload-time evaluation cannot create duplicate claims or inbox rows. Prove concurrent checkpoint writers cannot lose successful progress. | X-HR-010-T051 |
| [010:T052](../../../../specs/010-salon-staff-file/tasks.md#L174) | no | I | &#91;US3&#93; Implement independent threshold selection in src/lib/staff-documents/expiry.ts using data-model.md §7 and research.md §10. Apply 1 ≤ D ≤ threshold independently for 30 and 7, preserve the 30-day display rule and exclude today and past dates. | X-HR-010-T052 |
| [010:T053](../../../../specs/010-salon-staff-file/tasks.md#L175) | no | I | &#91;US3&#93; Implement the shared transactional evaluator in src/lib/staff-documents/reminders.ts and recipient checks in src/lib/staff-documents/access.ts. Implement data-model.md §4 for staff_document_reminders.threshold_days, staff_document_reminders.message_key and staff_document_reminders.message_params. Resolve active recipients through their own scope and fresh permission. Lock and revalidate the revision and date. Integrate immediate evaluation for 1 ≤ D ≤ 7 into src/lib/staff-documents/documents.ts using the already-open filing transaction. | X-HR-010-T052 |
| [010:T054](../../../../specs/010-salon-staff-file/tasks.md#L176) | no | I | &#91;US3&#93; Implement read-time i18n in src/app/api/account/notifications/route.ts through existing locale resources and src/lib/notifications/account-locale.ts. Add window-specific title and message translations to messages/ar/staff.json and messages/en/staff.json. Validate persisted descriptors and provide safe Arabic fallback. Integrate post-commit broadcastAccountChange through src/lib/websocket/broadcast.ts. Preserve other inbox types and delivery evidence. | X-HR-010-T052 |
| [010:T055](../../../../specs/010-salon-staff-file/tasks.md#L177) | no | I | &#91;US3&#93; Implement src/lib/staff-documents/scheduler.ts and src/app/api/cron/staff-document-expiry/route.ts using src/lib/security/internal-secret.ts, src/lib/db/system-tenant.ts and src/lib/db/tenant-context.ts. Follow data-model.md §§5 and 10 for system_settings.key, system_settings.value and system_settings.updated_at. Reserve checkpoint records from ordinary reads and writes in src/app/api/sys-control/settings/route.ts. Authenticate before work, enumerate company IDs only, process through separate withTenant calls, use 500-row keyset pages, persist committed positions and failed-tenant retry positions, coordinate overlapping invocations, resume reconciliation and return the documented aggregate outcomes. | X-HR-010-T052 |
| [010:T056](../../../../specs/010-salon-staff-file/tasks.md#L178) | no | I | &#91;US3&#93; Implement protected reminder navigation in src/components/account/NotificationDropdown.tsx and src/app/c/&#91;slug&#93;/login/page.tsx. Establish the intended authenticated company context, accept only the fixed destination, verify the tenant and reopen the authorized staff-file screen with current state. | X-HR-010-T056 |
| [010:T057](../../../../specs/010-salon-staff-file/tasks.md#L179) | no | I | &#91;US3&#93; Register the scheduler under category cron in src/__tests__/fixtures/tenant-isolation-allowlist.json with a narrow reviewed reason. Register actual system callers in SYSTEM_PATH_ALLOWLIST in src/lib/branches/scope-coverage.ts. Synchronize applicable application paths with eslint-rules/no-system-tenant-in-app.js. Document hourly invocation, continuation, retry, operational monitoring and separate authorization in docs/pospay/DEPLOY_DOKPLOY.md. | X-HR-010-T056 |
| [010:T058](../../../../specs/010-salon-staff-file/tasks.md#L180) | no | U | &#91;US3&#93; Rerun T047–T051 and execute quickstart.md §§11–13. Demonstrate late filing before midnight, suppression on expiry day, exactly one claim per eligible threshold, multiple 500-row batches, restart from persisted progress, independent tenant recovery, no cross-tenant reads, read-time translation and correct company navigation. Record local scheduler evidence separately from live registration. | X-HR-010-T058 |

</details>


<details>
<summary>010 · Phase 6 — User Story 4 — Renew or remove documents (P3)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [010:T059](../../../../specs/010-salon-staff-file/tasks.md#L190) | no | I | &#91;P&#93; &#91;US4&#93; Extend src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts with failing replacement and removal contract tests covering explicit confirmation, all eight shared refusal mappings for DELETE and replacement, 200, 204, exact missing-versus-changed revision behavior, inactive restriction, foreign identifiers and repeated deletion. | X-HR-010-T059 |
| [010:T060](../../../../specs/010-salon-staff-file/tasks.md#L191) | no | I | &#91;P&#93; &#91;US4&#93; Extend src/lib/staff-documents/__tests__/documents.pglite.test.ts with failing tests for immutable new revision UUIDs, one current slot, old-link invalidation, superseded stored-file removal, failed validation, storage failure, database rollback, stale writes, inactive retention and second-tenant preservation. | X-HR-010-T059 |
| [010:T061](../../../../specs/010-salon-staff-file/tasks.md#L192) | no | I | &#91;P&#93; &#91;US4&#93; Extend src/lib/staff-documents/__tests__/storage.pglite.test.ts with failing checks for larger, smaller and same-size renewals, net quota credit, repeated removal, unchanged failed mutations and both recalculation functions after successful changes. | X-HR-010-T059 |
| [010:T062](../../../../specs/010-salon-staff-file/tasks.md#L193) | no | I | &#91;P&#93; &#91;US4&#93; Extend src/lib/staff-documents/__tests__/reminders.pglite.test.ts with failing tests for removal of obsolete claims and inbox records, independent eligibility for a new revision, immediate renewal evaluation within seven days, rollback preservation, inactive staff and reactivation. | X-HR-010-T059 |
| [010:T063](../../../../specs/010-salon-staff-file/tasks.md#L194) | no | I | &#91;P&#93; &#91;US4&#93; Extend src/lib/staff-documents/__tests__/cleanup.pglite.test.ts with failing storage-backed checks proving the superseded object exists before replacement, remains until commit and is physically absent afterward when unreferenced. Verify replacement bytes remain readable. Cover rollback, uncertain results, surviving references, malformed and foreign keys, interrupted cleanup and reconciliation after tenant deletion. | X-HR-010-T063 |
| [010:T064](../../../../specs/010-salon-staff-file/tasks.md#L195) | no | I | &#91;P&#93; &#91;US4&#93; Extend src/lib/staff-documents/__tests__/audit.pglite.test.ts with failing replacement and removal tests. Require documentId and previousDocumentId on replacement, forbid an unnecessary previous identifier on other actions, verify actor, timestamp, privacy and atomic rollback. | X-HR-010-T063 |
| [010:T065](../../../../specs/010-salon-staff-file/tasks.md#L196) | no | I | &#91;P&#93; &#91;US4&#93; Extend the T083 baseline in src/lib/billing/__tests__/delete-tenant-staff-documents.pglite.test.ts with real staff documents and reminders. Keep all normal track_storage triggers enabled. Observe target app.tenant_id before staff queries, the same transaction identity through rollback and commit, effective tenant isolation, explicit cleanup, preserved shared accounts, financial history, unchanged B, no pooled context leakage and absence of the individual 0161 guard. | X-HR-010-T063 |
| [010:T066](../../../../specs/010-salon-staff-file/tasks.md#L197) | no | I | &#91;P&#93; &#91;US4&#93; Write failing account company-deletion tests in src/app/api/account/companies/__tests__/delete-staff-documents.pglite.test.ts exercising the existing replica-mode transaction. Verify local tenant context before staff access, same transaction identity, explicit notification/reminder/document/audit cleanup, rollback, post-commit removal, failed cleanup recovery, no individual dependency guard and unchanged B. | X-HR-010-T063 |
| [010:T067](../../../../specs/010-salon-staff-file/tasks.md#L198) | no | I | &#91;P&#93; &#91;US4&#93; Extend src/app/c/&#91;slug&#93;/hr/staff-documents/__tests__/StaffFile.test.tsx with failing renewal, removal, confirmation, cancellation, stale recovery, foreign dependency conflict, inactive staff, accessible dialog and localized success tests. | HR-010-T067 |
| [010:T068](../../../../specs/010-salon-staff-file/tasks.md#L199) | no | I | &#91;P&#93; &#91;US4&#93; Extend src/lib/staff-documents/__tests__/concurrency.pg.test.ts for genuine simultaneous replacement, replacement-versus-removal, reminder-versus-renewal and upload-versus-cleanup races requiring independent PostgreSQL connections. | HR-010-T067 |
| [010:T085](../../../../specs/010-salon-staff-file/tasks.md#L203) | no | I | &#91;US4&#93; After rebasing onto PR #167 (007, slice 1, ticket A), inspect src/app/api/work-orders/&#91;id&#93;/route.ts, src/lib/utils/file-cleanup.ts, src/lib/files/storage-lifecycle.ts, src/lib/files/storage.ts, src/lib/files/dedup-candidate.ts and src/lib/files/attachment-access.ts. Verify the final platform migration number and pospay_file_row_has_foreign_dependencies. Add failing integrated tests in src/app/api/hr/staff-documents/__tests__/generic-files.pglite.test.ts, src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts and src/lib/staff-documents/__tests__/cleanup.pglite.test.ts. Cover no associated row, authorized associated rows, foreign dependency in B, all-row authorization before deletion, 409 FOREIGN_FILE_DEPENDENCIES for replacement and removal, complete rollback, staged-object recovery, unchanged B, no pre-commit deletion, ownership recognition and actual successful removal after dependencies are cleared. | HR-010-T085 |
| [010:T069](../../../../specs/010-salon-staff-file/tasks.md#L211) | no | I | &#91;US4&#93; Implement replacement and removal validation in src/lib/validation/schemas/staff-documents.ts. Extend src/lib/staff-documents/documents.ts, audit.ts and reminders.ts with staff-row locking, expected revisions, active-subject rules, projected usage, private staging, revalidation, atomic obsolete reminder cleanup, independent immediate reminder evaluation, mandatory replacement audit and immutable revision changes. | X-HR-010-T069 |
| [010:T070](../../../../specs/010-salon-staff-file/tasks.md#L212) | no | I | &#91;US4&#93; Complete replacement POST in src/app/api/hr/staff-documents/&#91;userId&#93;/upload/route.ts and DELETE in src/app/api/hr/staff-documents/&#91;userId&#93;/&#91;documentId&#93;/route.ts. Apply the confirmation, lookup, locked recheck and conflict contracts. Map FOREIGN_FILE_DEPENDENCIES after rollback. Register the fifth person-facing handler as C. | X-HR-010-T069 |
| [010:T071](../../../../specs/010-salon-staff-file/tasks.md#L213) | no | I | &#91;US4&#93; Complete post-commit processing in src/lib/staff-documents/cleanup.ts, src/lib/staff-documents/storage.ts and src/lib/db/storage-quota.ts. Invalidate usage caches, refresh affected inboxes, preserve recoverable staged and released objects after failures and prevent physical deletion before commit. | X-HR-010-T069 |
| [010:T086](../../../../specs/010-salon-staff-file/tasks.md#L214) | no | I | &#91;US4&#93; Integrate the rebased shared lifecycle in src/lib/staff-documents/documents.ts, cleanup.ts, src/lib/utils/file-cleanup.ts, src/lib/files/storage-lifecycle.ts, src/lib/files/storage.ts and applicable attachment-access and deduplication adapters. Use releaseDocumentFiles(tx, tenantId, attachedToType, attachedToId, authorize) inside the tenant transaction for applicable associated file rows. Require requireCompanyScreen, fresh manageStaffDocuments and matching tenant and document association in authorize(row). Propagate Error('FOREIGN_FILE_DEPENDENCIES') for complete rollback. Pass each returned locator and the superseded dedicated private locator to deleteObjectIfUnreferenced after commit. Extend ownership validation for the reserved UUID namespace, include tenant-qualified staff references in the recount and redact staff locators in diagnostics. Preserve other platform namespaces. Rerun T085. | X-HR-010-T069 |
| [010:T072](../../../../specs/010-salon-staff-file/tasks.md#L215) | no | I | &#91;US4&#93; Implement the narrowly scoped existing-transaction tenant execution form in src/lib/db/tenant-context.ts and integrate src/lib/billing/delete-tenant.ts. After locking the verified tenant, establish SET LOCAL app.tenant_id through parameterized set_config('app.tenant_id', tenantId, true) before any staff-document read or write. Preserve explicit tenant predicates, application-role isolation for feature DML, system branch scope, the same transaction, billing checks and normal triggers. Capture keys and matching notification identities, remove dependent records in order and finalize usage after tracking activity. Never call the individual file dependency guard during tenant deletion. | X-HR-010-T072 |
| [010:T073](../../../../specs/010-salon-staff-file/tasks.md#L216) | no | I | &#91;US4&#93; Integrate the same approved tenant execution form into src/app/api/account/companies/route.ts using its existing adminClient transaction. Set local target tenant context before staff access. Preserve financial checks and replica-mode behavior. Explicitly remove captured matching notifications, claims, documents and audits before the generic sweep. Use no second connection or independent commit. Perform guarded cleanup and surviving-account refresh after commit only. | X-HR-010-T072 |
| [010:T074](../../../../specs/010-salon-staff-file/tasks.md#L217) | no | I | &#91;US4&#93; Implement replacement, removal and conflict recovery in src/app/c/&#91;slug&#93;/hr/staff-documents/StaffFile.tsx, messages/ar/staff.json and messages/en/staff.json. Require explicit confirmation, reload current state after conflict, support FOREIGN_FILE_DEPENDENCIES, prevent inactive renewal and retain authorized review and removal. Regenerate company-only navigation. | X-HR-010-T072 |
| [010:T075](../../../../specs/010-salon-staff-file/tasks.md#L218) | no | U | &#91;US4&#93; Rerun T059–T068, T083 and T085, then execute quickstart.md §§9–10 and 14–15. Verify both deletion workflows, transaction-local tenant context, physical superseded-file removal, post-commit failure recovery, dependency rollback, audit, exact accounting and preservation of the previous revision in every failed replacement case. | X-HR-010-T075 |

</details>


<details>
<summary>010 · Phase 7 — Polish and cross-cutting verification</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [010:T076](../../../../specs/010-salon-staff-file/tasks.md#L226) | no | U | &#91;P&#93; Execute quickstart.md §16 in Arabic RTL and English LTR at 390, 820, 1024 and 1440 px across changed HR, permission, notification and login screens. Verify minimum 44 × 44 px targets below 1024 px, internal table scrolling, preserved columns, smaller phone text, keyboard focus, accessible labels, Gregorian dates, Latin digits and no page overflow. | X-HR-010-T076 |
| [010:T077](../../../../specs/010-salon-staff-file/tasks.md#L227) | no | P | &#91;P&#93; Verify translation completeness and ui-sdk adoption in src/app/c/&#91;slug&#93;/hr/staff-documents/StaffFile.tsx, src/app/c/&#91;slug&#93;/hr/employees/page.tsx, src/app/c/&#91;slug&#93;/settings/role-permissions/page.tsx, src/app/c/&#91;slug&#93;/login/page.tsx, src/components/account/NotificationDropdown.tsx, src/components/layout/ModuleSidebar.tsx, src/components/layout/Navbar.tsx and src/components/pospay/TenantShell.tsx. Preserve existing component props and exports. | X-HR-010-T077 |
| [010:T078](../../../../specs/010-salon-staff-file/tasks.md#L228) | no | P | &#91;P&#93; Verify the full route and database inventory with src/__tests__/tenant-isolation-inventory.test.ts, src/__tests__/branch-scope-ratchet.test.ts, src/__tests__/company-only-ratchet.test.ts, src/__tests__/rls-coverage.test.ts and src/lib/db/__tests__/tenant-isolation.pglite.test.ts. Assert exactly five company-only staff handlers, reviewed cron and system paths, no ordinary HR system caller, no broad privileged access, no new RLS exemption, no unfiltered staff reads and no cross-tenant scheduler queries. Verify reviewed platform lifecycle callers remain synchronized. | X-HR-010-T077 |
| [010:T079](../../../../specs/010-salon-staff-file/tasks.md#L229) | no | P | Verify drizzle/&lt;PM-number&gt;_salon_staff_documents.sql, matching snapshot and drizzle/meta/_journal.json after rebase. Confirm actual contiguous numbering, platform guard availability, strictly increasing timestamps, transactional compatibility, preserved grants, clean generation, from-empty replay, no applied migration edits and no unrelated data changes. | X-HR-010-T079 |
| [010:T080](../../../../specs/010-salon-staff-file/tasks.md#L230) | no | U | Run the focused feature and regression commands below using exact paths and --maxWorkers=2 --runTestsByPath. Run justified local PostgreSQL races separately. Record actual failures and rerun after correction. | X-HR-010-T080 |
| [010:T081](../../../../specs/010-salon-staff-file/tasks.md#L231) | no | U | Run the complete constitutional gates. Require zero TypeScript errors, zero ESLint errors, successful migration validation and passing Jest CI. Rerun any load-only failure independently and disclose it. | X-HR-010-T080 |
| [010:T082](../../../../specs/010-salon-staff-file/tasks.md#L232) | no | U | Complete the evidence matrix in quickstart.md §§18–19 for SC-001 through SC-011. Record migration number, migration scope, platform integration head, actual gate results, real concurrency evidence, normal-trigger cascade, both deletion paths, both privacy settings, physical replacement cleanup, permission mappings, scheduler continuation and isolated read-time i18n. Place bucket privacy, production rollout and external scheduler evidence under Not verified until confirmed. Follow the constitution and docs/pospay/PIPELINE.md for lead-owned delivery and independent heavy review. | X-HR-010-T082 |

</details>

<a id="task4"></a>
### SAL-P04-CLEAN · 50 primary rows · [Walkthrough](#p04)


<details>
<summary>015 · Phase 1 — Setup</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [015:T001](../../../../specs/015-salon-appointments-booking/tasks.md#L9) | yes | P | Check the seven dated PM decisions against specs/015-salon-appointments-booking/spec.md, preserve Q10b and verify the independent policy interfaces below. Owner dispositions are tracked separately after Phase 5. | X-BOOK-015-T001 |
| [015:T002](../../../../specs/015-salon-appointments-booking/tasks.md#L10) | yes | P | Confirm base, predecessor, PM migration slot, journal and snapshot chain in drizzle/meta/. Read AGENTS.md, docs/pospay/PIPELINE.md, installed Next guides and ui-sdk instructions. Check package evidence against package-lock.json. | X-BOOK-015-T001 |
| [015:T003](../../../../specs/015-salon-appointments-booking/tasks.md#L11) | yes | I | Inventory legacy routes, permissions, scope writers and all journal replay paths in src/__tests__/service-appointments-inventory.test.ts. Trace _journal.json readers and their constructors, helpers, aliases, native loaders and static PGlite creation across source, scripts and all test suffixes. Add a failing check for any path bypassing T007, including new direct replays. Include both tenant cleanup paths and negative assertions for legacy deep links. | X-BOOK-015-T003 |

</details>


<details>
<summary>015 · Phase 2 — Foundational prerequisites</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [015:T004](../../../../specs/015-salon-appointments-booking/tasks.md#L17) | yes | I | &#91;P&#93; Write empty, upgrade, drift, overlap guard and rollback tests in src/lib/db/__tests__/service-appointments-migration.pglite.test.ts including nonfinite preflight counts and a missing or altered exclusion as negative controls using the migration rehearsal. | X-BOOK-015-T004 |
| [015:T005](../../../../specs/015-salon-appointments-booking/tasks.md#L18) | yes | I | &#91;P&#93; Write two-tenant RLS, CHECK, FK, role and pre/post ACL tests in src/lib/db/__tests__/service-appointments-rls.pglite.test.ts. Include direct conflict, reactivation, malformed ranges, both infinities (23514), and the −720/+840 boundaries and neighbours. | X-BOOK-015-T004 |
| [015:T006](../../../../specs/015-salon-appointments-booking/tasks.md#L19) | yes | I | &#91;P&#93; Define independent pinned-session fixtures and D1–D3 in src/lib/appointments/booking/__tests__/booking.pg.test.ts. Require real app role, blocker observations and nonblocking controls. | X-BOOK-015-T004 |
| [015:T007](../../../../specs/015-salon-appointments-booking/tasks.md#L20) | yes | I | Implement the shared construction factory in src/lib/db/test-support/replay-pglite.ts with Module._load(require.resolve('@electric-sql/pglite/contrib/btree_gist'), null, false) and merged extensions. Route every T003 path through it, including src/lib/db/test-support/replay-migrations.ts, src/__tests__/migrations-from-empty.pglite.test.ts, src/lib/db/__tests__/{schema-indexes,schema-catalog,recount-storage,platform-storage-functions}.pglite.test.ts and all independent API, library and nonstandard test loops. Preserve parsers, other options, cutoffs and callbacks. Verify no unregistered journal path remains. | X-BOOK-015-T004 |
| [015:T008](../../../../specs/015-salon-appointments-booking/tasks.md#L21) | yes | I | Declare four tenant tables, CHECKs with CASE-guarded finite arithmetic, existing enum reuse, references, indexes and constraint documentation in src/lib/db/schema.ts. In src/lib/db/__tests__/schema-indexes.pglite.test.ts use AND NOT ix.indisexclusion for ordinary parity and assert the complete contype = 'x' inventory and matching GiST indexes separately per model. Implement every field below with the constraints in data-model.md. | X-BOOK-015-T008 |
| [015:T009](../../../../specs/015-salon-appointments-booking/tasks.md#L26) | yes | I | Generate provisional drizzle/0177_service_appointments.sql and drizzle/meta/ entries after PM confirmation. Include owner-run extension, guarded validation, immediate GiST exclusion with its implicit index only, forced RLS and new-table ACLs only. Require schema-indexes.pglite.test.ts parity and re-run generation to zero changes. | X-BOOK-015-T008 |
| [015:T010](../../../../specs/015-salon-appointments-booking/tasks.md#L27) | no | P | Run the T003 inventory, empty and cutoff-to-head replays, independent catalogue and storage loops, exclusion parity including drift controls, and T004–T006. Prove D1 fails without the exclusion in the isolated fixture. Restore clean replay and capture evidence against specs/015-salon-appointments-booking/quickstart.md. | X-BOOK-015-T010 |
| [015:T011](../../../../specs/015-salon-appointments-booking/tasks.md#L28) | yes | I | Write deletion tests in src/app/api/account/companies/__tests__/delete-service-appointments.pglite.test.ts and src/lib/billing/__tests__/delete-tenant-service-appointments.pglite.test.ts including absent tables, rollback and neighbour preservation. | X-BOOK-015-T011 |
| [015:T012](../../../../specs/015-salon-appointments-booking/tasks.md#L29) | yes | I | Implement scoped permanent cleanup in src/lib/appointments/booking/cleanup.ts, src/app/api/account/companies/route.ts and src/lib/billing/delete-tenant.ts. Register reservations/events in BRANCH_STAMPED_TABLES and document application filtering for tenant-wide conflict and replay checks in NON_RLS_BRANCH_TABLES and serviceAppointmentLines in BRANCH_CHILD_TABLES in src/lib/branches/scope-coverage.ts. Add only src/lib/appointments/booking/cleanup.ts to CHILD_SYSTEM_PATHS in src/__tests__/branch-writers-ratchet.test.ts, outside EXPECTED_CHILD_MUTATIONS. Verify both deletion callers and tenant predicates. Update TENANT_TABLES_WITHOUT_APP_USER_UPDATE for lines/events in src/lib/db/test-support/app-user-grant-expectations.ts. Run the no-update lock ratchet. | X-BOOK-015-T011 |
| [015:T013](../../../../specs/015-salon-appointments-booking/tasks.md#L30) | yes | I | Create explicit allow/deny policy fixtures in src/lib/appointments/booking/test-support/fixtures.ts and test scope and fail-closed defaults in src/lib/appointments/booking/__tests__/access.pglite.test.ts. Cover all business types, mixed activities, missing membership, hidden conflicts and retired catalogue. Keep real tenant, branch, calendar and identity checks. | X-BOOK-015-T011 |
| [015:T014](../../../../specs/015-salon-appointments-booking/tasks.md#L31) | yes | I | Implement shared Q4 eligibility, actor/subject checks and one booking access function in src/lib/appointments/booking/{access,enablement}.ts per access. Deny booking operations and hide navigation without a resolved grant. All callers including replay use this function. Only test composition supplies fixture grants. Keep company manageItems independent. | X-BOOK-015-T011 |
| [015:T015](../../../../specs/015-salon-appointments-booking/tasks.md#L32) | yes | I | Implement strict schemas, error mapping, common lock order, audit and keyed receipts in src/lib/validation/schemas/service-appointments.ts and src/lib/appointments/booking/{http,transaction}.ts. Use stable request-only hashes and route resources. After the shared period barrier and sorted locks pass action, original/proposed staff, intervals and months to one close-policy function before new booking effects. Refuse unresolved policy in production. Verify rollback under app_user. | X-BOOK-015-T015 |

</details>


<details>
<summary>015 · Phase 3 — User Story 1 — Book a service (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [015:T016](../../../../specs/015-salon-appointments-booking/tasks.md#L42) | yes | I | &#91;P&#93; Add boundary, aggregation, folds, gaps, midnight day bounds in Beirut/Havana, invalid tenant zone and zone-change tests in src/lib/appointments/booking/__tests__/time.test.ts. | X-BOOK-015-T016 |
| [015:T017](../../../../specs/015-salon-appointments-booking/tasks.md#L43) | yes | I | &#91;P&#93; Add options, 60-row agenda pagination, scoped navigation read and redaction, buffer edits, forged inputs, preview, conflict redaction, retries, cross-tenant cases, both DELETE dependency matrices (zero buffers, historical lines, all customer states with/without credit history), customer appointment dependencies with and without the error contract, fallback 23503 and early company refusal in src/app/api/__tests__/service-appointments.pglite.test.ts. | X-BOOK-015-T016 |
| [015:T018](../../../../specs/015-salon-appointments-booking/tasks.md#L44) | yes | I | &#91;P&#93; Test partial agenda, next page, retry and scope reset, editor, slug and subdomain guards, navigation invalidation including stale responses in all three shells, legacy navigation and no-vehicle tests in src/components/appointments/__tests__/ServiceAppointments.test.tsx and src/lib/navigation/__tests__/service-appointments-sidebar.test.ts. | X-BOOK-015-T016 |
| [015:T019](../../../../specs/015-salon-appointments-booking/tasks.md#L45) | no | I | Extend src/lib/appointments/booking/__tests__/booking.pg.test.ts with W1 and the create/buffer cases of H5–H8 (assert H8 waits before checking dependencies) using distinct operators and real writer calls. | X-BOOK-015-T019 |
| [015:T020](../../../../specs/015-salon-appointments-booking/tasks.md#L46) | yes | I | Implement raw zone validation, civil day bounds, snapshots, sorted advisory then item FOR SHARE locks and buffer revisions in src/lib/appointments/booking/{time,services}.ts. Add C GET/PUT src/app/api/service-appointments/buffers/&#91;itemId&#93;/route.ts. Call requireCompanyScreen(scopeOf(session)) in both before parsing or writes, recheck fresh company manageItems, register in C_ROUTES_WITHOUT_A_COMPANY_ONLY_SCREEN in src/__tests__/company-only-ratchet.test.ts and run node scripts/generate-company-only.mjs for src/lib/navigation/company-only.ts. | X-BOOK-015-T020 |
| [015:T021](../../../../specs/015-salon-appointments-booking/tasks.md#L47) | yes | I | Implement common preview and save calendar validation in src/lib/appointments/booking/calendar.ts using existing roster occurrences and active approved coverage. Share working-date, touched-day, bound interval and captured leave-zone checks from calendar. | X-BOOK-015-T020 |
| [015:T022](../../../../specs/015-salon-appointments-booking/tasks.md#L48) | yes | I | Implement scoped reads and create in src/lib/appointments/booking/{read,create}.ts. Lock branch then activity, performer profile and customer FOR SHARE before T020 locks. Recheck scope, active flags and destination zone per atomic order. Recheck eligibility, version, snapshots, live coverage independent of occurrence UUID and line totals. Translate named 23P01 after rollback. Call requireBranchAccess inside create.ts before inserting lines and add that file to EXPECTED_CHILD_WRITERS in src/__tests__/branch-writers-ratchet.test.ts. Wire src/app/api/service-appointments/route.ts and {options,preview,&#91;id&#93;}/route.ts beneath it. Pass scopeOf(session) to F readers registered in SCOPE_AWARE_LIBRARIES. Extend DELETE in src/app/api/{items,customers}/&#91;id&#93;/route.ts per dependency rules, and publish post-commit service invalidations for catalogue changes and branch-bound service-appointment invalidations for creates. Include tenant item FOR UPDATE before fresh dependency queries, pre-archive kind: 'appointment' counts and fallback FK errors. | X-BOOK-015-T020 |
| [015:T023](../../../../specs/015-salon-appointments-booking/tasks.md#L49) | yes | I | Build src/components/appointments/{ServiceAppointments,BookingEditor,ServiceBufferEditor}.tsx and messages/{ar,en}/ entries per screen. While nextCursor remains, show an incomplete-day warning and accessible Load more. Append in order, reset on filter/scope changes and handle retry without suggesting availability. Include accessible uncertainty and conflict recovery. | X-BOOK-015-T020 |
| [015:T024](../../../../specs/015-salon-appointments-booking/tasks.md#L50) | yes | I | Subscribe to service and branch-bound service-appointment invalidations as specified in the navigation contract. Wire guarded src/app/c/&#91;slug&#93;/service-appointments/page.tsx and company-only buffer editor in src/app/c/&#91;slug&#93;/items/page.tsx. Implement F src/app/api/my/service-appointments/navigation/route.ts using T014, scopeOf(session) and a registered scope-aware reader. Implement navigation in src/components/appointments/navigation.ts using useMyScope, local invalidation on item save in src/components/modals/ItemFormModal.tsx, deletion on the items page, booking changes and remote updates. Pass the flag into NavScope in src/components/layout/{ModuleSidebar,Navbar}.tsx and src/components/pospay/TenantShell.tsx. Keep src/lib/navigation/module-sidebar.ts independent of the Q5 permission name. Verify src/app/c/&#91;slug&#93;/__tests__/layout-tenant-binding.test.tsx stays green without a layout lookup. Verify rewrite, legacy URLs, company-only generation and ratchets. | BOOK-015-T024 |

</details>


<details>
<summary>015 · Phase 4 — User Story 2 — Move and release (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [015:T025](../../../../specs/015-salon-appointments-booking/tasks.md#L56) | yes | I | &#91;P&#93; Test eligible late confirmation, refused service attribution after transfer or termination and future-only edits, invalid action, stale version, identical East-to-West move replay before/after East revocation, West-only v1/v3 history with hidden East v2 and failure injection in src/app/api/__tests__/service-appointment-changes.pglite.test.ts. | X-BOOK-015-T025 |
| [015:T026](../../../../specs/015-salon-appointments-booking/tasks.md#L57) | no | I | &#91;P&#93; Add W2, H7 move cases, fixture access revocation and opposite employee moves to src/lib/appointments/booking/__tests__/booking.pg.test.ts. | X-BOOK-015-T026 |
| [015:T027](../../../../specs/015-salon-appointments-booking/tasks.md#L58) | yes | I | &#91;P&#93; Test needsResolution before and after start, ordinary sale guidance, reason, disconnected v1/v3 snapshots, release and retry interactions in src/components/appointments/__tests__/BookingActions.test.tsx. | X-BOOK-015-T027 |
| [015:T028](../../../../specs/015-salon-appointments-booking/tasks.md#L59) | yes | I | Implement src/lib/appointments/booking/change.ts and src/app/api/service-appointments/&#91;id&#93;/{move,status}/route.ts under bookings. Reuse T015 and T021. Publish branch-bound booking invalidation after commit for both sides of a move and for the recorded branch on status changes. Lock both branches in ID order then parent activities FOR SHARE per T022. Verify both scopes, destination zone and profile after waits. Recheck the locked profile on confirm/arrive/complete and reject ineligible attribution. Use Q10a clock cutoffs, increment once and verify both branches from adjacent events on move replay before stale checks. | X-BOOK-015-T027 |
| [015:T029](../../../../specs/015-salon-appointments-booking/tasks.md#L60) | yes | I | Implement src/components/appointments/BookingActions.tsx, integrate ServiceAppointments.tsx and update messages/{ar,en}/. Show only permitted scheduling actions and events. Never infer across version gaps. Explain the ordinary sale option for a departed performer. Leave POS unwired. Refresh both affected agenda views. | X-BOOK-015-T027 |

</details>


<details>
<summary>015 · Phase 5 — User Story 3 — Protect the calendar (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [015:T030](../../../../specs/015-salon-appointments-booking/tasks.md#L66) | yes | I | &#91;P&#93; Add overnight, unbound New York leave versus Kuwait in both orders after zone edits, roster preview/write parity, transfer, retroactive HR and existing HR protection cases in src/lib/appointments/booking/__tests__/calendar.pglite.test.ts. Compare untouched HR and payroll records. In src/app/api/__tests__/branches-api.pglite.test.ts test deactivation against every live and released status, expiry, moved-out visits, other tenants and existing hierarchy guards. | X-BOOK-015-T030 |
| [015:T031](../../../../specs/015-salon-appointments-booking/tasks.md#L67) | no | I | &#91;P&#93; Add H1–H3 and H9 in src/lib/appointments/booking/__tests__/calendar.pg.test.ts using actual approval, roster, scope and branch PATCH writers. Require both directions and rollback cases. | X-BOOK-015-T031 |
| [015:T032](../../../../specs/015-salon-appointments-booking/tasks.md#L68) | yes | I | Reuse T021 in src/lib/appointments/booking/calendar.ts and src/lib/leave/decisions.ts before approval debit, including proposed unbound days in the captured zone. In src/lib/attendance/roster.ts check projected coverage in shared evaluate() for previewRoster and writeRoster before previewRevision. Recheck under existing user locks on both HR write paths. Return 409 BOOKING_DEPENDENCY for booking conflicts. Translate in messages/{ar,en}/ and affected clients. | X-BOOK-015-T032 |
| [015:T033](../../../../specs/015-salon-appointments-booking/tasks.md#L69) | no | P | Serialise scope replacement in src/app/api/users/&#91;id&#93;/scope/route.ts before grant edits. Verify T020/T022/T028 waits against src/app/api/employee-profiles/&#91;id&#93;/route.ts PUT/DELETE and item PUT. In src/app/api/branches/&#91;id&#93;/route.ts take tenant branch FOR UPDATE after lockHierarchy and before dependency checks. Extend assertCanDeactivateBranch in src/lib/branches/service.ts with a separate fresh live booking check. Add 409 BRANCH_HAS_LIVE_BOOKINGS in src/lib/branches/errors.ts and translate in messages/{ar,en}/. Verify other eligibility writers from T003. Derive resolution flags in src/lib/appointments/booking/read.ts and present them in src/components/appointments/ServiceAppointments.tsx. | X-BOOK-015-T033 |
| [015:T034](../../../../specs/015-salon-appointments-booking/tasks.md#L70) | no | U | Run H1–H3 and H5–H9, user and branch lock removal controls and src/lib/{attendance,leave}/__tests__/ regressions. Confirm unchanged payroll facts and existing HR protections. No exposure before integration. | X-BOOK-015-T034 |

</details>


<details>
<summary>015 · Owner-confirmed integrations: Q5/Q7/Q9</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [015:T043](../../../../specs/015-salon-appointments-booking/tasks.md#L85) | yes | I | On Q5, test the selected permission, defaults, delegation, explicit denial, disabled module, revocation on replay and navigation, custom-role-only access and explicit overrides for the booking sidebar entry in all shells, plus the existing Selling tab and landing routes, permission discoverability for all six business types, and unchanged legacy rights in src/lib/auth/__tests__/service-appointments-permission.pglite.test.ts. | BOOK-015-T043 |
| [015:T044](../../../../specs/015-salon-appointments-booking/tasks.md#L86) | yes | I | Bind T014 to fresh authority in src/lib/auth/{roles,require-fresh-permission}.ts and booking access.ts. If selected, register manageServiceAppointments under selling with owner/manager defaults. Bind the approved permission to the booking sidebar entry in src/lib/navigation/module-sidebar.ts. Preserve the existing unrestricted Selling tab and its current landing selection. In src/components/pospay/TenantShell.tsx pass the useEffectivePermissions() resolver as sixth argument to isModuleTabVisible, getModuleTabHref and getModuleSidebar as in Navbar and ModuleSidebar. Honour module disablement. If reusing manageAppointments, resolve module/default access without broadening legacy rights and expose it outside PERMISSION_CATEGORIES&#91;'Restaurant'&#93; so getCategoriesForBusinessType('salon') and all eligible types include it. Update src/app/c/&#91;slug&#93;/settings/role-permissions/page.tsx and messages/{ar,en}/. Repeat authority tests with real permission reads. | BOOK-015-T043 |
| [015:T045](../../../../specs/015-salon-appointments-booking/tasks.md#L90) | yes | I | On Q7, extend T030/T031 to test approved close outcomes for create, move across months/employees, cancel and status actions with and without linked slips in src/lib/appointments/booking/__tests__/calendar.pglite.test.ts. Add H4 and its missing-barrier control to calendar.pg.test.ts. | BOOK-015-T045 |
| [015:T046](../../../../specs/015-salon-appointments-booking/tasks.md#L91) | yes | I | Bind the T015 policy in src/lib/appointments/booking/transaction.ts to the approved rule. If operational, permit changes irrespective of close. If frozen, apply recorded employee/month coverage and action exceptions under lock. Repeat H4 both ways and src/app/api/__tests__/payroll-runs-attendance.pglite.test.ts. Keep 4.8/4.9 protections independent. | BOOK-015-T045 |
| [015:T047](../../../../specs/015-salon-appointments-booking/tasks.md#L95) | yes | I | Record Q9 check 13 inclusion in spec.md, FR-010, SC-005 and contracts/pos.md. The included path is T035–T038 with T044 authority. | X-BOOK-015-T047 |
| [015:T035](../../../../specs/015-salon-appointments-booking/tasks.md#L99) | yes | I | &#91;P&#93; Test needsResolution refusal, arrived/completed access, stale pre-completion versions, invalid states and performer mapping in src/app/api/__tests__/service-appointment-pos.pglite.test.ts. | X-BOOK-015-T047 |
| [015:T036](../../../../specs/015-salon-appointments-booking/tasks.md#L100) | yes | I | &#91;P&#93; Test protected basket, refresh, repeat lines and abandonment in src/components/pos/__tests__/BookingDraft.test.tsx. | X-BOOK-015-T047 |
| [015:T037](../../../../specs/015-salon-appointments-booking/tasks.md#L101) | yes | I | Implement src/app/api/service-appointments/&#91;id&#93;/pos-draft/route.ts as F passing scopeOf(session) to a SCOPE_AWARE_LIBRARIES reader with fresh createSales and handoff checks. Preserve normal sale processing. | X-BOOK-015-T047 |
| [015:T038](../../../../specs/015-salon-appointments-booking/tasks.md#L102) | yes | I | Wire src/components/appointments/BookingActions.tsx, src/components/pos/BookingDraft.tsx and src/app/c/&#91;slug&#93;/pos/page.tsx. Translate feedback. Run performer, sales and commission regressions. | X-BOOK-015-T038 |
| [015:T048](../../../../specs/015-salon-appointments-booking/tasks.md#L106) | yes | P | Verify production bindings and rerun the remaining access, payroll and handoff cases from quickstart.md without interim fixture decisions. SALON-410-SCOPE-RACE is a known gap for another lane and does not gate this integration. Local access, payroll and handoff gates passed. Real PostgreSQL H4, W1, lock-removal controls and Playwright are orchestrator verification; H3 remains skipped under SALON-410-SCOPE-RACE. | X-BOOK-015-T048 |
| [015:T039](../../../../specs/015-salon-appointments-booking/tasks.md#L108) | no | P | Playwright spec and eight-cell matrix authored in e2e/tests/service-appointments.spec.ts. Run it to verify the browser journey. Capture all eight cells, keyboard, overflow, touch sizes, slug and subdomain routes and legacy behaviour. Recheck Arabic and English dictionaries. | X-BOOK-015-T039 |
| [015:T040](../../../../specs/015-salon-appointments-booking/tasks.md#L109) | no | U | Using approved policies run the concurrency protocol and complete PGlite suites. Reconcile the T003 inventory with executed suites, including all independent journal replay paths regardless of file suffix. Attach 100 W1 outcomes, blocker evidence, negative failures and restored green. Mark unexecuted checks explicitly. | X-BOOK-015-T040 |
| [015:T041](../../../../specs/015-salon-appointments-booking/tasks.md#L110) | no | P | Recheck final PM numbering, drizzle/meta/_journal.json, snapshot chain, clean generation and ACL diff. Run four docs/pospay/PIPELINE.md gates and heavy independent review. Re-run affected checks after fixes. | X-BOOK-015-T041 |
| [015:T042](../../../../specs/015-salon-appointments-booking/tasks.md#L111) | no | P | Provide ops the read-only preflight, owner decisions and Q10b stop conditions. On existing overlaps or invalid candidates stop before startup until separate owner approval and revalidation. Record evidence and separately authorised post-deploy checks in the release report. No production repair without explicit approval. | X-BOOK-015-T041 |

</details>


<details>
<summary>033 · Phase 6 — US4 · Station defects and missing evidence (P2, Track 4)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [033:T104](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L200) | yes | I | &#91;US4&#93; &#91;HOLD&#93; &#91;GATED: OQ-01&#93; Reuse matching W1 proof or run src/lib/appointments/booking/__tests__/booking.pg.test.ts once on the required head for 015 AC8 and 100 winner replays. (FR-020 SC-009) — Closed 2026-12-23: booking.pg.test.ts verified on PostgreSQL 18.7 via QA-Test-Runner Job #4 (run SHA e84f5596, merged via PR #420 2c9b80bd): normal 8/8 PASS, neg control 1/1 PASS, restored 8/8 PASS. | X-SALQA-033-T101 |
| [033:T105](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L201) | yes | I | &#91;US4&#93; &#91;HOLD&#93; &#91;GATED: OQ-01&#93; &#91;GATED: OQ-08&#93; Walk 015 AC8, 015 AC10, 015 AC14, 015 AC15 and 015 AC16, both time zones, 1024 px, English 503 and over-50 pagination in docs/pospay/user-journeys/salon/stations/4.10-appointments-per-staff.md. (FR-020 FR-021 SC-009 SC-010) — Closed 2026-12-25 in QA JOB #37c (f35188d63): T105 (4.10) PASSED (25575ms, ar and en at 1024x900). | X-SALQA-033-T105 |

</details>

<a id="task5"></a>
### SAL-P05-HOLD · 95 primary rows · [Walkthrough](#p05)


<details>
<summary>016 · Phase 1 — Setup</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [016:T001](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L11) | yes | I | Inventory 4.10 routes, replay and cleanup callers, 3.4 returns and gateway consumers against specs/016-salon-waitlist-deposit-noshow/contracts/operations.md. Confirm the journal through 0179 before allocating 0181 and check the installed Next.js and ui-sdk guides. | DEP-016-T001 |
| [016:T002](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L12) | yes | I | &#91;P&#93; Write failing URL acceptance and rejection cases in src/lib/appointments/__tests__/service-deposit-pg-target.test.ts per quickstart, including blank, remote, query override and non-test paths. No connection in these tests. | DEP-016-T001 |
| [016:T003](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L13) | yes | I | &#91;P&#93; Build reusable KW/KWD and noneligible tenant fixtures in src/lib/appointments/test-support/service-deposit.ts from 4.10 booking and shift fixtures. Include role revocation, two branches, enabled and disabled posting, bank modes and exact money assertions. | DEP-016-T001 |
| [016:T004](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L14) | yes | I | Implement src/lib/appointments/test-support/service-deposit-postgres.ts using the 4.10 competitor pattern. Absent TEST_PG_URL skips before pool creation. Strictly validate a supplied URL before I/O, accept only local PostgreSQL and a dedicated test database per quickstart. Create, migrate and clean up only the unique child database. Capture independent A/B/observer PIDs and require A in pg_blocking_pids(B) before release, bounded waits, rollback, reversed winners, drain and fresh reads. No sleeps. | DEP-016-T001 |

</details>


<details>
<summary>016 · Phase 2 — Foundation and migration</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [016:T005](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L22) | yes | I | &#91;P&#93; Add failing upgrade, empty install, rollback, FK, CHECK, partial uniqueness, snapshot parity, forced RLS and grant tests in src/lib/db/__tests__/service-deposit-migration.pglite.test.ts. Include legacy tenant sales and platform links, cross-tenant IDs, both permanent deletion paths and unchanged existing grants (FR-014, FR-021). | X-DEP-016-T005 |
| [016:T006](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L23) | yes | I | &#91;P&#93; Write failing exact-money, ledger, source conservation, claim, replay and permission tests in src/lib/appointments/__tests__/service-deposit-core.pglite.test.ts. Exercise currency precision, required GL failure, inactive accounts, changed intent, stale versions and revoked rights (FR-005, FR-011, FR-012, FR-014). | X-DEP-016-T005 |
| [016:T007](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L24) | no | I | &#91;P&#93; Add src/lib/appointments/__tests__/service-deposit-lock.pg.test.ts with two writers targeting the same appointment before a deposit exists, canonical UUID variants and unrelated appointments. Prove the specific advisory wait before row locks. Run NEG-DEPOSIT-LOCK per negative controls. | X-DEP-016-T007 |
| [016:T008](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L25) | yes | I | Declare queue identity, promotion, stable order and active uniqueness in src/lib/db/schema.ts per data-model.md — service_waitlist_entries.id, service_waitlist_entries.tenant_id, service_waitlist_entries.created_at, service_waitlist_entries.updated_at, service_waitlist_entries.version, service_waitlist_entries.branch_id, service_waitlist_entries.item_id, service_waitlist_entries.preferred_date, service_waitlist_entries.customer_id, service_waitlist_entries.contact_name, service_waitlist_entries.phone, service_waitlist_entries.email, service_waitlist_entries.identity_key, service_waitlist_entries.joined_at, service_waitlist_entries.created_by, service_waitlist_entries.state, service_waitlist_entries.appointment_id. | X-DEP-016-T008 |
| [016:T009](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L26) | yes | I | Declare quote, lifecycle, liability CHECK, tenant FKs and unique booking/sale in src/lib/db/schema.ts per data-model.md — service_deposits.id, service_deposits.tenant_id, service_deposits.created_at, service_deposits.updated_at, service_deposits.version, service_deposits.appointment_id, service_deposits.customer_id, service_deposits.quote_lines, service_deposits.quoted_total, service_deposits.agreed_amount, service_deposits.currency, service_deposits.state, service_deposits.collecting_branch_id, service_deposits.earned_branch_id, service_deposits.sale_id, service_deposits.created_by, service_deposits.collected, service_deposits.applied, service_deposits.refunded, service_deposits.credited, service_deposits.refund_reserved. | X-DEP-016-T008 |
| [016:T010](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L27) | yes | I | Declare append-only facts, transfer proof, method/shift checks, source and posting uniqueness in src/lib/db/schema.ts per data-model.md — service_deposit_events.id, service_deposit_events.tenant_id, service_deposit_events.created_at, service_deposit_events.deposit_id, service_deposit_events.sequence, service_deposit_events.operation_id, service_deposit_events.kind, service_deposit_events.amount, service_deposit_events.currency, service_deposit_events.branch_id, service_deposit_events.actor_id, service_deposit_events.actor_kind, service_deposit_events.approver_id, service_deposit_events.reason, service_deposit_events.method, service_deposit_events.pos_opening_entry_id, service_deposit_events.gateway_transaction_id, service_deposit_events.refund_id, service_deposit_events.source_event_id, service_deposit_events.sale_id, service_deposit_events.credit_transaction_id, service_deposit_events.advance_account_id, service_deposit_events.tender_account_id, service_deposit_events.posting_state, service_deposit_events.reference, service_deposit_events.from_branch_id, service_deposit_events.to_branch_id, service_deposit_events.occurred_at, service_deposit_events.salon_wamd_mobile_snapshot, service_deposit_events.transfer_reference. Include the approval payload and unique approval consumption per data-model.md — service_deposit_events.approval_evidence. | X-DEP-016-T008 |
| [016:T011](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L28) | yes | I | Declare manual payout states, evidence checks and partial unique open claim in src/lib/db/schema.ts per data-model.md — service_deposit_refunds.id, service_deposit_refunds.tenant_id, service_deposit_refunds.created_at, service_deposit_refunds.updated_at, service_deposit_refunds.version, service_deposit_refunds.deposit_id, service_deposit_refunds.operation_id, service_deposit_refunds.purpose, service_deposit_refunds.amount, service_deposit_refunds.currency, service_deposit_refunds.branch_id, service_deposit_refunds.requested_by, service_deposit_refunds.state, service_deposit_refunds.selected_by, service_deposit_refunds.selected_at, service_deposit_refunds.requested_method, service_deposit_refunds.bank_account_id, service_deposit_refunds.actual_method, service_deposit_refunds.approved_by, service_deposit_refunds.reason, service_deposit_refunds.payout_reference, service_deposit_refunds.confirmed_by, service_deposit_refunds.confirmed_at, service_deposit_refunds.destination_mobile_ref, service_deposit_refunds.destination_iban_ref, service_deposit_refunds.transfer_reference. Persist deferred excess choice per data-model.md — service_deposit_refunds.checkout_method. | X-DEP-016-T008 |
| [016:T012](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L29) | yes | I | Declare durable link and message work, target checks, due index and deduplication in src/lib/db/schema.ts per data-model.md — service_deposit_work.id, service_deposit_work.tenant_id, service_deposit_work.created_at, service_deposit_work.updated_at, service_deposit_work.version, service_deposit_work.kind, service_deposit_work.operation_id, service_deposit_work.branch_id, service_deposit_work.requested_by, service_deposit_work.waitlist_id, service_deposit_work.gateway_transaction_id, service_deposit_work.recipient_key, service_deposit_work.locale, service_deposit_work.state, service_deposit_work.available_at, service_deposit_work.locked_until, service_deposit_work.attempts, service_deposit_work.provider_message_id, service_deposit_work.result_code. | X-DEP-016-T012 |
| [016:T013](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L30) | yes | I | Extend target shape, branch FK, deadlines and payment identity indexes in src/lib/db/schema.ts. Preserve platform and sale semantics per data-model.md — gateway_transactions.tenant_id, gateway_transactions.id, gateway_transactions.deposit_id, gateway_transactions.deposit_branch_id, gateway_transactions.deposit_expires_at, gateway_transactions.deposit_closed_at, gateway_transactions.deposit_close_reason, gateway_transactions.provider_transaction_id, gateway_transactions.provider_order_id, gateway_transactions.owner_scope, gateway_transactions.sale_id, gateway_transactions.payment_id, gateway_transactions.period_months, gateway_transactions.account_id, gateway_transactions.subscription_id, gateway_transactions.pending_company_id, gateway_transactions.status, gateway_transactions.connection_id, gateway_transactions.provider, gateway_transactions.provider_ref, gateway_transactions.order_ref, gateway_transactions.amount, gateway_transactions.currency, gateway_transactions.created_at, gateway_transactions.succeeded_at. | X-DEP-016-T012 |
| [016:T014](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L31) | yes | I | Declare the no-show event constraint, KW/KWD mobile check and missing composite keys in src/lib/db/schema.ts. Keep existing sale enums unchanged per data-model.md — service_appointment_events.kind, service_appointment_events.status. data-model.md — tenants.salon_wamd_mobile, tenants.country, tenants.currency. data-model.md — customer_credit_transactions.tenant_id, customer_credit_transactions.id. data-model.md — chart_of_accounts.tenant_id, chart_of_accounts.id. | X-DEP-016-T012 |
| [016:T015](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L32) | yes | I | Generate drizzle/0182_service_deposits.sql, drizzle/meta/0182_snapshot.json and drizzle/meta/_journal.json with the project generator and a descriptive migration name. Include forced RLS and least-privilege grants on new tables only. Rehearse the startup transaction and verify contiguous journal timestamps. Rerun npm run db:generate and require no changes to SQL, journal or snapshots. | X-DEP-016-T012 |
| [016:T016](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L33) | yes | I | Extend src/lib/appointments/booking/cleanup.ts and both permanent deletion callers in FK order. Block unresolved work and preserve online settlement guards. Verify both paths and historical partial schemas with T005. | X-DEP-016-T016 |
| [016:T017](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L34) | yes | I | Implement tenant-scoped actor and branch checks in src/lib/appointments/deposits/access.ts and src/lib/auth/roles.ts. Separate scheduling, collection, routine payout, sale and manager rights. Check read, write, replay and hidden resources (FR-009, FR-014). | X-DEP-016-T016 |
| [016:T018](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L35) | yes | I | Implement src/lib/appointments/deposits/transaction.ts with the canonical tenant/appointment advisory key shared by every writer, including pre-row creation. Respect the lock order, shift-first cash and terminal paths, sorted 4.10 staff locks, fresh clocks and 1.10 scopes with authorised replay (FR-012, FR-014). | X-DEP-016-T016 |
| [016:T019](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L36) | yes | I | Implement exact arithmetic, legal transitions and remaining-liability reservations in src/lib/appointments/deposits/balance.ts. Subtract applied, credited, refunded and already reserved amounts before new claims. Enforce per-source identity without a payout-method cap (FR-011, FR-025). | X-DEP-016-T016 |
| [016:T020](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L37) | yes | I | Add atomic receipt/event, GL and masked activity writers in src/lib/appointments/deposits/posting.ts using Customer Advances and postIfEnabled. Persist original account allocations, before/after liability and every FR-028 field. Roll back on required posting failure and publish after commit (FR-005, FR-012, FR-028). | X-DEP-016-T020 |

</details>


<details>
<summary>016 · Phase 3 — US1 Collect a booking deposit (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [016:T021](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L49) | yes | I | &#91;P&#93; &#91;US1&#93; Write src/lib/appointments/__tests__/service-deposit-collect.pglite.test.ts for zero, quote cap, malformed precision, closed shifts, cross-tenant methods, KW/KWD eligibility, stale salon number, proof reuse, replay and rollback (SC-002). | X-DEP-016-T021 |
| [016:T022](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L50) | yes | I | &#91;P&#93; &#91;US1&#93; Write src/lib/appointments/__tests__/service-deposit-shift.pg.test.ts for collection versus shift close and simultaneous use of a transfer reference on different deposits. Use T004 and assert one financial effect. | X-DEP-016-T021 |
| [016:T023](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L51) | yes | I | &#91;P&#93; &#91;US1&#93; Add failing keyboard, quote, method and transfer confirmation tests in src/components/appointments/__tests__/DepositCollection.test.tsx including hidden Wamd outside KW/KWD. | X-DEP-016-T021 |
| [016:T024](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L52) | yes | I | &#91;US1&#93; Extend src/app/api/tenant/route.ts and src/lib/accounting/modes-of-payment.ts for the separate salon mobile and enabled bank-only mappings. Align src/lib/setup/create-seed-data.ts and src/app/api/accounting/setup/route.ts for keyed and legacy bank modes. Reject cash fallback (FR-026). | X-DEP-016-T021 |
| [016:T025](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L53) | yes | I | &#91;US1&#93; Integrate server quotes, ordered line snapshots, zero agreement and scoped terms in src/app/api/service-appointments/route.ts and src/app/api/service-appointments/&#91;id&#93;/deposit/route.ts. Retain original prices and cap through later changes (FR-003, FR-011). | X-DEP-016-T025 |
| [016:T026](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L54) | yes | I | &#91;US1&#93; Implement src/app/api/service-appointments/&#91;id&#93;/deposit/collect/route.ts for locked cash, terminal KNET/card and manually verified Wamd. Reject repeated proof, stale scope, unavailable accounts and competing links. Bind drawer and branch evidence to the receipt (FR-004, FR-005, FR-012, FR-026). | X-DEP-016-T025 |
| [016:T027](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L55) | yes | I | &#91;US1&#93; Add src/components/appointments/DepositCollection.tsx to src/components/appointments/BookingEditor.tsx and expose the salon Wamd field through src/app/c/&#91;slug&#93;/settings/page.tsx. Show terms, confirmation, pending and retry states (FR-003, FR-004, FR-026). | X-DEP-016-T025 |
| [016:T028](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L56) | yes | I | &#91;US1&#93; Extend src/lib/pos/shift-drawer-cash.ts and src/app/api/pos-daily-summary/route.ts for standalone receipts by actual method. Verify opening, closing and prior shift totals (FR-005, FR-010). | X-DEP-016-T025 |

</details>


<details>
<summary>016 · Phase 4 — US3 Cancel and manually refund (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [016:T029](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L64) | yes | I | &#91;P&#93; &#91;US3&#93; Add src/lib/appointments/__tests__/service-deposit-refund.pglite.test.ts for every source and permitted method, no routine manager approval, closed or short drawer, duplicate voucher, missing IBAN/mobile or proof, competing routes, uncertainty, proof-based resolution, rejected-claim replacement without double reservation and 3.4 sale cap regression (SC-008). | X-DEP-016-T029 |
| [016:T030](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L65) | yes | I | &#91;P&#93; &#91;US3&#93; Add src/lib/appointments/__tests__/service-deposit-refund.pg.test.ts using T004 for competing selections, distinct-key confirmations and payout versus shift close. Assert one voucher, event, debit and funding movement. Include NEG-REFUND-ONCE. | X-DEP-016-T029 |
| [016:T031](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L66) | yes | I | &#91;P&#93; &#91;US3&#93; Add src/lib/appointments/__tests__/service-deposit-cap.pg.test.ts using T004 with a committed partial disposition while a second claimant waits. Require re-read after release. Test 1.500 KWD allowed and 1.501 KWD refused from a 2.000 KWD source less 0.500 KWD. Include NEG-REMAINING-CAP for each deduction. | X-DEP-016-T029 |
| [016:T032](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L67) | yes | I | &#91;P&#93; &#91;US3&#93; Write pending, insufficient drawer, destination masking and uncertain transfer tests in src/components/appointments/__tests__/DepositRefund.test.tsx. | X-DEP-016-T029 |
| [016:T033](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L68) | yes | I | &#91;US3&#93; Extend src/lib/appointments/booking/change.ts for reasoned pre-start cancellation, unpaid link closure, slot release and one full liability reservation independent of payout availability (FR-006, FR-011). | X-DEP-016-T033 |
| [016:T034](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L69) | yes | I | &#91;US3&#93; Implement src/app/api/service-appointments/deposit-refunds/route.ts and src/app/api/service-appointments/&#91;id&#93;/deposit/refunds/&#91;refundId&#93;/select/route.ts. Lock one claim at the collecting branch. Validate customer destination, actual bank mode, amount and authority. Reject online or terminal payout requests (FR-010, FR-025, FR-027). | X-DEP-016-T033 |
| [016:T035](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L70) | yes | I | &#91;US3&#93; Implement src/app/api/service-appointments/&#91;id&#93;/deposit/refunds/&#91;refundId&#93;/confirm/route.ts with reference, locked drawer or transfer proof, one reserved-to-refunded transition, GL and audit. Implement src/app/api/service-appointments/&#91;id&#93;/deposit/refunds/&#91;refundId&#93;/reconcile/route.ts using that same confirmation writer. Keep unknowns reserved and replace only proven nonpayments atomically. Extend src/lib/pos/shift-drawer-cash.ts for actual cash only (FR-005, FR-011, FR-012, FR-025, FR-027, FR-028). | X-DEP-016-T033 |
| [016:T036](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L71) | yes | I | &#91;US3&#93; Wire src/components/appointments/DepositRefund.tsx into src/components/appointments/BookingActions.tsx and the collecting-branch queue. Separate selection, manual execution and evidence confirmation. Preserve owed amounts and input on failure (FR-006, FR-010, FR-027). | X-DEP-016-T033 |

</details>


<details>
<summary>016 · Phase 5 — US6 Authority, transfers and reconciliation (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [016:T037](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L79) | yes | I | &#91;P&#93; &#91;US6&#93; Write src/lib/appointments/__tests__/service-deposit-access.pglite.test.ts for denied views, revoked replay, hidden history, unauthorised move, altered approval intent, waiver versus initial zero, an existing capture before waiver, late payment on a waived link, expired version, amount change and routine refund without escalation (SC-005). | X-DEP-016-T037 |
| [016:T038](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L80) | yes | I | &#91;P&#93; &#91;US6&#93; Write src/components/appointments/__tests__/DepositAuthority.test.tsx covering viewer, reception, cashier and manager affordances plus the masked collecting-branch queue. | X-DEP-016-T037 |
| [016:T039](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L81) | yes | I | &#91;US6&#93; Implement src/app/api/service-appointments/&#91;id&#93;/deposit/approval/route.ts and src/app/api/service-appointments/&#91;id&#93;/deposit/adjust/route.ts. Bind manager, reason, actor, terms and version. Consume evidence once. Close unpaid links on waiver and append capped adjustment facts without rewriting receipts (FR-009, FR-011, FR-028). | X-DEP-016-T037 |
| [016:T040](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L82) | yes | I | &#91;US6&#93; Extend src/app/api/service-appointments/&#91;id&#93;/move/route.ts and src/lib/appointments/booking/change.ts to authorise both scopes, preserve collection ownership, transfer the balance atomically and retain scoped immutable history and failure rollback (FR-010, FR-014, FR-018). | X-DEP-016-T037 |
| [016:T041](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L83) | yes | I | &#91;US6&#93; Add approval, transfer and read-only states to src/components/appointments/BookingActions.tsx. Extend src/app/api/pos-daily-summary/route.ts and src/app/c/&#91;slug&#93;/pos/daily-summary/page.tsx for actual movement dates, separate collected and earned branches, refunds due and masked references (FR-005, FR-009, FR-018, FR-028). | X-DEP-016-T041 |

</details>


<details>
<summary>016 · Phase 6 — US7 Deposit payment link (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [016:T042](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L91) | yes | I | &#91;P&#93; &#91;US7&#93; Add signed route fixtures in src/app/api/payments/webhook/&#91;provider&#93;/&#91;connectionId&#93;/__tests__/service-deposit-webhook.pglite.test.ts for all three connectors. Name cases for replay with changed event ID, mismatched amount, wrong currency, another tenant's deposit, invalid signature, missing payment ID, expired link, cancelled link, paid-then-cancelled followed by a manual refund and rollback/redelivery. Assert receipt, liability, GL, audit and drawer counts (SC-007). | X-DEP-016-T042 |
| [016:T043](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L92) | yes | I | &#91;P&#93; &#91;US7&#93; Add src/lib/appointments/__tests__/service-deposit-webhook.pg.test.ts using T004 for parallel duplicate captures, cancellation, a waiver racing capture, expiry after wait, transfer versus capture, link creation versus counter or Wamd and early webhook before URL persistence. Prove exactly one credit. Include NEG-WEBHOOK-ONCE and a separate different-transaction replay on a funded target. | X-DEP-016-T042 |
| [016:T044](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L93) | yes | I | &#91;P&#93; &#91;US7&#93; Write src/lib/appointments/__tests__/service-deposit-work.pglite.test.ts for intent deduplication, rollback, lost lease, redaction, stale destinations, provider failure, disabled connection, supersession and no refund work. Test that incoming refund/dispute status cannot post money. | X-DEP-016-T042 |
| [016:T045](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L94) | yes | I | &#91;P&#93; &#91;US7&#93; Add src/components/appointments/__tests__/DepositLink.test.tsx for SMS/email, device-only WhatsApp, return-page privacy, stale actions and no gateway payout control. | X-DEP-016-T042 |
| [016:T046](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L95) | yes | I | &#91;US7&#93; Implement src/app/api/service-appointments/&#91;id&#93;/deposit/payment-link/route.ts and its &#91;attemptId&#93;/cancel/route.ts. Reuse tenant connections, checkout, expiry and order helpers. Persist one pending target before I/O. Recheck binding and deadline on return and never reopen closed links (FR-004, FR-021). | X-DEP-016-T046 |
| [016:T047](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L96) | yes | I | &#91;US7&#93; Implement tenant work claims, redacted SMS/email logging and post-commit link creation/delivery in src/lib/appointments/deposits/work.ts, server.ts and src/lib/notifications/{sms,email}/send.ts. Wire src/app/api/service-appointments/&#91;id&#93;/deposit/payment-link/&#91;attemptId&#93;/send/route.ts. Reuse locale and quotas. Reconcile ambiguous sends without blind retry (FR-013, FR-022). | X-DEP-016-T046 |
| [016:T048](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L97) | yes | I | &#91;US7&#93; Extend payment evidence in src/lib/payments/gateways/{types,tap,myfatoorah,upayments}.ts for Tap charge, successful MyFatoorah payment versus invoice and UPayments attempt versus session. Preserve the read-only refund-status mapping (FR-023). | X-DEP-016-T046 |
| [016:T049](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L98) | yes | I | &#91;US7&#93; Dispatch verified deposit targets in src/app/api/payments/webhook/&#91;provider&#93;/&#91;connectionId&#93;/route.ts and src/lib/payments/gateways/webhook.ts before sale mutation. Require exact tenant, connection, mode, signature, provider inquiry, order, amount, currency and successful payment ID. Protect every generic status entry point (FR-014, FR-023). | X-DEP-016-T046 |
| [016:T050](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L99) | yes | I | &#91;US7&#93; Implement src/lib/payments/gateways/tenant-deposit-payment.ts. Recheck target, expiry and branch after locks, deduplicate payment and deposit, commit one advance with required GL, and flag late or conflicting evidence for review. Preserve sale and platform behaviours. Block further disposition during unresolved provider conflicts (FR-005, FR-012, FR-023, FR-024). | DEP-016-T050 |
| [016:T051](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L100) | yes | I | &#91;US7&#93; Wire src/components/appointments/DepositLink.tsx to the booking controls, retain a read-only src/app/pay/&#91;orderRef&#93;/page.tsx and show gross gateway receipts, manual payouts and review items separately in src/app/api/pos-daily-summary/route.ts and the branch summary UI (FR-021, FR-022, FR-024). | DEP-016-T050 |

</details>


<details>
<summary>016 · Phase 7 — US2 Settle at the till (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [016:T052](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L106) | yes | I | &#91;P&#93; &#91;US2&#93; Add src/app/api/__tests__/service-deposit-sale.pglite.test.ts for draft abandonment, price changes, partial and full coverage, excess choices by source, missing choice, cross-branch selection without payout rights, discounts, tax, commission, GL account changes, return and void without duplicate liability (SC-003). | X-DEP-016-T052 |
| [016:T053](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L107) | yes | I | &#91;P&#93; &#91;US2&#93; Add src/lib/appointments/__tests__/service-deposit-checkout.pg.test.ts using T004 for two tills, competing disposition and customer credit conversion versus existing sale credit use. Check one invoice, application, tender, commission and serial credit history. | X-DEP-016-T052 |
| [016:T054](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L108) | yes | I | &#91;P&#93; &#91;US2&#93; Write src/components/pos/__tests__/DepositExcess.test.tsx for no preselection, amount changes, dismiss/reopen, restricted branch and accessible credit or manual payout choices. | X-DEP-016-T052 |
| [016:T055](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L109) | yes | I | &#91;US2&#93; Extend src/app/api/service-appointments/&#91;id&#93;/pos-draft/route.ts and src/lib/pos/booking-import.ts for a versioned read-only matching appointment balance, due and excess preview (FR-008, FR-016). | X-DEP-016-T052 |
| [016:T056](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L110) | yes | I | &#91;US2&#93; Implement explicit credit conversion in src/lib/appointments/deposits/credit.ts using the locked customer balance and one linked credit event. Preserve the liability and original advance allocation without a second collection (FR-020). | X-DEP-016-T056 |
| [016:T057](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L111) | yes | I | &#91;US2&#93; Integrate src/app/api/sales/route.ts, src/lib/accounting/auto-post.ts and src/lib/commissions/posting.ts with current price and version checks. Apply once, retain the selected method on the refund instruction, allocate excess under FR-016 and enforce source-branch confirmation separately, close unpaid attempts, charge only the remainder and preserve full eligible commission. Separate advance allocation from store credit and new money (FR-005, FR-008, FR-012, FR-020, FR-025). | X-DEP-016-T056 |
| [016:T058](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L112) | yes | I | &#91;US2&#93; Update src/lib/pos/shift-drawer-cash.ts, src/lib/print/saved-receipt.ts and sale return projections in src/app/api/sales/route.ts. Exclude advances from paid-total fallback, keep invoice and refund provenance and preserve 3.4 split validation (FR-005, FR-011). | X-DEP-016-T056 |
| [016:T059](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L113) | yes | I | &#91;US2&#93; Wire src/app/c/&#91;slug&#93;/pos/page.tsx and src/components/pos/POSPaymentModal.tsx to T055–T057. Route selected manual excess to the original collecting branch with customer evidence. Show pending until confirmed. Never substitute credit (FR-008, FR-016, FR-027). | X-DEP-016-T056 |

</details>


<details>
<summary>016 · Phase 8 — US4 Record a missed visit (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [016:T060](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L119) | yes | I | &#91;P&#93; &#91;US4&#93; Write src/lib/appointments/__tests__/service-deposit-noshow.pglite.test.ts for the exact clock boundary, late arrival, stale notifications, completed and cancelled visits, zero deposit, pending decisions, later credit use and scoped count (SC-004). | X-DEP-016-T060 |
| [016:T061](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L120) | yes | I | &#91;P&#93; &#91;US4&#93; Add src/lib/appointments/__tests__/service-deposit-noshow.pg.test.ts using T004 for arrival versus absence and credit versus refund. Assert one version, one visible count and a single disposition. | X-DEP-016-T060 |
| [016:T062](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L121) | yes | I | &#91;P&#93; &#91;US4&#93; Write src/components/appointments/__tests__/NoShowAttention.test.tsx for pending, denied, stale and resolved notifications in both languages. | X-DEP-016-T060 |
| [016:T063](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L122) | yes | I | &#91;US4&#93; Extend src/app/api/service-appointments/&#91;id&#93;/status/route.ts and src/lib/appointments/booking/change.ts to record one authorised missed visit, release time, close unpaid links and preserve held funds without automatic forfeiture (FR-007). | X-DEP-016-T060 |
| [016:T064](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L123) | yes | I | &#91;US4&#93; Implement src/app/api/service-appointments/attention/route.ts and src/app/api/service-appointments/&#91;id&#93;/deposit/disposition/route.ts. Recheck absence before the decision and reuse T033–T035 or T056 for exactly one outcome (FR-007, FR-017, FR-020, FR-025). | X-DEP-016-T064 |
| [016:T065](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L124) | yes | I | &#91;US4&#93; Show the scoped alert in src/app/c/&#91;slug&#93;/dashboard/page.tsx and count in src/app/c/&#91;slug&#93;/customers/page.tsx. Remove stale prompts and retain unresolved obligations (FR-007, FR-017). | X-DEP-016-T064 |

</details>


<details>
<summary>016 · Phase 9 — US5 Fill a freed appointment (P2)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [016:T066](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L130) | yes | I | &#91;P&#93; &#91;US5&#93; Write src/lib/appointments/__tests__/service-waitlist.pglite.test.ts for alias deduplication, matching, leave, changed roster, overlaps, manual contact, hidden conflicts and promotion rollback (SC-001). | X-DEP-016-T066 |
| [016:T067](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L131) | yes | I | &#91;P&#93; &#91;US5&#93; Add src/lib/appointments/__tests__/service-waitlist.pg.test.ts using T004 for concurrent duplicate joins, two promotions and a competing booking. Verify no lost request or duplicate visit. | X-DEP-016-T066 |
| [016:T068](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L132) | yes | I | &#91;P&#93; &#91;US5&#93; Write src/components/appointments/__tests__/ServiceWaitlist.test.tsx for staff-only contact, no automatic offer and stale-slot feedback. | X-DEP-016-T066 |
| [016:T069](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L133) | yes | I | &#91;US5&#93; Implement src/app/api/service-appointments/waitlist/route.ts and src/app/api/service-appointments/waitlist/matches/route.ts using stable customer/contact identity, scoped branch date, complete service duration, cleanup and current calendar availability (FR-001, FR-002). | X-DEP-016-T066 |
| [016:T070](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L134) | yes | I | &#91;US5&#93; Implement src/app/api/service-appointments/waitlist/&#91;entryId&#93;/promote/route.ts using the 4.10 booking writer, verified customer, live availability and one atomic queue transition (FR-001, FR-002, FR-012). | X-DEP-016-T070 |
| [016:T071](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L135) | yes | I | &#91;US5&#93; Implement src/app/api/service-appointments/waitlist/&#91;entryId&#93;/message/route.ts and src/components/appointments/ServiceWaitlist.tsx. Wire src/components/appointments/ServiceAppointments.tsx to refresh suggestions on release. Support phone, staff-triggered SMS/email through T047 and device-only WhatsApp without reserving or charging (FR-002, FR-013, FR-019). | X-DEP-016-T070 |

</details>


<details>
<summary>016 · Phase 10 — Integration and release evidence</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [016:T072](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L139) | yes | I | &#91;P&#93; Add failing parity, responsive and accessibility cases in src/components/appointments/__tests__/ServiceDepositJourneys.test.tsx covering eight language/width combinations, local scrolling, keyboard, focus, translated errors, no offline submission and stale scope (FR-015, SC-006). | X-DEP-016-T072 |
| [016:T073](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L140) | yes | I | &#91;P&#93; Add final isolation and regression fixtures in src/lib/db/__tests__/service-deposit-regression.pglite.test.ts for complete journal replay, platform and sale links, shift close, deletion guards, 4.10 calendar, payroll close and sale returns (FR-014, SC-005). | X-DEP-016-T072 |
| [016:T074](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L141) | yes | I | Finish integration in messages/ar/serviceAppointments.json, messages/en/serviceAppointments.json, src/components/appointments/ServiceAppointments.tsx and src/components/pos/POSPaymentModal.tsx. Preserve touched exports, use ui-sdk and test RTL/LTR layout, 44 px targets, tenant time and recovery states (FR-015). | X-DEP-016-T072 |
| [016:T075](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L142) | no | P | Execute quickstart against local synthetic data. Require actual PG runs, all four named negatives failing for the intended reasons, restored green, both interleave orders, 18 journey checks and the provider/manual matrix. Verify a describe.skip run without the URL and a pre-connect refusal for an invalid URL. Record skips and exact results against specs/016-salon-waitlist-deposit-noshow/quickstart.md (SC-001, SC-002, SC-003, SC-004, SC-005, SC-006, SC-007, SC-008). | X-DEP-016-T075 |
| [016:T076](../../../../specs/016-salon-waitlist-deposit-noshow/tasks.md#L144) | no | P | Recheck drizzle/meta/_journal.json, snapshot and SQL parity with npm run db:generate producing no changes. Run npx tsc --noEmit --incremental false -p ., npx eslint . with zero errors, npm run validate:migrations and npx jest --ci. Resolve failures and follow docs/pospay/PIPELINE.md for independent HEAVY review, debate and GitHub Codex review. | X-DEP-016-T075 |

</details>


<details>
<summary>033 · Phase 3 — US1 · Close the deposit day (P1, Track 1, MVP)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [033:T015](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L88) | yes | I | &#91;P&#93; &#91;US1&#93; &#91;HOLD&#93; &#91;GATED: OQ-11&#93; Reproduce 016 T065 in src/app/c/&#91;slug&#93;/dashboard/__tests__/page.company-only.test.tsx with permitted, revoked, transferred and unrelated branch views, pending no-show and stale arrival. (FR-001 FR-021) — Closed via PR #406 (badf0556, 4.11 PR 2; OQ-11 confirmed). | X-SALQA-033-T015 |
| [033:T016](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L89) | yes | I | &#91;P&#93; &#91;US1&#93; &#91;HOLD&#93; &#91;GATED: OQ-11&#93; Reproduce 016 T051 in src/app/api/__tests__/deposit-provider-daily.pglite.test.ts with two tenants, three providers, transfer, scoped totals, signed nets and pagination limits. Compare single and combined branches across distinct IANA zones just before, at and after each midnight. Include unresolved prior-day items, pre/post-cutoff resolutions, mutually exclusive pending vs review overlap per B3 and historical reconstruction per C3 in contracts/closure-contracts.md, and independent 101/2 counts with reversed subsets. Require exact integer minor-unit equality (0 fils tolerance) for 7.615 East, 1.009 West and 8.624 combined KWD, plus -1.500 cash and 0.500 total net KWD in the separate payout fixture. (FR-002 FR-003 SC-002) — Closed via PR #406 (badf0556, 4.11 PR 2; OQ-11 confirmed). | X-SALQA-033-T015 |
| [033:T017](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L90) | yes | I | &#91;P&#93; &#91;US1&#93; &#91;HOLD&#93; &#91;GATED: OQ-11&#93; Combine follow-up and net UI assertions in src/app/c/&#91;slug&#93;/pos/daily-summary/__tests__/page.test.tsx covering both locales, masking, counts, truncation, negative cash and zero results. (FR-002 FR-003 SC-002) — Closed via PR #406 (badf0556, 4.11 PR 2; OQ-11 confirmed). | X-SALQA-033-T015 |
| [033:T018](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L91) | yes | I | &#91;P&#93; &#91;US1&#93; Consolidate the two J17 proposals in src/app/api/payments/webhook/&#91;provider&#93;/&#91;connectionId&#93;/__tests__/service-deposit-webhook.pglite.test.ts and prove one East receipt after West transfer and replay. (FR-002 SC-002) — Closed via PR #406 (badf0556, 4.11 PR 2). | X-SALQA-033-T015 |
| [033:T019](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L92) | yes | I | &#91;US1&#93; &#91;HOLD&#93; &#91;GATED: OQ-11&#93; Move only NoShowAttention outside the company-only block in src/app/c/&#91;slug&#93;/dashboard/page.tsx and verify 016 T065 count and stale removal per data-model.md NoShowAlertScope.visibility. (FR-001 FR-021) — Closed via PR #406 (badf0556, 4.11 PR 2; OQ-11 confirmed). | X-SALQA-033-T019 |
| [033:T020](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L93) | yes | I | &#91;US1&#93; &#91;HOLD&#93; &#91;GATED: OQ-11&#93; Extend GET in src/app/api/pos-daily-summary/route.ts for 016 T051, add the new API field depositProviderPending, preserve depositProviderReviews and expose depositProviderItemMeta with counts and flags. For each collecting branch construct the requested business date's local 00:00:00, 24:00:00) window in its recorded IANA time zone. Convert start and next local midnight independently to instants. A single-branch report uses that window alone. A multi-branch report combines the authorised branches' separate windows, never one tenant-wide UTC day. Group by (currency, method, provider, collectingBranch) before rolling up within currency. Use collection and confirmed payout event timestamps for gross, payouts and signed net. Pending and review are separate mutually exclusive outstanding-at-cutoff subsets per B3/C3 in contracts/closure-contracts.md (reviewRequired before cutoff moves the item solely to review; review has no reviewResolvedAt workflow, while pending checks createdAt, succeededAt, depositClosedAt and depositExpiresAt against branchCutoff). Include items opened before the branch's exclusive end and unresolved at that cutoff, even from prior days. Merge authorised results before limiting. Sort newest-first by occurrence then descending stable ID. Return the latest 100 per subset with full count and truncation flag. Redact references per &#91;data-model.md DepositSummary.depositProviderReceipts, data-model.md DepositSummary.netByMethod, data-model.md DepositSummary.followUpItems. (FR-002 FR-003 SC-002) — Closed via PR #406 (badf0556, 4.11 PR 2; OQ-11 confirmed). | X-SALQA-033-T019 |
| [033:T021](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L94) | yes | I | &#91;US1&#93; &#91;HOLD&#93; &#91;GATED: OQ-11&#93; Render the signed summary and masked lists in src/app/c/&#91;slug&#93;/pos/daily-summary/page.tsx with matched messages/ar/serviceAppointments.json and messages/en/serviceAppointments.json. Verify src/app/api/__tests__/deposit-provider-daily.pglite.test.ts, src/app/c/&#91;slug&#93;/dashboard/__tests__/page.company-only.test.tsx and src/app/c/&#91;slug&#93;/pos/daily-summary/__tests__/page.test.tsx. (FR-002 FR-003 FR-022 SC-002) — Closed via PR #406 (badf0556, 4.11 PR 2; OQ-11 confirmed). | X-SALQA-033-T019 |
| [033:T022](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L95) | yes | I | &#91;P&#93; &#91;US1&#93; Implement the isolated NEG-REMAINING-CAP fixture in src/lib/appointments/test-support/deposit-cap-controls.ts per data-model.md DepositCapMutation.deductions. Substitute gross for remaining principal independently for applied, credited, refunded and reserved deductions. Reset between runs. Keep outside production code with no runtime switches. (FR-004 SC-001) — Closed via PR #406 (badf0556, 4.11 PR 2). | X-SALQA-033-T019 |
| [033:T023](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L96) | yes | I | &#91;P&#93; &#91;US1&#93; Implement the isolated NEG-RETURN-SHARE fixture in src/lib/appointments/test-support/return-share-controls.ts per data-model.md ReturnShareMutation.split. Substitute the whole return for the receipt share separately for posted and unposted splits, restoring each. Keep outside production code with no runtime switches. (FR-004 SC-001) — Closed via PR #406 (badf0556, 4.11 PR 2). | X-SALQA-033-T023 |
| [033:T024](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L97) | yes | I | &#91;P&#93; &#91;US1&#93; Use T022 (src/lib/appointments/test-support/deposit-cap-controls.ts) to complete 016 T031 NEG-REMAINING-CAP with four independent writer mutations and post-wait rereads in src/lib/appointments/__tests__/service-deposit-cap.pg.test.ts per data-model.md DepositCapMutation.deductions. (FR-004 SC-001) — Closed via PR #406 (badf0556) + PR #420 + QA JOB #4 (run SHA e84f5596, merged via PR #420 2c9b80bd, PG 18.7 service-deposit-cap.pg.test.ts 8/8 PASS, incl. all 4 NEG-REMAINING-CAP mutations: applied, credited, refunded, reserved). | X-SALQA-033-T023 |
| [033:T025](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L98) | yes | I | &#91;P&#93; &#91;US1&#93; Use T023 (src/lib/appointments/test-support/return-share-controls.ts) to add NEG-RETURN-SHARE to src/lib/appointments/__tests__/service-deposit-return-share.pglite.test.ts for both receipt types and pre-write rejection per data-model.md ReturnShareMutation.split. (FR-004 SC-001) — Closed via PR #406 (badf0556, 4.11 PR 2; service-deposit-return-share.pglite.test.ts NEG-RETURN-SHARE 7/7 PASS). | X-SALQA-033-T023 |
| [033:T026](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L99) | yes | I | &#91;P&#93; &#91;US1&#93; &#91;HOLD&#93; &#91;GATED: OQ-09&#93; Add stale FIFO, duplicate and consent cases to src/lib/appointments/__tests__/service-waitlist.pglite.test.ts using the reconciled sequence. (FR-005 SC-001) — Closed via PR #426 (4da6e1b4, service-waitlist.pglite.test.ts FIFO/duplicate/consent). | X-SALQA-033-T023 |
| [033:T027](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L100) | yes | I | &#91;P&#93; &#91;US1&#93; Add RTL excess choices in src/components/pos/__tests__/DepositExcess.test.tsx and Wamd country, currency, transfer and retry cases in src/lib/appointments/__tests__/service-deposit-collect.pglite.test.ts. (FR-004 FR-005) — Closed via PR #416 (4c3f91d7, PR 3a) + PR #424 (df926e4b, salonWamdMobile null-clear fix). | X-SALQA-033-T027 |
| [033:T028](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L101) | yes | I | &#91;P&#93; &#91;US1&#93; Exercise revoked payout replay in src/lib/appointments/__tests__/service-deposit-access.pglite.test.ts and unposted B cash continuation in src/lib/appointments/__tests__/salon-411-fix-rest.pglite.test.ts. (FR-004 FR-021) — Closed via PR #416 (4c3f91d7, PR 3a). | X-SALQA-033-T027 |
| [033:T029](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L102) | yes | I | &#91;P&#93; &#91;US1&#93; Implement the exact sale, deposit, commission and linked return integration in src/app/api/__tests__/salon-411-checkout-commission-return.pglite.test.ts. Inspect drawer, source allocation and GL after retry. (FR-004 SC-001) — Closed via PR #416 (4c3f91d7, PR 3a). | X-SALQA-033-T027 |
| [033:T030](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L103) | yes | I | &#91;US1&#93; &#91;HOLD&#93; &#91;GATED: OQ-09&#93; Prepare e2e/tests/salon/deposits.spec.ts from accepted receipts, resolve nine order conflicts, seed real synthetic UUIDs, account mappings, CASE-11 credit and separate STEP-07 collection. Cover CASE-01 through CASE-18. (FR-001 FR-002 FR-003 FR-004 FR-005 SC-001 SC-002) — Closed via PR #426 (4da6e1b4) + PR #431 (c1d8ee39) + PR #432 (51a27c77) + PR #433 (4360b438) + PR #434 (735496b5) + PR #438 (618ba775) + PR #440 (c6ad6885); verified live in QA JOB #28 (c6ad6885, SALON_CLOSURE_APP_MODE=start, BUILD_ID=P7IjWs9vLoNI5RP-ramFM): 3/3 PASS (CASE-01..CASE-17 54.3s, CASE-18 24/24 viewports PASS, T032 1.4m). | X-SALQA-033-T027 |
| [033:T031](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L104) | yes | I | &#91;US1&#93; &#91;HOLD&#93; &#91;GATED: OQ-01&#93; Run 016 T007 and 016 T075 per specs/033-salon-phase4-e2e-closure/quickstart.md §3 with src/lib/appointments/__tests__/service-deposit-lock.pg.test.ts, src/lib/appointments/__tests__/service-deposit-cap.pg.test.ts, src/lib/appointments/__tests__/service-deposit-checkout.pg.test.ts, src/lib/appointments/__tests__/service-deposit-noshow.pg.test.ts, src/lib/appointments/__tests__/service-deposit-refund.pg.test.ts, src/lib/appointments/__tests__/service-deposit-shift.pg.test.ts, src/lib/appointments/__tests__/service-deposit-webhook.pg.test.ts, src/lib/appointments/__tests__/service-waitlist.pg.test.ts, src/lib/appointments/booking/__tests__/booking.pg.test.ts. Exercise T022 via T024 on PG and T023 via T025 in src/lib/appointments/__tests__/service-deposit-return-share.pglite.test.ts separately. Record PID, reverse winners, rollback, skip, bad URL and all five red/restored controls in docs/pospay/user-journeys/salon/stations/4.11-waitlist-deposit-noshow.md. (FR-004 SC-001) — Closed 2026-12-23: all 9 Real-PG 18.7 suites + NEG-RETURN-SHARE PGlite verified GREEN: initial pospay-salon-pg18-oq01 (93c428be: lock 7/7, checkout 6/6, noshow 6/6), QA JOB #1 (93c428be: refund 6/6, shift 2/2, webhook 9/9, waitlist 3/3), QA JOB #4 (run SHA e84f5596, merged via PR #420 2c9b80bd: cap 8/8 + booking.pg.test.ts normal 8/8, neg control 1/1, restored 8/8), plus service-deposit-return-share.pglite.test.ts 7/7 (PR #406 badf0556). Skip-when-unset discovery verified in CI (describe.skip) and malformed/blank URL rejection verified by src/lib/appointments/__tests__/service-deposit-pg-target.test.ts. | X-SALQA-033-T031 |
| [033:T032](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L105) | yes | P | &#91;US1&#93; &#91;HOLD&#93; &#91;GATED: OQ-09&#93; &#91;GATED: OQ-12&#93; Complete 016 T075 manual and locally simulated provider matrices and eight layouts in e2e/tests/salon/deposits.spec.ts. Verify all journey and 016 SC-009 outcomes. Use only approved MyFatoorah, Tap and UPayments in-process or loopback mocks with zero live credentials and zero outbound network. Document bindings, a blocked egress probe and sanitised traffic proof. For 4.11 deposit surfaces enforce 016 FR-015 targets &gt;=44 x 44 px at 390, 820, 1024 and 1440 px in both ar and en. Elsewhere apply Constitution V (&gt;=44 px below 1024 px) or the stronger originating contract. Record in docs/pospay/user-journeys/salon/stations/4.11-waitlist-deposit-noshow.md. (FR-001 FR-002 FR-003 FR-004 FR-005 SC-001 SC-002 SC-010) — Partial 2026-12-24 (implemented scenarios executed and PASS; kept &#91; &#93; pending remaining open 016 T075 matrix sub-cases): OQ-12 co-signed (PR #428 d31b2fe9), implemented (PR #430 6dbcf29f, PR #438 618ba775, PR #440 c6ad6885); verified live in QA JOB #25 (618ba775, 1/1 PASS, EGRESS_GUARD_TOTAL=0, 43/43 loopback hits) and full QA JOB #28 (c6ad6885, 3/3 PASS, 24/24 viewports PASS, 43 loopback HTTP 200: myfatoorah=13, tap=16, upayments=14, authorizationRedacted=True, zero external egress — EGRESS_GUARD_TOTAL=2 loopback-only ROUTE_FETCH_ERROR, TIMEOUT=0, TARGET_CLOSED=0, CSRF_MATCH_LINES=0). The historical runs left Manual #3, Provider #1 (SMS/email delivery and retry, and the WhatsApp draft click), and Provider #5 (direct API/E2E provider payout rejection, non-credit MyFatoorah excess choices, Tap/UPayments excess choices, and MyFatoorah/UPayments manual refund repetitions) sub-cases unverified as documented in docs/pospay/user-journeys/salon/stations/4.11-waitlist-deposit-noshow.md. Updated 2026-12-25 (QA JOB #37c on f35188d63, 016 T075 sub-receipts): node scripts/validate-migration-numbers.js EXIT=0 (189 files 0000..0188); drizzle-kit check EXIT=0, WARN_0188_COUNT=0 (84 older warnings in 0021..0108); TEST_PG_URL="not-a-valid-url" exits 1 (Expected a local disposable PostgreSQL test URL); SALON_CLOSURE_DATABASE_URL="not-a-valid-url" exits 1 (Error: DATABASE_URL is not a valid URL.). PR B, 2026-12-26: Local PGlite/unit 96/96 PASS (--maxWorkers=1): Manual #3 cancel 24/24 and Q5 15/15, Provider #1 queue/retry/quota/redaction, and direct select refusal via parseBookingWrite (400 INVALID_INPUT). Staged deposits.spec.ts adds 14 manual pairs, loopback SMS retry/delivery, OQ-12 email queue/fail-closed without live Resend, the wa.me click with navigation prevented, and provider payout refusal plus 9 manual payouts and 12 excess choices. 2026-12-27. The 4.11 receipt reconciles the JOB #65d provider and layout artifacts against the assertions on 58570c48c. The approved simulation passed, including 14 manual pairs, 9 provider-funded manual payouts and 12 excess choices. No live provider delivery was attempted. See 2026-12-27 evidence. | X-SALQA-033-T032 |
| [033:T033](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L106) | no | P | &#91;US1&#93; &#91;HOLD&#93; &#91;GATED: OQ-01&#93; &#91;GATED: OQ-09&#93; &#91;GATED: OQ-11&#93; &#91;GATED: OQ-12&#93; Correct same-method and no-show wording, add 1024 px, note 0182 instead of the stale 0181 references and reconcile 016 T007, 016 T031, 016 T051, 016 T065, 016 T075 and 016 T076 in docs/pospay/user-journeys/salon/stations/4.11-waitlist-deposit-noshow.md. Require clean generation, gates and HEAVY review for 016 T076. Cross-reference specs/016-salon-waitlist-deposit-noshow/quickstart.md obligations 1:1. (FR-024 SC-001 SC-012) — Reconciled 2026-12-24 (PR 10) in docs/pospay/user-journeys/salon/stations/4.11-waitlist-deposit-noshow.md (same-method/no-show wording, 1024 px, 0182_service_deposits vs stale 0181, 1:1 016/quickstart.md mapping, and 016 T007/T031/T051/T065 closed; 016 T075 partial (pending standalone clean-shell TEST_PG_URL bad/blank CLI capture and db:generate zero-drift); 016 T076 open under T110/T116/T117/T118); remains &#91; &#93; pending the final repo-wide clean-generation &amp; release-boundary gate under T110/T116/T117/T118 and the explicitly open sub-obligation evidence rows in docs/pospay/user-journeys/salon/stations/4.11-waitlist-deposit-noshow.md. Updated 2026-12-25: the same QA JOB #37c receipts apply (validate-migration-numbers.js EXIT=0 on 189 files, drizzle-kit check EXIT=0 with WARN_0188_COUNT=0). PR B, 2026-12-26: Local CLI fail-closed proof now recorded: TEST_PG_URL="" via Node child environment and TEST_PG_URL="   " in PowerShell both exited 1 before DB connection (BLANK_EMPTY_EXIT=1, BLANK_SPACE_EXIT=1). Unset remains a skip. validate:migrations passed (192 files 0000..0191, no duplicates, 0182_service_deposits.sql confirmed, no stale 0181 in deposits.spec.ts). JOB #65d supplied the local matrix run and JOB #74 verified clean generation. Outstanding release checks keep T033 open. See 2026-12-27 evidence. | S-SALQA-033-T033 |

</details>

<a id="task6"></a>
### SAL-P06-GIFT · 10 primary rows · [Walkthrough](#p06)


<details>
<summary>033 · Phase 5 — US3 · Excess tender (P1, Track 3)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [033:T070](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L159) | yes | I | &#91;P&#93; &#91;US3&#93; &#91;HOLD&#93; &#91;GATED: OQ-04&#93; &#91;GATED: OQ-06&#93; Reproduce excess credit use, zero remaining, balance edge and exclusions in src/app/api/__tests__/credit-overpay-receivable.pglite.test.ts. Compare sale and customer balances after retries. (FR-012 SC-005) — Closed via PR #448 (652633434): src/app/api/__tests__/credit-overpay-receivable.pglite.test.ts (20 cases: cap, replay, zero remaining, balance edge, exclusions, two tenants, void). Verified in QA JOB #37c on all 8 viewports: fr012CreditUsed="9.000", fr012Balance="6.000". | X-SALQA-033-T070 |
| [033:T071](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L160) | yes | I | &#91;P&#93; &#91;US3&#93; &#91;HOLD&#93; &#91;GATED: OQ-04&#93; &#91;GATED: OQ-06&#93; Prove drawer retention, cash change versus explicit credit and posting on/off in src/app/api/__tests__/gl-cash-change.pglite.test.ts. (FR-012 FR-013 SC-005) — Closed via PR #448 (652633434): src/app/api/__tests__/gl-cash-change.pglite.test.ts (distinct AR credit legs, remaining balance, cash change versus explicit credit, autoPostSales: false). | X-SALQA-033-T070 |
| [033:T072](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L161) | yes | I | &#91;P&#93; &#91;US3&#93; &#91;HOLD&#93; &#91;GATED: OQ-04&#93; &#91;GATED: OQ-06&#93; Repair the single-line and negative AR expectations in src/app/api/__tests__/money-sales.pglite.test.ts. Preserve all 179 keys. Capture the real mixed gift-card failure and rollback case. (FR-012 FR-013 SC-005) — Closed via PR #448 (652633434, cap part: two distinct AR credit lines, all 179 keys preserved) and PR #449 (b2b3e8ab9, mixed gift-card part). | X-SALQA-033-T070 |
| [033:T073](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L162) | yes | I | &#91;US3&#93; &#91;HOLD&#93; &#91;GATED: OQ-04&#93; &#91;GATED: OQ-06&#93; After T072, add a regression assertion in src/app/api/__tests__/money-sales.pglite.test.ts rejecting the incorrect legacy cap result of 1.764 credit. For 10.999 gift card + 2.000 regular item with 11.235 cash + 2.000 credit and explicit excess retention, preserve 2.000 credit, 0.000 net AR and one 0.236 Customer Advances credit on retry. (FR-012 FR-013 SC-005) — Closed via PR #449 (b2b3e8ab9): regression rejects the legacy 1.764 cap (2.000 credit preserved, wallet rows 0.236 overpayment and 2.000 use, 0.000 net AR). Verified in QA JOB #37c on all 8 viewports: fr013CreditUsed="2.000", fr013Overpayment="0.236", fr013Balance="3.236". | X-SALQA-033-T070 |
| [033:T074](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L163) | yes | I | &#91;P&#93; &#91;US3&#93; &#91;HOLD&#93; &#91;GATED: OQ-04&#93; &#91;GATED: OQ-06&#93; Require distinct debit and credit legs in src/app/api/__tests__/service-deposit-carbon-r5.pglite.test.ts. Preserve 466241f2 and verify deposit basis once. (FR-012 SC-005) — Closed via PR #448 (652633434): distinct GL debit and credit legs and a single deposit basis in src/app/api/__tests__/service-deposit-carbon-r5.pglite.test.ts. | X-SALQA-033-T074 |
| [033:T075](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L164) | yes | I | &#91;US3&#93; &#91;HOLD&#93; &#91;GATED: OQ-04&#93; &#91;GATED: OQ-06&#93; FR-012 applies only to eligible legacy single-tender sales. Exclude returns, tenderPlan, paymentAttempt, new gift-card sales, gift_card tender and non-cash booking settlements. Implement the cap before balance checks in src/app/api/sales/route.ts. Verify excluded flows, two tenants, refunds and retries per data-model.md CreditSaleCap.creditUsed. (FR-012 SC-005) — Closed via PR #448 (652633434): cap applied before the balance checks in src/app/api/sales/route.ts for eligible legacy single-tender sales only; exclusions, two tenants, refunds and retries are covered in src/app/api/__tests__/credit-overpay-receivable.pglite.test.ts. | X-SALQA-033-T074 |
| [033:T076](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L165) | yes | I | &#91;US3&#93; &#91;HOLD&#93; &#91;GATED: OQ-04&#93; &#91;GATED: OQ-06&#93; On the newly reserved head implement the separate FR-013 mixed-sale posting predicate fix against T073 in src/app/api/sales/route.ts. Verify gift liability, actual credited excess, no duplicate advance and unchanged change-only path per data-model.md GiftCardMixedExcess.overpaymentCredit. (FR-013 SC-005) — Closed via PR #449 (b2b3e8ab9): single-hunk posting-predicate fix; 0.236 credited to Customer Advances once, 0.000 net AR, gift liability 10.999 unchanged. | X-SALQA-033-T074 |
| [033:T077](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L166) | yes | I | &#91;US3&#93; &#91;HOLD&#93; &#91;GATED: OQ-04&#93; &#91;GATED: OQ-06&#93; Reconcile shared regressions in src/app/api/__tests__/r36-knet-bank-only.pglite.test.ts and src/app/api/__tests__/pos-returns.pglite.test.ts with all leads, including intentional key omissions and split payments. Release writer after each reviewed head. (FR-012 FR-013 FR-021 SC-005) — Closed: src/app/api/__tests__/r36-knet-bank-only.pglite.test.ts and src/app/api/__tests__/pos-returns.pglite.test.ts were left unedited (the three intentional return-key omissions stay); CI green on PR #448 (652633434) and PR #449 (b2b3e8ab9); the writer was released after each merged head. | X-SALQA-033-T074 |

</details>


<details>
<summary>033 · Phase 6 — US4 · Station defects and missing evidence (P2, Track 4)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [033:T078](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L174) | yes | I | &#91;P&#93; &#91;US4&#93; Reproduce nine masked refusals, file units, removal wording and input targets in src/app/c/&#91;slug&#93;/hr/staff-documents/__tests__/StaffFile.test.tsx. (FR-014 FR-022 SC-006) — Closed via PR #408 (ba663bb0, PR 4). | X-SALQA-033-T078 |
| [033:T079](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L175) | yes | I | &#91;P&#93; &#91;US4&#93; &#91;HOLD&#93; &#91;GATED: OQ-11&#93; Prove 010 AC6 transfer retention in src/lib/staff-documents/__tests__/documents.pglite.test.ts and the complete 010 AC19 renewal failure matrix under 010 SC-008 in src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts. (FR-014 FR-021 SC-006) — Closed via PR #408 (ba663bb0, PR 4). | X-SALQA-033-T078 |

</details>

<a id="task7"></a>
### SAL-P07-RULE · 0 primary rows · [Walkthrough](#p07)

Shared scope under COMM. Compare effective plan and split amounts against the persisted statement, including late reversal and stale plan rejection.

<a id="task8"></a>
### SAL-P08-NET · 57 primary rows · [Walkthrough](#p08)


<details>
<summary>003 · Phase 1: Setup (Shared Infrastructure)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [003:T001](../../../../specs/003-salon-commission-statement/tasks.md#L27) | no | U | Confirm the five decisions, complete one money-station plan critique through the designated pipeline route and record the resulting dispositions against specs/003-salon-commission-statement/plan.md. | X-SALON-003-T001 |
| [003:T002](../../../../specs/003-salon-commission-statement/tasks.md#L28) | no | U | Check the landing-time availability of src/lib/accounting/post-if-enabled.ts against R05 in docs/pospay/specs/station-layaway-cash.md on lay-cash, coordinate single shared ownership and confirm the PM migration placeholder in specs/003-salon-commission-statement/research.md. | X-SALON-003-T001 |
| [003:T003](../../../../specs/003-salon-commission-statement/tasks.md#L29) | no | I | Create src/lib/commissions/__tests__/salon-4-6-fixture.ts using src/lib/db/test-support/replay-migrations.ts, with two tenants, three branches, real commission evidence, isolated accounting settings, effective permission combinations and deterministic operation clocks. | SALON-003-T003 |

</details>


<details>
<summary>003 · Phase 2: Foundational (Blocking Prerequisites)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [003:T004](../../../../specs/003-salon-commission-statement/tasks.md#L39) | no | I | &#91;P&#93; Write failing migration and persistence tests in src/lib/commissions/__tests__/salon-4-6-schema.pglite.test.ts covering pre-existing payouts, transactional migration replay, RLS, tenant-qualified foreign keys, duplicate claims, invalid status combinations, immutable approvals and controlled deletion. | X-SALON-003-T004 |
| [003:T005](../../../../specs/003-salon-commission-statement/tasks.md#L40) | no | I | &#91;P&#93; Write failing access and replay tests in src/app/api/__tests__/salon-4-6-access.pglite.test.ts covering company scope, effective roles, membership revocation, foreign identifiers, both earning and event branches, and replay authorization. | X-SALON-003-T004 |
| [003:T006](../../../../specs/003-salon-commission-statement/tasks.md#L41) | no | I | &#91;P&#93; Extend src/app/api/__tests__/money-commissions.pglite.test.ts with mixed-origin payout history, counts, detail, payment, cancellation and self-service regression cases. Capture the existing legacy behavior before changing its handlers. | X-SALON-003-T004 |
| [003:T007](../../../../specs/003-salon-commission-statement/tasks.md#L45) | no | I | Extend src/lib/db/schema.ts with the header definitions from data-model.md §2 for Statement.id, Statement.tenantId, Statement.origin, Statement.payoutNo, Statement.userId, Statement.employeeName, Statement.currency, Statement.periodStart, Statement.periodEnd, Statement.edition, Statement.status, Statement.commissionsCount, Statement.totalAmount, Statement.createdBy, Statement.createdAt, Statement.approvedBy, Statement.approvedAt, Statement.disposition, Statement.paidBy, Statement.paidAt, Statement.paymentMethod, Statement.paymentReference, Statement.settledAmount, Statement.autoPosted, Statement.postingNote and Statement.salarySlipId. | X-SALON-003-T007 |
| [003:T008](../../../../specs/003-salon-commission-statement/tasks.md#L46) | no | I | Define the membership relationships and partial unique indexes in src/lib/db/schema.ts using data-model.md §3 definitions for Line.tenantId, Line.payoutId, Line.eventId, Line.carryFromId and Line.claimed. | X-SALON-003-T007 |
| [003:T009](../../../../specs/003-salon-commission-statement/tasks.md#L47) | no | I | Implement the reviewed schema, tenant-qualified reference keys, conditional constraints, lifecycle guards, claim guards, RLS and grants in drizzle/&lt;PM_ASSIGNED&gt;_salon_commission_statements.sql. Obtain the PM-assigned prefix before registering it in drizzle/meta/_journal.json. Follow data-model.md §§2–3 and 7–8 without changing applied migrations. | X-SALON-003-T007 |
| [003:T010](../../../../specs/003-salon-commission-statement/tasks.md#L48) | no | I | Update src/lib/billing/delete-tenant.ts to delete statement memberships before payout headers and ledger entries, extend src/lib/billing/__tests__/delete-tenant-salon-commissions.pglite.test.ts with linked carry chains, and register the new table in src/lib/storage/table-modules.ts. | X-SALON-003-T007 |
| [003:T011](../../../../specs/003-salon-commission-statement/tasks.md#L49) | no | I | Implement tenant-scoped operation guards and replay integration in src/lib/commissions/statements/access.ts using existing src/lib/auth/roles.ts, src/lib/branches/scope.ts and src/lib/idempotency/server.ts. Require current authorization before reads and stored-response release. | X-SALON-003-T011 |
| [003:T012](../../../../specs/003-salon-commission-statement/tasks.md#L50) | no | I | Apply explicit tenant and legacy-origin predicates and compatible response projections in src/app/api/commission-payouts/route.ts, src/app/api/commission-payouts/&#91;id&#93;/route.ts and src/app/api/my/commissions/route.ts. Verify eligibility behavior in src/app/api/commission-payouts/options/route.ts and preserve shared numbering in src/lib/db/document-number.ts. | X-SALON-003-T011 |

</details>


<details>
<summary>003 · Phase 3: User Story 1 — Prepare and reconcile a statement (Priority: P1) MVP</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [003:T013](../../../../specs/003-salon-commission-statement/tasks.md#L62) | no | I | &#91;P&#93; Write contract tests in src/app/api/__tests__/salon-4-6-prepare.pglite.test.ts for staff selection, filtered history, preparation, refresh, detail, invalid inputs, inactive employees, empty months and server-controlled fields defined in contracts/api.md §§3–6. | X-SALON-003-T013 |
| [003:T014](../../../../specs/003-salon-commission-statement/tasks.md#L63) | no | I | &#91;P&#93; Write ledger and aggregate tests in src/lib/commissions/__tests__/salon-4-6-prepare.pglite.test.ts covering split performers, zero earnings, partial returns, voids, first-live-month boundaries, changed timezones, duplicate preparation, carry preview, overflow and unchanged station 4.5 accumulators. | X-SALON-003-T013 |
| [003:T015](../../../../specs/003-salon-commission-statement/tasks.md#L64) | no | I | &#91;P&#93; Write Arabic and English preparation tests in src/app/c/&#91;slug&#93;/settings/salon-statements/__tests__/salon-4-6-prepare.test.tsx covering filters, summary reconciliation, readable evidence, empty, loading and denied states. | X-SALON-003-T013 |
| [003:T016](../../../../specs/003-salon-commission-statement/tasks.md#L68) | no | I | Implement exact aggregation and approval-result classification in src/lib/commissions/statements/money.ts using the existing commission helpers and data-model.md §5 definitions for Totals.gross, Totals.deductions, Totals.net, Totals.carryIn and Totals.due. | X-SALON-003-T016 |
| [003:T017](../../../../specs/003-salon-commission-statement/tasks.md#L69) | no | I | Implement the tenant-qualified candidate query, outstanding carry selection, employee/currency advisory lock, edition selection, shared numbering and draft refresh in src/lib/commissions/statements/repository.ts and src/lib/commissions/statements/prepare.ts. Apply data-model.md §§2–4 and the empty-month rule. | X-SALON-003-T016 |
| [003:T018](../../../../specs/003-salon-commission-statement/tasks.md#L70) | no | I | Implement authorized evidence projection, employee selection, history, detail, original earning joins and deterministic review evidence in src/lib/commissions/statements/read.ts following data-model.md §6 for Review.digest. | X-SALON-003-T016 |
| [003:T019](../../../../specs/003-salon-commission-statement/tasks.md#L71) | no | I | Implement strict preparation, list and detail validation in src/lib/validation/schemas/salon-statements.ts and expose src/app/api/salon-statements/route.ts, src/app/api/salon-statements/staff/route.ts and src/app/api/salon-statements/&#91;id&#93;/route.ts according to contracts/api.md §§3–6. Register the handlers in src/lib/branches/scope-coverage.ts. | X-SALON-003-T016 |
| [003:T020](../../../../specs/003-salon-commission-statement/tasks.md#L72) | no | P | Read .agents/skills/ui-sdk/SKILL.md, the installed SDK llms.txt, applicable core.md headings and rendering.md. Implement src/app/c/&#91;slug&#93;/settings/salon-statements/page.tsx, src/app/c/&#91;slug&#93;/settings/salon-statements/&#91;id&#93;/page.tsx and src/components/commissions/StatementEvidence.tsx using messages/ar/commissions.json and messages/en/commissions.json. | X-SALON-003-T020 |

</details>


<details>
<summary>003 · Phase 4: User Story 2 — Approve and preserve evidence (Priority: P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [003:T021](../../../../specs/003-salon-commission-statement/tasks.md#L84) | no | I | &#91;P&#93; Write approval contract tests in src/app/api/__tests__/salon-4-6-approve.pglite.test.ts following contracts/api.md §7, including stale digests, equal-total membership changes, authorization, duplicate requests and invalid transitions. | X-SALON-003-T021 |
| [003:T022](../../../../specs/003-salon-commission-statement/tasks.md#L85) | no | I | &#91;P&#93; Write cutoff and supplemental tests in src/lib/commissions/__tests__/salon-4-6-cutoff.pglite.test.ts using the test clock from src/lib/commissions/posting-rules.ts, with Dubai–Kuwait boundaries, changed branch settings and events committed before and after approval’s candidate snapshot. | X-SALON-003-T021 |
| [003:T023](../../../../specs/003-salon-commission-statement/tasks.md#L86) | no | I | &#91;P&#93; Write carry persistence tests in src/lib/commissions/__tests__/salon-4-6-carry.pglite.test.ts covering negative, exact-zero, sub-unit, chained, multiple-source and cross-currency cases, concurrent draft previews, unique destination claims and rollback. | X-SALON-003-T021 |
| [003:T024](../../../../specs/003-salon-commission-statement/tasks.md#L87) | no | I | &#91;P&#93; Write approval interaction tests in src/components/commissions/__tests__/salon-4-6-approval.test.tsx for open-month explanations, stale review, approval confirmation, terminal dispositions and supplemental identification. | X-SALON-003-T021 |
| [003:T025](../../../../specs/003-salon-commission-statement/tasks.md#L91) | no | I | Implement approval in src/lib/commissions/statements/approve.ts using stream and header locks, post-lock server clock, one candidate snapshot, digest comparison, timezone cutoff, claimed membership validation and atomic disposition persistence. Apply data-model.md §§2.2, 3.2–3.3, 5.2 and 6. | X-SALON-003-T025 |
| [003:T026](../../../../specs/003-salon-commission-statement/tasks.md#L92) | no | I | Implement src/app/api/salon-statements/&#91;id&#93;/approve/route.ts and its strict request schema in src/lib/validation/schemas/salon-statements.ts according to contracts/api.md §7. Register company-only scope in src/lib/branches/scope-coverage.ts. | X-SALON-003-T025 |
| [003:T027](../../../../specs/003-salon-commission-statement/tasks.md#L93) | no | I | Implement src/components/commissions/StatementApproval.tsx and integrate it into src/app/c/&#91;slug&#93;/settings/salon-statements/&#91;id&#93;/page.tsx, including fresh-review flow, cutoff instant, carry source links and localized dispositions in messages/ar/commissions.json and messages/en/commissions.json. | X-SALON-003-T025 |

</details>


<details>
<summary>003 · Phase 5: User Story 3 — Record bank-transfer settlement (Priority: P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [003:T028](../../../../specs/003-salon-commission-statement/tasks.md#L105) | no | I | &#91;P&#93; Write settlement queue and payment contract tests in src/app/api/__tests__/salon-4-6-payment.pglite.test.ts following contracts/api.md §§8–9, including permission separation, same-person approval and payment, unsupported methods, blank references, client amount overrides and invalid dispositions. | X-SALON-003-T028 |
| [003:T029](../../../../specs/003-salon-commission-statement/tasks.md#L106) | no | I | &#91;P&#93; Write exact money and rounding tests in src/lib/commissions/__tests__/salon-4-6-money.test.ts using the independent six-currency examples in research.md R06 and data-model.md §5, including post-rounding overflow. | X-SALON-003-T028 |
| [003:T030](../../../../specs/003-salon-commission-statement/tasks.md#L107) | no | I | &#91;P&#93; Write persistence tests in src/lib/accounting/__tests__/salon-4-6-posting.pglite.test.ts and shared contract tests in src/lib/accounting/__tests__/post-if-enabled.test.ts covering ON-success, ON-missing-account blocked, OFF-recorded, missing settings, failed settings read, closed period, invalid bank mapping, exact GL legs and rollback after partial work. | X-SALON-003-T028 |
| [003:T031](../../../../specs/003-salon-commission-statement/tasks.md#L108) | no | I | &#91;P&#93; Write concurrency and retry tests in src/lib/commissions/__tests__/salon-4-6-payment-concurrency.pglite.test.ts covering twenty request submissions, matching and conflicting keys, unkeyed retries, lost responses, post-payment settings changes, unchanged drawer and sales records, and deterministic interleavings. | X-SALON-003-T028 |
| [003:T032](../../../../specs/003-salon-commission-statement/tasks.md#L109) | no | I | &#91;P&#93; Write payer UI tests in src/components/commissions/__tests__/salon-4-6-settlement.test.tsx covering minimal authorized evidence, full amount, required transfer reference, confirmation, unavailable actions, failure recovery and durable OFF evidence. | X-SALON-003-T032 |
| [003:T033](../../../../specs/003-salon-commission-statement/tasks.md#L113) | no | I | Implement payable calculation and settlement reconciliation in src/lib/commissions/statements/money.ts following data-model.md §5 for Totals.payable and Totals.difference. Preserve the exact approved amount through the final rounding boundary. | X-SALON-003-T033 |
| [003:T034](../../../../specs/003-salon-commission-statement/tasks.md#L114) | no | I | Reuse or supply the single shared postIfEnabled implementation in src/lib/accounting/post-if-enabled.ts according to research.md R07 and layaway R05. Return the effective decision and propagate unsuccessful mandatory posting without introducing a salon switch. | X-SALON-003-T033 |
| [003:T035](../../../../specs/003-salon-commission-statement/tasks.md#L115) | no | I | Implement strict transaction-bound voucher generation in src/lib/accounting/commission-statement.ts and extend src/lib/accounting/gl.ts for exact decimal inputs, tenant-qualified account and period checks, locked financial resources, balanced writes, exact balance updates and post-commit notification handling. Preserve legacy accounting behavior. | X-SALON-003-T033 |
| [003:T036](../../../../specs/003-salon-commission-statement/tasks.md#L116) | no | I | Implement atomic settlement in src/lib/commissions/statements/pay.ts, including authorized replay, locked accounting snapshot, guarded salon header transition, currency validation, original approval evidence, shared conditional posting and complete rollback. Apply data-model.md §§2.3 and 5. | X-SALON-003-T033 |
| [003:T037](../../../../specs/003-salon-commission-statement/tasks.md#L117) | no | I | Implement src/app/api/salon-statements/payable/route.ts and src/app/api/salon-statements/&#91;id&#93;/pay/route.ts with strict request validation in src/lib/validation/schemas/salon-statements.ts, minimal payer projection and company-only registration in src/lib/branches/scope-coverage.ts according to contracts/api.md §§8–9. | X-SALON-003-T037 |
| [003:T038](../../../../specs/003-salon-commission-statement/tasks.md#L118) | no | I | Implement src/app/c/&#91;slug&#93;/accounting/commission-settlements/page.tsx and src/components/commissions/StatementSettlement.tsx with permission-aware integration into the statement detail, translated confirmation and accounting outcomes in messages/ar/commissions.json and messages/en/commissions.json. | X-SALON-003-T037 |

</details>


<details>
<summary>003 · Phase 6: User Story 4 — Export complete statement evidence (Priority: P2)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [003:T039](../../../../specs/003-salon-commission-statement/tasks.md#L130) | no | I | &#91;P&#93; Write export contract and authorization tests in src/app/api/__tests__/salon-4-6-export.pglite.test.ts covering contracts/api.md §10 and contracts/csv.md, including full membership, frozen evidence and unauthorized requests. | X-SALON-003-T039 |
| [003:T040](../../../../specs/003-salon-commission-statement/tasks.md#L131) | no | I | &#91;P&#93; Write serializer and reconciliation tests in src/lib/commissions/__tests__/salon-4-6-csv.test.ts for BOM, CRLF, quoting, formula protection, Unicode, signed amounts, source ordering, carry rows, 1,000 events and every lifecycle outcome. | X-SALON-003-T039 |
| [003:T041](../../../../specs/003-salon-commission-statement/tasks.md#L132) | no | I | &#91;P&#93; Write export interaction tests in src/app/c/&#91;slug&#93;/settings/salon-statements/__tests__/salon-4-6-export.test.tsx covering filename handling, disabled actions, download errors and draft labeling. | X-SALON-003-T039 |
| [003:T042](../../../../specs/003-salon-commission-statement/tasks.md#L136) | no | I | Implement the deterministic record projection, trusted monetary formatting and protected text serialization in src/lib/commissions/statements/csv.ts according to contracts/csv.md. | X-SALON-003-T042 |
| [003:T043](../../../../specs/003-salon-commission-statement/tasks.md#L137) | no | I | Implement src/app/api/salon-statements/&#91;id&#93;/export/route.ts using the complete authorized snapshot from src/lib/commissions/statements/read.ts, no-store response headers and company-only registration in src/lib/branches/scope-coverage.ts. | X-SALON-003-T042 |
| [003:T044](../../../../specs/003-salon-commission-statement/tasks.md#L138) | no | I | Integrate complete statement downloads into src/app/c/&#91;slug&#93;/settings/salon-statements/&#91;id&#93;/page.tsx with localized export states in messages/ar/commissions.json and messages/en/commissions.json. | X-SALON-003-T042 |

</details>


<details>
<summary>003 · Phase 7: User Story 5 — Protect access and preserve existing commissions (Priority: P2)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [003:T045](../../../../specs/003-salon-commission-statement/tasks.md#L150) | no | I | &#91;P&#93; Extend src/app/api/__tests__/salon-4-6-access.pglite.test.ts with the complete route authorization matrix in contracts/api.md §1, including foreign employee, statement and account references, restricted branches, accounting-only projections and revoked replay access. | X-SALON-003-T045 |
| [003:T046](../../../../specs/003-salon-commission-statement/tasks.md#L151) | no | I | &#91;P&#93; Write end-to-end mixed-origin persistence regressions in src/app/api/__tests__/salon-4-6-legacy.pglite.test.ts covering legacy create, approval, cancellation, payment, list counts, detail, self-service, shared numbering, inactive staff and unchanged salary-slip integration. | X-SALON-003-T045 |
| [003:T047](../../../../specs/003-salon-commission-statement/tasks.md#L152) | no | I | &#91;P&#93; Write navigation and permission tests in src/lib/navigation/__tests__/salon-4-6-navigation.test.ts covering commission-only, accounting-only, dual-permission and restricted actors, including direct navigation. | X-SALON-003-T045 |
| [003:T048](../../../../specs/003-salon-commission-statement/tasks.md#L156) | no | I | Integrate the management and settlement destinations into src/lib/navigation/module-sidebar.ts, messages/ar/nav.json and messages/en/nav.json using the existing module and permission conventions without granting unrelated settings access. | X-SALON-003-T048 |
| [003:T049](../../../../specs/003-salon-commission-statement/tasks.md#L157) | no | I | Complete the handler coverage inventory in src/lib/branches/scope-coverage.ts and enforce consistent authorization and corrective error behavior across src/lib/commissions/statements/access.ts, src/app/c/&#91;slug&#93;/settings/salon-statements/&#91;id&#93;/page.tsx and src/app/c/&#91;slug&#93;/accounting/commission-settlements/page.tsx. Resolve any mixed-origin exposure detected by T045–T047. | X-SALON-003-T048 |

</details>


<details>
<summary>003 · Phase 8: Polish and Cross-Cutting Concerns</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [003:T050](../../../../specs/003-salon-commission-statement/tasks.md#L165) | no | I | Implement and run e2e/tests/salon-commission-statements.spec.ts against the isolated local browser fixture, covering the full lifecycle, CSV, both languages, four viewport widths, contained table scrolling, keyboard access and touch targets following specs/003-salon-commission-statement/quickstart.md §13. | X-SALON-003-T050 |
| [003:T051](../../../../specs/003-salon-commission-statement/tasks.md#L166) | no | P | Execute the 1,000-event performance measurements and five-manager usability protocol in specs/003-salon-commission-statement/quickstart.md §14. Record measured results and identify any pending human acceptance evidence explicitly. | X-SALON-003-T051 |
| [003:T052](../../../../specs/003-salon-commission-statement/tasks.md#L167) | no | U | Have the lead execute all four commands in specs/003-salon-commission-statement/quickstart.md §15, including migration validation and the full Jest suite. Investigate failures without weakening tests and retain exact results. | X-SALON-003-T052 |
| [003:T053](../../../../specs/003-salon-commission-statement/tasks.md#L168) | no | U | Obtain independent Codex gpt-6.2-sol medium-effort read-only review of the station diff against specs/003-salon-commission-statement/spec.md, specs/003-salon-commission-statement/data-model.md, .specify/memory/constitution.md and docs/pospay/PIPELINE.md after T052 passes. | X-SALON-003-T052 |
| [003:T054](../../../../specs/003-salon-commission-statement/tasks.md#L169) | no | U | Complete the heavy findings debate required by .specify/memory/constitution.md Principle VII, including M4 debate input and lead adjudication. Preserve Codex sol as the independent reviewer and record a disposition for every finding against specs/003-salon-commission-statement/plan.md. | X-SALON-003-T054 |
| [003:T055](../../../../specs/003-salon-commission-statement/tasks.md#L170) | no | U | Route accepted fixes through the authorized implementation pipeline, add reproducing tests under src/lib/commissions/__tests__/ or the affected route and accounting test directories, repeat T052–T054 as applicable and respect the three-round limit in .specify/memory/constitution.md. | X-SALON-003-T054 |
| [003:T056](../../../../specs/003-salon-commission-statement/tasks.md#L171) | no | U | Have the lead verify the final diff and commit the station artifacts under specs/003-salon-commission-statement/ with the implementation, push only to pospay, document Data change for the assigned migration in drizzle/meta/_journal.json, and hand the exact head and evidence to the PM for GitHub Codex bot review, CI and merge. | X-SALON-003-T056 |
| [003:T057](../../../../specs/003-salon-commission-statement/tasks.md#L172) | no | U | After verified merge, hand the deployment verification to the operations session under .specify/memory/constitution.md Principle VI for read-only container, migration, log, /api/health and /login checks. Record outstanding deployment issues without making production changes. | X-SALON-003-T056 |

</details>

<a id="task9"></a>
### SAL-P09-CLOCK · 184 primary rows · [Walkthrough](#p09)


<details>
<summary>011 · Phase 1 — Setup</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [011:T001](../../../../specs/011-salon-qr-attendance/tasks.md#L56) | yes | U | Read .specify/memory/constitution.md, docs/pospay/PIPELINE.md, AGENTS.md, .agents/skills/ui-sdk/SKILL.md, node_modules/@ui-sdk/react/docs/llms.txt, node_modules/@ui-sdk/react/docs/core.md, node_modules/@ui-sdk/react/docs/rendering.md and applicable node_modules/next/dist/docs/ guides. Inspect src/lib/utils/date-format.ts:48, src/i18n/formatting.ts, src/lib/branches/timezone.ts and existing timezone columns in src/lib/db/schema.ts. Confirm shared resolver reuse without modifying these helpers. | X-ATT-011-T001 |
| [011:T002](../../../../specs/011-salon-qr-attendance/tasks.md#L57) | yes | P | &#91;P&#93; Verify jsqr@1.4.0 metadata, distributed Apache-2.0 license and notice requirements against research.md §11. Establish expected package and lockfile checks without adding the runtime yet. | X-ATT-011-T002 |
| [011:T003](../../../../specs/011-salon-qr-attendance/tasks.md#L58) | yes | I | &#91;P&#93; Establish isolated two-tenant fixtures in src/lib/attendance/test-support/fixtures.ts using src/lib/db/test-support/replay-migrations.ts. Include current and inactive identities, authorized branches, managers with and without profiles, distinct subjects, controlled database time and ephemeral signing fixtures. Include null branch timezone, valid branch override, non-Kuwait tenant fallback, differing local dates and daylight-saving fixtures from quickstart.md §§3 and 11. | X-ATT-011-T003 |

</details>


<details>
<summary>011 · Phase 2 — Foundational Prerequisites</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [011:T004](../../../../specs/011-salon-qr-attendance/tasks.md#L68) | yes | I | &#91;P&#93; Write failing from-empty migration, four-table catalog, checks, indexes, nullability, defaults and foreign-key tests in src/lib/db/__tests__/attendance-migration.pglite.test.ts. Assert unchanged existing branch and tenant timezone definitions. | X-ATT-011-T004 |
| [011:T005](../../../../specs/011-salon-qr-attendance/tasks.md#L69) | yes | I | &#91;P&#93; Write failing application-role RLS, two-tenant read/write, missing-context, composite-reference and unchanged-platform-grant tests in src/lib/db/__tests__/attendance-rls.pglite.test.ts. | X-ATT-011-T004 |
| [011:T006](../../../../specs/011-salon-qr-attendance/tasks.md#L70) | yes | I | &#91;P&#93; Write failing default-role, custom-role, override precedence, fresh permission and owner behavior tests in src/lib/auth/__tests__/attendance-permission.pglite.test.ts. | X-ATT-011-T004 |
| [011:T007](../../../../specs/011-salon-qr-attendance/tasks.md#L71) | yes | I | &#91;P&#93; Write failing local identity, membership ambiguity, active profile, mixed-business, activity/direct grants, empty scope and refreshed-scope tests in src/app/api/__tests__/attendance-access.pglite.test.ts. | X-ATT-011-T004 |
| [011:T008](../../../../specs/011-salon-qr-attendance/tasks.md#L72) | yes | I | &#91;P&#93; Write failing claim, encoding, signature, boundary, duration, retired-key, revoked-key and unavailable-configuration tests in src/lib/attendance/__tests__/token.test.ts. | X-ATT-011-T008 |
| [011:T009](../../../../specs/011-salon-qr-attendance/tasks.md#L73) | yes | I | &#91;P&#93; Write failing aligned-window, shared-display, six duration changes, clock regression, exact expiry, inherited-setting and local-midnight window-continuity tests in src/lib/attendance/__tests__/windows.pglite.test.ts. | X-ATT-011-T008 |
| [011:T010](../../../../specs/011-salon-qr-attendance/tasks.md#L74) | yes | I | &#91;P&#93; Write failing atomic limit, actor separation, tenant isolation, four categories, period reset, refusal persistence, 429, Retry-After and fail-closed tests in src/lib/attendance/__tests__/rate-limit.pglite.test.ts. | X-ATT-011-T008 |
| [011:T011](../../../../specs/011-salon-qr-attendance/tasks.md#L75) | yes | I | &#91;P&#93; Write failing normal-trigger two-tenant deletion and foreign-key ordering tests in src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts. Include recorder references, mixed-source consumptions, correction audits and both retry scopes. Preserve billing safeguards. | X-ATT-011-T008 |
| [011:T012](../../../../specs/011-salon-qr-attendance/tasks.md#L76) | yes | I | &#91;P&#93; Write failing positive table and seven-handler inventory expectations in src/__tests__/attendance-inventory.test.ts against src/lib/branches/scope-coverage.ts and existing tenant exemption boundaries. | ATT-011-T012 |
| [011:T102](../../../../specs/011-salon-qr-attendance/tasks.md#L77) | yes | I | Extend T004, T005 and T009 after initial test definitions. Add failing endpoint source, recorder FK, reason normalization, Unicode boundary, signing-evidence nullability, effective versus recording time, cross-source uniqueness, correction-created window and active-window preservation tests. Follow quickstart.md §§4 and 6. | ATT-011-T012 |
| [011:T121](../../../../specs/011-salon-qr-attendance/tasks.md#L78) | yes | I | &#91;P&#93; Write failing policy tests in src/lib/attendance/__tests__/punch-policy.test.ts and two-tenant route tests in src/app/api/__tests__/attendance-punch-policy.pglite.test.ts. Cover source-specific rules and both policy results. For otherwise valid QR Clock In, QR Clock Out and manager correction POST requests, assert each path calls validatePunch(ctx) with the correct actor, subject, branch and action. Force a refusal on each path and verify the returned code and HTTP status, unchanged intervals, no new consumption and no correction audit. Exercise both manager actions. | ATT-011-T012 |
| [011:T013](../../../../specs/011-salon-qr-attendance/tasks.md#L79) | yes | U | Execute T004–T012, T102 and T121 with npx jest --maxWorkers=1 --runTestsByPath using the specified test paths. Record expected missing-feature failures before implementation in the verification evidence. | X-ATT-011-T013 |
| [011:T014](../../../../specs/011-salon-qr-attendance/tasks.md#L83) | yes | I | Implement interval schema, composite references, endpoint consistency checks and indexes in src/lib/db/schema.ts from data-model.md §2 for attendance_records.id, attendance_records.tenant_id, attendance_records.user_id, attendance_records.branch_id, attendance_records.clock_in_at, attendance_records.clock_in_timezone, attendance_records.clock_in_local_date, attendance_records.clock_in_local_time, attendance_records.clock_in_offset_minutes, attendance_records.clock_out_at, attendance_records.clock_out_timezone, attendance_records.clock_out_local_date, attendance_records.clock_out_local_time, attendance_records.clock_out_offset_minutes. | X-ATT-011-T014 |
| [011:T015](../../../../specs/011-salon-qr-attendance/tasks.md#L84) | yes | I | Implement immutable endpoint consumption schema, composite interval relationship, shared personal uniqueness, endpoint uniqueness and checks in src/lib/db/schema.ts from data-model.md §3 for attendance_window_consumptions.id, attendance_window_consumptions.tenant_id, attendance_window_consumptions.user_id, attendance_window_consumptions.branch_id, attendance_window_consumptions.attendance_id, attendance_window_consumptions.action, attendance_window_consumptions.occurred_at, attendance_window_consumptions.window_start, attendance_window_consumptions.window_end, attendance_window_consumptions.window_seconds, attendance_window_consumptions.signing_key_id, attendance_window_consumptions.token_version. Signing fields are conditionally nullable. Depends on T014. | X-ATT-011-T014 |
| [011:T103](../../../../specs/011-salon-qr-attendance/tasks.md#L85) | yes | I | Complete the consumption schema in src/lib/db/schema.ts from data-model.md §3 for attendance_window_consumptions.source, attendance_window_consumptions.recorded_by, attendance_window_consumptions.reason, attendance_window_consumptions.recorded_at, attendance_window_consumptions.occurred_at, attendance_window_consumptions.signing_key_id, attendance_window_consumptions.token_version, attendance_window_consumptions.window_start and attendance_window_consumptions.window_end. Implement composite recorder FK, source-specific null-safe CHECKs, reason bounds, recorder differences, recording-time window check and recorder index. Depends on T015 and T102. | X-ATT-011-T014 |
| [011:T016](../../../../specs/011-salon-qr-attendance/tasks.md#L86) | yes | I | Implement configuration and branch-window coordination schema in src/lib/db/schema.ts from data-model.md §4 for attendance_qr_settings.id, attendance_qr_settings.tenant_id, attendance_qr_settings.branch_id, attendance_qr_settings.rotation_seconds, attendance_qr_settings.current_window_start, attendance_qr_settings.current_window_seconds, attendance_qr_settings.updated_by, attendance_qr_settings.updated_at. Serialize after T103. | X-ATT-011-T014 |
| [011:T017](../../../../specs/011-salon-qr-attendance/tasks.md#L87) | yes | I | Implement tenant-owned counter schema and compound primary key in src/lib/db/schema.ts from data-model.md §5 for attendance_rate_limits.tenant_id, attendance_rate_limits.user_id, attendance_rate_limits.category, attendance_rate_limits.window_started_at, attendance_rate_limits.attempts. Include all four categories. Serialize after T016. | X-ATT-011-T017 |
| [011:T018](../../../../specs/011-salon-qr-attendance/tasks.md#L88) | no | I | Create migration 0170 in drizzle/0170_salon_qr_attendance.sql, update drizzle/meta/_journal.json and generate drizzle/meta/0170_snapshot.json. Apply data-model.md §§2–7 and §11, standard RLS, grants, revocations, contiguous numbering and increasing when. No backfill, timezone-column changes or migration-local transaction. Depends on T014–T017 and T103. | X-ATT-011-T018 |
| [011:T019](../../../../specs/011-salon-qr-attendance/tasks.md#L89) | yes | I | &#91;P&#93; Add displayAttendanceQr defaults, labels and categories in src/lib/auth/roles.ts, preserving src/lib/auth/require-fresh-permission.ts compatibility and company/custom-role overrides. Implement labels in messages/ar/settings.json and messages/en/settings.json. Preserve manageEmployees semantics. | X-ATT-011-T019 |
| [011:T020](../../../../specs/011-salon-qr-attendance/tasks.md#L90) | yes | I | &#91;P&#93; Implement existing-local-user resolution and authorization in src/lib/attendance/access.ts from data-model.md §1 for users.id, users.tenant_id, users.account_id, users.is_active, users.role, users.custom_role_id, users.access_mode, account_tenants.id, account_tenants.tenant_id, account_tenants.account_id, account_tenants.is_active, employee_profiles.tenant_id, employee_profiles.user_id, employee_profiles.employment_status, activities.id, activities.tenant_id, activities.business_type, activities.is_active, branches.id, branches.tenant_id, branches.activity_id, branches.is_active. Reuse src/lib/branches/scope.ts without provisioning or cached authorization decisions. | X-ATT-011-T019 |
| [011:T021](../../../../specs/011-salon-qr-attendance/tasks.md#L91) | yes | I | &#91;P&#93; Implement dedicated server-only signing, strict token decoding, canonical serialization, bounded key lifecycle and signature verification in src/lib/attendance/token.ts according to research.md §5. | X-ATT-011-T019 |
| [011:T022](../../../../specs/011-salon-qr-attendance/tasks.md#L92) | yes | I | &#91;P&#93; Implement atomic admission counters in src/lib/attendance/rate-limit.ts from data-model.md §5 for attendance_rate_limits.tenant_id, attendance_rate_limits.user_id, attendance_rate_limits.category, attendance_rate_limits.window_started_at, attendance_rate_limits.attempts. Preserve independent transaction commits, recorder-specific correction limits and platform grants. Depends on T018. | X-ATT-011-T019 |
| [011:T023](../../../../specs/011-salon-qr-attendance/tasks.md#L93) | yes | I | &#91;P&#93; Implement locked tenant-then-branch resolution, authoritative time, inheritance, stable boundaries and signed-duration validation in src/lib/attendance/windows.ts from data-model.md §4 for attendance_qr_settings.tenant_id, attendance_qr_settings.branch_id, attendance_qr_settings.rotation_seconds, attendance_qr_settings.current_window_start, attendance_qr_settings.current_window_seconds. Preserve instant-based boundaries across local midnight. Depends on T018. | X-ATT-011-T023 |
| [011:T104](../../../../specs/011-salon-qr-attendance/tasks.md#L94) | yes | I | Implement shared submission-window establishment in src/lib/attendance/windows.ts from data-model.md §§3–4 for attendance_qr_settings.current_window_start, attendance_qr_settings.current_window_seconds, attendance_window_consumptions.window_start, attendance_window_consumptions.window_end, attendance_window_consumptions.window_seconds and attendance_window_consumptions.recorded_at. Allow authorized corrections to coordinate windows without signing. Preserve active windows, rotation configuration and audit fields. Depends on T023 and T102. | X-ATT-011-T023 |
| [011:T024](../../../../specs/011-salon-qr-attendance/tasks.md#L95) | yes | I | &#91;P&#93; Extend src/lib/billing/delete-tenant.ts using data-model.md §10 for both retry scopes, counters, consumptions, intervals, settings, correction audits and HR dependency ordering. Preserve existing transaction, payment safeguards and unrelated tenants. Depends on T018. | X-ATT-011-T023 |
| [011:T025](../../../../specs/011-salon-qr-attendance/tasks.md#L96) | yes | I | &#91;P&#93; Register attendance table classifications in src/lib/branches/scope-coverage.ts according to data-model.md §8. Preserve src/__tests__/fixtures/tenant-isolation-allowlist.json boundaries. Register handlers when their routes exist. | X-ATT-011-T023 |
| [011:T122](../../../../specs/011-salon-qr-attendance/tasks.md#L97) | yes | I | Implement validatePunch(ctx) in src/lib/attendance/punch-policy.ts. Return { ok: true } or { ok: false, code, status }. Compose only the existing 4.7 rules for identity and scope, rate limiting, QR token validity and window checks, and the current-business-day bound for corrections. Preserve independent admission, in-transaction reauthorization, post-lock time, shared windows without a token for corrections and authorized replay semantics. Routes must not duplicate policy checks. Station 4.8 adds its geofence rule here without changing routes. Add no location columns, fields or request parameters in 4.7 (FR-054). Depends on T013, T020–T023, T104 and T121. | X-ATT-011-T122 |
| [011:T026](../../../../specs/011-salon-qr-attendance/tasks.md#L98) | yes | U | Run the T121 policy unit suite after T122. Execute foundational persistence, source checks, authorization, token, limiter and window suites from T004–T011 and T102. Execute the table portion of src/__tests__/attendance-inventory.test.ts and src/lib/db/__tests__/app-user-grants.pglite.test.ts. Record inherited deletion failures separately. | X-ATT-011-T026 |

</details>


<details>
<summary>011 · Phase 3 — User Story 1: Clock In (Priority: P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [011:T123](../../../../specs/011-salon-qr-attendance/tasks.md#L110) | yes | I | &#91;P&#93; &#91;US1&#93; Extend src/app/api/__tests__/attendance-access.pglite.test.ts after T026. Exercise authorizeAttendance with active branches of every business type. Replace the obsolete denial of a.shop for a company-scoped employee with a positive retail assertion. Exercise retail access for QR, display and manual correction within their existing permissions. Use two tenants including retail tenant B and prove foreign branches and employees remain inaccessible in both directions. Preserve inactive branch, inactive parent, profile and scope denials. Run against B1 and record the retail access failure (FR-001, FR-006, SC-008). | ATT-011-T123 |
| [011:T124](../../../../specs/011-salon-qr-attendance/tasks.md#L111) | yes | I | &#91;P&#93; &#91;US1&#93; Extend src/lib/attendance/__tests__/token.test.ts after T026. Assert exact issued purpose attendance, successful verification of that purpose and rejection of correctly signed salon-attendance and unrelated purposes. Preserve version, signature, tenant, branch and window checks. Run against B1 and record the expected failure (FR-012). | ATT-011-T123 |
| [011:T125](../../../../specs/011-salon-qr-attendance/tasks.md#L112) | yes | I | &#91;P&#93; &#91;US1&#93; Add isAttendanceEnabledFor(tenant/activity) in src/lib/attendance/enablement.ts. Return true for every business type now. Future module control will use this helper for a per-company toggle. Replace the B1 activities.businessType = 'salon' predicate at src/lib/attendance/access.ts:89 with the helper using tenant-scoped data. Preserve tenant ownership, active hierarchy, identity, permission and branch checks. No attendance route or query may filter by business type. Run T123 to green. Depends on T020, T123 and T124. | ATT-011-T123 |
| [011:T126](../../../../specs/011-salon-qr-attendance/tasks.md#L113) | yes | I | &#91;P&#93; &#91;US1&#93; Update src/lib/attendance/token.ts to issue and verify only purpose: 'attendance'. No production tokens have been issued, so remove the B1 salon-attendance purpose without a compatibility window. Keep version 1 and existing signing rules. Run T124 to green. Depends on T021, T123 and T124. | ATT-011-T123 |
| [011:T027](../../../../specs/011-salon-qr-attendance/tasks.md#L119) | yes | I | &#91;P&#93; &#91;US1&#93; Write failing Clock In contract tests in src/app/api/__tests__/attendance-clock.pglite.test.ts covering contracts/clock.md, strict fields, prohibited correction and timezone inputs, eligibility, invalid challenges, branch mismatch, no-store responses and independent employees. Include retail tenant B Clock In and two-tenant isolation from quickstart.md §8. | X-ATT-011-T027 |
| [011:T028](../../../../specs/011-salon-qr-attendance/tasks.md#L120) | yes | I | &#91;P&#93; &#91;US1&#93; Write failing interval, QR attribution, same-window uniqueness, open-state, local evidence, append-only chronology and rollback tests in src/lib/attendance/__tests__/clock.pglite.test.ts. Exercise quickstart.md §11 with valid branch override, null and invalid branch fallback, non-Kuwait tenant, numeric-offset rejection, different branch/tenant dates and incorrect device clocks. Cover FR-027 and SC-007. | X-ATT-011-T027 |
| [011:T029](../../../../specs/011-salon-qr-attendance/tasks.md#L121) | yes | I | &#91;P&#93; &#91;US1&#93; Write failing personal-read contract tests in src/app/api/__tests__/attendance-history.pglite.test.ts for contracts/personal-history.md, eligible branch selection across business types, current interval, personal filtering, assistance and absence of foreign branches and endpoints in both tenants. | X-ATT-011-T027 |
| [011:T030](../../../../specs/011-salon-qr-attendance/tasks.md#L122) | yes | I | &#91;P&#93; &#91;US1&#93; Write failing explicit-intent, branch confirmation, camera lifecycle, denied/unavailable recovery, offline and duplicate-callback tests in src/components/attendance/__tests__/AttendanceScanner.test.tsx. | X-ATT-011-T027 |
| [011:T031](../../../../specs/011-salon-qr-attendance/tasks.md#L123) | yes | I | &#91;P&#93; &#91;US1&#93; Write failing native detector, unsupported format, native error, iOS-compatible fallback, decoder failure and no-employee-manual-entry tests in src/components/attendance/__tests__/AttendanceDecoder.test.tsx. | X-ATT-011-T031 |
| [011:T032](../../../../specs/011-salon-qr-attendance/tasks.md#L124) | yes | I | &#91;P&#93; &#91;US1&#93; Write failing dependency pin, import isolation, eager-import and production chunk ownership checks in src/__tests__/attendance-bundle.test.ts against package.json, package-lock.json and scripts/check-attendance-bundle.mjs. | X-ATT-011-T031 |
| [011:T105](../../../../specs/011-salon-qr-attendance/tasks.md#L125) | yes | I | &#91;US1&#93; Extend src/components/attendance/__tests__/AttendanceScanner.test.tsx after T030 with failing Arabic and English manager-assistance assertions for denied and unavailable cameras. Assert no code entry, image upload, QR mutation or correction request occurs. | X-ATT-011-T031 |
| [011:T033](../../../../specs/011-salon-qr-attendance/tasks.md#L126) | yes | U | &#91;US1&#93; Run T027–T032 and T105 with npx jest --maxWorkers=1 --runTestsByPath. Establish expected failing assertions before implementation. | X-ATT-011-T033 |
| [011:T034](../../../../specs/011-salon-qr-attendance/tasks.md#L130) | yes | P | &#91;US1&#93; Add exactly jsqr@1.4.0 to package.json and package-lock.json. Verify node_modules/jsqr/package.json and node_modules/jsqr/LICENSE against research.md §11. Preserve applicable notices. | X-ATT-011-T034 |
| [011:T035](../../../../specs/011-salon-qr-attendance/tasks.md#L131) | yes | I | &#91;P&#93; &#91;US1&#93; Implement strict Clock In and Clock Out request schemas and personal-read parameter rejection in src/lib/validation/schemas/attendance.ts according to contracts/clock.md and contracts/personal-history.md. | X-ATT-011-T035 |
| [011:T036](../../../../specs/011-salon-qr-attendance/tasks.md#L132) | yes | I | &#91;P&#93; &#91;US1&#93; Apply T125 to branch selection and visibility. Implement self-only status, authorized options, latest authorized action from either source and protected open-state lookup in src/lib/attendance/history.ts using data-model.md §§1–3 for branches.name, branches.name_ar, branches.code, attendance_records.id, attendance_records.tenant_id, attendance_records.user_id, attendance_records.branch_id, attendance_records.clock_in_at, attendance_records.clock_out_at, attendance_window_consumptions.occurred_at, attendance_window_consumptions.recorded_at and attendance_window_consumptions.action. Depends on T125. | X-ATT-011-T035 |
| [011:T037](../../../../specs/011-salon-qr-attendance/tasks.md#L133) | yes | I | &#91;US1&#93; Implement GET /api/my/attendance in src/app/api/my/attendance/route.ts, including tenant wrapper, eligibility, strict request handling and private, no-store. Register F in src/lib/branches/scope-coverage.ts. Depends on T035–T036 and T125–T126. | X-ATT-011-T035 |
| [011:T038](../../../../specs/011-salon-qr-attendance/tasks.md#L134) | yes | I | &#91;US1&#93; Implement the common subject-serialized Clock In transaction, station 1.10 reservation, authorized replay, window validation through validatePunch(ctx), chronology, endpoint construction and atomic consumption in src/lib/attendance/clock.ts using data-model.md §§1–3 and §9 for tenants.id, tenants.timezone, branches.timezone, attendance_records.clock_in_at, attendance_records.clock_in_timezone, attendance_records.clock_in_local_date, attendance_records.clock_in_local_time, attendance_records.clock_in_offset_minutes, attendance_window_consumptions.occurred_at, attendance_window_consumptions.recorded_at, attendance_window_consumptions.source, attendance_window_consumptions.recorded_by, attendance_window_consumptions.reason, attendance_window_consumptions.signing_key_id and attendance_window_consumptions.token_version. Import existing resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone }) from src/lib/utils/date-format.ts:48 using authorized branch and tenant values. Construct Gregorian date, wall time and offset from the captured instant and resolved timezone. Use database time for QR effective and recording instants. Do not add a resolver or modify the existing one. Depends on T020, T023, T033, T122 and T125–T126. | X-ATT-011-T035 |
| [011:T039](../../../../specs/011-salon-qr-attendance/tasks.md#L135) | yes | I | &#91;US1&#93; Implement Clock In handling in src/app/api/attendance/clock/route.ts, including strict parsing, domain mapping, no-store responses and rollback-safe conflicts. Call validatePunch(ctx) through the shared write path and stop on refusal. Register B in src/lib/branches/scope-coverage.ts. Depends on T035, T038, T122 and T125–T126. | X-ATT-011-T039 |
| [011:T040](../../../../specs/011-salon-qr-attendance/tasks.md#L136) | yes | I | &#91;P&#93; &#91;US1&#93; Implement camera lifecycle and first-result-only detection in src/components/attendance/AttendanceScanner.tsx. Prefer native detection and dynamically import jsqr only inside active fallback. Provide localized failure hooks and prohibit manual entry, pasted input and image upload. Depends on T034. | X-ATT-011-T039 |
| [011:T041](../../../../specs/011-salon-qr-attendance/tasks.md#L137) | yes | I | &#91;P&#93; &#91;US1&#93; Implement module-to-chunk verification in scripts/check-attendance-bundle.mjs. Use repository-compatible production analysis in next.config.ts only where required. Fail on missing evidence, eager decoder inclusion or initial chunk inclusion. Depends on T034. | X-ATT-011-T039 |
| [011:T042](../../../../specs/011-salon-qr-attendance/tasks.md#L138) | yes | I | &#91;P&#93; &#91;US1&#93; Add Arabic and English attendance, Clock In, camera, decoder, branch and failure translations in messages/ar/staff.json and messages/en/staff.json. | X-ATT-011-T039 |
| [011:T106](../../../../specs/011-salon-qr-attendance/tasks.md#L139) | yes | I | &#91;US1&#93; Implement denied and unavailable camera manager-assistance messages in src/components/attendance/AttendanceScanner.tsx, messages/ar/staff.json and messages/en/staff.json according to quickstart.md §12. Preserve permission recovery, retry, status refresh and alternative-device guidance. Depends on T040, T042 and T105. | X-ATT-011-T106 |
| [011:T043](../../../../specs/011-salon-qr-attendance/tasks.md#L140) | yes | I | &#91;US1&#93; Integrate authenticated status loading, branch confirmation, deliberate Clock In, volatile key, scanner and authoritative local confirmation in src/app/c/&#91;slug&#93;/attendance/page.tsx. Depends on T037, T039, T040, T042 and T106. | X-ATT-011-T106 |
| [011:T044](../../../../specs/011-salon-qr-attendance/tasks.md#L141) | yes | U | &#91;US1&#93; Run T027–T032, T105, T123–T124 and the T121 QR Clock In cases. Verify retail Clock In and two-tenant branch and status isolation. Validate seeded Clock In using quickstart.md §§5, 8, 11 and 12. Verify no POS dependency and correct branch-versus-tenant timezone precedence. | X-ATT-011-T044 |

</details>


<details>
<summary>011 · Phase 4 — User Story 2: Clock Out (Priority: P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [011:T045](../../../../specs/011-salon-qr-attendance/tasks.md#L153) | yes | I | &#91;P&#93; &#91;US2&#93; Write failing Clock Out contract tests for mandatory expected ID, stale ID, another employee's ID, another branch, closed interval and no open interval in src/app/api/__tests__/attendance-clock-out.pglite.test.ts. Cover retail tenant B Clock In followed by later-window Clock Out, one closed interval, two QR consumptions and two-way rejection of foreign branch, QR and interval references without attendance changes (quickstart.md §8). | ATT-011-T045 |
| [011:T046](../../../../specs/011-salon-qr-attendance/tasks.md#L154) | yes | I | &#91;P&#93; &#91;US2&#93; Write failing conditional closure, same-window refusal, negative chronology, multiple intervals and manually opened interval tests in src/lib/attendance/__tests__/clock-out.pglite.test.ts. Cover branch override, tenant fallback, midnight, overnight closure, differing branch/tenant dates, timezone changes, daylight-saving changes and immutable start evidence using quickstart.md §11. | ATT-011-T045 |
| [011:T047](../../../../specs/011-salon-qr-attendance/tasks.md#L155) | yes | I | &#91;P&#93; &#91;US2&#93; Write failing explicit Clock Out, expected ID propagation, authoritative local confirmation and no-toggle tests in src/components/attendance/__tests__/AttendanceClockOut.test.tsx. | ATT-011-T045 |
| [011:T048](../../../../specs/011-salon-qr-attendance/tasks.md#L156) | yes | U | &#91;US2&#93; Execute T045–T047 using npx jest --maxWorkers=1 --runTestsByPath and verify expected failures before Clock Out implementation. | X-ATT-011-T048 |
| [011:T049](../../../../specs/011-salon-qr-attendance/tasks.md#L160) | yes | I | &#91;US2&#93; Implement expected-interval locking and tenant/user/branch/open conditional closure in src/lib/attendance/clock.ts from data-model.md §§1–3 for branches.timezone, tenants.timezone, attendance_records.id, attendance_records.tenant_id, attendance_records.user_id, attendance_records.branch_id, attendance_records.clock_out_at, attendance_records.clock_out_timezone, attendance_records.clock_out_local_date, attendance_records.clock_out_local_time, attendance_records.clock_out_offset_minutes, attendance_window_consumptions.attendance_id, attendance_window_consumptions.action, attendance_window_consumptions.occurred_at, attendance_window_consumptions.recorded_at and attendance_window_consumptions.source. Reuse T038 endpoint construction and existing resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone }) for the new endpoint. Preserve original start attribution and calendar evidence. Permit chronological overnight closure. Depends on T038 and T048. | ATT-011-T049 |
| [011:T050](../../../../specs/011-salon-qr-attendance/tasks.md#L161) | yes | I | &#91;US2&#93; Enable Clock Out responses and stable stale-target, missing-interval, wrong-branch, chronology and consumption errors in src/app/api/attendance/clock/route.ts according to contracts/clock.md. Call validatePunch(ctx) through the same write path as Clock In and stop on refusal. Depends on T049, T122 and T125–T126. | ATT-011-T049 |
| [011:T051](../../../../specs/011-salon-qr-attendance/tasks.md#L162) | yes | I | &#91;P&#93; &#91;US2&#93; Add Clock Out, changed attendance, missing attendance and calendar confirmation translations in messages/ar/staff.json and messages/en/staff.json. | ATT-011-T049 |
| [011:T052](../../../../specs/011-salon-qr-attendance/tasks.md#L163) | yes | I | &#91;US2&#93; Integrate expected open ID, original branch restriction, explicit Clock Out and end confirmation in src/app/c/&#91;slug&#93;/attendance/page.tsx and src/components/attendance/AttendanceScanner.tsx. Depends on T050–T051. | ATT-011-T049 |
| [011:T053](../../../../specs/011-salon-qr-attendance/tasks.md#L164) | yes | U | &#91;US2&#93; Run T045–T047, both T121 QR paths and US1 regression paths T027–T031 and T105. Verify quickstart.md §§8 and 11, including the retail Clock In and Clock Out pair, two-tenant isolation and independent start and end timezone evidence. | X-ATT-011-T053 |

</details>


<details>
<summary>011 · Phase 5 — User Story 3: Display and Configure QR (Priority: P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [011:T054](../../../../specs/011-salon-qr-attendance/tasks.md#L176) | yes | I | &#91;P&#93; &#91;US3&#93; Write failing contracts/display-token.md tests in src/app/api/__tests__/attendance-display-token.pglite.test.ts, including authorized retail issuance with purpose attendance, fresh permission, scope, inactive hierarchy, signing failure, shared windows, throttling and no-store. | X-ATT-011-T054 |
| [011:T055](../../../../specs/011-salon-qr-attendance/tasks.md#L177) | yes | I | &#91;P&#93; &#91;US3&#93; Write failing GET/PUT contracts/settings.md tests in src/app/api/__tests__/attendance-settings.pglite.test.ts, including authorized retail branch selection and updates, exact numeric validation, inheritance, scoped edits, unchanged PUT and atomic audit. | X-ATT-011-T054 |
| [011:T056](../../../../specs/011-salon-qr-attendance/tasks.md#L178) | yes | I | &#91;P&#93; &#91;US3&#93; Write failing countdown, automatic rotation, branch switch, delayed response, authorization loss, privacy and expiry tests in src/components/attendance/__tests__/AttendanceDisplay.test.tsx. | X-ATT-011-T054 |
| [011:T057](../../../../specs/011-salon-qr-attendance/tasks.md#L179) | yes | I | &#91;P&#93; &#91;US3&#93; Write failing default, override, inheritance, operator capability and localized configuration tests in src/components/attendance/__tests__/AttendanceRotationSettings.test.tsx. | X-ATT-011-T054 |
| [011:T058](../../../../specs/011-salon-qr-attendance/tasks.md#L180) | yes | I | &#91;P&#93; &#91;US3&#93; Extend src/lib/attendance/__tests__/windows.pglite.test.ts with all six duration changes and 20-window-per-duration acceptance assertions using independent displays and correction-established windows. | X-ATT-011-T058 |
| [011:T059](../../../../specs/011-salon-qr-attendance/tasks.md#L181) | yes | U | &#91;US3&#93; Execute T054–T058 using npx jest --maxWorkers=1 --runTestsByPath. Confirm expected contract and interface failures. | X-ATT-011-T059 |
| [011:T060](../../../../specs/011-salon-qr-attendance/tasks.md#L185) | yes | I | &#91;US3&#93; Add strict display-token and configuration request schemas in src/lib/validation/schemas/attendance.ts, including exact rotation literals, tenant/branch discrimination, inheritance exclusion and unknown-field rejection. | X-ATT-011-T060 |
| [011:T061](../../../../specs/011-salon-qr-attendance/tasks.md#L186) | yes | I | &#91;US3&#93; Apply T125 to authorized GET, tenant default update, branch override, inheritance, stable active windows and transactional change audit in src/lib/attendance/settings.ts from data-model.md §4 for attendance_qr_settings.id, attendance_qr_settings.tenant_id, attendance_qr_settings.branch_id, attendance_qr_settings.rotation_seconds, attendance_qr_settings.current_window_start, attendance_qr_settings.current_window_seconds, attendance_qr_settings.updated_by, attendance_qr_settings.updated_at. Depends on T125. | X-ATT-011-T060 |
| [011:T062](../../../../specs/011-salon-qr-attendance/tasks.md#L187) | yes | I | &#91;US3&#93; Implement GET and PUT in src/app/api/attendance/settings/route.ts with fresh permission, scoped filtering, company-only tenant edits, write throttling and no-store. Register F and B in src/lib/branches/scope-coverage.ts. Depends on T060–T061 and T125–T126. | X-ATT-011-T060 |
| [011:T063](../../../../specs/011-salon-qr-attendance/tasks.md#L188) | yes | I | &#91;US3&#93; Implement POST /api/attendance/display-token in src/app/api/attendance/display-token/route.ts with fresh permission, issuance allowance, authoritative window coordination and signing. Register B in src/lib/branches/scope-coverage.ts. Serialize inventory edits after T062. Depends on T104 and T125–T126. | X-ATT-011-T060 |
| [011:T064](../../../../specs/011-salon-qr-attendance/tasks.md#L189) | yes | I | &#91;P&#93; &#91;US3&#93; Implement local bwip-js/browser canvas rendering, conservative countdown, refresh, visibility revalidation, stale-response cancellation and safe clearing in src/components/attendance/AttendanceDisplay.tsx. | X-ATT-011-T064 |
| [011:T065](../../../../specs/011-salon-qr-attendance/tasks.md#L190) | yes | I | &#91;P&#93; &#91;US3&#93; Implement operator-only tenant and branch configuration controls with ui-sdk in src/components/attendance/AttendanceRotationSettings.tsx. | X-ATT-011-T064 |
| [011:T066](../../../../specs/011-salon-qr-attendance/tasks.md#L191) | yes | I | &#91;P&#93; &#91;US3&#93; Add translated presentation, configuration, inheritance, countdown, unavailable and operator capability labels in messages/ar/staff.json, messages/en/staff.json, messages/ar/settings.json and messages/en/settings.json. | X-ATT-011-T064 |
| [011:T067](../../../../specs/011-salon-qr-attendance/tasks.md#L192) | yes | I | &#91;US3&#93; Integrate operator setup and attended presentation in src/app/c/&#91;slug&#93;/attendance/display/page.tsx and src/app/c/&#91;slug&#93;/layout.tsx. Preserve authenticated providers, company and subscription checks while suppressing unrelated controls. Depends on T062–T066. | X-ATT-011-T064 |
| [011:T068](../../../../specs/011-salon-qr-attendance/tasks.md#L193) | yes | I | &#91;US3&#93; Verify permission-management integration in src/app/c/&#91;slug&#93;/settings/role-permissions/page.tsx, src/app/api/role-permissions/route.ts, src/app/api/custom-roles/route.ts and src/app/api/custom-roles/&#91;id&#93;/route.ts. Apply only changes required for displayAttendanceQr. | ATT-011-T068 |
| [011:T069](../../../../specs/011-salon-qr-attendance/tasks.md#L194) | yes | U | &#91;US3&#93; Run T054–T058 and the implemented-handler portion of src/__tests__/attendance-inventory.test.ts. Validate quickstart.md §§5–7. Final correction handler assertions remain assigned to T120. | X-ATT-011-T069 |

</details>


<details>
<summary>011 · Phase 6 — User Story 4: Interrupted and Repeated Scan Recovery (Priority: P2)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [011:T070](../../../../specs/011-salon-qr-attendance/tasks.md#L206) | yes | I | &#91;P&#93; &#91;US4&#93; Write failing retained-key, absent-key, changed-request, expired retry, local-midnight retry, revoked identity/profile/scope, stored-resource authorization and retention cleanup tests in src/app/api/__tests__/attendance-replay.pglite.test.ts. | ATT-011-T070 |
| [011:T071](../../../../specs/011-salon-qr-attendance/tasks.md#L207) | yes | I | &#91;P&#93; &#91;US4&#93; Extend src/lib/attendance/__tests__/clock.pglite.test.ts with failure injection after every mutation stage and successful reservation completion before commit. | ATT-011-T070 |
| [011:T072](../../../../specs/011-salon-qr-attendance/tasks.md#L208) | yes | I | &#91;P&#93; &#91;US4&#93; Write independent-connection race tests in src/lib/attendance/__tests__/clock-concurrency.pg.test.ts for competing transitions, cross-branch opens, stale closures, shared issuance, configuration changes, idempotent submissions and atomic counters. Use disposable local PostgreSQL only for genuine races. | ATT-011-T070 |
| [011:T073](../../../../specs/011-salon-qr-attendance/tasks.md#L209) | yes | I | &#91;P&#93; &#91;US4&#93; Write failing lost-response, identical retry, explicit refresh, volatile-state disposal, duplicate callback and offline recovery tests in src/components/attendance/__tests__/AttendanceRecovery.test.tsx. | ATT-011-T070 |
| [011:T074](../../../../specs/011-salon-qr-attendance/tasks.md#L210) | no | U | &#91;US4&#93; Run T070–T073 using npx jest --maxWorkers=1 --runTestsByPath. Establish failures for remaining recovery behavior and preserve passing foundational protections. | X-ATT-011-T074 |
| [011:T075](../../../../specs/011-salon-qr-attendance/tasks.md#L214) | yes | I | &#91;US4&#93; Complete retained-result authorization and rollback behavior in src/lib/attendance/clock.ts and src/app/api/attendance/clock/route.ts using src/lib/idempotency/server.ts. Preserve attendance.clock.v1, stored resource checks, request fingerprinting, replay headers and original endpoint calendar evidence. | ATT-011-T075 |
| [011:T076](../../../../specs/011-salon-qr-attendance/tasks.md#L215) | yes | I | &#91;US4&#93; Implement volatile request retention, original-key retry, uncertainty, recovered-response indication, authenticated status refresh and cleanup in src/app/c/&#91;slug&#93;/attendance/page.tsx and src/components/attendance/AttendanceScanner.tsx. | ATT-011-T075 |
| [011:T077](../../../../specs/011-salon-qr-attendance/tasks.md#L216) | yes | I | &#91;P&#93; &#91;US4&#93; Add translated uncertain outcome, recovered action, retry, consumed-window, conflict and rate-limit states in messages/ar/staff.json and messages/en/staff.json. | ATT-011-T075 |
| [011:T078](../../../../specs/011-salon-qr-attendance/tasks.md#L217) | no | U | &#91;US4&#93; Run T070–T073, at least 100 repeated/concurrent trials and the 30-employee shared-network scenario in quickstart.md §§9–10. Record actual outcomes and race-specific corrective changes. | X-ATT-011-T078 |

</details>


<details>
<summary>011 · Phase 7 — User Story 5: Personal Attendance Status (Priority: P2)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [011:T079](../../../../specs/011-salon-qr-attendance/tasks.md#L229) | yes | I | &#91;P&#93; &#91;US5&#93; Extend src/app/api/__tests__/attendance-history.pglite.test.ts with colleague isolation, latest visible action, manual endpoint visibility, recorder/reason omission, revoked branch, inactive activity, empty scope, unresolved scope and preserved calendar evidence after timezone changes. | ATT-011-T079 |
| [011:T080](../../../../specs/011-salon-qr-attendance/tasks.md#L230) | yes | I | &#91;P&#93; &#91;US5&#93; Write failing loading, open, closed, empty, assistance-required, translated status and formatting tests in src/components/attendance/__tests__/AttendanceStatus.test.tsx. | ATT-011-T079 |
| [011:T081](../../../../specs/011-salon-qr-attendance/tasks.md#L231) | yes | I | &#91;P&#93; &#91;US5&#93; Write failing navigation tests in src/lib/navigation/__tests__/module-sidebar-scope.test.ts for HR entries across every business type without salonOnly. Verify personal status for eligible employees, QR display/configuration for displayAttendanceQr holders within scope, denied access and absence of HR-management or payroll prerequisites for personal status. | ATT-011-T079 |
| [011:T082](../../../../specs/011-salon-qr-attendance/tasks.md#L232) | yes | U | &#91;US5&#93; Run T079–T081 using npx jest --maxWorkers=1 --runTestsByPath before implementing dedicated personal presentation. | X-ATT-011-T082 |
| [011:T083](../../../../specs/011-salon-qr-attendance/tasks.md#L236) | yes | I | &#91;US5&#93; Complete historical endpoint selection, visibility, equal-effective-time ordering and assistance redaction in src/lib/attendance/history.ts and src/app/api/my/attendance/route.ts from data-model.md §§2–3 for attendance_records.clock_in_local_date, attendance_records.clock_in_local_time, attendance_records.clock_in_timezone, attendance_records.clock_in_offset_minutes, attendance_records.clock_out_local_date, attendance_records.clock_out_local_time, attendance_records.clock_out_timezone, attendance_records.clock_out_offset_minutes, attendance_window_consumptions.occurred_at, attendance_window_consumptions.recorded_at and attendance_window_consumptions.id. Preserve stored endpoint calendar evidence and exclude manager-only metadata. | ATT-011-T083 |
| [011:T084](../../../../specs/011-salon-qr-attendance/tasks.md#L237) | yes | I | &#91;P&#93; &#91;US5&#93; Implement src/components/attendance/AttendanceStatus.tsx with personal status, latest authorized action, assistance and refresh behavior using src/i18n/formatting.ts and ui-sdk. Format stored evidence without recalculating historical business dates against current configuration. | ATT-011-T083 |
| [011:T085](../../../../specs/011-salon-qr-attendance/tasks.md#L238) | yes | I | &#91;P&#93; &#91;US5&#93; Add personal status, assistance, navigation and latest-action translations in messages/ar/staff.json, messages/en/staff.json, messages/ar/nav.json and messages/en/nav.json. | ATT-011-T083 |
| [011:T086](../../../../specs/011-salon-qr-attendance/tasks.md#L239) | yes | I | &#91;US5&#93; Integrate personal status and independent attendance navigation in src/app/c/&#91;slug&#93;/attendance/page.tsx, src/app/c/&#91;slug&#93;/dashboard/page.tsx and src/lib/navigation/module-sidebar.ts. Place personal status and QR display/configuration under HR across business types without salonOnly. Preserve employee eligibility, displayAttendanceQr, branch scope and unrelated permissions. Depends on T081, T083–T085 and T125. | ATT-011-T083 |
| [011:T087](../../../../specs/011-salon-qr-attendance/tasks.md#L240) | yes | U | &#91;US5&#93; Run T079–T081 and T029. Validate self-only history, assistance, current branch filtering, manual endpoint visibility and historical evidence against contracts/personal-history.md. | X-ATT-011-T087 |

</details>


<details>
<summary>011 · Phase 8 — User Story 6: Manager Correction (Priority: P2)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [011:T107](../../../../specs/011-salon-qr-attendance/tasks.md#L252) | yes | I | &#91;P&#93; &#91;US6&#93; Write failing GET and POST contract tests in src/app/api/__tests__/attendance-manager-correction.pglite.test.ts against contracts/manager-correction.md. Cover strict requests, fresh manageEmployees, module and override decisions, branch scope, authorized retail corrections, target eligibility, self-correction, cross-tenant selection, minimal GET projections, expected interval ID, required key, reason bounds, effective timeZone and businessDate, forbidden client timezone fields, date-bound errors, replay authorization, no-store and recorder-specific throttling. Cover FR-061–FR-064 and FR-068. | ATT-011-T107 |
| [011:T108](../../../../specs/011-salon-qr-attendance/tasks.md#L253) | yes | I | &#91;P&#93; &#91;US6&#93; Write failing transaction tests in src/lib/attendance/__tests__/manager-correction.pglite.test.ts for both actions, reason normalization, Unicode boundaries, database recording time, current-business-day validation, branch precedence, null and invalid branch fallback, non-Kuwait tenant, differing branch/tenant dates, exact midnight, previous-date rejection within 24 hours, daylight-saving changes, overnight closure, chronology, all four source combinations, activity-log content, missing signing configuration, audit failure, post-audit rollback and identical replay after midnight. Use quickstart.md §§11 and 19–20. Cover FR-064–FR-067 and SC-007, SC-016–SC-019. | ATT-011-T107 |
| [011:T109](../../../../specs/011-salon-qr-attendance/tasks.md#L254) | yes | I | &#91;P&#93; &#91;US6&#93; Extend src/lib/attendance/__tests__/clock-concurrency.pg.test.ts after T072 with genuine independent-connection races from quickstart.md §20. Include QR versus manager actions, competing managers, same-window opposite actions, cross-branch opens, stale closures, correction-window coordination, identical retries, deterministic user locking and a correction blocked across local midnight. Verify the post-lock recording instant controls eligibility. | ATT-011-T107 |
| [011:T110](../../../../specs/011-salon-qr-attendance/tasks.md#L255) | yes | I | &#91;P&#93; &#91;US6&#93; Write failing tests in src/components/attendance/__tests__/AttendanceManagerCorrection.test.tsx and extend src/lib/navigation/__tests__/module-sidebar-scope.test.ts after T081. Cover permission visibility, managers without profiles, scoped options, stale response cancellation, branch changes, expected interval propagation, reason validation, server-provided business timezone and date, ambiguous/nonexistent local times, translated confirmation, earlier-day rejection, refresh after midnight, offline prevention and identical retry. Extend src/app/api/__tests__/attendance-history.pglite.test.ts with mixed-source privacy assertions. | ATT-011-T107 |
| [011:T111](../../../../specs/011-salon-qr-attendance/tasks.md#L256) | no | U | &#91;US6&#93; Execute T107–T110 with npx jest --maxWorkers=1 --runTestsByPath. Confirm expected failures before implementation and preserve passing QR protections. | X-ATT-011-T111 |
| [011:T112](../../../../specs/011-salon-qr-attendance/tasks.md#L260) | yes | I | &#91;US6&#93; Implement strict correction GET and POST validation in src/lib/validation/schemas/attendance.ts following contracts/manager-correction.md and data-model.md §3 for attendance_window_consumptions.action, attendance_window_consumptions.reason, attendance_window_consumptions.occurred_at and attendance_window_consumptions.attendance_id. Require the single UUID key, trimmed 1–500 Unicode code-point reason, optional offset-bearing effective instant and action-specific expected interval. Reject supplied source, recorder, timezone and business-date fields. Depends on T111. | X-ATT-011-T112 |
| [011:T113](../../../../specs/011-salon-qr-attendance/tasks.md#L261) | yes | I | &#91;US6&#93; Extend src/lib/attendance/access.ts using src/lib/auth/require-fresh-permission.ts, src/lib/branches/scope.ts and src/lib/branches/staff.ts. Implement recorder and subject authorization from data-model.md §1 for users.id, users.tenant_id, users.account_id, users.full_name, users.is_active, users.access_mode, account_tenants.account_id, account_tenants.tenant_id, account_tenants.is_active, employee_profiles.tenant_id, employee_profiles.user_id, employee_profiles.employment_status, branches.id, branches.tenant_id, branches.activity_id, branches.is_active, activities.id, activities.tenant_id and activities.is_active. Use T125 for selection, writes and replay. Require distinct recorder and subject, fresh manageEmployees and both branch checks. Use these checks through validatePunch(ctx) for POST. Depends on T020, T111 and T125. | X-ATT-011-T112 |
| [011:T114](../../../../specs/011-salon-qr-attendance/tasks.md#L262) | yes | I | &#91;US6&#93; Implement scoped branch, employee and selection reads in src/lib/attendance/manager-correction.ts and GET in src/app/api/attendance/manager-correction/route.ts according to contracts/manager-correction.md. Use data-model.md §§1–2 for users.full_name, branches.name, branches.name_ar, branches.code, branches.timezone, tenants.timezone, attendance_records.id, attendance_records.tenant_id, attendance_records.user_id, attendance_records.branch_id and attendance_records.clock_out_at. Reuse existing resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone }) from src/lib/utils/date-format.ts:48. Derive businessDate from authoritative serverNow in that timezone. Return minimum data and redact inaccessible intervals. Register F in src/lib/branches/scope-coverage.ts. Depends on T112–T113. | X-ATT-011-T112 |
| [011:T115](../../../../specs/011-salon-qr-attendance/tasks.md#L263) | yes | I | &#91;US6&#93; Implement correction in src/lib/attendance/manager-correction.ts using shared transitions in src/lib/attendance/clock.ts, coordination in src/lib/attendance/windows.ts, existing src/lib/idempotency/server.ts and logActivityTx from src/lib/utils/activity-log.ts. Follow data-model.md §§1–3 and §9 for branches.timezone, tenants.timezone, attendance_records.user_id, attendance_records.branch_id, attendance_records.clock_in_at, attendance_records.clock_out_at, attendance_window_consumptions.tenant_id, attendance_window_consumptions.user_id, attendance_window_consumptions.attendance_id, attendance_window_consumptions.branch_id, attendance_window_consumptions.action, attendance_window_consumptions.source, attendance_window_consumptions.recorded_by, attendance_window_consumptions.reason, attendance_window_consumptions.recorded_at, attendance_window_consumptions.occurred_at, attendance_window_consumptions.window_start, attendance_window_consumptions.window_end, attendance_window_consumptions.window_seconds, attendance_window_consumptions.signing_key_id and attendance_window_consumptions.token_version. Reuse resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone }) from src/lib/utils/date-format.ts:48 with current authorized candidates. Capture recording time after blocking locks. Use validatePunch(ctx) to reject future instants and earlier Gregorian business dates in the same resolved timezone. Enforce chronology, shared subject locking, mixed-source uniqueness, manual attribution, null signing evidence, transactional audit, authorized replay and complete rollback. Do not apply the new-write date bound to committed authorized replays. Do not create another timezone resolver. Depends on T038, T049, T075, T104, T114 and T122. | X-ATT-011-T112 |
| [011:T116](../../../../specs/011-salon-qr-attendance/tasks.md#L264) | yes | I | &#91;US6&#93; Implement POST in src/app/api/attendance/manager-correction/route.ts, including authenticated tenant transaction, strict input, required key, attendance.manager-correction.v1, stable errors, no-store and rollback-safe mapping. Call validatePunch(ctx) through T115 for both actions, including independent attendance-correction admission. Stop on refusal. Return 422 CORRECTION_OUTSIDE_BUSINESS_DAY for earlier business dates and 422 CORRECTION_IN_FUTURE for future instants. Register B in src/lib/branches/scope-coverage.ts. Use data-model.md §5 for attendance_rate_limits.category, attendance_rate_limits.user_id and attendance_rate_limits.tenant_id. Depends on T112, T113, T115 and T122. | X-ATT-011-T116 |
| [011:T117](../../../../specs/011-salon-qr-attendance/tasks.md#L265) | yes | I | &#91;P&#93; &#91;US6&#93; Add Arabic and English manager navigation, employee selection, mandatory reason, current-business-day bound, resolved timezone, earlier-date and future-time rejection, confirmation, invalid chronology, uncertain outcome, replay and authorization translations in messages/ar/staff.json, messages/en/staff.json, messages/ar/nav.json and messages/en/nav.json. Serialize after previous catalog updates. Depends on T111. | X-ATT-011-T116 |
| [011:T118](../../../../specs/011-salon-qr-attendance/tasks.md#L266) | yes | I | &#91;US6&#93; Implement ui-sdk controls in src/components/attendance/AttendanceManagerCorrection.tsx and integrate src/app/c/&#91;slug&#93;/attendance/manager-correction/page.tsx. Require explicit confirmation, scoped selection, interval binding, trimmed reason feedback, server-provided effective timezone and business date, offset-safe time selection, current-date restriction, server-now behavior, volatile key, identical retry, refresh after date-bound rejection, offline prevention and stale-response cancellation. No scanner or decoder dependency. Depends on T114, T116 and T117. | X-ATT-011-T116 |
| [011:T119](../../../../specs/011-salon-qr-attendance/tasks.md#L267) | yes | I | &#91;US6&#93; Integrate manager navigation in src/lib/navigation/module-sidebar.ts and applicable authenticated navigation using existing manageEmployees semantics. Preserve personal and display routing, manager access without a profile and server enforcement. Verify src/lib/attendance/history.ts and src/app/api/my/attendance/route.ts preserve mixed-source status and omit correction metadata. Depends on T118 and T086. | X-ATT-011-T116 |
| [011:T120](../../../../specs/011-salon-qr-attendance/tasks.md#L268) | no | U | &#91;US6&#93; Run T107–T110, T102, T105, all T121 cases, QR regressions and all seven handler assertions in src/__tests__/attendance-inventory.test.ts. Execute quickstart.md §§11 and 19–20, including at least 50 additional mixed-source and competing-manager race trials. Record branch override, tenant fallback, midnight, after-lock validation and replay evidence for SC-007 and SC-016–SC-019. Depends on T112–T119. | X-ATT-011-T120 |

</details>


<details>
<summary>011 · Phase 9 — Polish, Cross-Cutting Verification and Release Gates</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [011:T088](../../../../specs/011-salon-qr-attendance/tasks.md#L278) | yes | I | &#91;P&#93; Write failing sanitized diagnostic, token omission, response cache, error-report, correction reason, manager identity and camera-data privacy assertions in src/lib/attendance/__tests__/privacy.test.ts. | ATT-011-T088 |
| [011:T089](../../../../specs/011-salon-qr-attendance/tasks.md#L279) | yes | I | &#91;P&#93; Write two-tenant financial and HR regression tests in src/lib/attendance/__tests__/attendance-regression.pglite.test.ts covering both sources and unchanged POS opening/closing entries, sales, refunds, cash, commissions, salary slips, payroll and leave. | ATT-011-T088 |
| [011:T090](../../../../specs/011-salon-qr-attendance/tasks.md#L280) | yes | I | &#91;P&#93; Write browser tests in e2e/tests/attendance/salon-qr-attendance.spec.ts for native and deferred scanning, camera manager-assistance recovery, manager-only correction, differing branch and tenant dates, interrupted submissions, mixed-source status, display privacy, responsiveness and production network loading. | ATT-011-T088 |
| [011:T091](../../../../specs/011-salon-qr-attendance/tasks.md#L281) | no | U | Run T088–T090 against the integrated six-story feature. Confirm missing privacy or browser behavior before corrective implementation. Preserve passing regression assertions. | X-ATT-011-T091 |
| [011:T092](../../../../specs/011-salon-qr-attendance/tasks.md#L285) | yes | I | Implement sanitized diagnostic classification in src/lib/attendance/diagnostics.ts and integrate with src/app/api/attendance/clock/route.ts, src/app/api/attendance/display-token/route.ts, src/app/api/attendance/settings/route.ts and src/app/api/attendance/manager-correction/route.ts. Verify src/app/api/my/attendance/route.ts preserves response privacy. Exclude correction reasons from diagnostics. | X-ATT-011-T092 |
| [011:T093](../../../../specs/011-salon-qr-attendance/tasks.md#L286) | yes | P | Verify src/lib/branches/scope-coverage.ts, src/__tests__/attendance-inventory.test.ts, src/__tests__/branch-scope-ratchet.test.ts, src/__tests__/tenant-isolation-inventory.test.ts and src/__tests__/rls-coverage.test.ts. Require all seven operations and preserve existing exemptions and ratchet requirements. | X-ATT-011-T093 |
| [011:T094](../../../../specs/011-salon-qr-attendance/tasks.md#L287) | yes | P | Verify src/lib/db/schema.ts, drizzle/meta/_journal.json, drizzle/0170_salon_qr_attendance.sql and drizzle/meta/0170_snapshot.json against src/lib/db/__tests__/schema-catalog.pglite.test.ts, src/lib/db/__tests__/schema-indexes.pglite.test.ts, src/lib/db/__tests__/schema-nullability.pglite.test.ts and src/lib/db/__tests__/app-user-grants.pglite.test.ts. Verify clean npm run db:generate output without database mutation. Include source-specific constraints, recorder references and unchanged timezone columns. | X-ATT-011-T093 |
| [011:T095](../../../../specs/011-salon-qr-attendance/tasks.md#L288) | yes | P | Verify complete normal-trigger deletion in src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts and preserve src/lib/billing/__tests__/delete-tenant-salon-commissions.pglite.test.ts. Include mixed-source evidence and manager audits. A trigger-disabled diagnostic cannot establish SC-010. | X-ATT-011-T095 |
| [011:T096](../../../../specs/011-salon-qr-attendance/tasks.md#L289) | no | I | Run npm run build followed by node scripts/check-attendance-bundle.mjs. Verify positive module ownership and zero initial jsqr inclusion using scripts/check-attendance-bundle.mjs and src/__tests__/attendance-bundle.test.ts, including the manager route. | X-ATT-011-T096 |
| [011:T097](../../../../specs/011-salon-qr-attendance/tasks.md#L290) | no | P | Execute e2e/tests/attendance/salon-qr-attendance.spec.ts, verify native-capable and iOS Safari camera behavior, measure SC-001 independently for both QR actions, and record all changed-screen checks from quickstart.md §§11–14 and 19. | X-ATT-011-T097 |
| [011:T098](../../../../specs/011-salon-qr-attendance/tasks.md#L291) | no | U | Run every affected Jest path using npx jest --maxWorkers=1 --runTestsByPath according to the batches below. Include manager suites, shared timezone cases, src/lib/attendance/__tests__/attendance-regression.pglite.test.ts and src/lib/attendance/__tests__/privacy.test.ts. Preserve individual failure and rerun evidence. | X-ATT-011-T098 |
| [011:T099](../../../../specs/011-salon-qr-attendance/tasks.md#L292) | no | U | Run npx tsc --noEmit --incremental false -p . against tsconfig.json and npx eslint . using repository lint configuration. Require successful TypeScript validation and zero ESLint errors. | X-ATT-011-T098 |
| [011:T100](../../../../specs/011-salon-qr-attendance/tasks.md#L293) | no | U | Run npm run validate:migrations against drizzle/meta/_journal.json and full constitutional npx jest --ci using jest.config.js. Document isolated load-only reruns without weakening coverage. | X-ATT-011-T100 |
| [011:T101](../../../../specs/011-salon-qr-attendance/tasks.md#L294) | no | P | Reconcile SC-001–SC-019 against quickstart.md. Prepare the PR body with New dependencies, exact pin, installed license evidence, bundle evidence, migration number, data-change disclosure, approved current-business-day correction rule, shared resolver reuse, transactional audit evidence and remaining limitations. Record earlier-business-day corrections as 4.8/4.9 attendance reporting and payroll follow-up. Follow docs/pospay/PIPELINE.md HEAVY review, independent reviewer-family, local round and GitHub bot requirements. Lead commits, PM merges, ops verifies after merge. | X-ATT-011-T101 |

</details>


<details>
<summary>012 · Phase 1 — Setup</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [012:T001](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L13) | yes | I | Source audit completed here. Compared 011's model and clock contract with drizzle/0170_salon_qr_attendance.sql, src/lib/db/schema.ts, src/lib/attendance/ and both API trees. See integration evidence. | X-ATT-012-T001 |
| [012:T001a](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L14) | yes | I | Recorded the owner decision of 2026-12-16 for all business types. Applied the shared isAttendanceEnabledFor gate and lazy HR navigation to the plan, model, contracts, fixtures and backlog. | X-ATT-012-T001a |
| [012:T002](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L15) | yes | P | Verify package.json, node_modules/next/dist/docs/, .agents/skills/ui-sdk/SKILL.md and node_modules/@ui-sdk/react/docs/{llms.txt,core.md,rendering.md} for touched routes and components. Confirm drizzle/0174_salon_attendance_controls.sql follows the journal entry and snapshot for 0173_offline_pos_credit_decisions. | X-ATT-012-T002 |
| [012:T003](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L16) | yes | I | Done by 4.7 — attendanceFixture, interval, evidence, controlled setTime, two mixed tenants and authority fixtures in src/lib/attendance/test-support/fixtures.ts, route helpers in src/lib/attendance/test-support/routes.ts and rollback cases in src/lib/attendance/__tests__/clock.pglite.test.ts. | X-ATT-012-T003 |

</details>


<details>
<summary>012 · Phase 2 — Foundational prerequisites</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [012:T004](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L27) | yes | I | &#91;P&#93; Write failing replay, upgraded history, table, FK, CHECK, null variant, enum, index and grant tests in src/lib/db/__tests__/attendance-controls-migration.pglite.test.ts covering every field constraint in the model. Check the 16-column attendance_window_consumptions baseline on a fixture pinned to 0170 in src/lib/db/__tests__/attendance-migration.pglite.test.ts and assert 17 columns on the upgraded fixture at 0174, including nullable area_version, with unchanged endpoint keys. Test upgrading populated rows and receipts from 0172 through 0173_offline_pos_credit_decisions to 0174. | X-ATT-012-T004 |
| [012:T005](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L28) | yes | I | &#91;P&#93; Prove two-tenant reads/writes, missing context, composite foreign IDs, forced policies, existing 0170 grant boundaries and unchanged platform grants in src/lib/db/__tests__/attendance-controls-rls.pglite.test.ts. | X-ATT-012-T004 |
| [012:T006](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L29) | yes | I | &#91;P&#93; Cover current owner, base/custom overrides, module closure, revocation, reset and non-owner grant refusal in src/lib/auth/__tests__/attendance-controls-permission.pglite.test.ts for correctPastAttendance. | X-ATT-012-T004 |
| [012:T007](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L30) | yes | I | Done by 4.7 — src/app/api/__tests__/attendance-{access,replay}.pglite.test.ts cover existing identity, profile, membership, mixed activities, inactive parents, branch grants and retained endpoint checks. | X-ATT-012-T004 |
| [012:T007a](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L31) | yes | I | &#91;P&#93; Extend coverage for all six business types, document-only users, hidden totals, new authority boundaries and revoked replays in src/app/api/__tests__/attendance-controls-access.pglite.test.ts. Verify isAttendanceEnabledFor receives the verified restaurant activity in a mixed company. Test enabled access, disabled tenant, disabled activity, unaffected retail sibling, and refusal of direct reads, writes and replay. Preserve 4.7 assertions. | X-ATT-012-T007a |
| [012:T008](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L32) | yes | I | &#91;P&#93; Extend src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts coverage. Prove both deletion entry points with normal triggers for feature cleanup, legacy replica sweep, rollback, retained history and surviving tenant in src/lib/billing/__tests__/delete-tenant-attendance-controls.pglite.test.ts and src/app/api/account/companies/__tests__/delete-attendance-controls.pglite.test.ts. | X-ATT-012-T008 |
| [012:T009](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L33) | yes | I | &#91;P&#93; Extend src/__tests__/attendance-inventory.test.ts, src/app/api/__tests__/attendance-navigation.pglite.test.ts and src/lib/navigation/__tests__/module-sidebar-scope.test.ts for new tables, methods and independent capabilities. Exercise a restaurant employee, manager and past-correction grantee. Verify lazy GET /api/my/attendance/navigation on HR or dashboard panel visibility, authorised links, disabled gate, revocation and company switch. Preserve personal, display and correction flags. Cover the lazy client in src/components/attendance/__tests__/AttendanceNavigation.test.tsx. Run src/__tests__/tenant-isolation-inventory.test.ts. Preserve all eight existing handler dispositions. | X-ATT-012-T008 |
| [012:T010](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L34) | yes | I | &#91;P&#93; Test role-only, personal-only, both, deny, revoked grant, owner-only lookback, explicit zero and grace authority in src/lib/attendance/__tests__/policy.pglite.test.ts. | X-ATT-012-T008 |
| [012:T011](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L35) | yes | I | &#91;P&#93; Test all run and slip states, filters, uncertain periods, cross-month dates and payroll reversal in src/lib/attendance/__tests__/period-protection.pglite.test.ts. | X-ATT-012-T008 |
| [012:T012](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L36) | no | P | &#91;P&#93; Prove real protection races against creation, processing, submission, payment and cancellation in src/lib/attendance/__tests__/period-protection.pg.test.ts with both lock orders. | X-ATT-012-T012 |
| [012:T013](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L37) | yes | I | &#91;P&#93; Test owner settings controls, stale saves, direct grants, HR disabled and Arabic labels in src/components/attendance/__tests__/AttendancePolicy.test.tsx. | X-ATT-012-T013 |
| [012:T014](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L41) | yes | I | Extend attendanceWindowConsumptions with nullable areaVersion mapped to area_version. Declare the six new tables and every new model column, CHECK, enum, composite reference, partial unique key and index in src/lib/db/schema.ts. Include conditional null checks. Use the field matrix in specs/012-salon-location-shifts-lateness/data-model.md. | X-ATT-012-T014 |
| [012:T015](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L42) | yes | I | Create only drizzle/0174_salon_attendance_controls.sql, including policies, least grants and transactional DDL. Append idx: 174, tag 0174_salon_attendance_controls and a strictly greater when after 0173_offline_pos_credit_decisions in drizzle/meta/_journal.json. Generate drizzle/meta/0174_snapshot.json. Replay empty and upgraded schemas. Require npm run db:generate to report no changes. | X-ATT-012-T014 |
| [012:T016](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L43) | yes | I | Add correctPastAttendance defaults, HR group, label and fresh HR mapping in src/lib/auth/{roles,require-fresh-permission}.ts. Preserve owner behaviour and existing permission keys. | X-ATT-012-T014 |
| [012:T017](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L44) | yes | I | Enforce owner-controlled changes for the grant in src/app/api/{role-permissions,role-permissions/reset,custom-roles,custom-roles/&#91;id&#93;}/route.ts. Preserve grant validation, invalidation and session refresh. Expose the effective role in src/app/c/&#91;slug&#93;/settings/role-permissions/page.tsx with messages/{ar,en}/settings.json. | X-ATT-012-T014 |
| [012:T018](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L45) | yes | I | Done by 4.7 — src/lib/attendance/access.ts supplies resolveActor, activeProfile, eligibleEmployee, authorizeAttendance and hasRecordedEndpoint. The active branch/activity join calls isAttendanceEnabledFor in enablement.ts. Existing QR, manual and display rules remain distinct. | X-ATT-012-T018 |
| [012:T018a](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L46) | no | I | Extend the shared checks in src/lib/attendance/access.ts for new resources, current tenant, actor/subject scope, active tenant-qualified branch/activity join, management authority, no self-correction and stored-resource replay. Reuse src/lib/branches/{scope,staff}.ts and requireFreshPermission. Gate all business types through isAttendanceEnabledFor using { tenantId } for company operations and { tenantId, activityId } for verified branch targets. Apply before lists, counts, details, previews, writes and replay, including the 013 reader. Never filter on business type. | X-ATT-012-T018a |
| [012:T019](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L47) | yes | I | Done by 4.7 — strict 011 schemas in src/lib/validation/schemas/attendance.ts, attendanceResponse, jsonBody and failure in src/lib/attendance/http.ts, authenticated retry and manual logActivityTx wiring in clock.ts. | X-ATT-012-T019 |
| [012:T019a](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L48) | yes | I | Reuse those helpers for each new contract. Add strict validators. For mutations use parseIdempotencyKey, hashRequest, runIdempotentWrite from src/lib/idempotency/server.ts and a scoped authorizeReplay callback. Use logActivityTx from src/lib/utils/activity-log.ts once per actual management change. Test no-store errors and rollback. | X-ATT-012-T019a |
| [012:T020](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L49) | yes | I | Implement direct grant lookup in the fresh decision for this permission in src/lib/auth/require-fresh-permission.ts and role/individual precedence in src/lib/attendance/past-grants.ts. Keep every other permission unchanged. | X-ATT-012-T020 |
| [012:T021](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L50) | yes | I | Implement versioned grace/lookback, owner grant management, audit and retry in src/lib/attendance/policy.ts and src/app/api/attendance/{policy,past-grants}/route.ts. Create the new controls page in src/app/c/&#91;slug&#93;/attendance/settings/page.tsx and src/components/attendance/AttendancePolicy.tsx with messages/{ar,en}/staff.json. | X-ATT-012-T020 |
| [012:T022](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L51) | yes | I | Implement the shared transaction barrier before any user locks and repeat date-union protection after waits in src/lib/attendance/period-protection.ts. Integrate lock ordering only in src/app/api/{payroll-runs,salary-slips}/route.ts, src/app/api/salary-slips/&#91;id&#93;/route.ts, src/app/api/payroll-runs/&#91;id&#93;/{process,cancel}/route.ts and src/app/api/salary-slips/&#91;id&#93;/{submit,cancel}/route.ts. The payroll run detail route is GET-only. Recheck payment and deletion writers for changes before claiming coverage. | X-ATT-012-T020 |
| [012:T023](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L52) | yes | I | In src/lib/attendance/clock.ts acquire T022's barrier before validatePunch at authorize for current manual writes. Recheck affected dates inside the new-write callback after window waits. Preserve manageEmployees, distinct actors and the same-day check in punch-policy.ts. manager-correction.ts supplies GET options. Keep QR and authorised receipt recovery independent of period eligibility. | X-ATT-012-T020 |
| [012:T024](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L53) | yes | I | Extend EARLY_TENANT_TABLES and receipt scopes for ordered target-only cleanup from the model in src/lib/attendance/cleanup.ts, src/lib/billing/delete-tenant.ts and src/app/api/account/companies/route.ts. Preserve billing, staff files, unrelated notices and legacy sweep behaviour. | X-ATT-012-T024 |

</details>


<details>
<summary>012 · Phase 3 — User Story 1 — Clock in and out at the right branch (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [012:T025](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L63) | yes | I | &#91;P&#93; &#91;US1&#93; Write boundary, antimeridian, quality, invalid coordinate, stale, future, precision and no-epsilon vectors in src/lib/attendance/__tests__/location.test.ts. | X-ATT-012-T025 |
| [012:T025a](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L64) | yes | I | &#91;P&#93; &#91;US1&#93; Extend src/lib/attendance/__tests__/punch-policy.test.ts and src/app/api/__tests__/attendance-punch-policy.pglite.test.ts. Prove both QR actions reach one validatePunch(ctx), location runs only at QR write after window validation, failures skip onVerified, the only new evidence on success is areaVersion, and admission, authorisation, replay and manual paths never evaluate a fix. | X-ATT-012-T025a |
| [012:T026](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L65) | yes | I | &#91;P&#93; &#91;US1&#93; Test configuration ACL, limits, default, version, no-op and audit rollback in src/app/api/__tests__/attendance-area.pglite.test.ts. Test the area editor's default, validation, stale save and display-only denial in src/components/attendance/__tests__/AttendanceArea.test.tsx. | X-ATT-012-T026 |
| [012:T026a](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L66) | no | P | &#91;P&#93; &#91;US1&#93; Extend src/lib/attendance/__tests__/clock-concurrency.pg.test.ts for first area save, replacement versus both punches, rotation, manual competition and expiry during waits. Demonstrate both commit orders and the 0170 lock sequence. | X-ATT-012-T026a |
| [012:T027](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L67) | yes | I | &#91;P&#93; &#91;US1&#93; Test both actions, old receipts, lost responses, changed intent, failed scans, hidden state, window, signing and manual separation in src/app/api/__tests__/attendance-location.pglite.test.ts. Run the restaurant flow through POST /api/attendance/clock. Verify outside refusal, in-area Clock In, positive area_version, reading-free replay, refusal after disablement and expected-ID Clock Out after re-enablement. | X-ATT-012-T027 |
| [012:T027a](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L68) | yes | I | &#91;P&#93; &#91;US1&#93; Extend src/lib/attendance/__tests__/privacy.test.ts to cover page and submission handling, a single deliberate location acquisition, and no collection elsewhere. Preserve all frame, storage, analytics and diagnostics prohibitions. Verify no sample or sample hash in receipts, audits or logs and unchanged 011 request hashes. | X-ATT-012-T027a |
| [012:T028](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L69) | yes | I | &#91;P&#93; &#91;US1&#93; Test denied location, cancellation, stale callbacks, no display/replay prompt, retry, manager guidance and no stored reading in src/components/attendance/__tests__/Attendance{Scanner,ClockOut,Recovery}.test.tsx. Inspect first request versus reading-free retry with the identical key and token. | X-ATT-012-T028 |
| [012:T029](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L73) | yes | I | &#91;US1&#93; Implement server comparison and transient evidence validation in src/lib/attendance/location.ts. Extend both clockSchema variants with the optional strict reading object and add area schemas in src/lib/validation/schemas/attendance.ts. | ATT-012-T029 |
| [012:T030](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L74) | yes | I | &#91;US1&#93; Implement locked area saves and manager-only reads in src/lib/attendance/area.ts and src/app/api/attendance/area/route.ts. Use admitAttendance(session, 'attendance-settings'), lock the updater and tenant default before lockBranchSettings(tx, tenantId, branchId, true) without altering rotation or the current window. Include versioned audits, no-op handling and receipt privacy. | ATT-012-T029 |
| [012:T031](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L75) | yes | I | &#91;US1&#93; Implement the QR write context and evidence extension in src/lib/attendance/punch-policy.ts inside validatePunch(ctx). Keep src/app/api/attendance/clock/route.ts as the only QR punch handler. In src/lib/attendance/clock.ts exclude reading from the attendance.clock.v1 hash, resources and replay. Pass it only at QR write. Use verifyToken (purpose 'attendance'), validateWindow and the coordinated area before onVerified. Store areaVersion on the existing consumption. Roll back refusals and keep diagnostics.ts free of readings. | ATT-012-T029 |
| [012:T032](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L76) | yes | I | &#91;US1&#93; Keep camera decoding in src/components/attendance/AttendanceScanner.tsx. Bind the one-shot fix to the confirmed scan in src/app/c/&#91;slug&#93;/attendance/page.tsx. In src/components/attendance/submission.ts separate first-send evidence from the reading-free retry. Require a fresh location for both new QR actions at every enabled branch, including the open branch for Clock Out. Never prompt for replay. Map location errors before generic access failures. Integrate new src/components/attendance/AttendanceArea.tsx on T021's settings page with messages/{ar,en}/staff.json. Keep 011 display and rotation independent. | ATT-012-T029 |

</details>


<details>
<summary>012 · Phase 5 — User Story 3 — Explain exceptions (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [012:T041](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L106) | yes | I | &#91;P&#93; &#91;US3&#93; Write exact elapsed sum, grace remainders, end states, ambiguous matches, gap visits and overnight allocation tests in src/lib/attendance/__tests__/results.test.ts. | ATT-012-T041 |
| [012:T042](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L107) | yes | I | &#91;P&#93; &#91;US3&#93; Test tenant filters before pagination, source identity, checked/unchecked QR and manual evidence, revision stability, personal omissions and 013 projection in src/app/api/__tests__/attendance-results.pglite.test.ts. | ATT-012-T041 |
| [012:T043](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L108) | yes | I | &#91;P&#93; &#91;US3&#93; Cover labels, corrected states, hidden details and multi-zone formatting in src/components/attendance/__tests__/AttendanceResults.test.tsx. | ATT-012-T041 |
| [012:T044](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L112) | yes | I | &#91;US3&#93; Extend src/lib/attendance/history.ts to read attendanceRecords with attendanceWindowConsumptions joined by tenant, interval, user, branch and action. Union only kind = 'visit' adjustments, including boundary-crossing candidates. Preserve personalStatus, openInterval and effective endpoint ordering. Count single historical manual actions once. | ATT-012-T044 |
| [012:T045](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L113) | yes | I | &#91;US3&#93; Implement unique matching, exact duration and exception projection, source hash, cancelled identities and transaction-bound consumer reader in src/lib/attendance/results.ts. | ATT-012-T044 |
| [012:T046](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L114) | yes | I | &#91;US3&#93; Validate ranges, cursors and narrowing filters in src/lib/validation/schemas/attendance.ts. Serve src/app/api/attendance/results/route.ts and src/app/api/my/attendance/results/route.ts. | ATT-012-T044 |
| [012:T047](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L115) | yes | I | &#91;US3&#93; Render src/app/c/&#91;slug&#93;/attendance/results/page.tsx and src/components/attendance/AttendanceResults.tsx with messages/{ar,en}/staff.json including provisional and review states. | ATT-012-T044 |

</details>


<details>
<summary>012 · Phase 6 — User Story 4 — Recover earlier attendance (P2)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [012:T048](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L125) | yes | I | &#91;P&#93; &#91;US4&#93; Test historical range, self-denial, reason limits, expected closure, real window, complete gap, stale preview, audit rollback and receipt in src/app/api/__tests__/attendance-past-corrections.pglite.test.ts. | X-ATT-012-T048 |
| [012:T049](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L126) | yes | I | &#91;P&#93; &#91;US4&#93; Test unchanged CORRECTION_OUTSIDE_BUSINESS_DAY and CORRECTION_IN_FUTURE refusals, period protection on today's manual POST, live chronology and gap/interval deduplication in src/lib/attendance/__tests__/history-controls.pglite.test.ts. | X-ATT-012-T048 |
| [012:T050](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L127) | no | P | &#91;P&#93; &#91;US4&#93; Race two recorders, live scan versus gap, grant revocation and midnight waits in src/lib/attendance/__tests__/past-correction.pg.test.ts. | X-ATT-012-T050 |
| [012:T051](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L128) | yes | I | &#91;P&#93; &#91;US4&#93; Test eligibility, preview, confirmation, uncertain response and private reason display in src/components/attendance/__tests__/PastCorrection.test.tsx. | X-ATT-012-T051 |
| [012:T052](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L132) | yes | I | &#91;US4&#93; Define the three strict correction variants in src/lib/validation/schemas/attendance.ts. Implement eligibility, preview digest, union chronology, period recheck and affected revisions in src/lib/attendance/past-correction.ts. | ATT-012-T052 |
| [012:T053](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L133) | yes | I | &#91;US4&#93; Extend the shared manual path in src/lib/attendance/{access,punch-policy,clock,windows,history}.ts per past correction. Reuse authorizeAttendance checks with the distinct fresh grant, coordinateWindow and transition for single endpoints. Keep today's authority and date check intact. Use T022 before user locks and preserve T026a order. Check union chronology for every writer. One manual consumption per single action, none for a gap. | ATT-012-T052 |
| [012:T054](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L134) | yes | I | &#91;US4&#93; Commit correction evidence, before/after facts, audit and receipt in src/lib/attendance/past-correction.ts. Expose src/app/api/attendance/{past-corrections,past-corrections/preview}/route.ts with scoped history, one attendance-correction admission per confirmation, one audit and authorised replay. | ATT-012-T052 |
| [012:T055](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L135) | yes | I | &#91;US4&#93; Build src/app/c/&#91;slug&#93;/attendance/past-corrections/page.tsx and src/components/attendance/PastCorrection.tsx with messages/{ar,en}/staff.json. Provide policy bounds, recovery and protected-period guidance. | ATT-012-T052 |

</details>


<details>
<summary>012 · Phase 7 — Cross-cutting verification and release</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [012:T057](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L146) | no | P | Run all two-tenant route, permission, audience, retry, race and deletion cases in src/lib/attendance/__tests__/, src/app/api/__tests__/, src/lib/{db,auth}/__tests__/, src/components/attendance/__tests__/ and both T008 deletion suites. Rerun 011 clock, access, recovery, display, settings, history, correction, navigation, privacy and src/__tests__/attendance-bundle.test.ts. Use only local throwaway Postgres for genuine races PGlite cannot reproduce. Record anonymised counts in specs/012-salon-location-shifts-lateness/quickstart.md. | X-ATT-012-T057 |
| [012:T058](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L147) | no | P | Verify every touched src/app/c/&#91;slug&#93;/ screen and src/components/attendance/ component plus unchanged display/rotation at src/app/c/(presentation)/&#91;slug&#93;/attendance/display/page.tsx using quickstart SC-001–010, both languages, 390/820/1024/1440 px, ≥44 px touch below 1024, table columns, no page overflow, translations and ui-sdk parity. Record measurements and failures in specs/012-salon-location-shifts-lateness/quickstart.md. | X-ATT-012-T057 |
| [012:T059](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L149) | yes | P | Compare src/lib/db/schema.ts, drizzle/0174_salon_attendance_controls.sql, drizzle/meta/_journal.json and drizzle/meta/0174_snapshot.json. Verify immediately after 0173_offline_pos_credit_decisions with increasing when, one migration, no transaction wrapper, no applied-file edits and exact CHECK/enum parity. Require npm run db:generate to report no changes. | X-ATT-012-T059 |
| [012:T060](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L150) | no | U | Run npx tsc --noEmit --incremental false -p ., npx eslint . (0 errors), npm run validate:migrations and npx jest --ci from package.json project root. Document any load-only isolated rerun. Follow docs/pospay/PIPELINE.md heavy cross-family review and PM merge gates. | X-ATT-012-T060 |

</details>

<a id="task10"></a>
### SAL-P10-RACE · 84 primary rows · [Walkthrough](#p10)


<details>
<summary>012 · Phase 1 — Setup</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [012:T003a](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L17) | yes | I | Extend those fixtures for quickstart §§1–2 in src/lib/attendance/test-support/attendance-controls.ts. Include restaurant activities in both tenants, a mixed company, employees and managers scoped to the restaurant, and a test-only way to exercise disabled gate results. Add synthetic areas, optional readings, grants, roster, gap and payroll data and 4.8 rollback probes. Adapt successful scan and direct QR cases in existing library, API, UI and race suites without masking missing samples, pre-upgrade receipts or original failure assertions. | X-ATT-012-T003a |

</details>


<details>
<summary>012 · Phase 4 — User Story 2 — Publish a roster (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [012:T033](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L86) | yes | I | &#91;P&#93; &#91;US2&#93; Write expansion, leap, weekly, midnight, timezone fallback, DST gap and fold tests in src/lib/attendance/__tests__/roster-time.test.ts. | X-ATT-012-T033 |
| [012:T034](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L87) | yes | I | &#91;P&#93; &#91;US2&#93; Test staff scope using loadBranchStaff plus eligibleEmployee, publication, retirement, atomic replacement, version conflicts, grace snapshot, same-date uniqueness and personal privacy in src/app/api/__tests__/attendance-roster.pglite.test.ts. | X-ATT-012-T033 |
| [012:T035](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L88) | no | P | &#91;P&#93; &#91;US2&#93; Race hidden-branch publication and overnight overlaps in src/lib/attendance/__tests__/roster.pg.test.ts. | X-ATT-012-T035 |
| [012:T036](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L89) | yes | I | &#91;P&#93; &#91;US2&#93; Test local preview, conflict messages, offset selection and personal schedule in src/components/attendance/__tests__/AttendanceRoster.test.tsx. | X-ATT-012-T036 |
| [012:T037](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L93) | yes | I | &#91;US2&#93; Reuse resolveEffectiveTimeZone from src/lib/utils/date-format.ts. Implement local-time round trips, weekday expansion and immutable occurrence snapshots in src/lib/attendance/roster-time.ts. Add strict intent schemas in src/lib/validation/schemas/attendance.ts. | ATT-012-T037 |
| [012:T038](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L94) | yes | I | &#91;US2&#93; Implement definitions, sorted users locks after the payroll barrier, candidate and existing conflict checks, protected-period check, cancel/replace and batch audit in src/lib/attendance/roster.ts. | ATT-012-T037 |
| [012:T039](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L95) | yes | I | &#91;US2&#93; Expose scoped src/app/api/attendance/{shifts,roster,roster/preview}/route.ts and src/app/api/my/attendance/roster/route.ts with filtered selections, attendance-settings admission on definition writes and replay checks for every affected subject. | ATT-012-T037 |
| [012:T040](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L96) | yes | I | &#91;US2&#93; Build src/app/c/&#91;slug&#93;/attendance/roster/page.tsx and src/components/attendance/AttendanceRoster.tsx for manager and personal views with messages/{ar,en}/staff.json. | ATT-012-T037 |

</details>


<details>
<summary>012 · Phase 7 — Cross-cutting verification and release</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [012:T056](../../../../specs/012-salon-location-shifts-lateness/tasks.md#L145) | yes | I | Complete HANDLER_DISPOSITIONS, branch/child inventories and SCOPE_AWARE_LIBRARIES in src/lib/branches/scope-coverage.ts. Extend src/lib/attendance/navigation.ts, src/app/api/my/attendance/navigation/route.ts, src/components/attendance/navigation.ts and src/lib/navigation/module-sidebar.ts. Extend the existing lazy GET /api/my/attendance/navigation via attendanceNavigation and useAttendanceNavigation. Gate all business types with isAttendanceEnabledFor. Omit salonOnly. Show authorised settings, roster, results and past corrections under HR in src/app/c/&#91;slug&#93;/dashboard/page.tsx and the sidebar independently of display and same-day correction. Verify src/components/layout/{Navbar,ModuleSidebar}.tsx and src/components/pospay/TenantShell.tsx with messages/{ar,en}/nav.json. Run T009. No exemption growth. | X-ATT-012-T056 |

</details>


<details>
<summary>013 · Phase 1 — Setup</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [013:T001](../../../../specs/013-salon-leave-overtime/tasks.md#L13) | yes | I | Map the merged 4.7/4.8 baseline in src/lib/db/schema.ts and src/lib/attendance/{access,enablement,history,limits,past-grants,roster,results,windows,period-protection}.ts to the contracts. Use writeRoster, readAttendanceFacts and projectResults. Distinguish live readers from T055a history. Retain the actual caller and transaction. | X-LEAVE-013-T001 |
| [013:T002](../../../../specs/013-salon-leave-overtime/tasks.md#L14) | yes | P | Verify package.json, node_modules/next/dist/docs/, .agents/skills/ui-sdk/SKILL.md and node_modules/@ui-sdk/react/docs/{llms.txt,core.md,rendering.md} for touched routes and components. Use drizzle/0176_salon_leave_overtime.sql after restaurant bill split 0175. Recheck numbering in T061. | X-LEAVE-013-T002 |
| [013:T003](../../../../specs/013-salon-leave-overtime/tasks.md#L15) | yes | I | Build tenant A/B, all-business-type, role/person grant, branch, controlled time and rollback fixtures from quickstart §§1–2 in src/lib/leave/test-support/leave-overtime.ts with a required local disposable SALON49_PG_URL for pg suites (suites skip when the variable is unset, as in CI, and fail on an invalid value) using src/lib/db/test-support/replay-migrations.ts. | X-LEAVE-013-T003 |

</details>


<details>
<summary>013 · Phase 2 — Foundational prerequisites</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [013:T004](../../../../specs/013-salon-leave-overtime/tasks.md#L33) | yes | I | &#91;P&#93; Write failing replay, upgraded history, table, FK, CHECK, null variant, enum, index and grant tests in src/lib/db/__tests__/leave-overtime-migration.pglite.test.ts covering every field constraint in the model. Include 366/367 dates, whitespace, plain case-sensitive name uniqueness, retirement, decision chains, predecessor constraints and digest format. | X-LEAVE-013-T004 |
| [013:T005](../../../../specs/013-salon-leave-overtime/tasks.md#L34) | yes | I | &#91;P&#93; Prove two-tenant reads/writes, missing context, composite foreign IDs, forced policies and unchanged existing and global table/column grants in src/lib/db/__tests__/leave-overtime-rls.pglite.test.ts. | X-LEAVE-013-T004 |
| [013:T006](../../../../specs/013-salon-leave-overtime/tasks.md#L35) | yes | I | &#91;P&#93; Cover current owner, base/custom overrides, module closure, revocation, reset and non-owner grant refusal in src/lib/auth/__tests__/leave-overtime-permission.pglite.test.ts for approveLeaveOvertime. Test role-only, person-only, explicit denial over a personal grant, disabled personal grant with a valid role, stale version and independence from correctPastAttendance. Cover manageLeaveBalances role/custom-role grants, owner control, module and denials separately. | X-LEAVE-013-T004 |
| [013:T007](../../../../specs/013-salon-leave-overtime/tasks.md#L36) | yes | I | &#91;P&#93; Write identity, active profile, membership, document-only user, all business types, mixed tenants, disabled isAttendanceEnabledFor at both levels, branch grants, inactive parents, hidden totals and replay failures in src/lib/leave/__tests__/access-leave-overtime.pglite.test.ts. Test both company HR paths, scoped HR denial and approval-only denial. Test the live decision-branch resolver with a transfer, concurrent assignments, empty scope and inactive destination. | X-LEAVE-013-T004 |
| [013:T008](../../../../specs/013-salon-leave-overtime/tasks.md#L37) | yes | I | &#91;P&#93; Prove both deletion entry points with normal triggers for feature cleanup, legacy replica sweep, rollback, retained history and surviving tenant in src/lib/billing/__tests__/delete-tenant-leave-overtime.pglite.test.ts and src/app/api/account/companies/__tests__/delete-leave-overtime.pglite.test.ts. | X-LEAVE-013-T008 |
| [013:T009](../../../../specs/013-salon-leave-overtime/tasks.md#L38) | yes | I | &#91;P&#93; Test only foundation tables, tenant inventory and grant handlers in src/__tests__/leave-overtime-inventory.test.ts. Register tables in T013 and grants in T016 using src/lib/branches/scope-coverage.ts. Add story handlers with their own tests before delivery, never assert future routes here. | X-LEAVE-013-T008 |
| [013:T010](../../../../specs/013-salon-leave-overtime/tasks.md#L39) | yes | I | &#91;P&#93; Test seeded paid and unpaid openings, unset versus zero, remaining balance, year slices, signed aggregation, borrowing refusal and company isolation in src/lib/leave/__tests__/allowances.pglite.test.ts against T020. Creation and edit cases belong to T039. | X-LEAVE-013-T008 |
| [013:T011](../../../../specs/013-salon-leave-overtime/tasks.md#L40) | yes | I | &#91;P&#93; Test verified event-only publication, inbox privileges, unrelated account, rollback and dismissal in src/lib/leave/__tests__/notices.pglite.test.ts before adding the migration trigger. | X-LEAVE-013-T008 |
| [013:T012](../../../../specs/013-salon-leave-overtime/tasks.md#L41) | yes | I | &#91;P&#93; Unit-test the shared transaction helpers against real rows in src/lib/leave/__tests__/period-protection.pglite.test.ts for barrier order, protected employee months and excluded colleagues, pending-release exception, missing settings, days off, overnight endpoints, ordered users and range union. Defer route assertions to T024, T030 and T045 in their own phases. | X-LEAVE-013-T012 |
| [013:T012a](../../../../specs/013-salon-leave-overtime/tasks.md#L42) | yes | I | &#91;P&#93; Assert min-h-&#91;44px&#93; and min-w-&#91;44px&#93; tokens on touchTarget, button and primary in src/components/attendance/__tests__/presentation.test.ts. | X-LEAVE-013-T012a |
| [013:T013](../../../../specs/013-salon-leave-overtime/tasks.md#L46) | yes | I | Declare every model column, CHECK, enum, composite reference, partial unique key and index in src/lib/db/schema.ts. Include conditional null checks, leaveApprovalGrants, company-wide (tenant_id,user_id,type_id,calendar_year) uniqueness, active employee/date uniqueness and attendance_occurrences_subject references. Use the field matrix in specs/013-salon-leave-overtime/data-model.md. Register branch/child and tenant inventories. Include type retirement, trimmed unique names, date cap and immutable decision replacement chains. Include the tenant/user pending queue index. | X-LEAVE-013-T013 |
| [013:T014](../../../../specs/013-salon-leave-overtime/tasks.md#L47) | yes | I | Create ONE drizzle/0176_salon_leave_overtime.sql with forced tenant policies, minimum app_user grants on new tables only, the restricted notice publication trigger, execution revocations and transactional DDL. Update drizzle/meta/_journal.json with idx: 176, increasing when and drizzle/meta/0176_snapshot.json whose prevId equals the id in drizzle/meta/0175_snapshot.json. Never grant UPDATE or any other privilege on existing or global tables. Replay from empty and upgrade from 0175. Require npm run db:generate to report no changes. | X-LEAVE-013-T013 |
| [013:T015](../../../../specs/013-salon-leave-overtime/tasks.md#L48) | yes | I | Register approveLeaveOvertime with built-in owner access only by default, HR group, label and PERMISSION_MODULE HR mapping in src/lib/auth/{roles,require-fresh-permission}.ts. No implicit HR or branch-manager grant. Register manageLeaveBalances separately per company HR. | X-LEAVE-013-T013 |
| [013:T015a](../../../../specs/013-salon-leave-overtime/tasks.md#L49) | yes | I | Select the personal-grant source by permission in src/lib/auth/require-fresh-permission.ts:386–404,530–536. Reuse one fresh snapshot and denial logic with attendance_past_grants for correctPastAttendance and leave_approval_grants for approveLeaveOvertime. Prove T006 parity and separation before T016–T017. 4.8 T018a concerns resource access, reused in T017. | X-LEAVE-013-T015a |
| [013:T015b](../../../../specs/013-salon-leave-overtime/tasks.md#L50) | yes | I | Verify and reuse the existing main exports touchTarget and button from src/components/attendance/presentation.ts before T016. Require T012a. Apply the shared classes throughout touched screens. | X-LEAVE-013-T015b |
| [013:T016](../../../../specs/013-salon-leave-overtime/tasks.md#L51) | yes | I | Enforce actual owner control for role, bulk edit, reset, custom-role creation and base/override changes in src/app/api/{role-permissions,role-permissions/reset,custom-roles,custom-roles/&#91;id&#93;}/route.ts following mayChangePastRole. Preserve invalidation and session refresh. Implement owner-only GET/PUT src/app/api/leave/approval-grants/route.ts and src/lib/leave/approval-grants.ts with version, audit, receipt and effective access via T015a. Show role and person controls in src/app/c/&#91;slug&#93;/settings/role-permissions/page.tsx with typed messages/{ar,en}/settings.json. Cover both owner-controlled role keys, with person controls only for approval. Register grant handlers. | X-LEAVE-013-T016 |
| [013:T017](../../../../specs/013-salon-leave-overtime/tasks.md#L52) | yes | I | Implement fresh tenant/actor, profile, active tenant-qualified branch/activity join, isAttendanceEnabledFor for company and verified activity across all business types, employee and branch scope, self-action rules and replay checks in src/lib/leave/access.ts. Reuse src/lib/branches/{scope,staff}.ts and src/lib/auth/require-fresh-permission.ts. Resolve company HR independently of branch approval. Resolve pending decision scope separately from original coverage, including revalidation after waits and on replay. | X-LEAVE-013-T016 |
| [013:T018](../../../../specs/013-salon-leave-overtime/tasks.md#L53) | yes | I | Add strict shared validators, MAX_ATTENDANCE_PAGE_SIZE pages, exceedsRosterDays bounds on factsQuery, preview and submission (366 inclusive days) and no-store error shapes in src/lib/validation/schemas/leave.ts and src/lib/leave/http.ts. Bind authenticated receipts through src/lib/idempotency/server.ts and audits through src/lib/utils/activity-log.ts. | X-LEAVE-013-T016 |
| [013:T019](../../../../specs/013-salon-leave-overtime/tasks.md#L54) | yes | I | Verify event, tenant and account checks and direct execution revocations on the publication trigger in drizzle/0176_salon_leave_overtime.sql. Verify the platform grants and 4.13 reminder trigger remain intact. | X-LEAVE-013-T016 |
| [013:T020](../../../../specs/013-salon-leave-overtime/tasks.md#L55) | yes | I | Implement company HR and employee access projections, active and retired type lookup and immutable opening lookup, signed movement aggregation, ordered advisory allowance locks, refusal of borrowing and credit/debit invariants in src/lib/leave/{types,allowances}.ts. | X-LEAVE-013-T020 |
| [013:T021](../../../../specs/013-salon-leave-overtime/tasks.md#L56) | yes | I | Enforce atomic transition order in src/lib/leave/access.ts. Take lockAttendancePeriods separately before ordered users. Read attendance under the subject users lock, then take ordered 4.9 locks. Recheck authority and evidence after waits. Use employeePeriodsProtected in src/lib/attendance/period-protection.ts for employees with slips linked to processing or completed runs only (Q3). Preserve 4.8 periodsProtected. Apply the employee check for submission, approval, cancellation and overtime changes. Pending withdrawal and rejection take the barrier but skip employeePeriodsProtected. | X-LEAVE-013-T020 |
| [013:T022](../../../../specs/013-salon-leave-overtime/tasks.md#L57) | yes | I | Implement ordered target-only cleanup from the model in src/lib/leave/cleanup.ts, src/lib/billing/delete-tenant.ts and src/app/api/account/companies/route.ts. Delete personal grants and all dependent 4.9 rows before attendanceTables and deleteAttendance with normal triggers. Preserve pre-0176 fixtures, billing, staff files, unrelated notices and legacy sweep behaviour. | X-LEAVE-013-T020 |

</details>


<details>
<summary>013 · Phase 3 — User Story 1 — Check leave and submit (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [013:T023](../../../../specs/013-salon-leave-overtime/tasks.md#L73) | yes | I | &#91;P&#93; &#91;US1&#93; Test all-day inclusive expansion, days off, leap year, overnight, cross-year splits, different zones, seven-date cut-off and DST in src/lib/leave/__tests__/calendar.test.ts. Accept 366 days and reject 367 before expansion. | X-LEAVE-013-T023 |
| [013:T024](../../../../specs/013-salon-leave-overtime/tasks.md#L74) | yes | I | &#91;P&#93; &#91;US1&#93; Test personal scope, foreign references, pending overlap, withdrawal replay, no debit, approval-independent history and payroll protection in src/app/api/__tests__/leave-personal.pglite.test.ts. Cover preview and submit cap, protected withdrawal without debit, filtered run on the 25th blocking the 26th–31st only for included employees, and stale preview. After transfer out of the submitted branch, refuse withdrawal and preserve pending claims. | X-LEAVE-013-T023 |
| [013:T025](../../../../specs/013-salon-leave-overtime/tasks.md#L75) | yes | I | &#91;P&#93; &#91;US1&#93; Test type choices, all dates, projected quantity, unset, zero and insufficient balances, private reason, withdrawal and lost-response recovery in src/components/leave/__tests__/MyLeave.test.tsx. | X-LEAVE-013-T023 |
| [013:T025a](../../../../specs/013-salon-leave-overtime/tasks.md#L76) | yes | I | &#91;P&#93; &#91;US1&#93; Test the myLeave flag, HR route mapping and sidebar visibility for eligible, scoped, inactive and disabled cases in src/lib/navigation/__tests__/leave-overtime-sidebar.test.ts. | X-LEAVE-013-T025a |
| [013:T026](../../../../specs/013-salon-leave-overtime/tasks.md#L80) | yes | I | &#91;US1&#93; Implement resolver-based calendar arithmetic for a maximum of 366 days, today, future and at most seven previous branch dates, binding revision and explicit date rows in src/lib/leave/calendar.ts. Define strict personal/preview inputs in src/lib/validation/schemas/leave.ts. | X-LEAVE-013-T026 |
| [013:T027](../../../../specs/013-salon-leave-overtime/tasks.md#L81) | yes | I | &#91;US1&#93; Implement scoped preview, subject locks, separate branch ranges, per-year sufficiency at submission for every type, pending claims, withdrawal, transactional events, audit and receipts in src/lib/leave/requests.ts. Guard withdrawal by current eligibility at the submitted branch. A transfer alone makes no transition. | X-LEAVE-013-T026 |
| [013:T028](../../../../specs/013-salon-leave-overtime/tasks.md#L82) | yes | I | &#91;US1&#93; Serve src/app/api/my/leave/route.ts, src/app/api/my/leave/preview/route.ts, src/app/api/my/leave/&#91;id&#93;/withdraw/route.ts and src/app/api/my/leave/balances/route.ts with scoped lists and replays. | X-LEAVE-013-T026 |
| [013:T029](../../../../specs/013-salon-leave-overtime/tasks.md#L83) | yes | I | &#91;US1&#93; Reuse T015b. Include the bilingual employee-month guidance. Use typed ar/en i18n keys for all controls, outcomes, limits and errors. Build src/app/c/&#91;slug&#93;/leave/page.tsx and src/components/leave/MyLeave.tsx including preview, pending history, availability and recovery in messages/{ar,en}/staff.json. | X-LEAVE-013-T026 |
| [013:T029a](../../../../specs/013-salon-leave-overtime/tasks.md#L84) | yes | I | &#91;US1&#93; Add myLeave for eligible personal access in src/lib/attendance/navigation.ts, AttendanceNavigation, /leave to HR mapping and My Leave sidebar link in src/lib/navigation/module-sidebar.ts. Wire src/app/c/&#91;slug&#93;/layout.tsx and messages/{ar,en}/nav.json. | X-LEAVE-013-T029a |

</details>


<details>
<summary>013 · Phase 4 — User Story 2 — Decide leave (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [013:T030](../../../../specs/013-salon-leave-overtime/tasks.md#L94) | yes | I | &#91;P&#93; &#91;US2&#93; Test approval, rejection, cancellation, self-action, hidden dates, overdraw rollback, cross-year credits, audit failure and stale key handling in src/app/api/__tests__/leave-decisions.pglite.test.ts. Test protected rejection without debit, protected approval/cancellation refusal and cancellation beyond seven days in an open period (Q4). Cover included and excluded employees in the same month. | X-LEAVE-013-T030 |
| [013:T031](../../../../specs/013-salon-leave-overtime/tasks.md#L97) | yes | I | &#91;P&#93; &#91;US2&#93; Test coverage preventing roster changes, changed pending bindings, days off and reassessment after cancellation in src/lib/leave/__tests__/roster-coverage.pglite.test.ts. Cover same-branch rebind, cross-branch refusal, old and new overnight endpoints and scoped LEAVE_COVERED pairs. | X-LEAVE-013-T030 |
| [013:T032](../../../../specs/013-salon-leave-overtime/tasks.md#L98) | yes | I | &#91;P&#93; &#91;US2&#93; In src/lib/leave/__tests__/leave-decisions.pg.test.ts cover double approval and two overlapping requests per quickstart §5. Also fix the order for two branches spending one balance, withdrawal, cancellation/retry and payroll processing with a linked slip for the subject. Assert exact responses and side effects. Add roster write vs approval/submission, post-wait grant revocation and protected pending releases. Exercise both real HR edit schedules in T039a. Include the transfer-during-decision schedule from quickstart. | X-LEAVE-013-T030 |
| [013:T033](../../../../specs/013-salon-leave-overtime/tasks.md#L99) | yes | I | &#91;P&#93; &#91;US2&#93; Test generic recipient locale, notice destination and client type reservation in src/app/api/__tests__/leave-notifications.pglite.test.ts and queue permissions in src/components/leave/__tests__/LeaveDecisions.test.tsx. Assert transferred request appears once for the new approver and disappears for the former approver. | X-LEAVE-013-T030 |
| [013:T033a](../../../../specs/013-salon-leave-overtime/tasks.md#L100) | yes | I | &#91;P&#93; &#91;US2&#93; Test personal and management overlay, worked conflicts, cancellation, hidden rows and unchanged raw revisions in src/lib/attendance/__tests__/leave-results.pglite.test.ts. Test scoped and generic roster refusal and overlay copy in src/components/attendance/__tests__/{AttendanceRoster,AttendanceResults}.test.tsx. | X-LEAVE-013-T033a |
| [013:T034](../../../../specs/013-salon-leave-overtime/tasks.md#L104) | yes | I | &#91;US2&#93; Implement authoritative request state transitions, all-year atomic movement, protection, scoped history and single audit in src/lib/leave/decisions.ts. Add decision schemas in src/lib/validation/schemas/leave.ts. Rebind current shifts and days off at approval. Refuse a roster change only for work elsewhere. Apply T021 pending exceptions and Q4 cancellation. Recheck the employee’s current branch for both pending decisions and audit it separately from the submitted branch. On cancellation credit each original allowance exactly once with its year, signed change and before/after balance in audit. Never adjust later carryover. | X-LEAVE-013-T034 |
| [013:T035](../../../../specs/013-salon-leave-overtime/tasks.md#L105) | yes | I | &#91;US2&#93; Under the subject lock in src/lib/attendance/roster.ts and src/lib/leave/calendar.ts allow pending roster changes and return 409 LEAVE_COVERED for approved conflicts with scoped employee/date pairs. Map the code and list in src/components/attendance/AttendanceRoster.tsx with typed ar/en keys per attendance integration. | X-LEAVE-013-T034 |
| [013:T035a](../../../../specs/013-salon-leave-overtime/tasks.md#L106) | yes | I | &#91;US2&#93; Batch the approved-leave overlay in src/lib/attendance/results.ts for readResults, render coverage and worked-on-leave in src/components/attendance/AttendanceResults.tsx and add both sets of typed keys to messages/{ar,en}/staff.json. | X-LEAVE-013-T035a |
| [013:T036](../../../../specs/013-salon-leave-overtime/tasks.md#L107) | yes | I | &#91;US2&#93; Create qualifying notice claims in src/lib/leave/notices.ts. Render translated generic copy and reserve station type in src/app/api/account/notifications/route.ts. Recheck destination scope in src/app/c/&#91;slug&#93;/leave/page.tsx. | X-LEAVE-013-T036 |
| [013:T037](../../../../specs/013-salon-leave-overtime/tasks.md#L108) | yes | I | &#91;US2&#93; Expose filtered queue, detail, decision and replay in src/app/api/leave/{requests,requests/&#91;id&#93;,requests/&#91;id&#93;/decision}/route.ts. Apply the same live decision scope to pending lists, counts, filters, cursors, detail, approval and rejection. Limit transferred detail per contract and reauthorise the stored decision branch on replay. | X-LEAVE-013-T036 |
| [013:T038](../../../../specs/013-salon-leave-overtime/tasks.md#L109) | yes | I | &#91;US2&#93; Render src/app/c/&#91;slug&#93;/leave/requests/page.tsx and src/components/leave/LeaveDecisions.tsx with translated outcomes, cancellation warnings and reasons in messages/{ar,en}/staff.json. Add scoped decision navigation. Verify src/app/account/notifications/page.tsx inbox and reuse T015b for its controls. Refresh the pending queue by current decision branch after transfer. | X-LEAVE-013-T036 |

</details>


<details>
<summary>013 · Phase 5 — User Story 3 — Maintain balances (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [013:T039](../../../../specs/013-salon-leave-overtime/tasks.md#L133) | yes | I | &#91;P&#93; &#91;US3&#93; Test company HR versus approver rights, type creation, self-denial, zero, missing, insufficient days for unpaid types, balance history privacy and stale adjustment receipts in src/app/api/__tests__/leave-allowances.pglite.test.ts. Include trimmed case-sensitive names, retirement, preserved pending and historic records, opening immutability, carryover and stale adjustments. Verify prior-year cancellation history on HR and personal reads, then prove a separate manual HR adjustment alone changes carryover. | X-LEAVE-013-T039 |
| [013:T039a](../../../../specs/013-salon-leave-overtime/tasks.md#L134) | yes | I | &#91;US3&#93; Add both real balance edit vs approval schedules to src/lib/leave/__tests__/leave-decisions.pg.test.ts against T041. | X-LEAVE-013-T039a |
| [013:T040](../../../../specs/013-salon-leave-overtime/tasks.md#L135) | yes | I | &#91;P&#93; &#91;US3&#93; Test HR creation, adjustment, employee reconciliation and filtered movement display in src/components/leave/__tests__/LeaveAllowances.test.tsx. Include retirement workflow. Test the original-year credit entry in Arabic and English here and in src/components/leave/__tests__/MyLeave.test.tsx, including before/after values. | X-LEAVE-013-T040 |
| [013:T041](../../../../specs/013-salon-leave-overtime/tasks.md#L139) | yes | I | &#91;US3&#93; Implement company type creation, retirement and annual opening creation, reasoned adjustment, revision and authorised history with audit in src/lib/leave/{types,allowances}.ts. Add strict schemas in src/lib/validation/schemas/leave.ts. Expose original-year credits in both history projections and keep manual carryover changes independent. | LEAVE-013-T041 |
| [013:T042](../../../../specs/013-salon-leave-overtime/tasks.md#L140) | yes | I | &#91;US3&#93; Serve company administration in src/app/api/leave/{types,types/&#91;id&#93;/retire,allowances,allowances/&#91;id&#93;/adjustments}/route.ts and verify personal and approver projections use the same balances. | LEAVE-013-T041 |
| [013:T043](../../../../specs/013-salon-leave-overtime/tasks.md#L141) | yes | I | &#91;US3&#93; Build src/app/c/&#91;slug&#93;/leave/allowances/page.tsx, src/components/leave/LeaveAllowances.tsx and personal explanations in src/components/leave/MyLeave.tsx with messages/{ar,en}/staff.json. Wire company HR navigation. Render staff.leave.history.cancellationCredit in both histories and locales. | LEAVE-013-T041 |

</details>


<details>
<summary>013 · Phase 6 — User Story 4 — Approve extra time (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [013:T044](../../../../specs/013-salon-leave-overtime/tasks.md#L153) | yes | I | &#91;P&#93; &#91;US4&#93; Test exact difference, gapsUs excluded once, fractional minutes, zero, grace, without_shift review only, unmatched and provisional shifts in src/lib/leave/__tests__/overtime.test.ts. Pin the v1 serialisation and literal digest in a golden test. Prove pending, rejected and withdrawn events do not change it. Cover approved/cancelled history including inactive claims. | LEAVE-013-T044 |
| [013:T045](../../../../specs/013-salon-leave-overtime/tasks.md#L154) | yes | I | &#91;P&#93; &#91;US4&#93; In src/app/api/__tests__/leave-overtime.pglite.test.ts test reduction reason, zero, increases, stale evidence, pending and approved leave, rejection, supersession, reasoned reversal, stale predecessor, late-month protection and frozen decisions. Prove readAttendanceFactsBatch parity, scope, signed pages and bounded query count. | LEAVE-013-T044 |
| [013:T046](../../../../specs/013-salon-leave-overtime/tasks.md#L155) | yes | I | &#91;P&#93; &#91;US4&#93; Prove overtime approval vs payroll lock (lockPayrollPeriods), correction, rollback, leave cancellation and duplicate decisions in src/lib/leave/__tests__/overtime.pg.test.ts using quickstart §5. Include 50 correction/approval races. Repeat grant revocation for overtime. Add same-date overtime approval vs leave approval/submission with post-wait sourceRevision and eligibility checks. | LEAVE-013-T044 |
| [013:T047](../../../../specs/013-salon-leave-overtime/tasks.md#L156) | yes | I | &#91;P&#93; &#91;US4&#93; Test full, reduced and rejected UI, visible comparison and stale refresh in src/components/leave/__tests__/Overtime.test.tsx. Include reasoned replacement, informational no-shift guidance and protected refusal. | LEAVE-013-T044 |
| [013:T048](../../../../specs/013-salon-leave-overtime/tasks.md#L160) | yes | I | &#91;US4&#93; Export readAttendanceFactsBatch in src/lib/attendance/results.ts over src/lib/attendance/history.ts for active scoped subjects. In src/lib/leave/overtime.ts use it for queues and readAttendanceFacts for one employee. Follow calculation and v1 digest, including exact floor, gaps, informational no-shift review and recomputation on a new 4.8 shift, approved/cancelled events only, independent pending block and protected freeze. | LEAVE-013-T048 |
| [013:T049](../../../../specs/013-salon-leave-overtime/tasks.md#L161) | yes | I | &#91;US4&#93; Implement strict full/partial/reject union in src/lib/validation/schemas/leave.ts. Use T021, re-evaluate the revision and persist one full, reasoned positive partial or reasoned rejection decision, audit and receipt in src/lib/leave/overtime.ts. Implement Q6 immutable supersession with predecessor and reason. Recheck pending separately after waits. | LEAVE-013-T048 |
| [013:T050](../../../../specs/013-salon-leave-overtime/tasks.md#L162) | yes | I | &#91;US4&#93; Expose src/app/api/leave/overtime/route.ts, src/app/api/leave/overtime/&#91;occurrenceId&#93;/decision/route.ts and src/app/api/my/leave/overtime/route.ts with distinct audiences. Use readAttendanceFactsBatch for the queue, signed asOf and one statement for leave and decisions. | LEAVE-013-T048 |
| [013:T051](../../../../specs/013-salon-leave-overtime/tasks.md#L163) | yes | I | &#91;US4&#93; Build src/app/c/&#91;slug&#93;/leave/overtime/page.tsx and src/components/leave/Overtime.tsx showing scheduled, worked, gap, proposed and approved minutes separately in messages/{ar,en}/staff.json. Include Q5 review, Q6 correction and Q3 guidance. Wire approver navigation. | LEAVE-013-T048 |

</details>


<details>
<summary>013 · Phase 7 — User Story 5 — Reconcile period facts (P2)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [013:T052](../../../../specs/013-salon-leave-overtime/tasks.md#L177) | yes | I | &#91;P&#93; &#91;US5&#93; Test one-statement leave and decisions, same snapshot, overnight month boundary, no-shift leave, uncovered absence, unresolved evidence, revisions, tombstones and replacement in src/lib/leave/__tests__/period-facts.pglite.test.ts. | X-LEAVE-013-T052 |
| [013:T052a](../../../../specs/013-salon-leave-overtime/tasks.md#L178) | yes | I | &#91;P&#93; &#91;US5&#93; In src/lib/attendance/__tests__/historical-facts.pglite.test.ts cover mid-month termination, A-to-B transfer and inactive branch under both caller authorities. Assert original branch, amounts of time, unchanged live restrictions and no cross-scope disclosure. | X-LEAVE-013-T052a |
| [013:T053](../../../../specs/013-salon-leave-overtime/tasks.md#L179) | yes | I | &#91;P&#93; &#91;US5&#93; Test independent authority, narrowing, signed asOf, tampering, finished-date stability, provisional refresh, PERIOD_CHANGED, privacy and no payroll side effects in src/app/api/__tests__/leave-period.pglite.test.ts. | X-LEAVE-013-T053 |
| [013:T054](../../../../specs/013-salon-leave-overtime/tasks.md#L180) | yes | I | &#91;P&#93; &#91;US5&#93; Test tenant aggregate zone, local row dates and null-versus-zero rendering in src/components/leave/__tests__/PeriodFacts.test.tsx. | X-LEAVE-013-T053 |
| [013:T054a](../../../../specs/013-salon-leave-overtime/tasks.md#L181) | yes | I | &#91;P&#93; &#91;US5&#93; Test monthly distinct counts, permission, zero, failure, both locales, pre-confirmation copy and unchanged processing in src/app/api/__tests__/payroll-pending-items.pglite.test.ts and src/components/leave/__tests__/PayrollPendingItems.test.tsx. | X-LEAVE-013-T054a |
| [013:T055a](../../../../specs/013-salon-leave-overtime/tasks.md#L185) | yes | I | &#91;US5&#93; Export caller-authorised readHistoricalAttendanceFacts in src/lib/attendance/results.ts with the history-preserving variant in src/lib/attendance/history.ts per period facts. Preserve original subjects and branches under current caller scope. | X-LEAVE-013-T055a |
| [013:T055](../../../../specs/013-salon-leave-overtime/tasks.md#L186) | yes | I | &#91;US5&#93; Use T055a in src/lib/leave/period-facts.ts for both review and 4.12. Use a consistent snapshot, one statement for leave and decisions, signed asOf, finished-date stability, dated joins, precedence, exact contributions and replacement semantics. | X-LEAVE-013-T055 |
| [013:T056](../../../../specs/013-salon-leave-overtime/tasks.md#L187) | yes | I | &#91;US5&#93; Add range and cursor validation in src/lib/validation/schemas/leave.ts and scoped review in src/app/api/leave/period/route.ts. Exclude private and monetary fields. | X-LEAVE-013-T055 |
| [013:T057](../../../../specs/013-salon-leave-overtime/tasks.md#L188) | yes | I | &#91;US5&#93; Render src/app/c/&#91;slug&#93;/leave/period/page.tsx and src/components/leave/PeriodFacts.tsx with dated reconciliation, provisional states, scoped review navigation and translated labels in messages/{ar,en}/staff.json. | X-LEAVE-013-T055 |
| [013:T057a](../../../../specs/013-salon-leave-overtime/tasks.md#L189) | yes | I | &#91;US5&#93; Add the read-only warning in src/app/api/payroll-runs/&#91;id&#93;/pending-items/route.ts and src/app/c/&#91;slug&#93;/hr/payroll-runs/&#91;id&#93;/page.tsx before processing with typed messages/{ar,en}/staff.json counts and 4.12 pay guidance. | X-LEAVE-013-T057a |

</details>


<details>
<summary>013 · Phase 8 — Cross-cutting verification and release</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [013:T058](../../../../specs/013-salon-leave-overtime/tasks.md#L199) | yes | I | Recheck all per-phase handler dispositions, branch/child inventories and enforcement markers in src/lib/branches/scope-coverage.ts and verify scoped navigation delivered alongside each story in src/lib/navigation/module-sidebar.ts and src/app/c/&#91;slug&#93;/layout.tsx with messages/{ar,en}/nav.json. Run src/__tests__/leave-overtime-inventory.test.ts. No exemption growth. | X-LEAVE-013-T058 |
| [013:T059](../../../../specs/013-salon-leave-overtime/tasks.md#L200) | no | P | Run two-tenant route, audience, grant, retry, race and deletion cases. Exercise every application write and lock path under SET ROLE app_user, including absent rows, failed writes and trigger publication. For every *.pg.test.ts use local disposable Postgres, real production code, unique tenant/user/branch per case, observed pg_stat_activity and pg_blocking_pids interleaves, no sleeps or accept-either-outcome. Fail on missing SALON49_PG_URL. Temporarily remove the named guard in the working tree, verify the intended failure, revert that edit and verify byte restoration. Require 10/10 cold runs per case. Record evidence in quickstart. | X-LEAVE-013-T059 |
| [013:T060](../../../../specs/013-salon-leave-overtime/tasks.md#L201) | no | P | Verify every touched src/app/c/&#91;slug&#93;/ screen including payroll confirmation, src/app/account/notifications/page.tsx, src/components/leave/ and src/components/attendance/ components including AttendanceRoster.tsx (LEAVE_COVERED list) and AttendanceResults.tsx (coverage overlay) using quickstart SC-001–010, Arabic RTL and English LTR at 390, 820, 1024 and 1440 px, ≥44 × 44 px touch at every width, table columns, no page overflow, typed ar/en i18n keys and ui-sdk parity. Record measurements and failures in specs/013-salon-leave-overtime/quickstart.md. Require T012a and class assertions on rendered controls, plus measured target sizes. | X-LEAVE-013-T059 |
| [013:T061](../../../../specs/013-salon-leave-overtime/tasks.md#L202) | no | P | Compare src/lib/db/schema.ts, drizzle/0176_salon_leave_overtime.sql, drizzle/meta/_journal.json and drizzle/meta/0176_snapshot.json. Verify journal idx: 176 and the 0175 bill-split snapshot parent. Set prevId to the immediate predecessor’s id, verify increasing when, replay clean and upgrade paths, no transaction wrapper and exact CHECK/enum parity. Run npm run db:generate and require no changes. Fail on any drift or extra migration. | X-LEAVE-013-T061 |
| [013:T062](../../../../specs/013-salon-leave-overtime/tasks.md#L205) | no | U | Run npx tsc --noEmit --incremental false -p ., npx eslint . (0 errors), npm run validate:migrations and npx jest --ci from package.json project root. Document any load-only isolated rerun. Follow docs/pospay/PIPELINE.md heavy cross-family review and PM merge gates. | X-LEAVE-013-T062 |

</details>

<a id="task11"></a>
### SAL-P11-PAY · 77 primary rows · [Walkthrough](#p11)


<details>
<summary>032 · Phase 1 — Setup</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [032:T001](../../../../specs/032-salon-payroll/tasks.md#L8) | yes | I | Reconcile the 2026-12-20 owner (card) decisions (A for D1–D5) in specs/032-salon-payroll/spec.md across all affected artifacts, fixtures and expected results. The PM granted the slot and conditionally approved the direction on 2026-12-20. The lead addressed the critique and recorded the 2026-12-20 /speckit-analyze results in specs/032-salon-payroll/checklists/analysis.md. The PM granted final document approval on 2026-12-20. | X-PAYROLL-032-T001 |
| [032:T002](../../../../specs/032-salon-payroll/tasks.md#L10) | yes | I | Completed read-only on 2026-12-20. Reviewed AGENTS.md, .agents/skills/ui-sdk/SKILL.md and src/lib/branches/scope-coverage.ts locally. The package guides came from a separate checkout with matching manifest and lockfile: Next.js 16.4.6 route handlers in node_modules/next/dist/docs/ and @ui-sdk/react 0.1.0-beta.23 in node_modules/@ui-sdk/react/docs/{llms.txt,core.md,rendering.md}. The inventory found 12 company-only payroll and slip handlers and two own-slip reads. T008 must register company-only review and HR PDF routes and the own-slip PDF route. | X-PAYROLL-032-T001 |
| [032:T003](../../../../specs/032-salon-payroll/tasks.md#L11) | no | I | Build synthetic two-company fixtures and lock barriers in src/lib/payroll/test-support/fixtures.ts per specs/032-salon-payroll/quickstart.md. | X-PAYROLL-032-T003 |

</details>


<details>
<summary>032 · Phase 2 — Foundation</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [032:T004](../../../../specs/032-salon-payroll/tasks.md#L21) | no | I | &#91;P&#93; Red migration, RLS, composite references, duplicate active records, frozen evidence and both cleanup paths in src/lib/db/__tests__/salon-payroll.pglite.test.ts. | X-PAYROLL-032-T004 |
| [032:T005](../../../../specs/032-salon-payroll/tasks.md#L22) | no | I | &#91;P&#93; Red fresh permission, scope, membership, forged references, missing keys, replay after revocation and payload mismatch in src/app/api/__tests__/salon-payroll-access.pglite.test.ts. | X-PAYROLL-032-T004 |
| [032:T006](../../../../specs/032-salon-payroll/tasks.md#L23) | no | I | Implement src/lib/db/schema.ts and drizzle/NNNN_salon_payroll.sql with drizzle/meta/{_journal.json,NNNN_snapshot.json} using the migration number assigned by the PM in merge order. Apply data-model.md Run.branchId, Run.reviewVersion, Run.posting, Slip.evidence, Slip.period, Slip.amounts, Allocation.identity, Allocation.amounts, Allocation.releasedAt, Recovery.identity, Recovery.reversedAt and Pool.salaryBasis. | X-PAYROLL-032-T004 |
| [032:T007](../../../../specs/032-salon-payroll/tasks.md#L24) | no | I | Update src/__tests__/tenant-isolation-inventory.test.ts, src/lib/billing/delete-tenant.ts and src/app/api/account/companies/route.ts for isolation and cleanup order. | X-PAYROLL-032-T004 |
| [032:T008](../../../../specs/032-salon-payroll/tasks.md#L25) | no | I | Implement scoped actors, replay, abort, audit and lock ordering in src/lib/payroll/transaction.ts. Register HR and personal handlers in src/lib/branches/scope-coverage.ts. Re-run T004–T005. | X-PAYROLL-032-T008 |

</details>


<details>
<summary>032 · Phase 3 — US1 · Review drafts (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [032:T009](../../../../specs/032-salon-payroll/tasks.md#L34) | no | I | &#91;P&#93; &#91;US1&#93; Red multiple pages, replacement, historical scope, tombstones, overnight corrections, partial and blocked overtime in src/lib/payroll/__tests__/period.pglite.test.ts. | X-PAYROLL-032-T009 |
| [032:T010](../../../../specs/032-salon-payroll/tasks.md#L35) | no | I | &#91;P&#93; &#91;US1&#93; Red D1/D2, formula precision, double proration, nulls, rounding caps, all GCC currencies and overflow in src/lib/payroll/__tests__/monthly.test.ts. | X-PAYROLL-032-T009 |
| [032:T011](../../../../specs/032-salon-payroll/tasks.md#L36) | no | I | &#91;P&#93; &#91;US1&#93; Red roster, individual run link, filtered duplicates, unsupported inputs and changed review in src/app/api/__tests__/salon-payroll-draft.pglite.test.ts. | X-PAYROLL-032-T009 |
| [032:T012](../../../../specs/032-salon-payroll/tasks.md#L37) | no | I | &#91;P&#93; &#91;US1&#93; Red review, warnings, unavailable counts, confirmation and retry UI in src/components/payroll/__tests__/Review.test.tsx. | X-PAYROLL-032-T009 |
| [032:T013](../../../../specs/032-salon-payroll/tasks.md#L38) | no | I | &#91;US1&#93; Implement preview and locked projection in src/lib/payroll/period.ts with data-model.md Slip.evidence and the 013 reader. | X-PAYROLL-032-T013 |
| [032:T014](../../../../specs/032-salon-payroll/tasks.md#L39) | no | I | &#91;US1&#93; Extend src/lib/payroll/{compute-salary-slip,formula-engine}.ts with exact monthly evaluation and explicit tenant joins per data-model.md Slip.amounts. | X-PAYROLL-032-T013 |
| [032:T015](../../../../specs/032-salon-payroll/tasks.md#L40) | no | I | &#91;US1&#93; Implement src/lib/payroll/draft.ts, src/lib/validation/schemas/hr.ts, src/app/api/{payroll-runs,salary-slips}/route.ts and src/app/api/payroll-runs/&#91;id&#93;/review/route.ts per data-model.md Run.branchId, Run.reviewVersion and Slip.period. | X-PAYROLL-032-T013 |
| [032:T016](../../../../specs/032-salon-payroll/tasks.md#L41) | no | I | &#91;US1&#93; Wire src/app/api/{payroll-runs,salary-slips}/&#91;id&#93;/route.ts, src/app/c/&#91;slug&#93;/hr/{payroll-runs,salary-slips}/page.tsx, src/app/c/&#91;slug&#93;/hr/payroll-runs/&#91;id&#93;/page.tsx and src/components/leave/PayrollPendingItems.tsx with messages/{ar,en}/staff.json. Protect edits, update warning copy and verify T009–T012. | X-PAYROLL-032-T013 |

</details>


<details>
<summary>032 · Phase 4 — US2 · Commission ownership (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [032:T017](../../../../specs/032-salon-payroll/tasks.md#L49) | no | I | &#91;P&#93; &#91;US2&#93; Red eligibility, per-edition rounding, carry, supplement, bank exclusions, allocation and release in src/lib/payroll/__tests__/statements.pglite.test.ts. | X-PAYROLL-032-T017 |
| [032:T018](../../../../specs/032-salon-payroll/tasks.md#L50) | no | I | &#91;P&#93; &#91;US2&#93; Red bank versus claim and concurrent approval in src/lib/payroll/__tests__/settlement.pg.test.ts. | X-PAYROLL-032-T017 |
| [032:T019](../../../../specs/032-salon-payroll/tasks.md#L51) | no | I | &#91;P&#93; &#91;US2&#93; Red payable list, detail and payroll explanations in src/components/commissions/__tests__/payroll-allocation.test.tsx. | X-PAYROLL-032-T017 |
| [032:T020](../../../../specs/032-salon-payroll/tasks.md#L52) | no | I | &#91;US2&#93; Build locked selection, allocation and release in src/lib/payroll/statements.ts and integrate src/lib/payroll/draft.ts per data-model.md Allocation.identity, Allocation.amounts and Allocation.releasedAt. | X-PAYROLL-032-T017 |
| [032:T021](../../../../specs/032-salon-payroll/tasks.md#L53) | no | I | &#91;US2&#93; Enforce reciprocal exclusion in src/lib/commissions/statements/{pay,read}.ts and src/app/api/salon-statements/&#91;id&#93;/pay/route.ts. Verify src/lib/commissions/statements/outstanding.ts still guards switch-away. | X-PAYROLL-032-T021 |
| [032:T022](../../../../specs/032-salon-payroll/tasks.md#L54) | no | I | &#91;US2&#93; Show allocation in src/components/commissions/{SalonStatementDetailScreen,StatementSettlement}.tsx and messages/{ar,en}/commissions.json. Re-run T017–T019. | X-PAYROLL-032-T021 |

</details>


<details>
<summary>032 · Phase 5 — US3 · Process and reverse (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [032:T023](../../../../specs/032-salon-payroll/tasks.md#L64) | no | I | &#91;P&#93; &#91;US3&#93; Red locked autoPostSales validation before postIfEnabled, absent/null/non-boolean refusal even at zero, explicit false with recorded reason, true zero accrual without helper callback or GL entries, nonzero ON voucher balance, null or empty posting result rejection, account validation, closed year, failure rollback and reversal after setting changes in src/lib/accounting/__tests__/salon-payroll.pglite.test.ts. | X-PAYROLL-032-T023 |
| [032:T024](../../../../specs/032-salon-payroll/tasks.md#L65) | no | I | &#91;P&#93; &#91;US3&#93; Red individual and bulk lifecycle, changed inputs, protected employees, instalments, retry and paid cancellation. Cover atomic refusal of missing or non-boolean settings even at zero, explicit OFF reason, distinct ON zero accrual without posting, rollback on null or empty nonzero posting results and cancellation after setting changes using frozen outcomes in src/app/api/__tests__/salon-payroll-process.pglite.test.ts. | X-PAYROLL-032-T023 |
| [032:T025](../../../../specs/032-salon-payroll/tasks.md#L66) | no | I | &#91;P&#93; &#91;US3&#93; Red competing submissions, cancellation, advance and attendance writes in src/lib/payroll/__tests__/process.pg.test.ts. | X-PAYROLL-032-T023 |
| [032:T026](../../../../specs/032-salon-payroll/tasks.md#L67) | no | I | &#91;US3&#93; Implement recovery and reversal in src/lib/payroll/recovery.ts and guard src/app/api/employee-advances/&#91;id&#93;/cancel/route.ts per data-model.md Recovery.identity and Recovery.reversedAt. | X-PAYROLL-032-T023 |
| [032:T027](../../../../specs/032-salon-payroll/tasks.md#L68) | no | I | &#91;US3&#93; Build exact posting and reversal in src/lib/accounting/salon-payroll.ts per data-model.md Run.posting and operations steps 4–7. Validate locked settings in the payroll caller and leave shared helpers unchanged. | X-PAYROLL-032-T027 |
| [032:T028](../../../../specs/032-salon-payroll/tasks.md#L69) | no | I | &#91;US3&#93; Compose guarded recomputation, submission and cancellation in src/lib/payroll/process.ts and src/app/api/payroll-runs/&#91;id&#93;/{process,cancel}/route.ts. Wire T020, T026 and T027 in one transaction. | X-PAYROLL-032-T027 |
| [032:T029](../../../../specs/032-salon-payroll/tasks.md#L70) | no | I | &#91;US3&#93; Delegate individual actions in src/app/api/salary-slips/&#91;id&#93;/{submit,cancel}/route.ts. Wire confirmation, receipts and rollback feedback in src/app/c/&#91;slug&#93;/hr/{salary-slips,payroll-runs}/&#91;id&#93;/page.tsx and messages/{ar,en}/staff.json. Re-run T023–T025. | X-PAYROLL-032-T027 |

</details>


<details>
<summary>032 · Phase 6 — US4 · Salary multiples (P1)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [032:T030](../../../../specs/032-salon-payroll/tasks.md#L78) | no | I | &#91;P&#93; &#91;US4&#93; Red Q3 acceptance, invalid combinations, assignment and bulk reapplication in src/app/api/__tests__/commission-plans.pglite.test.ts. | X-PAYROLL-032-T030 |
| [032:T031](../../../../specs/032-salon-payroll/tasks.md#L79) | no | I | &#91;P&#93; &#91;US4&#93; Red exact boundaries, missing versus zero, frozen basis, override, pool zone, reversal and void in src/lib/commissions/__tests__/salary-multiple.pglite.test.ts. Add a separate positive-Basic regression. Freeze 300.000 on the first eligible 590.000 sales calculation with zero award. Raise Basic to 305.000 before reaching 620.000 in the same month. At 10% above 2.00× frozen Basic expect 2.000, reject 1.000 and preserve prior pricing. | X-PAYROLL-032-T030 |
| [032:T032](../../../../specs/032-salon-payroll/tasks.md#L80) | no | I | &#91;P&#93; &#91;US4&#93; Red concurrent first use versus salary change in src/lib/commissions/__tests__/salary-multiple.pg.test.ts. | X-PAYROLL-032-T030 |
| [032:T033](../../../../specs/032-salon-payroll/tasks.md#L81) | no | I | &#91;P&#93; &#91;US4&#93; Red editor round-trip and privacy in src/components/commissions/__tests__/{plan-body.test.ts,plan-rule-editor.test.tsx}. | X-PAYROLL-032-T030 |
| [032:T034](../../../../specs/032-salon-payroll/tasks.md#L82) | no | I | &#91;US4&#93; Implement locked basis and exact resolver in src/lib/commissions/posting.ts using src/lib/commissions/engine/salary-thresholds.ts per data-model.md Pool.salaryBasis. | X-PAYROLL-032-T034 |
| [032:T035](../../../../specs/032-salon-payroll/tasks.md#L83) | no | I | &#91;US4&#93; Unlock src/lib/commissions/rules.ts, verify src/lib/validation/schemas/commissions.ts and src/lib/commissions/versions.ts, update src/components/commissions/{plan-body.ts,plan-rule-editor.tsx} and messages/{ar,en}/commissions.json. Re-run T030–T033. | X-PAYROLL-032-T034 |

</details>


<details>
<summary>032 · Phase 7 — US5 · Private PDF (P2)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [032:T036](../../../../specs/032-salon-payroll/tasks.md#L91) | no | I | &#91;P&#93; &#91;US5&#93; Red own-only lists, foreign IDs, revoked grants, status, headers and multi-page bytes in src/app/api/__tests__/salary-slip-pdf.pglite.test.ts. | PAYROLL-032-T036 |
| [032:T037](../../../../specs/032-salon-payroll/tasks.md#L92) | no | I | &#91;P&#93; &#91;US5&#93; Red translated breakdown, PDF actions, long names and error recovery in src/components/payroll/__tests__/Payslip.test.tsx. | PAYROLL-032-T036 |
| [032:T038](../../../../specs/032-salon-payroll/tasks.md#L93) | no | I | &#91;US5&#93; Prove local font availability, licensing, Arabic shaping, embedding and deployment packaging before adopting PDFKit. Update package.json, package-lock.json and src/lib/payroll/pdf.ts for the proven renderer. Share sanitised projection in src/lib/payroll/payslip.ts. | PAYROLL-032-T036 |
| [032:T039](../../../../specs/032-salon-payroll/tasks.md#L94) | no | I | &#91;US5&#93; Align src/app/api/my/salary-slips/route.ts and src/app/api/my/salary-slips/&#91;id&#93;/route.ts. Add src/app/api/{salary-slips,my/salary-slips}/&#91;id&#93;/pdf/route.ts and wire src/app/c/&#91;slug&#93;/{hr,my}/salary-slips/&#91;id&#93;/page.tsx with messages/{ar,en}/staff.json. Re-run T036–T037. | PAYROLL-032-T036 |

</details>


<details>
<summary>032 · Phase 8 — Release checks</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [032:T040](../../../../specs/032-salon-payroll/tasks.md#L100) | no | P | Verify specs/032-salon-payroll/quickstart.md including both tenant deletion paths, races, PDF visual inspection, eight layouts per screen and existing src/app/api/__tests__/payroll-runs-attendance.pglite.test.ts. Run legacy payroll, 003 and 011–013 regressions. | X-PAYROLL-032-T040 |
| [032:T041](../../../../specs/032-salon-payroll/tasks.md#L101) | no | P | Verify drizzle/meta/_journal.json, clean generation and all four constitution gates. Record evidence in specs/032-salon-payroll/quickstart.md. Follow docs/pospay/PIPELINE.md for independent review, debate and GitHub Codex review. | X-PAYROLL-032-T040 |

</details>


<details>
<summary>033 · Phase 4 — US2 · Monthly payroll (P1, Track 2)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [033:T034](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L116) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T003 complete synthetic scale, 51 identities, transfer and controlled writer barriers in src/lib/payroll/test-support/fixtures.ts. (FR-006 FR-021 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 1). | X-SALQA-033-T034 |
| [033:T035](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L117) | yes | I | &#91;P&#93; &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T004 restore migration, tenant, composite FK, live uniqueness, history and cleanup tests in src/lib/db/__tests__/salon-payroll.pglite.test.ts. (FR-006 FR-021 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 1): final migration 0186_salon_payroll. | X-SALQA-033-T034 |
| [033:T036](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L118) | yes | I | &#91;P&#93; &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T005 capture all four exclusion failures, fresh permission and replay refusals through real routes in src/app/api/__tests__/salon-payroll-access.pglite.test.ts. (FR-006 FR-021 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 1). | X-SALQA-033-T034 |
| [033:T037](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L119) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; &#91;GATED: OQ-05&#93; 032 T006 integrate src/lib/db/schema.ts, drizzle/0186_salon_payroll.sql and drizzle/meta/0186_snapshot.json (both paths provisional per Draft PR #425 @ 662b8552 until PM assigns the final number under OQ-05; historical placeholder 0185 now claimed by Restaurant 019 in PR #429 ca49aa6b) and drizzle/meta/_journal.json. Relink prevId and advance when. Verify RLS, keys, checks and upgrade parity per data-model.md Run.branchId, data-model.md Run.reviewVersion, data-model.md Run.posting, data-model.md Slip.period, data-model.md Slip.evidence, data-model.md Slip.amounts, data-model.md Allocation.identity, data-model.md Allocation.amounts, data-model.md Allocation.releasedAt, data-model.md Recovery.identity, data-model.md Recovery.reversedAt, data-model.md Pool.salaryBasis. (FR-006 FR-009 FR-021) — Closed via PR #425 (81c2eb2cb, 032 Slice 1): the final slot is drizzle/0186_salon_payroll.sql with drizzle/meta/0186_snapshot.json; the provisional 0185 was never merged. | X-SALQA-033-T034 |
| [033:T038](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L120) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; &#91;GATED: OQ-05&#93; 032 T007 verify src/__tests__/tenant-isolation-inventory.test.ts, src/lib/billing/__tests__/delete-tenant-fk-coverage.pglite.test.ts, src/lib/billing/delete-tenant.ts and src/app/api/account/companies/route.ts with both deletion paths. (FR-021 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 1). | X-SALQA-033-T038 |
| [033:T039](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L121) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T008 test and complete fresh actor, lock order, abort, audit and separate creation/review replay in src/lib/payroll/__tests__/transaction.pglite.test.ts and src/lib/payroll/transaction.ts. Keep src/lib/branches/scope-coverage.ts strict and implement data-model.md PayrollReviewReceipt.slipChanges. (FR-006 FR-007 FR-021) — Closed via PR #425 (81c2eb2cb, 032 Slice 1). | X-SALQA-033-T038 |
| [033:T040](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L122) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T015 foundation portion, remove swallowed failures, preflight per-user live exclusions and month ends, reject empty runs and wire creation reservation in src/app/api/payroll-runs/route.ts. Require 032 T004 and 032 T005 green including one 35/35 run, then repeat after exact calculation integration per data-model.md PayrollRunReceipt.payload, data-model.md PayrollRunReceipt.httpStatus, data-model.md PayrollRunReceipt.cacheControl, data-model.md PayrollRunReceipt.reviewVersion, data-model.md PayrollRunReceipt.exclusionCodes. (FR-006 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 1). | X-SALQA-033-T038 |
| [033:T041](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L123) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; &#91;GATED: OQ-01&#93; 032 T008 prove all five supervised waits, release, rollback and revoked access in src/lib/payroll/__tests__/transaction-locks.pg.test.ts. Confirm real Jest exit. (FR-006 FR-021 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 1): src/lib/payroll/__tests__/transaction-locks.pg.test.ts 6/6 PASS on real PostgreSQL 18.4 in QA JOB #23 (8f912a221, 13.187s). | X-SALQA-033-T038 |
| [033:T042](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L124) | yes | I | &#91;P&#93; &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T009 reconcile src/lib/payroll/__tests__/period.pglite.test.ts with 013 paging, replacement, real transfer, hashes, rest days, revisions and effective overtime. Distinguish import failures from behaviour. (FR-007 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 1). | X-SALQA-033-T042 |
| [033:T043](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L125) | yes | I | &#91;P&#93; &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T010 reconcile src/lib/payroll/__tests__/monthly.test.ts with exact D1/D2 formula, caps, currencies, precision and overflow. (FR-007 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 1). | X-SALQA-033-T042 |
| [033:T044](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L126) | yes | I | &#91;P&#93; &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T011 cover roster, duplicate, input, individual and drift cases in src/app/api/__tests__/salon-payroll-draft.pglite.test.ts. (FR-006 FR-007) — Closed via PR #425 (81c2eb2cb, 032 Slices 2A and 2B). | X-SALQA-033-T042 |
| [033:T045](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L127) | yes | I | &#91;P&#93; &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T012 exercise confirmations, unavailable counts, warnings, exclusion explanations and retries in src/components/payroll/__tests__/Review.test.tsx. (FR-006 FR-007 FR-022) — Closed via PR #425 (81c2eb2cb, 032 Slices 2A and 2B). | X-SALQA-033-T042 |
| [033:T046](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L128) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T013 implement full preview and locked replacement in src/lib/payroll/period.ts using src/lib/leave/period-facts.ts and data-model.md Slip.evidence. (FR-007 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 1). | X-SALQA-033-T046 |
| [033:T047](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L129) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T014 implement calculateMonthlyPayroll and exact formulas in src/lib/payroll/compute-salary-slip.ts and src/lib/payroll/formula-engine.ts using data-model.md Slip.amounts. (FR-007 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 1). | X-SALQA-033-T046 |
| [033:T048](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L130) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T015 finish src/lib/payroll/draft.ts, src/lib/validation/schemas/hr.ts, src/app/api/payroll-runs/route.ts, src/app/api/salary-slips/route.ts and src/app/api/payroll-runs/&#91;id&#93;/review/route.ts. Register review C in src/lib/branches/scope-coverage.ts when created per data-model.md Run.branchId, data-model.md Run.reviewVersion, data-model.md Slip.period, data-model.md PayrollReviewReceipt.slipChanges. (FR-006 FR-007 FR-021) — Closed via PR #425 (81c2eb2cb, 032 Slices 2A and 2B). | X-SALQA-033-T046 |
| [033:T049](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L131) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T016 wire src/app/(dashboard)/hr/payroll-runs/page.tsx and src/app/c/&#91;slug&#93;/hr/payroll-runs/page.tsx with strict bodies, retry keys and scoped SDK controls. Remove client day counts for salon. (FR-006 FR-007 FR-022) — Closed via PR #425 (81c2eb2cb, 032 Slices 2A and 2B). | X-SALQA-033-T046 |
| [033:T050](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L132) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T016 expose protected details in src/app/api/payroll-runs/&#91;id&#93;/route.ts and src/app/api/salary-slips/&#91;id&#93;/route.ts, src/app/c/&#91;slug&#93;/hr/payroll-runs/&#91;id&#93;/page.tsx and src/app/c/&#91;slug&#93;/hr/salary-slips/page.tsx. Update src/components/leave/PayrollPendingItems.tsx and messages/ar/staff.json and messages/en/staff.json. Recheck 032 T009, 032 T010, 032 T011 and 032 T012. (FR-006 FR-007 FR-022) — Closed via PR #425 (81c2eb2cb, 032 Slices 2A and 2B). | X-SALQA-033-T050 |
| [033:T051](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L133) | yes | I | &#91;P&#93; &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T017, 032 T018, 032 T019 test allocation, carry, supplements, rounding, bank races and UI privacy in src/lib/payroll/__tests__/statements.pglite.test.ts, src/lib/payroll/__tests__/settlement.pg.test.ts and src/components/commissions/__tests__/payroll-allocation.test.tsx. (FR-008 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 3): src/lib/payroll/__tests__/statements.pglite.test.ts, src/lib/payroll/__tests__/settlement.pg.test.ts (4/4 PASS, QA JOB #23) and src/components/commissions/__tests__/payroll-allocation.test.tsx. | X-SALQA-033-T050 |
| [033:T052](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L134) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T020 integrate D3 selection at draft and submission-only claims with release in src/lib/payroll/statements.ts and src/lib/payroll/draft.ts per data-model.md Allocation.identity, data-model.md Allocation.amounts, data-model.md Allocation.releasedAt. (FR-008 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 3). | X-SALQA-033-T050 |
| [033:T053](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L135) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T021, 032 T022 guard src/app/api/salon-statements/&#91;id&#93;/pay/route.ts and src/lib/commissions/statements/pay.ts, src/lib/commissions/statements/read.ts and src/lib/commissions/statements/outstanding.ts. Exclude payroll-owned editions from payable results. Explain ownership in src/components/commissions/SalonStatementDetailScreen.tsx and src/components/commissions/StatementSettlement.tsx and messages/ar/commissions.json and messages/en/commissions.json. (FR-008 FR-022) — Closed via PR #425 (81c2eb2cb, 032 Slice 3). | X-SALQA-033-T050 |
| [033:T054](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L136) | yes | I | &#91;P&#93; &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T023 test D4 failures, OFF, ON zero, nonzero and reversal in src/lib/accounting/__tests__/salon-payroll.pglite.test.ts. (FR-009 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 4A). | X-SALQA-033-T054 |
| [033:T055](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L137) | yes | I | &#91;P&#93; &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T024, 032 T025 test lifecycle, instalments, invalid settings, paid cancellation and races in src/app/api/__tests__/salon-payroll-process.pglite.test.ts and src/lib/payroll/__tests__/process.pg.test.ts. (FR-007 FR-008 FR-009 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 4A): src/lib/payroll/__tests__/process.pg.test.ts 5/5 PASS on real PostgreSQL 18.4 (QA JOB #27, re-verified in JOB #30). | X-SALQA-033-T054 |
| [033:T056](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L138) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T026 implement recovery, reversal and cancellation guard in src/lib/payroll/recovery.ts and src/app/api/employee-advances/&#91;id&#93;/cancel/route.ts per data-model.md Recovery.identity, data-model.md Recovery.reversedAt. (FR-009) — Closed via PR #425 (81c2eb2cb, 032 Slice 4A). | X-SALQA-033-T054 |
| [033:T057](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L139) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T027 implement strict D4 validation before postIfEnabled, posting and reversal in src/lib/accounting/salon-payroll.ts per data-model.md Run.posting. (FR-009 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 4A). | X-SALQA-033-T054 |
| [033:T058](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L140) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T028 compose revalidation, allocation, recovery and posting atomically in src/lib/payroll/process.ts, src/app/api/payroll-runs/&#91;id&#93;/process/route.ts and src/app/api/payroll-runs/&#91;id&#93;/cancel/route.ts. (FR-007 FR-008 FR-009 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 4A). | X-SALQA-033-T058 |
| [033:T059](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L141) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T029 route single-member operations through src/app/api/salary-slips/&#91;id&#93;/submit/route.ts and src/app/api/salary-slips/&#91;id&#93;/cancel/route.ts. Wire src/app/c/&#91;slug&#93;/hr/payroll-runs/&#91;id&#93;/page.tsx and src/app/c/&#91;slug&#93;/hr/salary-slips/&#91;id&#93;/page.tsx with localised confirmation and rollback feedback in messages/ar/staff.json and messages/en/staff.json. (FR-009 FR-022) — Closed via PR #425 (81c2eb2cb, 032 Slice 4A). | X-SALQA-033-T058 |
| [033:T060](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L142) | yes | I | &#91;P&#93; &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T030, 032 T031 test Q3 plan validation and D5 first use, 590/620, zero, missing, corrections and privacy in src/app/api/__tests__/commission-plans.pglite.test.ts and src/lib/commissions/__tests__/salary-multiple.pglite.test.ts. (FR-010 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 4B): src/lib/commissions/__tests__/salary-multiple.pg.test.ts 3/3 PASS on real PostgreSQL 18.4 (QA JOB #32, 6.487s). | X-SALQA-033-T058 |
| [033:T061](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L143) | yes | I | &#91;P&#93; &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T032, 032 T033 prepare competing salary changes and editor round trips in src/lib/commissions/__tests__/salary-multiple.pg.test.ts, src/components/commissions/__tests__/plan-body.test.ts and src/components/commissions/__tests__/plan-rule-editor.test.tsx. (FR-010 FR-022) — Closed via PR #425 (81c2eb2cb, 032 Slice 4B). | X-SALQA-033-T058 |
| [033:T062](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L144) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T034 implement locked resolution in src/lib/commissions/posting.ts with src/lib/commissions/engine/salary-thresholds.ts per data-model.md Pool.salaryBasis. (FR-010 SC-003) — Closed via PR #425 (81c2eb2cb, 032 Slice 4B). | X-SALQA-033-T062 |
| [033:T063](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L145) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T035 enable only approved Q3 in src/lib/commissions/rules.ts, src/lib/validation/schemas/commissions.ts, src/lib/commissions/versions.ts, src/components/commissions/plan-body.ts and src/components/commissions/plan-rule-editor.tsx. Translate messages/ar/commissions.json and messages/en/commissions.json and recheck 032 T030, 032 T031, 032 T032 and 032 T033. (FR-010 FR-022) — Closed via PR #425 (81c2eb2cb, 032 Slice 4B). | X-SALQA-033-T062 |
| [033:T064](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L146) | yes | I | &#91;P&#93; &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; 032 T036, 032 T037 test own and HR boundaries, PDF headers, multi-page bytes, errors and actions in src/app/api/__tests__/salary-slip-pdf.pglite.test.ts and src/components/payroll/__tests__/Payslip.test.tsx. (FR-011 FR-021 SC-004) — Closed via PR #425 (81c2eb2cb, 032 Slice 5; OQ-07 offline PDF proof recorded 2026-12-24 in owner-questions.md). | X-SALQA-033-T062 |
| [033:T065](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L147) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; &#91;GATED: OQ-07&#93; 032 T038 implement the PDF proof and sanitised projection. Adopt pdfkit only after offline proof of Arabic TTF/OTF shaping, font embedding, bundled OFL licence text, mixed-direction text, page breaks and deployed packaging. Exclude Inter from PDFs unless the owner expressly permits it and its licence covers embedding and redistribution. Only failed 032 T038 proof may trigger a separate owner/PM decision to switch renderers. Record the exact approved font and OFL paths under public/fonts/ in specs/033-salon-phase4-e2e-closure/owner-questions.md and verify them in the deployed package. Only after proof update package.json, package-lock.json, src/lib/payroll/pdf.ts and src/lib/payroll/payslip.ts. (FR-011 SC-004) — Closed via PR #425 (81c2eb2cb, 032 Slice 5; OQ-07 offline PDF proof recorded 2026-12-24 in owner-questions.md). | X-SALQA-033-T062 |
| [033:T066](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L148) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; &#91;GATED: OQ-07&#93; 032 T039 align src/app/api/my/salary-slips/route.ts and src/app/api/my/salary-slips/&#91;id&#93;/route.ts. Create src/app/api/salary-slips/&#91;id&#93;/pdf/route.ts and src/app/api/my/salary-slips/&#91;id&#93;/pdf/route.ts before registering C and T in src/lib/branches/scope-coverage.ts. (FR-011 FR-021 SC-004) — Closed via PR #425 (81c2eb2cb, 032 Slice 5; OQ-07 offline PDF proof recorded 2026-12-24 in owner-questions.md). | X-SALQA-033-T066 |
| [033:T067](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L149) | yes | I | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; &#91;GATED: OQ-07&#93; 032 T039 replace print actions on src/app/c/&#91;slug&#93;/hr/salary-slips/&#91;id&#93;/page.tsx and src/app/c/&#91;slug&#93;/my/salary-slips/&#91;id&#93;/page.tsx. Verify bilingual projection parity and retry copy in messages/ar/staff.json and messages/en/staff.json. (FR-011 FR-022 SC-004) — Closed via PR #425 (81c2eb2cb, 032 Slice 5; OQ-07 offline PDF proof recorded 2026-12-24 in owner-questions.md). | X-SALQA-033-T066 |
| [033:T068](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L150) | yes | P | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; &#91;GATED: OQ-01&#93; &#91;GATED: OQ-05&#93; &#91;GATED: OQ-07&#93; 032 T040 execute specs/032-salon-payroll/quickstart.md, both deletions, 50 interleavings, legacy payroll and 003/011–013 regressions, eight layouts, document inspection and strict scope tests. Include src/app/api/__tests__/payroll-runs-attendance.pglite.test.ts and record results in docs/pospay/user-journeys/salon/stations/4.12-payroll-attendance-commission.md. (FR-006 FR-007 FR-008 FR-009 FR-010 FR-011 SC-003 SC-004 SC-010) — Completed 2026-12-27. The 4.12 matrix records the journeys, boundaries, access checks, deletions, regression suites, documents and eight layouts. JOB #73b ran all 52 interleavings on isolated PostgreSQL 18.7 at 1209ff84b, exceeding the minimum of 50. See execution history. | X-SALQA-033-T068 |
| [033:T069](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L151) | no | P | &#91;US2&#93; &#91;HOLD&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; &#91;GATED: OQ-01&#93; &#91;GATED: OQ-05&#93; &#91;GATED: OQ-07&#93; 032 T041 reconcile drizzle/meta/_journal.json, the PM-assigned equivalents of provisional drizzle/0186_salon_payroll.sql and drizzle/meta/0186_snapshot.json (provisional per Draft PR #425 @ 662b8552; historical placeholder 0185 now claimed by Restaurant 019 in PR #429 ca49aa6b), no-drift generation, gates, independent reviews and actual evidence in docs/pospay/user-journeys/salon/stations/4.12-payroll-attendance-commission.md. Cross-reference specs/032-salon-payroll/quickstart.md obligations 1:1. Verify all safeguards together before any operational merge. (FR-024 SC-003 SC-004 SC-012) — Partial 2026-12-25: PR #425 (81c2eb2cb) reconciled the journal and snapshot chain for 0186_salon_payroll (drizzle-kit check EXIT=0, QA JOB #32); GitHub CI 10/10 PASS on code head 753c01941f10a68d96e04c2981ef615891408a33; cross-family --read-only reviews per slice are recorded in docs/pospay/user-journeys/salon/stations/4.12-payroll-attendance-commission.md, and @codex review ran on PR #425 with its one finding fixed before merge. JOB #73b supplies the real PostgreSQL race receipt and fresh replay. JOB #74 confirms clean generation and JOB #75 verifies the upgrade on historical fixtures. Review evidence remains open. See 2026-12-27 evidence. | S-SALQA-033-T069 |

</details>

<a id="task12"></a>
### SAL-P12-BOOKS · 0 primary rows · [Walkthrough](#p12)

Shared scope under COMM, PAYROLL, DEP. Reconcile drawer, branch and vouchers on the integrated candidate. Confirm statement, advance and void effects exactly once.

<a id="task13"></a>
### SAL-P13-VIEW · 22 primary rows · [Walkthrough](#p13)


<details>
<summary>033 · Phase 6 — US4 · Station defects and missing evidence (P2, Track 4)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [033:T080](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L176) | yes | I | &#91;P&#93; &#91;US4&#93; Capture missing-plan guidance failure in src/lib/pos/__tests__/sale-refusal.test.ts and preserve generic fallback for unknown reasons. (FR-015 SC-006) — Closed via PR #408 (ba663bb0, PR 4). | X-SALQA-033-T078 |
| [033:T081](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L177) | yes | I | &#91;P&#93; &#91;US4&#93; Reproduce same-editor 409, concurrent change and late callback in src/app/c/&#91;slug&#93;/settings/staff/__tests__/scope-save.test.tsx and src/app/api/__tests__/staff-scope-version.pglite.test.ts. (FR-016 SC-006) — Closed via PR #408 (ba663bb0, PR 4). | X-SALQA-033-T078 |
| [033:T082](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L178) | yes | I | &#91;P&#93; &#91;US4&#93; Test branch guidance, share totals before blur and Arabic selection direction in src/components/pos/__tests__/PerformerPicker.test.tsx. (FR-015 FR-022 SC-006) — Closed via PR #408 (ba663bb0, PR 4). | X-SALQA-033-T082 |
| [033:T083](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L179) | yes | I | &#91;P&#93; &#91;US4&#93; Exercise reference correction, setup failures, labels, local time and denied actions in src/components/commissions/__tests__/settlement-feedback.test.tsx. (FR-017 SC-006) — Closed via PR #408 (ba663bb0, PR 4). | X-SALQA-033-T082 |
| [033:T084](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L180) | yes | I | &#91;P&#93; &#91;US4&#93; Cover seven-day start boundary, reversed dates and notice duplication in src/lib/leave/__tests__/preview.pglite.test.ts and src/components/leave/__tests__/PayrollPendingItems.test.tsx. (FR-018 SC-009) — Closed via PR #412 (c94a918c, PR 5). | X-SALQA-033-T082 |
| [033:T085](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L181) | yes | I | &#91;US4&#93; Implement remedies, sizes, precise replace/delete wording and accessible input in src/app/c/&#91;slug&#93;/hr/staff-documents/StaffFile.tsx with messages/ar/staff.json and messages/en/staff.json per data-model.md StaffUploadError.code. (FR-014 FR-022 SC-006) — Closed via PR #408 (ba663bb0, PR 4). | X-SALQA-033-T082 |
| [033:T086](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L182) | yes | I | &#91;US4&#93; Verify expiry language across src/app/api/account/notifications/route.ts and src/components/account/NotificationDropdown.tsx. If reproduced, add a failing locale regression in src/app/api/account/notifications/__tests__/expiry-locale.pglite.test.ts before correcting account-language selection. (FR-014 SC-006) — Closed via PR #408 (ba663bb0, PR 4). | X-SALQA-033-T086 |
| [033:T087](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L183) | yes | I | &#91;US4&#93; Map plan refusal in src/lib/pos/sale-refusal.ts and messages/ar/posCheckout.json and messages/en/posCheckout.json while retaining the financial refusal per data-model.md PosRefusal.code. (FR-015 SC-006) — Closed via PR #408 (ba663bb0, PR 4). | X-SALQA-033-T086 |
| [033:T088](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L184) | yes | I | &#91;US4&#93; Validate the editor version in src/lib/validation/schemas/users.ts and propagate the committed version through src/app/api/users/&#91;id&#93;/scope/route.ts, src/app/c/&#91;slug&#93;/settings/staff/UserScopeSection.tsx and src/app/c/&#91;slug&#93;/settings/staff/page.tsx with conflict protection per data-model.md StaffEdit.updatedAt. (FR-016 SC-006) — Closed via PR #408 (ba663bb0, PR 4). | X-SALQA-033-T086 |
| [033:T089](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L185) | yes | I | &#91;US4&#93; Profile src/app/c/&#91;slug&#93;/settings/staff/UserScopeSection.tsx, src/app/api/users/&#91;id&#93;/scope/route.ts, src/app/api/branches/route.ts and src/app/api/activities/route.ts before and after removing measured serial waits. Preserve access checks and parallelise independent reads only. Enforce p95 &lt;= 2.0 s over 30 warm openings per locale (sorted observation 29 &lt;= 2000 ms, down from &#126;14 s) per specs/033-salon-phase4-e2e-closure/quickstart.md §6 and retain eligibility checks. (FR-016 SC-007) — Closed 2026-12-25 in QA JOB #37c (f35188d63, e2e/tests/salon/stations-48-410-t089.spec.ts): T089_EXIT=0, spec file 3/3 PASS (T089, T105, 4.8 Non-Device Gaps, 109.78s); T089 PASS on 50 staff, 2 branches and 30 warm openings per locale. ar: coldMs=771, p95Ms=281 ms; en: coldMs=306, p95Ms=341 ms; both &lt;= 2000 ms, down from about 14 s (per-route warm p95: ar scope 206, activities 201, branches 204; en scope 255, activities 243, branches 254). concurrent409Verified=true, T089_EGRESS_GUARD_TOTAL=0, PG_STAT_DATABASE_DEADLOCKS_FINAL=0. Code: PR #408 (ba663bb0a). | X-SALQA-033-T086 |
| [033:T090](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L186) | yes | I | &#91;US4&#93; Add translated eligibility help and live share validation in src/components/pos/PerformerPicker.tsx with messages/ar/pos.json and messages/en/pos.json. Verify RTL selection and preserve existing performer filtering. (FR-015 FR-022 SC-006 SC-007) — Closed via PR #408 (ba663bb0, PR 4). | X-SALQA-033-T090 |
| [033:T091](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L187) | yes | I | &#91;US4&#93; Coordinate the US2 writer, then fix reference state, accounting setup guidance, actor/time and amount labels in src/components/commissions/StatementSettlement.tsx and messages/ar/commissions.json and messages/en/commissions.json per data-model.md StatementSettlementError.code. (FR-017 SC-006) — Closed via PR #408 (ba663bb0, PR 4; note: 032 Payroll T053 co-touches StatementSettlement.tsx when 032 lands). | X-SALQA-033-T090 |
| [033:T092](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L188) | yes | I | &#91;US4&#93; Format cutoff in src/components/commissions/StatementApproval.tsx and hide unavailable controls in src/components/commissions/SalonStatementsScreen.tsx. Verify refusal then successful bank settlement on a configured salon. (FR-017 FR-022 SC-006) — Closed (code &amp; unit checks) via PR #408 (ba663bb0, PR 4; live integrated bank settlement walk stays in T108/T110). | X-SALQA-033-T090 |
| [033:T093](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L189) | yes | I | &#91;US4&#93; Align Arabic plurals and reversed-date feedback in messages/ar/staff.json, src/components/leave/MyLeave.tsx, src/components/leave/shared.tsx and src/lib/validation/schemas/leave.ts. Check parity in messages/en/staff.json. (FR-018 FR-022 SC-009) — Closed via PR #412 (c94a918c, PR 5). | X-SALQA-033-T090 |
| [033:T094](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L190) | yes | I | &#91;US4&#93; Align preview and submit in src/lib/leave/calendar.ts and src/lib/leave/requests.ts, deduplicate protection in src/components/leave/Overtime.tsx and verify zero and multi-slip counts in src/components/leave/PayrollPendingItems.tsx with US2. (FR-018 SC-009) — Closed via PR #412 (c94a918c, PR 5). | X-SALQA-033-T094 |
| [033:T095](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L191) | yes | I | &#91;US4&#93; &#91;HOLD&#93; &#91;GATED: OQ-01&#93; Run 010 AC20 in src/lib/staff-documents/__tests__/concurrency.pg.test.ts and record competing replacement, quota, scheduler and cleanup outcomes. (FR-014 SC-009) — Closed 2026-12-23: QA JOB #1 (93c428be, PG 18.7) src/lib/staff-documents/__tests__/concurrency.pg.test.ts 12/12 PASS (exit=0, 37.37s, TEARDOWN_OK=True). | X-SALQA-033-T094 |
| [033:T096](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L192) | yes | I | &#91;US4&#93; &#91;HOLD&#93; &#91;GATED: OQ-01&#93; &#91;GATED: OQ-11&#93; Walk the 15 outstanding checks and separate 010 AC3 and 010 AC4 fixes in docs/pospay/user-journeys/salon/stations/4.13-staff-file.md including 010 AC5 today and 010 AC23 LTR 390/820 and both 1024 directions. (FR-014 SC-006 SC-009 SC-010) — Closed: QA JOB #35e (55dd9ed62162ebc43ea607a7a00e69bacc1691d0, 188 migrations, BUILD_ID=6TX0e0ovriwXVRk5iPJa9) e2e/tests/salon/staff-file-t096.spec.ts 2/2 PASS; the staff-file screen also passed in all 8 viewports of QA JOB #37c. | X-SALQA-033-T094 |
| [033:T097](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L193) | yes | I | &#91;US4&#93; Complete global account notices, branch transfer, published shifts and every remaining lines 144–151 scenario in docs/pospay/user-journeys/salon/stations/4.9-leave-overtime.md. (FR-018 SC-009) — Closed: QA JOB #35e (55dd9ed62) e2e/tests/salon/leave-overtime-t097.spec.ts 8/8 PASS (global notices, branch-scoped manager isolation and transfer, ROSTER_CHANGED / LEAVE_COVERED, cross-year split, overtime versus leave, role deny and revocation, two-approver race 200 / 409, multi-slip pending counts). | X-SALQA-033-T094 |
| [033:T098](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L194) | yes | I | &#91;US4&#93; Wire check:attendance-bundle in package.json to scripts/check-attendance-bundle.mjs, run the instrumented webpack build and verify src/__tests__/attendance-bundle.test.ts and capture 011 T096 and 011 SC-013 evidence per data-model.md ClosureEvidence.bundleStats. (FR-019 SC-009) — Closed 2026-12-23: wired in PR #412 (c94a918c), next build --webpack unblocked by PR #436 (9ab510da); QA JOB #20b (9ab510da, BUILD_EXIT=0, 480.83s, BUILD_ID=QaxpCfJkQN1HPtek-wh1M, .next/attendance-stats.json=158041234 bytes, Deferred jsqr chunks &#91; 7394 &#93;, totalChunks=1485, initialChunks=1403, jsqrChunkIds=&#91;7394&#93;, files=&#91;"static/chunks/c3f3c0c6.5bc26992d9d2cdc0.js"&#93;, initial=false, initialChunksContainingJsqrCount=0, zeroInitialJsqrOwnership=true, allDeferredImportOnly=true, sole active non-self reason import() from ./src/components/attendance/AttendanceScanner.tsx, src/__tests__/attendance-bundle.test.ts 8/8 PASS 4.819s); re-confirmed in JOB #21c (BUILD_ID=P7IjWs9vLoNI5RP-ramFM). | X-SALQA-033-T098 |
| [033:T099](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L195) | yes | I | &#91;US4&#93; Implement the structured timing evidence collector and template in src/lib/attendance/test-support/real-device-timing-evidence.ts per data-model.md ClosureEvidence.realDeviceTiming. Capture action, device family, OS/browser, build SHA, eligible denominator, individual durations, pass/fail against 10 s, success share by cohort for 011 SC-001 and native/fallback observations for 011 SC-013. Exclude personal and sensor data. (FR-019 SC-008) — Closed via PR #412 (c94a918c, src/lib/attendance/test-support/real-device-timing-evidence.ts + tests). | X-SALQA-033-T098 |
| [033:T102](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L198) | yes | I | &#91;US4&#93; &#91;HOLD&#93; &#91;GATED: OQ-08&#93; Obtain read-only Ops evidence of effective production role/session statement_timeout, record source, value, coverage and any formal PM/Ops override in specs/033-salon-phase4-e2e-closure/owner-questions.md and test 5000 ms locks, 15000 ms statements, certified tighter limits, buffer exclusion, unchanged timeout behaviour for unrelated deposit writers per C4 in contracts/closure-contracts.md, and SQLSTATE 57014/55P03 in src/lib/appointments/booking/__tests__/timeout.test.ts. (FR-020 SC-009) — Closed 2026-12-23: OQ-08 read-only Ops prod check recorded in owner-questions.md; timeout.test.ts shipped in PR #412 (c94a918c). | X-SALQA-033-T101 |
| [033:T103](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L199) | yes | I | &#91;US4&#93; &#91;HOLD&#93; &#91;GATED: OQ-08&#93; For create/change in src/lib/appointments/booking/http.ts, keep SET LOCAL lock_timeout = '5000ms' and exclude buffer from both settings. Ops must check the effective production role/session statement_timeout and its source read-only. Add SET LOCAL statement_timeout = '15000ms' scoped solely to eligible 4.10 booking create/change transactions (per C4, do not broaden setBookingLockTimeout for unrelated deposit writers or buffer) unless PM/Ops formally certify and record an override covering all eligible writers with an equal or tighter positive production deadline (1–15000 ms). Implement and verify both settings against T102 per data-model.md BookingTransaction.lockTimeoutMs, data-model.md BookingTransaction.statementTimeoutMs. (FR-020 SC-009) — Closed 2026-12-23: SET LOCAL lock_timeout='5000ms' + statement_timeout='15000ms' shipped in PR #412 (c94a918c); buffer is excluded from both timeouts, while unrelated deposit writers (agreeDeposit / underGatewayDepositLock) retain SET LOCAL lock_timeout = '5000ms' only (no statement_timeout, per C4); unbounded prod statement_timeout=0 confirmed via OQ-08. | X-SALQA-033-T101 |

</details>

<a id="task14"></a>
### SAL-P14-DAY · 10 primary rows · [Walkthrough](#p14)


<details>
<summary>033 · Phase 7 — US5 · Integrated acceptance and handover (P3, Track 5)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [033:T106](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L209) | yes | I | &#91;US5&#93; Implement e2e/salon-closure.config.ts with isolated app and browser, fail-closed target checks, no server reuse, local mocks only, one worker and explicit attendance and salon suite discovery. (FR-021 FR-023 SC-011) — Closed via PR #422 (2b558897), hardened across PRs #430/#431/#432/#433/#434/#438/#440 (c6ad6885), and live-proven in QA JOB #28 (3/3 PASS, 24/24 viewports PASS, TEARDOWN_OK=True). | X-SALQA-033-T106 |
| [033:T107](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L210) | yes | I | &#91;US5&#93; Build e2e/tests/salon/fixtures.ts for two companies with two branches each, restricted roles, distinct fresh datasets per layout and immutable control-company snapshots. Verify denial paths before the positive journey. (FR-021 FR-023 SC-011) — Closed via PR #422 (2b558897), hardened across PRs #430/#431/#432/#433/#434/#438/#440 (c6ad6885), and live-proven in QA JOB #28 (3/3 PASS, 24/24 viewports PASS, TEARDOWN_OK=True). | X-SALQA-033-T106 |
| [033:T108](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L211) | yes | I | &#91;US5&#93; Implement the connected Item 22 sequence in e2e/tests/salon/phase4-closure.spec.ts including all stations, scoped denials, POS customer creation, loyalty, gift-card activation and redemption, bank success, payroll and PDFs. Assert every money invariant in specs/033-salon-phase4-e2e-closure/quickstart.md §7. (FR-012 FR-013 FR-021 FR-023 SC-005 SC-011) — Closed via PR #453 (30caea985) and PR #470 (f35188d63; hrSlipPeriodBdi locator and PDF /Title parser, e2e/tests/salon/phase4-closure.spec.ts only). Executed in QA JOB #37c: see T110. | X-SALQA-033-T106 |
| [033:T109](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L212) | yes | I | &#91;US5&#93; Add keyboard, 44 px, overflow, scrollable columns, Gregorian dates, currency and RTL checks in e2e/tests/salon/layout.ts. For 4.11 deposit surfaces enforce 016 FR-015 targets &gt;=44 x 44 px at 390, 820, 1024 and 1440 px in both ar and en. Elsewhere apply Constitution V (&gt;=44 px below 1024 px) or the stronger originating contract. Capture sanitised evidence with data-model.md ClosureEvidence.baselineSha, data-model.md ClosureEvidence.viewports. (FR-022 SC-010) — Closed via PR #422 (2b558897), hardened across PRs #430/#431/#432/#433/#434/#438/#440 (c6ad6885), and live-proven in QA JOB #28 (3/3 PASS, 24/24 viewports PASS, TEARDOWN_OK=True). | X-SALQA-033-T106 |
| [033:T110](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L213) | yes | I | &#91;US5&#93; &#91;HOLD&#93; &#91;GATED: OQ-01&#93; &#91;GATED: OQ-02&#93; &#91;GATED: OQ-03&#93; &#91;GATED: OQ-04&#93; &#91;GATED: OQ-05&#93; &#91;GATED: OQ-06&#93; &#91;GATED: OQ-07&#93; &#91;GATED: OQ-08&#93; &#91;GATED: OQ-09&#93; &#91;GATED: OQ-10&#93; &#91;GATED: OQ-11&#93; &#91;GATED: OQ-12&#93; Reconfirm approved MyFatoorah, Tap and UPayments in-process or loopback bindings, credential absence and blocked egress per specs/033-salon-phase4-e2e-closure/quickstart.md §1. After US1–US4 merge, execute e2e/tests/salon/phase4-closure.spec.ts on the final product SHA across all eight layouts, diff tenant B and audit outbound activity. (FR-021 FR-022 FR-023 SC-010 SC-011) — Closed 2026-12-25 on the final product SHA f35188d6341b56154f2dcb367241e263432f5f76 (PR #470). Build: QA JOB #37b on 6d9d6c60d8a67836014073f3155d62d9b90f16b6 (BUILD_EXIT=0, 639.28s, BUILD_ID=RIqMsoFCyeCz6HituHrpz, ATT_STATS_BYTES=157037109, Deferred jsqr chunks &#91; 10153 &#93;, CHECK_ATTENDANCE_BUNDLE_EXIT=0, START_BUILD_GATEWAY_ORIGIN_OK=True); 6d9d6c60d..f35188d63 changes e2e/tests/salon/phase4-closure.spec.ts only. Run: QA JOB #37c on pospay-qa-pg18-job37c-t110 (PostgreSQL 18.7, 189 migrations 0000..0188): PW_EXIT=0, passed=9, failed=0, skipped=0 (369.35s), generatedAt=2026-12-25T01:37:14.334Z; 8 viewports (390/820/1024/1440 in ar and en) × 7 screens (service-appointments, pos-daily-summary, hr-payroll-runs, hr-payroll-run-detail, hr-salary-slip-detail, my-salary-slip-detail, staff-file) = 56/56 PASS (anyFailed=&#91;&#93;); controlCompanyUnchanged=true (Tenant B diff 0), zeroExternalEgress=true, FORBIDDEN_LIVE_CRED_COUNT=0, EGRESS_GUARD_TOTAL=0, PG_STAT_DATABASE_DEADLOCKS=0, PG_DOCKER_LOG_DEADLOCK_HITS=0, PW_DEADLOCK_HITS=0, TEARDOWN_OK=True. Per-viewport figures are in salon-phase4-item22-evidence.json. | X-SALQA-033-T110 |
| [033:T111](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L214) | yes | I | &#91;US5&#93; Replace obsolete station absence claims and record all five baseline P2 verdicts, remaining P3 results, item/sales target remeasurements and financial evidence in docs/pospay/user-journeys/salon/baseline.md. Cross-index both station receipts per closure contracts. (FR-024 SC-012) — Done 2026-12-25 in this documentation-only change: docs/pospay/user-journeys/salon/baseline.md records the tested SHA, all five baseline P2 verdicts, the P3 status, the touch-target and currency remeasure state, the connected-day figures, and links to both station receipts and the OQ-10 archive. | X-SALQA-033-T110 |
| [033:T112](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L215) | yes | I | &#91;P&#93; &#91;US5&#93; Reconcile docs/pospay/user-journeys/salon/stations/4.7-qr-attendance.md, docs/pospay/user-journeys/salon/stations/4.8-location-shifts-lateness.md and docs/pospay/user-journeys/salon/stations/4.9-leave-overtime.md against final evidence. Capture docs/pospay/user-journeys/salon/stations/img/4.7/. (FR-024 SC-012) — Done 2026-12-25 in this documentation-only change. All three records now carry the tested SHA and a closure section. 4.7: the JOB #29 defects closed in JOB #35e (10/10 PASS), the bundle proof on the final build in JOB #37b, the OQ-10 archive, and 011 AC23 recorded as superseded by 012 FR-008 and 012 FR-009. 4.8: JOB #37c non-device gaps PASSED and the 150 m accuracy rule. 4.9: JOB #35e (T097 8/8 PASS). img/4.7/ holds 3 screenshots from the OQ-10 session. Items that still have no run receipt are listed in each record. | X-SALQA-033-T110 |
| [033:T113](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L216) | yes | I | &#91;P&#93; &#91;US5&#93; Reconcile docs/pospay/user-journeys/salon/stations/4.10-appointments-per-staff.md and docs/pospay/user-journeys/salon/stations/4.11-waitlist-deposit-noshow.md, including corrected refund terms and docs/pospay/user-journeys/salon/stations/img/4.11/ evidence. (FR-024 SC-012) — Done 2026-12-25 in this documentation-only change. 4.10 carries the JOB #37b build and the JOB #37c receipts (T105 PASSED; stations-48-410-t089.spec.ts 3/3 PASS including T089, T105, 4.8 Non-Device Gaps), closes OQ-08, T104 and the open T105 rows, and lists what remains outside T105. 4.11 carries the tested SHA, the connected run and the 016 T075 checks, restates the refund terms (routine methods cash, Wamd and bank transfer; migration 0182_service_deposits) and lists the remaining matrix cells. 3 screenshots are in img/4.11/. | X-SALQA-033-T110 |
| [033:T114](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L217) | yes | I | &#91;P&#93; &#91;US5&#93; Reconcile docs/pospay/user-journeys/salon/stations/4.12-payroll-attendance-commission.md and docs/pospay/user-journeys/salon/stations/4.13-staff-file.md, adding sanitised docs/pospay/user-journeys/salon/stations/img/4.12/ and docs/pospay/user-journeys/salon/stations/img/4.13/ evidence. (FR-024 SC-012) — Done 2026-12-25 in this documentation-only change. 4.12 and 4.13 carry the tested SHA, the JOB #37c receipts (32/32 payroll screen layouts, staff-file 8/8) and sanitised screenshots in img/4.12/ (6) and img/4.13/ (2). 4.12 records NO_SALARY -&gt; 409 as merged in PR #448 and maps 032 T040 / 032 T041 line by line: 032 T040 and 032 T041 both partial (matching T068/T069 &#91; &#93;). 4.13 maps all 23 acceptance criteria to evidence; criterion 14 rests on the first walk only. | SALQA-033-T114 |
| [033:T115](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L218) | yes | I | &#91;US5&#93; Update docs/pospay/handoff/04-SALON.md with the 17-file recovery baseline, 27-file comparison, decisions, actual results, final SHA and remaining holds. Cross-index both station receipts and reconcile T111–T114. Flag the weaker review wording at docs/pospay/handoff/DELIVERY-PIPELINE.md:27 for a separate handover documentation sync. (FR-024 SC-012) — Done 2026-12-25 in this documentation-only change: docs/pospay/handoff/04-SALON.md carries the 17-file and 27-path recovery outcomes, the decisions, the QA receipts, the final SHA, the open items and the follow-ups, and cross-indexes both station receipts. docs/pospay/handoff/DELIVERY-PIPELINE.md:27 is flagged there for a separate handover documentation sync and was not edited. | SALQA-033-T114 |

</details>

<a id="task15"></a>
### SAL-P15-PHONE · 2 primary rows · [Walkthrough](#p15)


<details>
<summary>033 · Phase 6 — US4 · Station defects and missing evidence (P2, Track 4)</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [033:T100](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L196) | no | P | &#91;US4&#93; &#91;HOLD&#93; &#91;GATED: OQ-10&#93; Use T099 (src/lib/attendance/test-support/real-device-timing-evidence.ts) to execute 011 T097 e2e/tests/attendance/salon-qr-attendance.spec.ts and real iPhone Safari and Android native/fallback, location and timing checks. Record separate 011 SC-001 and 012 SC-001 clocks from specs/011-salon-qr-attendance/quickstart.md and specs/012-salon-location-shifts-lateness/quickstart.md plus 011 SC-013 observations per data-model.md ClosureEvidence.realDeviceTiming. (FR-019 SC-008) — Partial 2026-12-25 (OQ-10): QA JOB #35e (55dd9ed62) e2e/tests/attendance/salon-qr-attendance.spec.ts 10/10 PASS. Real-device archive oq10-evidence-final-a20fbef.json (5372 bytes) at build a20fbefc76543bd9047ca29b81acf0934c2fc44f (PR #467): validateRealDeviceTimingEvidence returned {"ok":true,"errors":&#91;&#93;}, 0 PII or GPS hits; 011-SC-001: 4/4 successful punches recorded (server latency 107–306ms); 012-SC-001: 81 successful punches recorded against the 80-trial minimum (iphone_safari clock_in 21/21, others 20/20; server latency 89–424ms). Verified on the real devices: the 85 punches on a20fbefc7, the camera and location refusals (403 OUTSIDE_AREA; camera permission denied shows 3 buttons only) and the native-versus-fallback proof (011-SC-013 deferred chunk d0f5a89a.29626bec34d15f52.js). Unverified: armed phone-side end-to-end timing for 011-SC-001, 012-SC-001 and 033 SC-008. timerMode: "server_only_unarmed" on all 85 recorded trials, so the 89–424ms figures are server-side request durations only, not a client clock from presenting the code. validateRealDeviceTimingEvidence ok=true validates the JSON schema and shape of those server-only durations, not an armed client stopwatch, so T100 stays partial &#91; &#93;. The 2026-12-27 owner decision defers timing to pre-launch and keeps this hold in place. | X-SALQA-033-T100 |
| [033:T101](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L197) | yes | I | &#91;US4&#93; &#91;HOLD&#93; &#91;GATED: OQ-10&#93; Reconcile 011 T101 and 011 AC23 superseded by 012 FR-008 and 012 FR-009 in docs/pospay/user-journeys/salon/stations/4.7-qr-attendance.md. Repeat 4.8 policy, touch, missing profile, shifts and lateness checks in docs/pospay/user-journeys/salon/stations/4.8-location-shifts-lateness.md. (FR-019 SC-008 SC-009) — Closed (OQ-10): 011-SC-013 deferred chunk static/chunks/d0f5a89a.29626bec34d15f52.js (iphone_safari=1, android=0, fallbackLoadedOnNativeSuccess: false), and QA JOB #37b reports deferred jsqr chunk 10153; refusals on device: 403 OUTSIDE_AREA (2026-12-24T22:50:03.736Z; screenshot v4 shifted 5 km, v5 restored) and camera permission denied (3 buttons only). Owner decision 2026-12-24 (012-Q2-AMEND, PR #467 a20fbefc7): indoor accuracy gate 150m. QA JOB #37c 4.8 Non-Device Gaps PASSED (29565ms: dubaiShift Asia/Dubai UTC+04:00, crossBranchConflict 409/409, replaceCancel, pastCorrections workedMinutes=460, clockOutAttempts=1). No attendance, QR or location file changed between a20fbefc7 and f35188d63. Station wording is reconciled under T112. | X-SALQA-033-T101 |

</details>

<a id="task16"></a>
### SAL-P16-GATE · 3 primary rows · [Walkthrough](#p16)


<details>
<summary>033 · Phase 8 — Polish and cross-cutting gates</summary>

| Source | Checked | Signal | Work and recorded disposition | Units |
|---|---|---|---|---|
| [033:T116](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L230) | no | P | For each code PR before review verify candidate drift, journal and snapshot lineage in drizzle/meta/_journal.json and the candidate snapshot (drizzle/meta/0186_snapshot.json for payroll, provisional per Draft PR #425 @ 662b8552 until PM assigns the final number; historical placeholder 0185 now claimed by Restaurant 019 in PR #429 ca49aa6b). Run clean generation where applicable and all four gates in specs/033-salon-phase4-e2e-closure/quickstart.md. Record failures and reruns against exact heads. — Partial 2026-12-25: the candidate snapshot is drizzle/meta/0188_snapshot.json and the journal ends at 0188_customer_credit_tags_block; 0186_salon_payroll is the final PM-assigned slot (PR #425 81c2eb2cb). Numbering and snapshot chain passed on the final product SHA in QA JOB #37c (validate-migration-numbers.js EXIT=0, 189 files 0000..0188; drizzle-kit check EXIT=0, WARN_0188_COUNT=0), and every merged code PR passed the four CI gates. The original run omitted local generation under A1. JOB #78 verified zero drift on that revision in a separate 2026-12-27 replay. The earlier 2026-12-25 change was documentation-only and needed no generation. PR B, 2026-12-26: Local numbering now passes on 192 migrations (0000..0191, EXIT=0); this is not a drift check. JOB #74 subsequently verified clean generation on 1209ff84b. JOB #79 passed directly on 58570c48c with the helper files counted separately. JOB #80 verified the payroll candidate on 67ae67422. Preserve the earlier wrapper failure and the requirement for evidence before review. See 2026-12-27 evidence. | X-SALQA-033-T116 |
| [033:T117](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L231) | no | U | Apply docs/pospay/PIPELINE.md per candidate. Constitution VII requires no review for docs, 1 independent cross-family review for light and 2 independent cross-family reviews for medium. These are required review counts, distinct from correction-round limits. For heavy (money, security or tenancy), require a first independent cross-family review followed by cross-family debate (debate-review), at most 3 local rounds (more require the owner's explicit yes), then the GitHub Codex bot (@codex review). Keep reviews read-only. Require fixes, repeated gates, lead commit and latest-head CI and applicable bot disposition. Require PM merge authority and read-only Ops verification. Keep documentation-only checks distinct. — 2026-12-25: verified review steps on the merged code PRs are green CI, cross-family --read-only reviews before merge, PM merge, and @codex review dispositions on PR #425 (1 finding fixed before merge), PR #448 and PR #449; missing evidence: no separate debate-review is recorded for PR #425 (matching T069 and 4.12). The earlier documentation reconciliation separately tracked the coordinator’s review, ci-gate and PM disposition. PR B, reconciled 2026-12-27: Both independent reviews are matched to the original and follow-up revisions. The payroll debate requirement remains open. See 2026-12-27 evidence. | X-SALQA-033-T117 |
| [033:T118](../../../../specs/033-salon-phase4-e2e-closure/tasks.md#L232) | no | B | Audit final evidence against specs/033-salon-phase4-e2e-closure/spec.md and docs/pospay/handoff/04-SALON.md. Report failed, skipped or held items explicitly. Close Item 22 only after all release conditions pass. (FR-024 SC-011 SC-012) — Audit 2026-12-25 against spec.md and docs/pospay/handoff/04-SALON.md: the connected journey passed at f35188d6341b56154f2dcb367241e263432f5f76; in the connected suite no test failed or was skipped (failed=0, skipped=0). The earlier PowerShell attempt skipped the PG file because it unset TEST_PG_URL; the 2026-12-26 CLI receipt now verifies both genuine blank values fail closed. JOB #73b subsequently executed all 52 previously skipped payroll tests successfully. Held or partial items are reported in the status table and the handoff: T033, T069, T100, T116, T117. Station records also list items that have no run receipt yet (the handoff's Still open table). Item 22 is not declared closed while they stand; closing it needs their resolution or the owner's acceptance. See 2026-12-27 evidence. | SALQA-033-T118 |

</details>

<a id="units"></a>
## Execution queue and dependencies

389 units, 377 BACKLOG and 12 BLOCKED in the planning snapshot. Each unit appears once. The table includes checks without original task IDs. Roles are planned, not active leases. A shared phase may have zero primary units. Use the acceptance and source indices for cross-phase coverage. External package dependencies are recorded in the [project registry](../../../management/PROJECT-STATUS.json).

<a id="units0"></a>
#### 00 · SAL-P00-MAP · 10 units


<details>
<summary>Owners, priorities, original IDs, requirement joins and direct prerequisites</summary>

| Unit | Team / priority / type | State | Source tasks | Requirements | Needs |
|---|---|---|---|---|---|
| S-SALQA-033-T014 | T2 / P0 / hold | BLOCKED | 033:T014 | 033:FR-005, 033:SC-001 | — |
| SALQA-033-T006 | T2 / P0 / hold | BLOCKED | 033:T006 | — | — |
| SALQA-033-T013 | T2 / P0 / hold | BLOCKED | 033:T013 | 033:FR-005, 033:SC-001 | — |
| X-SALQA-033-T001 | T2 / P1 / verify | BACKLOG | 033:T001, 033:T002, 033:T003 | 033:FR-022 | — |
| X-SALQA-033-T004 | T2 / P1 / investigate | BACKLOG | 033:T004 | — | — |
| X-SALQA-033-T005 | T2 / P1 / verify | BACKLOG | 033:T005 | — | — |
| X-SALQA-033-T007 | T2 / P1 / investigate | BACKLOG | 033:T007 | — | — |
| X-SALQA-033-T008 | T2 / P1 / verify | BACKLOG | 033:T008 | — | — |
| X-SALQA-033-T009 | T2 / P1 / hold | BLOCKED | 033:T009 | — | — |
| X-SALQA-033-T010 | T2 / P1 / verify | BACKLOG | 033:T010, 033:T011, 033:T012 | 033:FR-017, 033:FR-024, 033:SC-008 | — |

</details>

<a id="units1"></a>
#### 01 · SAL-P01-ACCESS · 0 units

Shared verification under SALQA, HR. See [phase](#p01).

<a id="units2"></a>
#### 02 · SAL-P02-CAT · 0 units

Shared verification under BOOK, COMM. See [phase](#p02).

<a id="units3"></a>
#### 03 · SAL-P03-FILE · 51 units


<details>
<summary>Owners, priorities, original IDs, requirement joins and direct prerequisites</summary>

| Unit | Team / priority / type | State | Source tasks | Requirements | Needs |
|---|---|---|---|---|---|
| REQ-HR-010-FR-001 | PM / P1 / investigate | BACKLOG | — | 010:FR-001, 010:FR-002, 010:FR-003, 010:FR-004, 010:FR-005, 010:FR-006 | — |
| REQ-HR-010-FR-007 | PM / P1 / investigate | BACKLOG | — | 010:FR-007, 010:FR-008, 010:FR-009, 010:FR-010, 010:FR-011, 010:FR-012 | — |
| REQ-HR-010-FR-013 | PM / P1 / investigate | BACKLOG | — | 010:FR-013, 010:FR-014, 010:FR-015, 010:FR-016, 010:FR-017, 010:FR-018 | — |
| REQ-HR-010-FR-019 | PM / P1 / investigate | BACKLOG | — | 010:FR-019, 010:FR-020, 010:FR-021, 010:FR-022, 010:FR-023, 010:FR-024 | — |
| REQ-HR-010-FR-025 | PM / P1 / investigate | BACKLOG | — | 010:FR-025, 010:FR-027, 010:FR-028, 010:FR-030, 010:FR-033, 010:FR-034 | — |
| REQ-HR-010-FR-026 | PM / P1 / investigate | BACKLOG | — | 010:FR-026, 010:FR-029 | — |
| REQ-HR-010-FR-031 | PM / P1 / investigate | BACKLOG | — | 010:FR-031, 010:FR-032, 010:FR-047 | — |
| REQ-HR-010-FR-035 | PM / P1 / investigate | BACKLOG | — | 010:FR-035, 010:FR-036, 010:FR-037, 010:FR-038, 010:FR-039, 010:FR-040 | — |
| REQ-HR-010-FR-041 | PM / P1 / investigate | BACKLOG | — | 010:FR-041, 010:FR-042, 010:FR-043, 010:FR-044, 010:FR-045, 010:FR-046 | — |
| REQ-HR-010-FR-048 | PM / P1 / investigate | BACKLOG | — | 010:FR-048, 010:FR-049, 010:FR-050, 010:FR-051, 010:FR-052, 010:FR-053 | — |
| REQ-HR-010-FR-054 | PM / P1 / investigate | BACKLOG | — | 010:FR-054, 010:FR-055, 010:FR-056, 010:FR-057, 010:FR-058, 010:FR-059 | — |
| REQ-HR-010-FR-060 | PM / P1 / investigate | BACKLOG | — | 010:FR-060, 010:FR-061, 010:FR-062, 010:SC-001, 010:SC-002, 010:SC-003 | — |
| REQ-HR-010-SC-004 | PM / P1 / investigate | BACKLOG | — | 010:SC-004, 010:SC-005, 010:SC-006, 010:SC-007, 010:SC-008, 010:SC-009 | — |
| REQ-HR-010-SC-010 | PM / P1 / investigate | BACKLOG | — | 010:SC-010, 010:SC-011 | — |
| X-HR-010-T001 | PM / P1 / investigate | BACKLOG | 010:T001, 010:T002 | — | — |
| X-HR-010-T016 | PM / P1 / investigate | BACKLOG | 010:T016 | — | — |
| X-HR-010-T037 | PM / P1 / investigate | BACKLOG | 010:T037 | 010:SC-001 | — |
| X-HR-010-T046 | PM / P1 / investigate | BACKLOG | 010:T046 | — | — |
| X-HR-010-T058 | PM / P1 / investigate | BACKLOG | 010:T058 | — | — |
| X-HR-010-T075 | PM / P1 / investigate | BACKLOG | 010:T075 | — | — |
| X-HR-010-T076 | PM / P1 / investigate | BACKLOG | 010:T076 | — | — |
| X-HR-010-T077 | T2 / P1 / investigate | BACKLOG | 010:T077, 010:T078 | — | — |
| X-HR-010-T079 | T2 / P1 / investigate | BACKLOG | 010:T079 | — | — |
| X-HR-010-T080 | PM / P1 / investigate | BACKLOG | 010:T080, 010:T081 | — | — |
| X-HR-010-T082 | PM / P1 / investigate | BACKLOG | 010:T082 | 010:SC-001, 010:SC-011 | — |
| X-HR-010-T083 | T2 / P1 / investigate | BACKLOG | 010:T083 | — | — |
| X-HR-010-T084 | T2 / P1 / investigate | BACKLOG | 010:T084 | — | — |
| HR-010-T003 | T2 / P2 / verify | BACKLOG | 010:T003 | — | — |
| HR-010-T025 | T2 / P2 / verify | BACKLOG | 010:T025 | — | — |
| HR-010-T034 | T2 / P2 / verify | BACKLOG | 010:T034, 010:T035, 010:T036 | — | — |
| HR-010-T043 | T2 / P2 / verify | BACKLOG | 010:T043, 010:T044, 010:T045 | — | — |
| HR-010-T067 | T2 / P2 / verify | BACKLOG | 010:T067, 010:T068 | — | — |
| HR-010-T085 | T2 / P2 / verify | BACKLOG | 010:T085 | — | — |
| X-HR-010-T004 | T2 / P2 / verify | BACKLOG | 010:T004, 010:T005, 010:T006, 010:T007 | — | — |
| X-HR-010-T008 | T2 / P2 / verify | BACKLOG | 010:T008 | — | — |
| X-HR-010-T009 | T2 / P2 / verify | BACKLOG | 010:T009, 010:T010, 010:T011, 010:T012 | — | — |
| X-HR-010-T013 | T2 / P2 / verify | BACKLOG | 010:T013, 010:T014, 010:T015 | — | — |
| X-HR-010-T017 | T2 / P2 / verify | BACKLOG | 010:T017, 010:T018, 010:T019, 010:T020 | — | — |
| X-HR-010-T021 | T2 / P2 / verify | BACKLOG | 010:T021, 010:T022, 010:T023, 010:T024 | — | — |
| X-HR-010-T026 | T2 / P2 / verify | BACKLOG | 010:T026, 010:T027, 010:T028, 010:T029 | — | — |
| X-HR-010-T030 | T2 / P2 / verify | BACKLOG | 010:T030, 010:T031, 010:T032, 010:T033 | — | — |
| X-HR-010-T038 | T2 / P2 / verify | BACKLOG | 010:T038, 010:T039, 010:T040, 010:T041 | — | — |
| X-HR-010-T042 | T2 / P2 / verify | BACKLOG | 010:T042 | — | — |
| X-HR-010-T047 | T2 / P2 / verify | BACKLOG | 010:T047, 010:T048, 010:T049, 010:T050 | — | — |
| X-HR-010-T051 | T2 / P2 / verify | BACKLOG | 010:T051 | — | — |
| X-HR-010-T052 | T2 / P2 / verify | BACKLOG | 010:T052, 010:T053, 010:T054, 010:T055 | — | — |
| X-HR-010-T056 | T2 / P2 / verify | BACKLOG | 010:T056, 010:T057 | — | — |
| X-HR-010-T059 | T2 / P2 / verify | BACKLOG | 010:T059, 010:T060, 010:T061, 010:T062 | — | — |
| X-HR-010-T063 | T2 / P2 / verify | BACKLOG | 010:T063, 010:T064, 010:T065, 010:T066 | — | — |
| X-HR-010-T069 | T2 / P2 / verify | BACKLOG | 010:T069, 010:T070, 010:T071, 010:T086 | — | — |
| X-HR-010-T072 | T2 / P2 / verify | BACKLOG | 010:T072, 010:T073, 010:T074 | — | — |

</details>

<a id="units4"></a>
#### 04 · SAL-P04-CLEAN · 31 units


<details>
<summary>Owners, priorities, original IDs, requirement joins and direct prerequisites</summary>

| Unit | Team / priority / type | State | Source tasks | Requirements | Needs |
|---|---|---|---|---|---|
| REQ-BOOK-015-FR-001 | PM / P1 / investigate | BACKLOG | — | 015:FR-001, 015:FR-002, 015:FR-003, 015:FR-004, 015:FR-005, 015:FR-006 | — |
| REQ-BOOK-015-FR-008 | PM / P1 / investigate | BACKLOG | — | 015:FR-008, 015:FR-009, 015:FR-010, 015:FR-013, 015:FR-014, 015:SC-001 | — |
| REQ-BOOK-015-SC-002 | PM / P1 / investigate | BACKLOG | — | 015:SC-002, 015:SC-003, 015:SC-004, 015:SC-005, 015:SC-006 | — |
| X-BOOK-015-T001 | T2 / P1 / investigate | BACKLOG | 015:T001, 015:T002 | 015:FR-013, 015:SC-006 | — |
| X-BOOK-015-T010 | T2 / P1 / investigate | BACKLOG | 015:T010 | 015:FR-006, 015:FR-013, 015:FR-014, 015:SC-002, 015:SC-004, 015:SC-006 | — |
| X-BOOK-015-T033 | T2 / P1 / investigate | BACKLOG | 015:T033 | 015:FR-011, 015:SC-005 | — |
| X-BOOK-015-T034 | PM / P1 / investigate | BACKLOG | 015:T034 | 015:FR-007, 015:FR-008, 015:FR-014, 015:SC-002, 015:SC-003, 015:SC-004 | — |
| X-BOOK-015-T039 | T2 / P1 / investigate | BACKLOG | 015:T039 | 015:FR-011, 015:SC-005 | — |
| X-BOOK-015-T040 | PM / P1 / investigate | BACKLOG | 015:T040 | 015:FR-006, 015:FR-014, 015:SC-002, 015:SC-004 | — |
| X-BOOK-015-T041 | T2 / P1 / investigate | BACKLOG | 015:T041, 015:T042 | 015:FR-012, 015:FR-013, 015:SC-004, 015:SC-006 | — |
| X-BOOK-015-T048 | T2 / P1 / investigate | BACKLOG | 015:T048 | 015:FR-012, 015:SC-004, 015:SC-006 | — |
| X-SALQA-033-T105 | T2 / P1 / verify | BACKLOG | 033:T105 | 033:FR-020, 033:FR-021, 033:SC-009, 033:SC-010 | — |
| BOOK-015-T024 | T2 / P2 / verify | BACKLOG | 015:T024 | 015:FR-001, 015:FR-011, 015:SC-001, 015:SC-004, 015:SC-005 | — |
| BOOK-015-T043 | T2 / P2 / verify | BACKLOG | 015:T043, 015:T044 | 015:FR-001, 015:FR-011, 015:SC-001, 015:SC-004, 015:SC-005 | — |
| BOOK-015-T045 | T2 / P2 / verify | BACKLOG | 015:T045, 015:T046 | 015:FR-007, 015:FR-014, 015:SC-002, 015:SC-004 | — |
| X-BOOK-015-T003 | T2 / P2 / verify | BACKLOG | 015:T003 | 015:FR-001, 015:FR-012, 015:FR-013, 015:SC-001, 015:SC-004, 015:SC-006 | — |
| X-BOOK-015-T004 | T2 / P2 / verify | BACKLOG | 015:T004, 015:T005, 015:T006, 015:T007 | 015:FR-006, 015:FR-012, 015:FR-013, 015:FR-014, 015:SC-002, 015:SC-004, 015:SC-006 | — |
| X-BOOK-015-T008 | T2 / P2 / verify | BACKLOG | 015:T008, 015:T009 | 015:FR-012, 015:SC-004, 015:SC-006 | — |
| X-BOOK-015-T011 | T2 / P2 / verify | BACKLOG | 015:T011, 015:T012, 015:T013, 015:T014 | 015:FR-001, 015:SC-001, 015:SC-004 | — |
| X-BOOK-015-T015 | T2 / P2 / verify | BACKLOG | 015:T015 | 015:FR-003, 015:FR-008, 015:FR-012, 015:SC-001, 015:SC-003, 015:SC-004, 015:SC-006 | — |
| X-BOOK-015-T016 | T2 / P2 / verify | BACKLOG | 015:T016, 015:T017, 015:T018 | 015:FR-001, 015:FR-011, 015:FR-012, 015:SC-001, 015:SC-004, 015:SC-005, 015:SC-006 | — |
| X-BOOK-015-T019 | T2 / P2 / verify | BACKLOG | 015:T019 | 015:FR-006, 015:FR-014, 015:SC-002, 015:SC-004 | — |
| X-BOOK-015-T020 | T2 / P2 / verify | BACKLOG | 015:T020, 015:T021, 015:T022, 015:T023 | 015:FR-001, 015:FR-003, 015:FR-006, 015:FR-007, 015:FR-008, 015:FR-011, 015:FR-012, 015:SC-001, 015:SC-002, 015:SC-003, 015:SC-004, 015:SC-005, 015:SC-006 | — |
| X-BOOK-015-T025 | T2 / P2 / verify | BACKLOG | 015:T025 | 015:FR-008, 015:SC-003 | — |
| X-BOOK-015-T026 | T2 / P2 / verify | BACKLOG | 015:T026 | 015:FR-006, 015:FR-014, 015:SC-002, 015:SC-004 | — |
| X-BOOK-015-T027 | T2 / P2 / verify | BACKLOG | 015:T027, 015:T028, 015:T029 | 015:FR-011, 015:SC-005 | — |
| X-BOOK-015-T030 | T2 / P2 / verify | BACKLOG | 015:T030 | 015:FR-007, 015:SC-004 | — |
| X-BOOK-015-T031 | T2 / P2 / verify | BACKLOG | 015:T031 | 015:FR-014, 015:SC-002, 015:SC-004 | — |
| X-BOOK-015-T032 | T2 / P2 / verify | BACKLOG | 015:T032 | 015:FR-011, 015:SC-005 | — |
| X-BOOK-015-T038 | T2 / P2 / verify | BACKLOG | 015:T038 | 015:FR-010, 015:FR-011, 015:SC-005 | — |
| X-BOOK-015-T047 | T2 / P2 / verify | BACKLOG | 015:T047, 015:T035, 015:T036, 015:T037 | 015:FR-010, 015:SC-005 | — |

</details>

<a id="units5"></a>
#### 05 · SAL-P05-HOLD · 35 units


<details>
<summary>Owners, priorities, original IDs, requirement joins and direct prerequisites</summary>

| Unit | Team / priority / type | State | Source tasks | Requirements | Needs |
|---|---|---|---|---|---|
| REQ-DEP-016-FR-001 | PM / P1 / investigate | BACKLOG | — | 016:FR-001, 016:FR-003, 016:FR-004, 016:FR-006, 016:FR-007, 016:FR-008 | — |
| REQ-DEP-016-FR-015 | PM / P1 / investigate | BACKLOG | — | 016:FR-015, 016:FR-016, 016:FR-017, 016:FR-021, 016:FR-029, 016:SC-001 | — |
| REQ-DEP-016-SC-002 | PM / P1 / investigate | BACKLOG | — | 016:SC-002, 016:SC-003, 016:SC-004, 016:SC-005, 016:SC-006, 016:SC-007 | — |
| REQ-DEP-016-SC-008 | PM / P1 / investigate | BACKLOG | — | 016:SC-008, 016:SC-009 | — |
| S-SALQA-033-T033 | T2 / P1 / hold | BLOCKED | 033:T033 | 033:FR-024, 033:SC-001, 033:SC-012 | — |
| X-DEP-016-T075 | T2 / P1 / investigate | BACKLOG | 016:T075, 016:T076 | 016:SC-001, 016:SC-002, 016:SC-003, 016:SC-004, 016:SC-005, 016:SC-006, 016:SC-007, 016:SC-008 | — |
| X-SALQA-033-T015 | T2 / P1 / verify | BACKLOG | 033:T015, 033:T016, 033:T017, 033:T018 | 033:FR-001, 033:FR-002, 033:FR-003, 033:FR-021, 033:SC-002 | — |
| X-SALQA-033-T019 | T2 / P1 / verify | BACKLOG | 033:T019, 033:T020, 033:T021, 033:T022 | 033:FR-001, 033:FR-002, 033:FR-003, 033:FR-004, 033:FR-021, 033:FR-022, 033:SC-001, 033:SC-002 | — |
| X-SALQA-033-T023 | T2 / P1 / verify | BACKLOG | 033:T023, 033:T024, 033:T025, 033:T026 | 033:FR-004, 033:FR-005, 033:SC-001 | — |
| X-SALQA-033-T027 | T2 / P1 / verify | BACKLOG | 033:T027, 033:T028, 033:T029, 033:T030 | 033:FR-001, 033:FR-002, 033:FR-003, 033:FR-004, 033:FR-005, 033:FR-021, 033:SC-001, 033:SC-002 | — |
| X-SALQA-033-T031 | T2 / P1 / verify | BACKLOG | 033:T031 | 033:FR-004, 033:SC-001 | — |
| X-SALQA-033-T032 | T2 / P1 / hold | BLOCKED | 033:T032 | 033:FR-001, 033:FR-002, 033:FR-003, 033:FR-004, 033:FR-005, 033:FR-015, 033:SC-001, 033:SC-002, 033:SC-009, 033:SC-010 | — |
| DEP-016-T001 | T2 / P2 / verify | BACKLOG | 016:T001, 016:T002, 016:T003, 016:T004 | — | — |
| DEP-016-T050 | T2 / P2 / verify | BACKLOG | 016:T050, 016:T051 | 016:FR-005, 016:FR-012, 016:FR-021, 016:FR-022, 016:FR-023, 016:FR-024 | — |
| X-DEP-016-T005 | T2 / P2 / verify | BACKLOG | 016:T005, 016:T006 | 016:FR-005, 016:FR-011, 016:FR-012, 016:FR-014, 016:FR-021 | — |
| X-DEP-016-T007 | T2 / P2 / verify | BACKLOG | 016:T007 | — | — |
| X-DEP-016-T008 | T2 / P2 / verify | BACKLOG | 016:T008, 016:T009, 016:T010, 016:T011 | — | — |
| X-DEP-016-T012 | T2 / P2 / verify | BACKLOG | 016:T012, 016:T013, 016:T014, 016:T015 | — | — |
| X-DEP-016-T016 | T2 / P2 / verify | BACKLOG | 016:T016, 016:T017, 016:T018, 016:T019 | 016:FR-009, 016:FR-011, 016:FR-012, 016:FR-014, 016:FR-025 | — |
| X-DEP-016-T020 | T2 / P2 / verify | BACKLOG | 016:T020 | 016:FR-005, 016:FR-012, 016:FR-028 | — |
| X-DEP-016-T021 | T2 / P2 / verify | BACKLOG | 016:T021, 016:T022, 016:T023, 016:T024 | 016:FR-026, 016:SC-002 | — |
| X-DEP-016-T025 | T2 / P2 / verify | BACKLOG | 016:T025, 016:T026, 016:T027, 016:T028 | 016:FR-003, 016:FR-004, 016:FR-005, 016:FR-010, 016:FR-011, 016:FR-012, 016:FR-026 | — |
| X-DEP-016-T029 | T2 / P2 / verify | BACKLOG | 016:T029, 016:T030, 016:T031, 016:T032 | 016:SC-008 | — |
| X-DEP-016-T033 | T2 / P2 / verify | BACKLOG | 016:T033, 016:T034, 016:T035, 016:T036 | 016:FR-005, 016:FR-006, 016:FR-010, 016:FR-011, 016:FR-012, 016:FR-025, 016:FR-027, 016:FR-028 | — |
| X-DEP-016-T037 | T2 / P2 / verify | BACKLOG | 016:T037, 016:T038, 016:T039, 016:T040 | 016:FR-009, 016:FR-010, 016:FR-011, 016:FR-014, 016:FR-018, 016:FR-028, 016:SC-005 | — |
| X-DEP-016-T041 | T2 / P2 / verify | BACKLOG | 016:T041 | 016:FR-005, 016:FR-009, 016:FR-018, 016:FR-028 | — |
| X-DEP-016-T042 | T2 / P2 / verify | BACKLOG | 016:T042, 016:T043, 016:T044, 016:T045 | 016:SC-007 | — |
| X-DEP-016-T046 | T2 / P2 / verify | BACKLOG | 016:T046, 016:T047, 016:T048, 016:T049 | 016:FR-004, 016:FR-013, 016:FR-014, 016:FR-021, 016:FR-022, 016:FR-023 | — |
| X-DEP-016-T052 | T2 / P2 / verify | BACKLOG | 016:T052, 016:T053, 016:T054, 016:T055 | 016:FR-008, 016:FR-016, 016:SC-003 | — |
| X-DEP-016-T056 | T2 / P2 / verify | BACKLOG | 016:T056, 016:T057, 016:T058, 016:T059 | 016:FR-005, 016:FR-008, 016:FR-011, 016:FR-012, 016:FR-016, 016:FR-020, 016:FR-025, 016:FR-027 | — |
| X-DEP-016-T060 | T2 / P2 / verify | BACKLOG | 016:T060, 016:T061, 016:T062, 016:T063 | 016:FR-007, 016:SC-004 | — |
| X-DEP-016-T064 | T2 / P2 / verify | BACKLOG | 016:T064, 016:T065 | 016:FR-007, 016:FR-017, 016:FR-020, 016:FR-025 | — |
| X-DEP-016-T066 | T2 / P2 / verify | BACKLOG | 016:T066, 016:T067, 016:T068, 016:T069 | 016:FR-001, 016:FR-002, 016:SC-001 | — |
| X-DEP-016-T070 | T2 / P2 / verify | BACKLOG | 016:T070, 016:T071 | 016:FR-001, 016:FR-002, 016:FR-012, 016:FR-013, 016:FR-019 | — |
| X-DEP-016-T072 | T2 / P2 / verify | BACKLOG | 016:T072, 016:T073, 016:T074 | 016:FR-014, 016:FR-015, 016:SC-005, 016:SC-006 | — |

</details>

<a id="units6"></a>
#### 06 · SAL-P06-GIFT · 3 units


<details>
<summary>Owners, priorities, original IDs, requirement joins and direct prerequisites</summary>

| Unit | Team / priority / type | State | Source tasks | Requirements | Needs |
|---|---|---|---|---|---|
| X-SALQA-033-T070 | T2 / P1 / verify | BACKLOG | 033:T070, 033:T071, 033:T072, 033:T073 | 033:FR-012, 033:FR-013, 033:SC-005 | — |
| X-SALQA-033-T074 | T2 / P1 / verify | BACKLOG | 033:T074, 033:T075, 033:T076, 033:T077 | 033:FR-012, 033:FR-013, 033:FR-021, 033:SC-005 | — |
| X-SALQA-033-T078 | T2 / P1 / verify | BACKLOG | 033:T078, 033:T079, 033:T080, 033:T081 | 033:FR-014, 033:FR-015, 033:FR-016, 033:FR-021, 033:FR-022, 033:SC-006, 033:SC-008 | — |

</details>

<a id="units7"></a>
#### 07 · SAL-P07-RULE · 0 units

Shared verification under COMM. See [phase](#p07).

<a id="units8"></a>
#### 08 · SAL-P08-NET · 33 units


<details>
<summary>Owners, priorities, original IDs, requirement joins and direct prerequisites</summary>

| Unit | Team / priority / type | State | Source tasks | Requirements | Needs |
|---|---|---|---|---|---|
| REQ-SALON-003-FR-001 | PM / P1 / investigate | BACKLOG | — | 003:FR-001, 003:FR-002, 003:FR-003, 003:FR-004, 003:FR-005, 003:FR-006 | — |
| REQ-SALON-003-FR-007 | PM / P1 / investigate | BACKLOG | — | 003:FR-007, 003:FR-008, 003:FR-009, 003:FR-010, 003:FR-011, 003:FR-012 | — |
| REQ-SALON-003-FR-013 | PM / P1 / investigate | BACKLOG | — | 003:FR-013, 003:FR-014, 003:FR-015, 003:FR-016, 003:FR-017, 003:FR-018 | — |
| REQ-SALON-003-FR-019 | PM / P1 / investigate | BACKLOG | — | 003:FR-019, 003:FR-020, 003:FR-021, 003:FR-022, 003:FR-023, 003:FR-024 | — |
| REQ-SALON-003-FR-025 | PM / P1 / investigate | BACKLOG | — | 003:FR-025, 003:FR-026, 003:FR-027, 003:FR-028, 003:FR-029, 003:FR-030 | — |
| REQ-SALON-003-FR-031 | PM / P1 / investigate | BACKLOG | — | 003:FR-031, 003:FR-032, 003:FR-033, 003:FR-034, 003:FR-035, 003:FR-036 | — |
| REQ-SALON-003-FR-037 | PM / P1 / investigate | BACKLOG | — | 003:FR-037, 003:FR-038, 003:FR-039, 003:FR-040, 003:FR-041, 003:FR-042 | — |
| REQ-SALON-003-FR-043 | PM / P1 / investigate | BACKLOG | — | 003:FR-043, 003:FR-044, 003:FR-045, 003:FR-046, 003:FR-047, 003:SC-001 | — |
| REQ-SALON-003-SC-002 | PM / P1 / investigate | BACKLOG | — | 003:SC-002, 003:SC-003, 003:SC-004, 003:SC-005, 003:SC-006, 003:SC-007 | — |
| REQ-SALON-003-SC-008 | PM / P1 / investigate | BACKLOG | — | 003:SC-008, 003:SC-009, 003:SC-010, 003:SC-011, 003:SC-012 | — |
| X-SALON-003-T001 | PM / P1 / investigate | BACKLOG | 003:T001, 003:T002 | — | — |
| X-SALON-003-T020 | T2 / P1 / investigate | BACKLOG | 003:T020 | — | — |
| X-SALON-003-T051 | T2 / P1 / investigate | BACKLOG | 003:T051 | — | — |
| X-SALON-003-T052 | PM / P1 / investigate | BACKLOG | 003:T052, 003:T053 | — | — |
| X-SALON-003-T054 | PM / P1 / investigate | BACKLOG | 003:T054, 003:T055 | — | — |
| X-SALON-003-T056 | PM / P1 / investigate | BACKLOG | 003:T056, 003:T057 | — | — |
| SALON-003-T003 | T2 / P2 / verify | BACKLOG | 003:T003 | — | — |
| X-SALON-003-T004 | T2 / P2 / verify | BACKLOG | 003:T004, 003:T005, 003:T006 | — | — |
| X-SALON-003-T007 | T2 / P2 / verify | BACKLOG | 003:T007, 003:T008, 003:T009, 003:T010 | — | — |
| X-SALON-003-T011 | T2 / P2 / verify | BACKLOG | 003:T011, 003:T012 | — | — |
| X-SALON-003-T013 | T2 / P2 / verify | BACKLOG | 003:T013, 003:T014, 003:T015 | — | — |
| X-SALON-003-T016 | T2 / P2 / verify | BACKLOG | 003:T016, 003:T017, 003:T018, 003:T019 | — | — |
| X-SALON-003-T021 | T2 / P2 / verify | BACKLOG | 003:T021, 003:T022, 003:T023, 003:T024 | — | — |
| X-SALON-003-T025 | T2 / P2 / verify | BACKLOG | 003:T025, 003:T026, 003:T027 | — | — |
| X-SALON-003-T028 | T2 / P2 / verify | BACKLOG | 003:T028, 003:T029, 003:T030, 003:T031 | — | — |
| X-SALON-003-T032 | T2 / P2 / verify | BACKLOG | 003:T032 | — | — |
| X-SALON-003-T033 | T2 / P2 / verify | BACKLOG | 003:T033, 003:T034, 003:T035, 003:T036 | — | — |
| X-SALON-003-T037 | T2 / P2 / verify | BACKLOG | 003:T037, 003:T038 | — | — |
| X-SALON-003-T039 | T2 / P2 / verify | BACKLOG | 003:T039, 003:T040, 003:T041 | — | — |
| X-SALON-003-T042 | T2 / P2 / verify | BACKLOG | 003:T042, 003:T043, 003:T044 | — | — |
| X-SALON-003-T045 | T2 / P2 / verify | BACKLOG | 003:T045, 003:T046, 003:T047 | — | — |
| X-SALON-003-T048 | T2 / P2 / verify | BACKLOG | 003:T048, 003:T049 | — | — |
| X-SALON-003-T050 | T2 / P2 / verify | BACKLOG | 003:T050 | — | — |

</details>

<a id="units9"></a>
#### 09 · SAL-P09-CLOCK · 114 units


<details>
<summary>Owners, priorities, original IDs, requirement joins and direct prerequisites</summary>

| Unit | Team / priority / type | State | Source tasks | Requirements | Needs |
|---|---|---|---|---|---|
| REQ-ATT-011-FR-001 | PM / P1 / investigate | BACKLOG | — | 011:FR-001, 011:FR-002, 011:FR-003, 011:FR-004, 011:FR-005, 011:FR-006 | — |
| REQ-ATT-011-FR-007 | PM / P1 / investigate | BACKLOG | — | 011:FR-007, 011:FR-008, 011:FR-009, 011:FR-010, 011:FR-011, 011:FR-012 | — |
| REQ-ATT-011-FR-013 | PM / P1 / investigate | BACKLOG | — | 011:FR-013, 011:FR-014, 011:FR-015, 011:FR-016, 011:FR-017, 011:FR-018 | — |
| REQ-ATT-011-FR-019 | PM / P1 / investigate | BACKLOG | — | 011:FR-019, 011:FR-020, 011:FR-021, 011:FR-022, 011:FR-023, 011:FR-024 | — |
| REQ-ATT-011-FR-025 | PM / P1 / investigate | BACKLOG | — | 011:FR-025, 011:FR-026, 011:FR-027, 011:FR-028, 011:FR-029, 011:FR-030 | — |
| REQ-ATT-011-FR-031 | PM / P1 / investigate | BACKLOG | — | 011:FR-031, 011:FR-032, 011:FR-033, 011:FR-034, 011:FR-035, 011:FR-036 | — |
| REQ-ATT-011-FR-037 | PM / P1 / investigate | BACKLOG | — | 011:FR-037, 011:FR-038, 011:FR-039, 011:FR-040, 011:FR-041, 011:FR-042 | — |
| REQ-ATT-011-FR-043 | PM / P1 / investigate | BACKLOG | — | 011:FR-043, 011:FR-044, 011:FR-045, 011:FR-046, 011:FR-047, 011:FR-048 | — |
| REQ-ATT-011-FR-049 | PM / P1 / investigate | BACKLOG | — | 011:FR-049, 011:FR-050, 011:FR-051, 011:FR-052, 011:FR-053, 011:FR-055 | — |
| REQ-ATT-011-FR-056 | PM / P1 / investigate | BACKLOG | — | 011:FR-056, 011:FR-057, 011:FR-058, 011:FR-059, 011:FR-060, 011:FR-061 | — |
| REQ-ATT-011-FR-062 | PM / P1 / investigate | BACKLOG | — | 011:FR-062, 011:FR-063, 011:FR-064, 011:FR-065, 011:FR-066, 011:FR-067 | — |
| REQ-ATT-011-FR-068 | PM / P1 / investigate | BACKLOG | — | 011:FR-068, 011:SC-001, 011:SC-002, 011:SC-003, 011:SC-004, 011:SC-005 | — |
| REQ-ATT-011-SC-006 | PM / P1 / investigate | BACKLOG | — | 011:SC-006, 011:SC-007, 011:SC-008, 011:SC-009, 011:SC-010, 011:SC-011 | — |
| REQ-ATT-011-SC-012 | PM / P1 / investigate | BACKLOG | — | 011:SC-012, 011:SC-013, 011:SC-014, 011:SC-015, 011:SC-016, 011:SC-017 | — |
| REQ-ATT-011-SC-018 | PM / P1 / investigate | BACKLOG | — | 011:SC-018, 011:SC-019 | — |
| REQ-ATT-012-FR-001 | PM / P1 / investigate | BACKLOG | — | 012:FR-001, 012:FR-002, 012:FR-003, 012:FR-004, 012:FR-005, 012:FR-006 | — |
| REQ-ATT-012-FR-007 | PM / P1 / investigate | BACKLOG | — | 012:FR-007, 012:FR-008, 012:FR-009, 012:FR-010, 012:FR-011, 012:FR-012 | — |
| REQ-ATT-012-FR-013 | PM / P1 / investigate | BACKLOG | — | 012:FR-013, 012:FR-014, 012:FR-015, 012:FR-016, 012:FR-017, 012:FR-018 | — |
| REQ-ATT-012-FR-019 | PM / P1 / investigate | BACKLOG | — | 012:FR-019, 012:FR-020, 012:FR-021, 012:FR-022, 012:FR-023, 012:FR-024 | — |
| REQ-ATT-012-FR-025 | PM / P1 / investigate | BACKLOG | — | 012:FR-025, 012:FR-026, 012:FR-027, 012:FR-028, 012:FR-029, 012:FR-030 | — |
| REQ-ATT-012-FR-031 | PM / P1 / investigate | BACKLOG | — | 012:FR-031, 012:FR-032, 012:FR-033, 012:FR-034, 012:FR-035, 012:FR-036 | — |
| REQ-ATT-012-FR-037 | PM / P1 / investigate | BACKLOG | — | 012:FR-037, 012:FR-038, 012:FR-039, 012:FR-040, 012:FR-041, 012:FR-042 | — |
| REQ-ATT-012-SC-001 | PM / P1 / investigate | BACKLOG | — | 012:SC-001, 012:SC-002, 012:SC-003, 012:SC-004, 012:SC-005, 012:SC-006 | — |
| REQ-ATT-012-SC-007 | PM / P1 / investigate | BACKLOG | — | 012:SC-007, 012:SC-008, 012:SC-009, 012:SC-010 | — |
| X-ATT-011-T001 | PM / P1 / investigate | BACKLOG | 011:T001 | — | — |
| X-ATT-011-T002 | T2 / P1 / investigate | BACKLOG | 011:T002 | — | — |
| X-ATT-011-T013 | PM / P1 / investigate | BACKLOG | 011:T013 | — | — |
| X-ATT-011-T026 | PM / P1 / investigate | BACKLOG | 011:T026 | — | — |
| X-ATT-011-T033 | PM / P1 / investigate | BACKLOG | 011:T033 | — | — |
| X-ATT-011-T034 | T2 / P1 / investigate | BACKLOG | 011:T034 | — | — |
| X-ATT-011-T044 | PM / P1 / investigate | BACKLOG | 011:T044 | — | — |
| X-ATT-011-T048 | PM / P1 / investigate | BACKLOG | 011:T048 | — | — |
| X-ATT-011-T053 | PM / P1 / investigate | BACKLOG | 011:T053 | — | — |
| X-ATT-011-T059 | PM / P1 / investigate | BACKLOG | 011:T059 | — | — |
| X-ATT-011-T069 | PM / P1 / investigate | BACKLOG | 011:T069 | — | — |
| X-ATT-011-T074 | PM / P1 / investigate | BACKLOG | 011:T074 | — | — |
| X-ATT-011-T078 | PM / P1 / investigate | BACKLOG | 011:T078 | — | — |
| X-ATT-011-T082 | PM / P1 / investigate | BACKLOG | 011:T082 | — | — |
| X-ATT-011-T087 | PM / P1 / investigate | BACKLOG | 011:T087 | — | — |
| X-ATT-011-T091 | PM / P1 / investigate | BACKLOG | 011:T091 | — | — |
| X-ATT-011-T093 | T2 / P1 / investigate | BACKLOG | 011:T093, 011:T094 | — | — |
| X-ATT-011-T095 | T2 / P1 / investigate | BACKLOG | 011:T095 | 011:SC-010 | — |
| X-ATT-011-T097 | T2 / P1 / investigate | BACKLOG | 011:T097 | 011:SC-001 | — |
| X-ATT-011-T098 | PM / P1 / investigate | BACKLOG | 011:T098, 011:T099 | — | — |
| X-ATT-011-T100 | PM / P1 / investigate | BACKLOG | 011:T100 | — | — |
| X-ATT-011-T101 | T2 / P1 / investigate | BACKLOG | 011:T101 | 011:SC-001, 011:SC-019 | — |
| X-ATT-011-T111 | PM / P1 / investigate | BACKLOG | 011:T111 | — | — |
| X-ATT-011-T120 | PM / P1 / investigate | BACKLOG | 011:T120 | 011:SC-007, 011:SC-016, 011:SC-019 | — |
| X-ATT-012-T002 | T2 / P1 / investigate | BACKLOG | 012:T002 | — | — |
| X-ATT-012-T012 | T2 / P1 / investigate | BACKLOG | 012:T012 | 012:FR-029, 012:SC-007 | — |
| X-ATT-012-T026a | T2 / P1 / investigate | BACKLOG | 012:T026a | 012:FR-007, 012:SC-001 | — |
| X-ATT-012-T050 | T2 / P1 / investigate | BACKLOG | 012:T050 | — | — |
| X-ATT-012-T057 | T2 / P1 / investigate | BACKLOG | 012:T057, 012:T058 | 012:FR-041, 012:SC-001, 012:SC-010 | — |
| X-ATT-012-T059 | T2 / P1 / investigate | BACKLOG | 012:T059 | 012:FR-037, 012:SC-007 | — |
| X-ATT-012-T060 | PM / P1 / investigate | BACKLOG | 012:T060 | — | — |
| ATT-011-T012 | T2 / P2 / verify | BACKLOG | 011:T012, 011:T102, 011:T121 | — | — |
| ATT-011-T045 | T2 / P2 / verify | BACKLOG | 011:T045, 011:T046, 011:T047 | — | — |
| ATT-011-T049 | T2 / P2 / verify | BACKLOG | 011:T049, 011:T050, 011:T051, 011:T052 | — | — |
| ATT-011-T068 | T2 / P2 / verify | BACKLOG | 011:T068 | — | — |
| ATT-011-T070 | T2 / P2 / verify | BACKLOG | 011:T070, 011:T071, 011:T072, 011:T073 | — | — |
| ATT-011-T075 | T2 / P2 / verify | BACKLOG | 011:T075, 011:T076, 011:T077 | — | — |
| ATT-011-T079 | T2 / P2 / verify | BACKLOG | 011:T079, 011:T080, 011:T081 | — | — |
| ATT-011-T083 | T2 / P2 / verify | BACKLOG | 011:T083, 011:T084, 011:T085, 011:T086 | — | — |
| ATT-011-T088 | T2 / P2 / verify | BACKLOG | 011:T088, 011:T089, 011:T090 | — | — |
| ATT-011-T107 | T2 / P2 / verify | BACKLOG | 011:T107, 011:T108, 011:T109, 011:T110 | 011:FR-061, 011:FR-064, 011:FR-067, 011:FR-068, 011:SC-007, 011:SC-016, 011:SC-019 | — |
| ATT-011-T123 | T2 / P2 / verify | BACKLOG | 011:T123, 011:T124, 011:T125, 011:T126 | 011:FR-001, 011:FR-006, 011:FR-012, 011:SC-008 | — |
| ATT-012-T029 | T2 / P2 / verify | BACKLOG | 012:T029, 012:T030, 012:T031, 012:T032 | 012:FR-007, 012:FR-041, 012:SC-001, 012:SC-010 | — |
| ATT-012-T041 | T2 / P2 / verify | BACKLOG | 012:T041, 012:T042, 012:T043 | 012:FR-022, 012:FR-041, 012:SC-005, 012:SC-010 | — |
| ATT-012-T044 | T2 / P2 / verify | BACKLOG | 012:T044, 012:T045, 012:T046, 012:T047 | 012:FR-022, 012:FR-041, 012:SC-005, 012:SC-010 | — |
| ATT-012-T052 | T2 / P2 / verify | BACKLOG | 012:T052, 012:T053, 012:T054, 012:T055 | 012:FR-029, 012:FR-041, 012:SC-007, 012:SC-010 | — |
| X-ATT-011-T003 | T2 / P2 / verify | BACKLOG | 011:T003 | — | — |
| X-ATT-011-T004 | T2 / P2 / verify | BACKLOG | 011:T004, 011:T005, 011:T006, 011:T007 | — | — |
| X-ATT-011-T008 | T2 / P2 / verify | BACKLOG | 011:T008, 011:T009, 011:T010, 011:T011 | — | — |
| X-ATT-011-T014 | T2 / P2 / verify | BACKLOG | 011:T014, 011:T015, 011:T103, 011:T016 | — | — |
| X-ATT-011-T017 | T2 / P2 / verify | BACKLOG | 011:T017 | — | — |
| X-ATT-011-T018 | T2 / P2 / verify | BACKLOG | 011:T018 | — | — |
| X-ATT-011-T019 | T2 / P2 / verify | BACKLOG | 011:T019, 011:T020, 011:T021, 011:T022 | — | — |
| X-ATT-011-T023 | T2 / P2 / verify | BACKLOG | 011:T023, 011:T104, 011:T024, 011:T025 | — | — |
| X-ATT-011-T027 | T2 / P2 / verify | BACKLOG | 011:T027, 011:T028, 011:T029, 011:T030 | 011:FR-027, 011:SC-007 | — |
| X-ATT-011-T031 | T2 / P2 / verify | BACKLOG | 011:T031, 011:T032, 011:T105 | — | — |
| X-ATT-011-T035 | T2 / P2 / verify | BACKLOG | 011:T035, 011:T036, 011:T037, 011:T038 | — | — |
| X-ATT-011-T039 | T2 / P2 / verify | BACKLOG | 011:T039, 011:T040, 011:T041, 011:T042 | — | — |
| X-ATT-011-T054 | T2 / P2 / verify | BACKLOG | 011:T054, 011:T055, 011:T056, 011:T057 | — | — |
| X-ATT-011-T058 | T2 / P2 / verify | BACKLOG | 011:T058 | — | — |
| X-ATT-011-T060 | T2 / P2 / verify | BACKLOG | 011:T060, 011:T061, 011:T062, 011:T063 | — | — |
| X-ATT-011-T064 | T2 / P2 / verify | BACKLOG | 011:T064, 011:T065, 011:T066, 011:T067 | — | — |
| X-ATT-011-T092 | T2 / P2 / verify | BACKLOG | 011:T092 | — | — |
| X-ATT-011-T096 | T2 / P2 / verify | BACKLOG | 011:T096 | — | — |
| X-ATT-011-T106 | T2 / P2 / verify | BACKLOG | 011:T106, 011:T043 | — | — |
| X-ATT-011-T112 | T2 / P2 / verify | BACKLOG | 011:T112, 011:T113, 011:T114, 011:T115 | — | — |
| X-ATT-011-T116 | T2 / P2 / verify | BACKLOG | 011:T116, 011:T117, 011:T118, 011:T119 | — | — |
| X-ATT-011-T122 | T2 / P2 / verify | BACKLOG | 011:T122 | 011:FR-054 | — |
| X-ATT-012-T001 | T2 / P2 / verify | BACKLOG | 012:T001 | — | — |
| X-ATT-012-T001a | T2 / P2 / verify | BACKLOG | 012:T001a | 012:FR-001, 012:SC-008 | — |
| X-ATT-012-T003 | T2 / P2 / verify | BACKLOG | 012:T003 | — | — |
| X-ATT-012-T004 | T2 / P2 / verify | BACKLOG | 012:T004, 012:T005, 012:T006, 012:T007 | 012:FR-001, 012:FR-037, 012:SC-007, 012:SC-008 | — |
| X-ATT-012-T007a | T2 / P2 / verify | BACKLOG | 012:T007a | 012:FR-001, 012:FR-037, 012:SC-007, 012:SC-008 | — |
| X-ATT-012-T008 | T2 / P2 / verify | BACKLOG | 012:T008, 012:T009, 012:T010, 012:T011 | 012:FR-001, 012:FR-029, 012:FR-037, 012:SC-007, 012:SC-008 | — |
| X-ATT-012-T013 | T2 / P2 / verify | BACKLOG | 012:T013 | 012:FR-041, 012:SC-010 | — |
| X-ATT-012-T014 | T2 / P2 / verify | BACKLOG | 012:T014, 012:T015, 012:T016, 012:T017 | 012:FR-001, 012:FR-037, 012:SC-007, 012:SC-008 | — |
| X-ATT-012-T018 | T2 / P2 / verify | BACKLOG | 012:T018 | — | — |
| X-ATT-012-T018a | T2 / P2 / verify | BACKLOG | 012:T018a | 012:FR-001, 012:FR-037, 012:SC-007, 012:SC-008 | — |
| X-ATT-012-T019 | T2 / P2 / verify | BACKLOG | 012:T019 | 012:FR-037, 012:SC-007 | — |
| X-ATT-012-T019a | T2 / P2 / verify | BACKLOG | 012:T019a | 012:FR-001, 012:FR-037, 012:SC-007, 012:SC-008 | — |
| X-ATT-012-T020 | T2 / P2 / verify | BACKLOG | 012:T020, 012:T021, 012:T022, 012:T023 | 012:FR-001, 012:FR-029, 012:SC-007, 012:SC-008 | — |
| X-ATT-012-T024 | T2 / P2 / verify | BACKLOG | 012:T024 | 012:FR-037, 012:SC-007 | — |
| X-ATT-012-T025 | T2 / P2 / verify | BACKLOG | 012:T025 | 012:FR-007, 012:SC-001 | — |
| X-ATT-012-T025a | T2 / P2 / verify | BACKLOG | 012:T025a | 012:FR-007, 012:SC-001 | — |
| X-ATT-012-T026 | T2 / P2 / verify | BACKLOG | 012:T026 | 012:FR-001, 012:SC-008 | — |
| X-ATT-012-T027 | T2 / P2 / verify | BACKLOG | 012:T027 | 012:FR-001, 012:SC-008 | — |
| X-ATT-012-T027a | T2 / P2 / verify | BACKLOG | 012:T027a | 012:FR-007, 012:SC-001 | — |
| X-ATT-012-T028 | T2 / P2 / verify | BACKLOG | 012:T028 | 012:FR-041, 012:SC-010 | — |
| X-ATT-012-T048 | T2 / P2 / verify | BACKLOG | 012:T048, 012:T049 | 012:FR-001, 012:FR-029, 012:SC-007, 012:SC-008 | — |
| X-ATT-012-T051 | T2 / P2 / verify | BACKLOG | 012:T051 | 012:FR-041, 012:SC-010 | — |

</details>

<a id="units10"></a>
#### 10 · SAL-P10-RACE · 54 units


<details>
<summary>Owners, priorities, original IDs, requirement joins and direct prerequisites</summary>

| Unit | Team / priority / type | State | Source tasks | Requirements | Needs |
|---|---|---|---|---|---|
| REQ-LEAVE-013-FR-001 | PM / P1 / investigate | BACKLOG | — | 013:FR-001, 013:FR-002, 013:FR-003, 013:FR-004, 013:FR-005, 013:FR-006 | — |
| REQ-LEAVE-013-FR-007 | PM / P1 / investigate | BACKLOG | — | 013:FR-007, 013:FR-008, 013:FR-009, 013:FR-010, 013:FR-011, 013:FR-012 | — |
| REQ-LEAVE-013-FR-013 | PM / P1 / investigate | BACKLOG | — | 013:FR-013, 013:FR-014, 013:FR-015, 013:FR-016, 013:FR-017, 013:FR-018 | — |
| REQ-LEAVE-013-FR-019 | PM / P1 / investigate | BACKLOG | — | 013:FR-019, 013:FR-020, 013:FR-021, 013:FR-022, 013:FR-023, 013:FR-024 | — |
| REQ-LEAVE-013-FR-025 | PM / P1 / investigate | BACKLOG | — | 013:FR-025, 013:FR-026, 013:FR-027, 013:FR-028, 013:FR-029, 013:FR-030 | — |
| REQ-LEAVE-013-FR-031 | PM / P1 / investigate | BACKLOG | — | 013:FR-031, 013:FR-032, 013:FR-033, 013:FR-034, 013:FR-035, 013:FR-036 | — |
| REQ-LEAVE-013-FR-037 | PM / P1 / investigate | BACKLOG | — | 013:FR-037, 013:FR-038, 013:FR-039, 013:FR-040, 013:FR-041, 013:FR-042 | — |
| REQ-LEAVE-013-FR-043 | PM / P1 / investigate | BACKLOG | — | 013:FR-043, 013:FR-044, 013:FR-045, 013:FR-046, 013:SC-001, 013:SC-002 | — |
| REQ-LEAVE-013-SC-003 | PM / P1 / investigate | BACKLOG | — | 013:SC-003, 013:SC-004, 013:SC-005, 013:SC-006, 013:SC-007, 013:SC-008 | — |
| REQ-LEAVE-013-SC-009 | PM / P1 / investigate | BACKLOG | — | 013:SC-009, 013:SC-010 | — |
| X-ATT-012-T035 | T2 / P1 / investigate | BACKLOG | 012:T035 | — | — |
| X-LEAVE-013-T002 | T2 / P1 / investigate | BACKLOG | 013:T002 | — | — |
| X-LEAVE-013-T059 | T2 / P1 / investigate | BACKLOG | 013:T059, 013:T060 | 013:FR-045, 013:FR-048, 013:SC-001, 013:SC-009, 013:SC-010 | — |
| X-LEAVE-013-T061 | T2 / P1 / investigate | BACKLOG | 013:T061 | 013:FR-040, 013:FR-048, 013:SC-004, 013:SC-009 | — |
| X-LEAVE-013-T062 | PM / P1 / investigate | BACKLOG | 013:T062 | — | — |
| ATT-012-T037 | T2 / P2 / verify | BACKLOG | 012:T037, 012:T038, 012:T039, 012:T040 | 012:FR-015, 012:FR-041, 012:SC-004, 012:SC-010 | — |
| LEAVE-013-T041 | T2 / P2 / verify | BACKLOG | 013:T041, 013:T042, 013:T043 | 013:FR-009, 013:FR-040, 013:FR-045, 013:SC-002, 013:SC-004, 013:SC-009, 013:SC-010 | — |
| LEAVE-013-T044 | T2 / P2 / verify | BACKLOG | 013:T044, 013:T045, 013:T046, 013:T047 | 013:FR-026, 013:FR-045, 013:SC-006, 013:SC-010 | — |
| LEAVE-013-T048 | T2 / P2 / verify | BACKLOG | 013:T048, 013:T049, 013:T050, 013:T051 | 013:FR-026, 013:FR-040, 013:FR-045, 013:SC-004, 013:SC-006, 013:SC-009, 013:SC-010 | — |
| X-ATT-012-T003a | T2 / P2 / verify | BACKLOG | 012:T003a | 012:FR-001, 012:SC-008 | — |
| X-ATT-012-T033 | T2 / P2 / verify | BACKLOG | 012:T033, 012:T034 | 012:FR-015, 012:SC-004 | — |
| X-ATT-012-T036 | T2 / P2 / verify | BACKLOG | 012:T036 | 012:FR-041, 012:SC-010 | — |
| X-ATT-012-T056 | T2 / P2 / verify | BACKLOG | 012:T056 | 012:FR-037, 012:SC-007 | — |
| X-LEAVE-013-T001 | T2 / P2 / verify | BACKLOG | 013:T001 | — | — |
| X-LEAVE-013-T003 | T2 / P2 / verify | BACKLOG | 013:T003 | — | — |
| X-LEAVE-013-T004 | T2 / P2 / verify | BACKLOG | 013:T004, 013:T005, 013:T006, 013:T007 | 013:FR-001, 013:FR-040, 013:FR-047, 013:FR-048, 013:SC-003, 013:SC-004, 013:SC-009 | — |
| X-LEAVE-013-T008 | T2 / P2 / verify | BACKLOG | 013:T008, 013:T009, 013:T010, 013:T011 | 013:FR-001, 013:FR-009, 013:FR-021, 013:SC-002, 013:SC-003, 013:SC-004, 013:SC-009 | — |
| X-LEAVE-013-T012 | T2 / P2 / verify | BACKLOG | 013:T012 | 013:FR-034, 013:SC-008 | — |
| X-LEAVE-013-T012a | T2 / P2 / verify | BACKLOG | 013:T012a | 013:FR-045, 013:FR-046, 013:SC-010 | — |
| X-LEAVE-013-T013 | T2 / P2 / verify | BACKLOG | 013:T013, 013:T014, 013:T015 | 013:FR-001, 013:FR-021, 013:FR-047, 013:FR-048, 013:SC-003, 013:SC-004, 013:SC-009 | — |
| X-LEAVE-013-T015a | T2 / P2 / verify | BACKLOG | 013:T015a | 013:FR-001, 013:FR-047, 013:SC-003, 013:SC-009 | — |
| X-LEAVE-013-T015b | T2 / P2 / verify | BACKLOG | 013:T015b | 013:FR-045, 013:SC-010 | — |
| X-LEAVE-013-T016 | T2 / P2 / verify | BACKLOG | 013:T016, 013:T017, 013:T018, 013:T019 | 013:FR-001, 013:FR-021, 013:FR-047, 013:SC-003, 013:SC-004, 013:SC-009 | — |
| X-LEAVE-013-T020 | T2 / P2 / verify | BACKLOG | 013:T020, 013:T021, 013:T022 | 013:FR-009, 013:FR-034, 013:FR-040, 013:FR-048, 013:SC-002, 013:SC-004, 013:SC-008, 013:SC-009 | — |
| X-LEAVE-013-T023 | T2 / P2 / verify | BACKLOG | 013:T023, 013:T024, 013:T025 | 013:FR-001, 013:FR-015, 013:FR-045, 013:SC-001, 013:SC-003, 013:SC-009, 013:SC-010 | — |
| X-LEAVE-013-T025a | T2 / P2 / verify | BACKLOG | 013:T025a | 013:FR-015, 013:SC-001, 013:SC-003 | — |
| X-LEAVE-013-T026 | T2 / P2 / verify | BACKLOG | 013:T026, 013:T027, 013:T028, 013:T029 | 013:FR-015, 013:FR-040, 013:FR-045, 013:SC-001, 013:SC-003, 013:SC-004, 013:SC-009, 013:SC-010 | — |
| X-LEAVE-013-T029a | T2 / P2 / verify | BACKLOG | 013:T029a | 013:FR-015, 013:SC-001, 013:SC-003 | — |
| X-LEAVE-013-T030 | T2 / P2 / verify | BACKLOG | 013:T030, 013:T031, 013:T032, 013:T033 | 013:FR-021, 013:FR-026, 013:FR-034, 013:FR-045, 013:SC-004, 013:SC-006, 013:SC-008, 013:SC-010 | — |
| X-LEAVE-013-T033a | T2 / P2 / verify | BACKLOG | 013:T033a | 013:FR-021, 013:FR-045, 013:SC-004, 013:SC-010 | — |
| X-LEAVE-013-T034 | T2 / P2 / verify | BACKLOG | 013:T034, 013:T035 | 013:FR-026, 013:FR-040, 013:SC-004, 013:SC-006, 013:SC-009 | — |
| X-LEAVE-013-T035a | T2 / P2 / verify | BACKLOG | 013:T035a | 013:FR-021, 013:FR-045, 013:SC-004, 013:SC-010 | — |
| X-LEAVE-013-T036 | T2 / P2 / verify | BACKLOG | 013:T036, 013:T037, 013:T038 | 013:FR-015, 013:FR-021, 013:FR-045, 013:SC-001, 013:SC-003, 013:SC-004, 013:SC-010 | — |
| X-LEAVE-013-T039 | T2 / P2 / verify | BACKLOG | 013:T039 | 013:FR-009, 013:SC-002 | — |
| X-LEAVE-013-T039a | T2 / P2 / verify | BACKLOG | 013:T039a | 013:FR-009, 013:SC-002 | — |
| X-LEAVE-013-T040 | T2 / P2 / verify | BACKLOG | 013:T040 | 013:FR-045, 013:SC-010 | — |
| X-LEAVE-013-T052 | T2 / P2 / verify | BACKLOG | 013:T052 | 013:FR-034, 013:SC-008 | — |
| X-LEAVE-013-T052a | T2 / P2 / verify | BACKLOG | 013:T052a | 013:FR-034, 013:SC-008 | — |
| X-LEAVE-013-T053 | T2 / P2 / verify | BACKLOG | 013:T053, 013:T054 | 013:FR-045, 013:SC-010 | — |
| X-LEAVE-013-T054a | T2 / P2 / verify | BACKLOG | 013:T054a | 013:FR-034, 013:FR-045, 013:SC-008, 013:SC-010 | — |
| X-LEAVE-013-T055 | T2 / P2 / verify | BACKLOG | 013:T055, 013:T056, 013:T057 | 013:FR-034, 013:FR-045, 013:SC-008, 013:SC-010 | — |
| X-LEAVE-013-T055a | T2 / P2 / verify | BACKLOG | 013:T055a | 013:FR-034, 013:SC-008 | — |
| X-LEAVE-013-T057a | T2 / P2 / verify | BACKLOG | 013:T057a | 013:FR-034, 013:FR-045, 013:SC-008, 013:SC-010 | — |
| X-LEAVE-013-T058 | T2 / P2 / verify | BACKLOG | 013:T058 | 013:FR-040, 013:SC-004, 013:SC-009 | — |

</details>

<a id="units11"></a>
#### 11 · SAL-P11-PAY · 29 units


<details>
<summary>Owners, priorities, original IDs, requirement joins and direct prerequisites</summary>

| Unit | Team / priority / type | State | Source tasks | Requirements | Needs |
|---|---|---|---|---|---|
| REQ-PAYROLL-032-FR-001 | PM / P1 / investigate | BACKLOG | — | 032:FR-001, 032:FR-002, 032:FR-003, 032:FR-004, 032:FR-005, 032:FR-006 | — |
| REQ-PAYROLL-032-FR-007 | PM / P1 / investigate | BACKLOG | — | 032:FR-007, 032:FR-008, 032:FR-009, 032:FR-010, 032:FR-011, 032:FR-012 | — |
| REQ-PAYROLL-032-FR-013 | PM / P1 / investigate | BACKLOG | — | 032:FR-013, 032:FR-014, 032:SC-001, 032:SC-002, 032:SC-003, 032:SC-004 | — |
| REQ-PAYROLL-032-SC-005 | PM / P1 / investigate | BACKLOG | — | 032:SC-005 | — |
| S-SALQA-033-T069 | T2 / P1 / hold | BLOCKED | 033:T069 | 033:FR-024, 033:SC-003, 033:SC-004, 033:SC-012 | — |
| X-PAYROLL-032-T040 | T2 / P1 / investigate | BACKLOG | 032:T040, 032:T041 | — | — |
| X-SALQA-033-T034 | T2 / P1 / verify | BACKLOG | 033:T034, 033:T035, 033:T036, 033:T037 | 033:FR-006, 033:FR-009, 033:FR-021, 033:SC-003 | — |
| X-SALQA-033-T038 | T2 / P1 / verify | BACKLOG | 033:T038, 033:T039, 033:T040, 033:T041 | 033:FR-006, 033:FR-007, 033:FR-021, 033:SC-003 | — |
| X-SALQA-033-T042 | T2 / P1 / verify | BACKLOG | 033:T042, 033:T043, 033:T044, 033:T045 | 033:FR-006, 033:FR-007, 033:FR-022, 033:SC-003 | — |
| X-SALQA-033-T046 | T2 / P1 / verify | BACKLOG | 033:T046, 033:T047, 033:T048, 033:T049 | 033:FR-006, 033:FR-007, 033:FR-021, 033:FR-022, 033:SC-003 | — |
| X-SALQA-033-T050 | T2 / P1 / verify | BACKLOG | 033:T050, 033:T051, 033:T052, 033:T053 | 033:FR-006, 033:FR-007, 033:FR-008, 033:FR-022, 033:SC-003 | — |
| X-SALQA-033-T054 | T2 / P1 / verify | BACKLOG | 033:T054, 033:T055, 033:T056, 033:T057 | 033:FR-007, 033:FR-008, 033:FR-009, 033:SC-003 | — |
| X-SALQA-033-T058 | T2 / P1 / verify | BACKLOG | 033:T058, 033:T059, 033:T060, 033:T061 | 033:FR-007, 033:FR-008, 033:FR-009, 033:FR-010, 033:FR-022, 033:SC-003 | — |
| X-SALQA-033-T062 | T2 / P1 / verify | BACKLOG | 033:T062, 033:T063, 033:T064, 033:T065 | 033:FR-010, 033:FR-011, 033:FR-021, 033:FR-022, 033:SC-003, 033:SC-004 | — |
| X-SALQA-033-T066 | T2 / P1 / verify | BACKLOG | 033:T066, 033:T067 | 033:FR-011, 033:FR-021, 033:FR-022, 033:SC-004 | — |
| X-SALQA-033-T068 | T2 / P1 / hold | BLOCKED | 033:T068 | 033:FR-006, 033:FR-007, 033:FR-008, 033:FR-009, 033:FR-010, 033:FR-011, 033:SC-003, 033:SC-004, 033:SC-010 | — |
| PAYROLL-032-T036 | T2 / P2 / verify | BACKLOG | 032:T036, 032:T037, 032:T038, 032:T039 | — | — |
| X-PAYROLL-032-T001 | T2 / P2 / verify | BACKLOG | 032:T001, 032:T002 | — | — |
| X-PAYROLL-032-T003 | T2 / P2 / verify | BACKLOG | 032:T003 | — | — |
| X-PAYROLL-032-T004 | T2 / P2 / verify | BACKLOG | 032:T004, 032:T005, 032:T006, 032:T007 | — | — |
| X-PAYROLL-032-T008 | T2 / P2 / verify | BACKLOG | 032:T008 | — | — |
| X-PAYROLL-032-T009 | T2 / P2 / verify | BACKLOG | 032:T009, 032:T010, 032:T011, 032:T012 | — | — |
| X-PAYROLL-032-T013 | T2 / P2 / verify | BACKLOG | 032:T013, 032:T014, 032:T015, 032:T016 | — | — |
| X-PAYROLL-032-T017 | T2 / P2 / verify | BACKLOG | 032:T017, 032:T018, 032:T019, 032:T020 | — | — |
| X-PAYROLL-032-T021 | T2 / P2 / verify | BACKLOG | 032:T021, 032:T022 | — | — |
| X-PAYROLL-032-T023 | T2 / P2 / verify | BACKLOG | 032:T023, 032:T024, 032:T025, 032:T026 | — | — |
| X-PAYROLL-032-T027 | T2 / P2 / verify | BACKLOG | 032:T027, 032:T028, 032:T029 | — | — |
| X-PAYROLL-032-T030 | T2 / P2 / verify | BACKLOG | 032:T030, 032:T031, 032:T032, 032:T033 | — | — |
| X-PAYROLL-032-T034 | T2 / P2 / verify | BACKLOG | 032:T034, 032:T035 | — | — |

</details>

<a id="units12"></a>
#### 12 · SAL-P12-BOOKS · 0 units

Shared verification under COMM, PAYROLL, DEP. See [phase](#p12).

<a id="units13"></a>
#### 13 · SAL-P13-VIEW · 5 units


<details>
<summary>Owners, priorities, original IDs, requirement joins and direct prerequisites</summary>

| Unit | Team / priority / type | State | Source tasks | Requirements | Needs |
|---|---|---|---|---|---|
| X-SALQA-033-T082 | T2 / P1 / verify | BACKLOG | 033:T082, 033:T083, 033:T084, 033:T085 | 033:FR-014, 033:FR-015, 033:FR-017, 033:FR-018, 033:FR-022, 033:SC-006, 033:SC-009 | — |
| X-SALQA-033-T086 | T2 / P1 / verify | BACKLOG | 033:T086, 033:T087, 033:T088, 033:T089 | 033:FR-014, 033:FR-015, 033:FR-016, 033:SC-006, 033:SC-007 | — |
| X-SALQA-033-T090 | T2 / P1 / verify | BACKLOG | 033:T090, 033:T091, 033:T092, 033:T093 | 033:FR-015, 033:FR-017, 033:FR-018, 033:FR-022, 033:SC-006, 033:SC-007, 033:SC-009 | — |
| X-SALQA-033-T094 | T2 / P1 / verify | BACKLOG | 033:T094, 033:T095, 033:T096, 033:T097 | 033:FR-014, 033:FR-018, 033:SC-006, 033:SC-009, 033:SC-010 | — |
| X-SALQA-033-T098 | T2 / P1 / verify | BACKLOG | 033:T098, 033:T099 | 033:FR-019, 033:SC-001, 033:SC-008, 033:SC-009 | — |

</details>

<a id="units14"></a>
#### 14 · SAL-P14-DAY · 9 units


<details>
<summary>Owners, priorities, original IDs, requirement joins and direct prerequisites</summary>

| Unit | Team / priority / type | State | Source tasks | Requirements | Needs |
|---|---|---|---|---|---|
| PM-TEST-002 | PM / P0 / triage | BACKLOG | — | — | — |
| REQ-SALQA-033-FR-005 | PM / P1 / investigate | BACKLOG | — | 033:FR-005, 033:FR-006, 033:FR-007, 033:FR-008, 033:FR-009, 033:FR-010 | — |
| REQ-SALQA-033-FR-011 | PM / P1 / investigate | BACKLOG | — | 033:FR-011, 033:FR-012, 033:FR-013, 033:FR-014, 033:FR-016, 033:FR-017 | — |
| REQ-SALQA-033-FR-018 | PM / P1 / investigate | BACKLOG | — | 033:FR-018, 033:FR-020, 033:FR-023, 033:SC-001, 033:SC-002, 033:SC-003 | — |
| REQ-SALQA-033-SC-004 | PM / P1 / investigate | BACKLOG | — | 033:SC-004, 033:SC-005, 033:SC-006, 033:SC-007, 033:SC-008, 033:SC-009 | — |
| REQ-SALQA-033-SC-010 | PM / P1 / investigate | BACKLOG | — | 033:SC-010, 033:SC-011, 033:SC-012 | — |
| SALQA-033-T114 | T2 / P1 / verify | BACKLOG | 033:T114, 033:T115 | 033:FR-024, 033:SC-012 | — |
| X-SALQA-033-T106 | T2 / P1 / verify | BACKLOG | 033:T106, 033:T107, 033:T108, 033:T109 | 033:FR-012, 033:FR-013, 033:FR-015, 033:FR-021, 033:FR-022, 033:FR-023, 033:SC-005, 033:SC-010, 033:SC-011 | — |
| X-SALQA-033-T110 | T2 / P1 / verify | BACKLOG | 033:T110, 033:T111, 033:T112, 033:T113 | 033:FR-008, 033:FR-009, 033:FR-021, 033:FR-022, 033:FR-023, 033:FR-024, 033:SC-010, 033:SC-011, 033:SC-012 | — |

</details>

<a id="units15"></a>
#### 15 · SAL-P15-PHONE · 2 units


<details>
<summary>Owners, priorities, original IDs, requirement joins and direct prerequisites</summary>

| Unit | Team / priority / type | State | Source tasks | Requirements | Needs |
|---|---|---|---|---|---|
| X-SALQA-033-T100 | T2 / P1 / hold | BLOCKED | 033:T100 | 033:FR-019, 033:SC-001, 033:SC-008 | — |
| X-SALQA-033-T101 | T2 / P1 / verify | BACKLOG | 033:T101, 033:T102, 033:T103, 033:T104 | 033:FR-008, 033:FR-009, 033:FR-019, 033:FR-020, 033:SC-008, 033:SC-009 | — |

</details>

<a id="units16"></a>
#### 16 · SAL-P16-GATE · 13 units


<details>
<summary>Owners, priorities, original IDs, requirement joins and direct prerequisites</summary>

| Unit | Team / priority / type | State | Source tasks | Requirements | Needs |
|---|---|---|---|---|---|
| PM-B7 | PM / P0 / release-gate | BLOCKED | — | — | ATT-ACCEPT, BOOK-ACCEPT, COMM-ACCEPT, DEP-ACCEPT, HR-ACCEPT, LEAVE-ACCEPT, PAYROLL-ACCEPT, PM-TEST-002, SALON-ACCEPT, SALQA-ACCEPT |
| SALQA-033-T118 | T2 / P0 / hold | BLOCKED | 033:T118 | 033:FR-024, 033:SC-011, 033:SC-012 | SALQA-033-T006, X-SALQA-033-T009, SALQA-033-T013, S-SALQA-033-T014, X-SALQA-033-T032, S-SALQA-033-T033, X-SALQA-033-T068, S-SALQA-033-T069, X-SALQA-033-T100, X-SALQA-033-T116, X-SALQA-033-T117 |
| SALQA-ACCEPT | T2 / P1 / acceptance | BLOCKED | — | — | DEP-ACCEPT, PAYROLL-ACCEPT, REQ-SALQA-033-FR-005, REQ-SALQA-033-FR-011, REQ-SALQA-033-FR-018, REQ-SALQA-033-SC-004, REQ-SALQA-033-SC-010, SALON-ACCEPT, SALQA-033-T006, SALQA-033-T013, SALQA-033-T114, SALQA-033-T118, X-SALQA-033-T001, X-SALQA-033-T004, X-SALQA-033-T005, X-SALQA-033-T007, X-SALQA-033-T008, X-SALQA-033-T009, X-SALQA-033-T010, X-SALQA-033-T015, X-SALQA-033-T019, X-SALQA-033-T023, X-SALQA-033-T027, X-SALQA-033-T031, X-SALQA-033-T032, X-SALQA-033-T034, X-SALQA-033-T038, X-SALQA-033-T042, X-SALQA-033-T046, X-SALQA-033-T050, X-SALQA-033-T054, X-SALQA-033-T058, X-SALQA-033-T062, X-SALQA-033-T066, X-SALQA-033-T068, X-SALQA-033-T070, X-SALQA-033-T074, X-SALQA-033-T078, X-SALQA-033-T082, X-SALQA-033-T086, X-SALQA-033-T090, X-SALQA-033-T094, X-SALQA-033-T098, X-SALQA-033-T100, X-SALQA-033-T101, X-SALQA-033-T105, X-SALQA-033-T106, X-SALQA-033-T110, X-SALQA-033-T116, X-SALQA-033-T117, S-SALQA-033-T014, S-SALQA-033-T033, S-SALQA-033-T069 |
| X-SALQA-033-T116 | T2 / P1 / investigate | BACKLOG | 033:T116 | — | — |
| X-SALQA-033-T117 | PM / P1 / investigate | BACKLOG | 033:T117 | — | — |
| ATT-ACCEPT | T2 / P2 / acceptance | BACKLOG | — | — | ATT-011-T012, ATT-011-T045, ATT-011-T049, ATT-011-T068, ATT-011-T070, ATT-011-T075, ATT-011-T079, ATT-011-T083, ATT-011-T088, ATT-011-T107, ATT-011-T123, ATT-012-T029, ATT-012-T037, ATT-012-T041, ATT-012-T044, ATT-012-T052, HR-ACCEPT, REQ-ATT-011-FR-001, REQ-ATT-011-FR-007, REQ-ATT-011-FR-013, REQ-ATT-011-FR-019, REQ-ATT-011-FR-025, REQ-ATT-011-FR-031, REQ-ATT-011-FR-037, REQ-ATT-011-FR-043, REQ-ATT-011-FR-049, REQ-ATT-011-FR-056, REQ-ATT-011-FR-062, REQ-ATT-011-FR-068, REQ-ATT-011-SC-006, REQ-ATT-011-SC-012, REQ-ATT-011-SC-018, REQ-ATT-012-FR-001, REQ-ATT-012-FR-007, REQ-ATT-012-FR-013, REQ-ATT-012-FR-019, REQ-ATT-012-FR-025, REQ-ATT-012-FR-031, REQ-ATT-012-FR-037, REQ-ATT-012-SC-001, REQ-ATT-012-SC-007, X-ATT-011-T001, X-ATT-011-T002, X-ATT-011-T003, X-ATT-011-T004, X-ATT-011-T008, X-ATT-011-T013, X-ATT-011-T014, X-ATT-011-T017, X-ATT-011-T018, X-ATT-011-T019, X-ATT-011-T023, X-ATT-011-T026, X-ATT-011-T027, X-ATT-011-T031, X-ATT-011-T033, X-ATT-011-T034, X-ATT-011-T035, X-ATT-011-T039, X-ATT-011-T044, X-ATT-011-T048, X-ATT-011-T053, X-ATT-011-T054, X-ATT-011-T058, X-ATT-011-T059, X-ATT-011-T060, X-ATT-011-T064, X-ATT-011-T069, X-ATT-011-T074, X-ATT-011-T078, X-ATT-011-T082, X-ATT-011-T087, X-ATT-011-T091, X-ATT-011-T092, X-ATT-011-T093, X-ATT-011-T095, X-ATT-011-T096, X-ATT-011-T097, X-ATT-011-T098, X-ATT-011-T100, X-ATT-011-T101, X-ATT-011-T106, X-ATT-011-T111, X-ATT-011-T112, X-ATT-011-T116, X-ATT-011-T120, X-ATT-011-T122, X-ATT-012-T001, X-ATT-012-T001a, X-ATT-012-T002, X-ATT-012-T003, X-ATT-012-T003a, X-ATT-012-T004, X-ATT-012-T007a, X-ATT-012-T008, X-ATT-012-T012, X-ATT-012-T013, X-ATT-012-T014, X-ATT-012-T018, X-ATT-012-T018a, X-ATT-012-T019, X-ATT-012-T019a, X-ATT-012-T020, X-ATT-012-T024, X-ATT-012-T025, X-ATT-012-T025a, X-ATT-012-T026, X-ATT-012-T026a, X-ATT-012-T027, X-ATT-012-T027a, X-ATT-012-T028, X-ATT-012-T033, X-ATT-012-T035, X-ATT-012-T036, X-ATT-012-T048, X-ATT-012-T050, X-ATT-012-T051, X-ATT-012-T056, X-ATT-012-T057, X-ATT-012-T059, X-ATT-012-T060 |
| BOOK-ACCEPT | T2 / P2 / acceptance | BACKLOG | — | — | BOOK-015-T024, BOOK-015-T043, BOOK-015-T045, HR-ACCEPT, REQ-BOOK-015-FR-001, REQ-BOOK-015-FR-008, REQ-BOOK-015-SC-002, X-BOOK-015-T001, X-BOOK-015-T003, X-BOOK-015-T004, X-BOOK-015-T008, X-BOOK-015-T010, X-BOOK-015-T011, X-BOOK-015-T015, X-BOOK-015-T016, X-BOOK-015-T019, X-BOOK-015-T020, X-BOOK-015-T025, X-BOOK-015-T026, X-BOOK-015-T027, X-BOOK-015-T030, X-BOOK-015-T031, X-BOOK-015-T032, X-BOOK-015-T033, X-BOOK-015-T034, X-BOOK-015-T038, X-BOOK-015-T039, X-BOOK-015-T040, X-BOOK-015-T041, X-BOOK-015-T047, X-BOOK-015-T048 |
| COMM-ACCEPT | T2 / P2 / acceptance | BACKLOG | — | — | GL-ACCEPT, HR-ACCEPT |
| DEP-ACCEPT | T2 / P2 / acceptance | BACKLOG | — | — | BOOK-ACCEPT, DEP-016-T001, DEP-016-T050, PAY-ACCEPT, REQ-DEP-016-FR-001, REQ-DEP-016-FR-015, REQ-DEP-016-SC-002, REQ-DEP-016-SC-008, X-DEP-016-T005, X-DEP-016-T007, X-DEP-016-T008, X-DEP-016-T012, X-DEP-016-T016, X-DEP-016-T020, X-DEP-016-T021, X-DEP-016-T025, X-DEP-016-T029, X-DEP-016-T033, X-DEP-016-T037, X-DEP-016-T041, X-DEP-016-T042, X-DEP-016-T046, X-DEP-016-T052, X-DEP-016-T056, X-DEP-016-T060, X-DEP-016-T064, X-DEP-016-T066, X-DEP-016-T070, X-DEP-016-T072, X-DEP-016-T075 |
| HR-ACCEPT | T2 / P2 / acceptance | BACKLOG | — | — | ACL-ACCEPT, FILE-ACCEPT, HR-010-T003, HR-010-T025, HR-010-T034, HR-010-T043, HR-010-T067, HR-010-T085, REQ-HR-010-FR-001, REQ-HR-010-FR-007, REQ-HR-010-FR-013, REQ-HR-010-FR-019, REQ-HR-010-FR-025, REQ-HR-010-FR-026, REQ-HR-010-FR-031, REQ-HR-010-FR-035, REQ-HR-010-FR-041, REQ-HR-010-FR-048, REQ-HR-010-FR-054, REQ-HR-010-FR-060, REQ-HR-010-SC-004, REQ-HR-010-SC-010, X-HR-010-T001, X-HR-010-T004, X-HR-010-T008, X-HR-010-T009, X-HR-010-T013, X-HR-010-T016, X-HR-010-T017, X-HR-010-T021, X-HR-010-T026, X-HR-010-T030, X-HR-010-T037, X-HR-010-T038, X-HR-010-T042, X-HR-010-T046, X-HR-010-T047, X-HR-010-T051, X-HR-010-T052, X-HR-010-T056, X-HR-010-T058, X-HR-010-T059, X-HR-010-T063, X-HR-010-T069, X-HR-010-T072, X-HR-010-T075, X-HR-010-T076, X-HR-010-T077, X-HR-010-T079, X-HR-010-T080, X-HR-010-T082, X-HR-010-T083, X-HR-010-T084 |
| LEAVE-ACCEPT | T2 / P2 / acceptance | BACKLOG | — | — | ATT-ACCEPT, LEAVE-013-T041, LEAVE-013-T044, LEAVE-013-T048, REQ-LEAVE-013-FR-001, REQ-LEAVE-013-FR-007, REQ-LEAVE-013-FR-013, REQ-LEAVE-013-FR-019, REQ-LEAVE-013-FR-025, REQ-LEAVE-013-FR-031, REQ-LEAVE-013-FR-037, REQ-LEAVE-013-FR-043, REQ-LEAVE-013-SC-003, REQ-LEAVE-013-SC-009, X-LEAVE-013-T001, X-LEAVE-013-T002, X-LEAVE-013-T003, X-LEAVE-013-T004, X-LEAVE-013-T008, X-LEAVE-013-T012, X-LEAVE-013-T012a, X-LEAVE-013-T013, X-LEAVE-013-T015a, X-LEAVE-013-T015b, X-LEAVE-013-T016, X-LEAVE-013-T020, X-LEAVE-013-T023, X-LEAVE-013-T025a, X-LEAVE-013-T026, X-LEAVE-013-T029a, X-LEAVE-013-T030, X-LEAVE-013-T033a, X-LEAVE-013-T034, X-LEAVE-013-T035a, X-LEAVE-013-T036, X-LEAVE-013-T039, X-LEAVE-013-T039a, X-LEAVE-013-T040, X-LEAVE-013-T052, X-LEAVE-013-T052a, X-LEAVE-013-T053, X-LEAVE-013-T054a, X-LEAVE-013-T055, X-LEAVE-013-T055a, X-LEAVE-013-T057a, X-LEAVE-013-T058, X-LEAVE-013-T059, X-LEAVE-013-T061, X-LEAVE-013-T062 |
| PAYROLL-ACCEPT | T2 / P2 / acceptance | BACKLOG | — | — | COMM-ACCEPT, LEAVE-ACCEPT, PAYROLL-032-T036, REQ-PAYROLL-032-FR-001, REQ-PAYROLL-032-FR-007, REQ-PAYROLL-032-FR-013, REQ-PAYROLL-032-SC-005, X-PAYROLL-032-T001, X-PAYROLL-032-T003, X-PAYROLL-032-T004, X-PAYROLL-032-T008, X-PAYROLL-032-T009, X-PAYROLL-032-T013, X-PAYROLL-032-T017, X-PAYROLL-032-T021, X-PAYROLL-032-T023, X-PAYROLL-032-T027, X-PAYROLL-032-T030, X-PAYROLL-032-T034, X-PAYROLL-032-T040 |
| SALON-ACCEPT | T2 / P2 / acceptance | BACKLOG | — | — | COMM-ACCEPT, REQ-SALON-003-FR-001, REQ-SALON-003-FR-007, REQ-SALON-003-FR-013, REQ-SALON-003-FR-019, REQ-SALON-003-FR-025, REQ-SALON-003-FR-031, REQ-SALON-003-FR-037, REQ-SALON-003-FR-043, REQ-SALON-003-SC-002, REQ-SALON-003-SC-008, SALON-003-T003, X-SALON-003-T001, X-SALON-003-T004, X-SALON-003-T007, X-SALON-003-T011, X-SALON-003-T013, X-SALON-003-T016, X-SALON-003-T020, X-SALON-003-T021, X-SALON-003-T025, X-SALON-003-T028, X-SALON-003-T032, X-SALON-003-T033, X-SALON-003-T037, X-SALON-003-T039, X-SALON-003-T042, X-SALON-003-T045, X-SALON-003-T048, X-SALON-003-T050, X-SALON-003-T051, X-SALON-003-T052, X-SALON-003-T054, X-SALON-003-T056 |

</details>

<a id="rules"></a>
## 442 requirement and success records

Source lines are excerpts. Follow the link to read the full context. Scenario numbers are scoped to their story and source line. No assertion is inferred from a link.


<details>
<summary>003 · 59 rows</summary>

| Source | Phase / signal | Source line |
|---|---|---|
| [003:FR-001](../../../../specs/003-salon-commission-statement/spec.md#L165) | 08 / U | - FR-001: The system MUST allow an authorized user to find and prepare a monthly salon commission statement for one company, staff member, currency and Gregorian calendar month. |
| [003:FR-002](../../../../specs/003-salon-commission-statement/spec.md#L166) | 08 / U | - FR-002: Statement history MUST support employee, statement month and state filters and show statement number, edition, currency, event count, net amount, opening carry, amount due and state. |
| [003:FR-003](../../../../specs/003-salon-commission-statement/spec.md#L167) | 08 / U | - FR-003: The immutable salon commission events recorded by station 4.5 MUST be the sole source of current salon earnings and deductions. |
| [003:FR-004](../../../../specs/003-salon-commission-statement/spec.md#L168) | 08 / U | - FR-004: All eligible recorded earn, return and void events, including zero-value events, MUST be included exactly once across approved statements. |
| [003:FR-005](../../../../specs/003-salon-commission-statement/spec.md#L169) | 08 / U | - FR-005: Attribution MUST use each event’s recorded statement_month. A reversal belongs to its event month in the original earning branch’s snapshotted timezone. |
| [003:FR-006](../../../../specs/003-salon-commission-statement/spec.md#L170) | 08 / U | - FR-006: Statement operations MUST leave pooled tier balances, session counts, pricing evidence and activation records unchanged. |
| [003:FR-007](../../../../specs/003-salon-commission-statement/spec.md#L171) | 08 / U | - FR-007: The system MUST exclude historical activity without a live salon commission event. It MUST NOT reconstruct earnings from historical invoices, current plans or legacy commission records. |
| [003:FR-008](../../../../specs/003-salon-commission-statement/spec.md#L172) | 08 / U | - FR-008: Each statement MUST show its employee, period, currency, number, edition, state, event count, gross earnings, deductions, signed current net, opening carry and exact amount due. |
| [003:FR-009](../../../../specs/003-salon-commission-statement/spec.md#L173) | 08 / U | - FR-009: Each event MUST identify its type, actual event time, business date, recorded timezone, earning and event branches, original sale and line, item, performer share and signed commission. A reversal MUST identify the original earning and its business date. |
| [003:FR-010](../../../../specs/003-salon-commission-statement/spec.md#L174) | 08 / U | - FR-010: Repeated preparation MUST return or refresh the existing draft for the same company, employee, currency and month. A new edition is permitted only after the previous edition is approved and new unclaimed events exist. |
| [003:FR-011](../../../../specs/003-salon-commission-statement/spec.md#L175) | 08 / U | - FR-011: A month without eligible new events MUST NOT create a payout or consume carry. A month with recorded zero-value events MUST remain reviewable. |
| [003:FR-012](../../../../specs/003-salon-commission-statement/spec.md#L179) | 08 / U | - FR-012: The salon lifecycle MUST use DRAFT → APPROVED → PAID. Only an approved payable result can become PAID. An approved closed-zero or carried result is terminal for direct payment. Skipped transitions, backward transitions, cancellation and changes to paid statements MUST be refused. |
| [003:FR-013](../../../../specs/003-salon-commission-statement/spec.md#L180) | 08 / U | - FR-013: Drafts MUST be refreshable. Approval MUST verify the reviewed event identities, amounts, carry sources, exact totals and statement identity against the current eligible evidence. Changed evidence MUST require fresh review even when the total is unchanged. |
| [003:FR-014](../../../../specs/003-salon-commission-statement/spec.md#L181) | 08 / U | - FR-014: Approval MUST wait until the first instant of the following calendar month in every applicable snapshotted earning-branch timezone. A qualifying event arriving after approval MUST remain attributable to its original month and become eligible for a separately numbered supplemental statement. |
| [003:FR-015](../../../../specs/003-salon-commission-statement/spec.md#L182) | 08 / U | - FR-015: Approval MUST freeze the included events, carry sources, signed amounts, currency, period, employee, approved total and disposition. Later activity MUST NOT alter these facts. |
| [003:FR-016](../../../../specs/003-salon-commission-statement/spec.md#L183) | 08 / U | - FR-016: The system MUST record the authenticated creator, approver and applicable payer together with server-controlled action times. Clients MUST NOT supply or override those identities or times. |
| [003:FR-017](../../../../specs/003-salon-commission-statement/spec.md#L184) | 08 / U | - FR-017: On approval, an exact negative balance MUST carry forward. Exact zero MUST close without payment. A positive amount that rounds to zero MUST carry forward at its full three-decimal value. Each carry MUST retain its source and may be consumed by exactly one later approved statement for the same company, employee and currency. Draft previews MUST NOT consume it. |
| [003:FR-018](../../../../specs/003-salon-commission-statement/spec.md#L188) | 08 / U | - FR-018: The server MUST calculate all totals using exact integer thousandths and the existing three-decimal commission money helpers. It MUST reject inconsistent submitted totals, invalid precision and unsupported ranges. |
| [003:FR-019](../../../../specs/003-salon-commission-statement/spec.md#L189) | 08 / U | - FR-019: Three-decimal evidence MUST be preserved for all supported GCC currencies without additional rounding of individual commission events or carried balances. |
| [003:FR-020](../../../../specs/003-salon-commission-statement/spec.md#L190) | 08 / U | - FR-020: The final positive amount due MUST be rounded once, half-up, at currency precision for payment. KWD, BHD and OMR use three decimals. SAR, AED and QAR use two decimals. |
| [003:FR-021](../../../../specs/003-salon-commission-statement/spec.md#L191) | 08 / U | - FR-021: The statement MUST retain exact current net, exact carry, exact approved amount due and actual settled amount separately. The signed settlement rounding difference MUST be available for reconciliation. |
| [003:FR-022](../../../../specs/003-salon-commission-statement/spec.md#L192) | 08 / U | - FR-022: Currency streams MUST remain separate. Payment MUST be refused when the recorded currency differs from the company’s current settlement currency or would require conversion. |
| [003:FR-023](../../../../specs/003-salon-commission-statement/spec.md#L193) | 08 / U | - FR-023: Payment MUST require an APPROVED payable statement, an authorized payer, bank_transfer and a nonblank bank-transfer reference. |
| [003:FR-024](../../../../specs/003-salon-commission-statement/spec.md#L194) | 08 / U | - FR-024: A successful settlement MUST pay the entire authorized payable amount in one operation. Partial payments, manual amount overrides and split settlements are outside scope. |
| [003:FR-025](../../../../specs/003-salon-commission-statement/spec.md#L195) | 08 / U | - FR-025: Successful settlement MUST record the actual amount, currency, method, bank reference, payer, payment time and posting outcome against the statement. |
| [003:FR-026](../../../../specs/003-salon-commission-statement/spec.md#L196) | 08 / U | - FR-026: When auto-post is ON, payment MUST create one balanced commission_payout voucher debiting the designated commission cost account and crediting the actual bank account for the settled amount. The statement MUST be its voucher reference. |
| [003:FR-027](../../../../specs/003-salon-commission-statement/spec.md#L197) | 08 / U | - FR-027: When auto-post is ON, missing or invalid accounts, a closed or unavailable financial period, a failed settings read or unsuccessful posting MUST prevent payment. A bank transfer MUST never fall back to Cash. |
| [003:FR-028](../../../../specs/003-salon-commission-statement/spec.md#L198) | 08 / U | - FR-028: Station 4.6 MUST refuse cash and every other unsupported payment method and MUST NOT create drawer movements. Cash payout is a follow-up after station 3.5, reusing its pay-out movement and approval rule through the existing drawer path. |
| [003:FR-029](../../../../specs/003-salon-commission-statement/spec.md#L199) | 08 / U | - FR-029: Commission payment MUST NOT create a customer receipt, alter customer invoice balances or affect sales revenue. |
| [003:FR-030](../../../../specs/003-salon-commission-statement/spec.md#L200) | 08 / U | - FR-030: Payment and required accounting effects MUST succeed or fail in one transaction. When auto-post is OFF, payment MUST record posting skipped: auto-post off without a voucher. The shared postIfEnabled decision defined in the layaway specification R05 MUST govern both outcomes. A failed payment MUST leave the statement APPROVED. |
| [003:FR-031](../../../../specs/003-salon-commission-statement/spec.md#L201) | 08 / U | - FR-031: Repeated or concurrent preparation, approval and payment MUST NOT duplicate statements, approvals, carry consumption, settlements or accounting entries. Conflicting retries MUST be refused. A valid replay MUST preserve the original posting outcome. |
| [003:FR-032](../../../../specs/003-salon-commission-statement/spec.md#L202) | 08 / U | - FR-032: Paid, approved-payable, closed-zero and carried amounts MUST remain distinguishable for future payroll integration. Station 4.6 MUST NOT automatically add commission to salary slips. |
| [003:FR-033](../../../../specs/003-salon-commission-statement/spec.md#L206) | 08 / U | - FR-033: Every operation, including employee selection, list, detail, export, approval, payment and replay, MUST enforce the authenticated company and current effective authorization. |
| [003:FR-034](../../../../specs/003-salon-commission-statement/spec.md#L207) | 08 / U | - FR-034: Company-wide access and manageCommissions MUST be required for preparation, management history, full detail, approval and export. Company-wide access and manageAccounting MUST be required for the settlement queue and payment. A person holding both may approve and pay the same statement. Accounting-only users receive the minimum payment evidence required for settlement. |
| [003:FR-035](../../../../specs/003-salon-commission-statement/spec.md#L208) | 08 / U | - FR-035: Every referenced employee, actor, event, statement, carry source, branch and accounting resource MUST belong to the current company and authorized scope. |
| [003:FR-036](../../../../specs/003-salon-commission-statement/spec.md#L209) | 08 / U | - FR-036: Existing visibility rules covering both event and earning branches MUST remain effective. Restricted users MUST NOT receive incomplete company-wide results, hidden events or pooled balances. |
| [003:FR-037](../../../../specs/003-salon-commission-statement/spec.md#L210) | 08 / U | - FR-037: The system MUST reuse commission_payouts for salon statement identity, lifecycle and settlement evidence, with an explicit distinction between salon and legacy auto-service payouts. |
| [003:FR-038](../../../../specs/003-salon-commission-statement/spec.md#L211) | 08 / U | - FR-038: Existing auto-service commission calculation, creation, approval, payment, cancellation and historical reporting MUST retain their existing behavior. Salon statements MUST NOT consume or modify legacy commissions. |
| [003:FR-039](../../../../specs/003-salon-commission-statement/spec.md#L212) | 08 / U | - FR-039: Legacy payout history, employee self-service, legacy payout mutations and related summaries MUST exclude salon statements. |
| [003:FR-040](../../../../specs/003-salon-commission-statement/spec.md#L213) | 08 / U | - FR-040: Staff deactivation or reassignment MUST NOT remove previously earned commission or prevent otherwise authorized settlement. |
| [003:FR-041](../../../../specs/003-salon-commission-statement/spec.md#L217) | 08 / U | - FR-041: Authorized commission managers MUST be able to export a complete individual statement in DRAFT, APPROVED or PAID state as CSV. |
| [003:FR-042](../../../../specs/003-salon-commission-statement/spec.md#L218) | 08 / U | - FR-042: CSV MUST include statement and employee identity, edition, attribution month, currency, state, disposition, event details, signed three-decimal amounts, source references, carry sources, totals and applicable approval, payment and posting evidence. |
| [003:FR-043](../../../../specs/003-salon-commission-statement/spec.md#L219) | 08 / U | - FR-043: CSV MUST preserve Arabic and English text, use unambiguous dates and numeric values, escape special characters and prevent spreadsheet interpretation of untrusted text as formulas. |
| [003:FR-044](../../../../specs/003-salon-commission-statement/spec.md#L220) | 08 / U | - FR-044: CSV MUST reconcile exactly with the corresponding statement. Draft exports MUST identify their draft status. Approved and paid exports MUST use frozen financial evidence. |
| [003:FR-045](../../../../specs/003-salon-commission-statement/spec.md#L221) | 08 / U | - FR-045: The experience MUST support Arabic RTL and English LTR, Latin digits, Gregorian dates and company display preferences while preserving recorded business-date attribution. |
| [003:FR-046](../../../../specs/003-salon-commission-statement/spec.md#L222) | 08 / U | - FR-046: The experience MUST work at 390, 820, 1024 and 1440 px in both directions without horizontal page scrolling. Tables MUST retain every column with internal horizontal scrolling. Touch targets MUST be at least 44 px below 1024 px. |
| [003:FR-047](../../../../specs/003-salon-commission-statement/spec.md#L223) | 08 / U | - FR-047: The system MUST distinguish loading, no activity, insufficient permission, stale review, open month, invalid transition, carried balance, closed-zero result, unavailable payment and failed settlement. Failed actions MUST explain the corrective action without claiming success. |
| [003:SC-001](../../../../specs/003-salon-commission-statement/spec.md#L240) | 08 / U | - SC-001: Every tested statement reconciles exactly to eligible signed events plus uniquely consumed opening carry, with zero missing events, duplicate events or double-recovered balances. |
| [003:SC-002](../../../../specs/003-salon-commission-statement/spec.md#L241) | 08 / U | - SC-002: All tested cross-month returns, voids, month-close boundaries and late events use the correct attribution month and snapshotted earning timezone. |
| [003:SC-003](../../../../specs/003-salon-commission-statement/spec.md#L242) | 08 / U | - SC-003: All six supported GCC currencies produce the expected payable amount against independently calculated half-up examples, including zero, negative, sub-unit and range-boundary cases. |
| [003:SC-004](../../../../specs/003-salon-commission-statement/spec.md#L243) | 08 / U | - SC-004: Every approved and paid statement retains its correct actors, action times, approved evidence, disposition and original posting outcome after subsequent activity. |
| [003:SC-005](../../../../specs/003-salon-commission-statement/spec.md#L244) | 08 / U | - SC-005: Twenty simultaneous settlement requests for one approved statement produce exactly one payment and the applicable accounting effects. |
| [003:SC-006](../../../../specs/003-salon-commission-statement/spec.md#L245) | 08 / U | - SC-006: Every failed payment leaves the statement unpaid and produces zero surviving partial accounting or drawer movements. ON-success produces one voucher, ON-missing-account blocks payment and OFF-success records the required reason without a voucher. |
| [003:SC-007](../../../../specs/003-salon-commission-statement/spec.md#L246) | 08 / U | - SC-007: Across at least two companies and three branches, unauthorized users receive zero foreign or restricted records, totals, exports or successful actions. |
| [003:SC-008](../../../../specs/003-salon-commission-statement/spec.md#L247) | 08 / U | - SC-008: Every exported statement matches its displayed financial evidence and contains 100% of its events, including statements containing at least 1,000 events. |
| [003:SC-009](../../../../specs/003-salon-commission-statement/spec.md#L248) | 08 / U | - SC-009: At least 95% of statement views containing up to 1,000 events become usable within three seconds under the repeatable measurement procedure in quickstart.md. |
| [003:SC-010](../../../../specs/003-salon-commission-statement/spec.md#L249) | 08 / U | - SC-010: At least four of five representative commission managers can prepare, verify and export a statement within two minutes without assistance. |
| [003:SC-011](../../../../specs/003-salon-commission-statement/spec.md#L250) | 08 / U | - SC-011: All existing auto-service commission and payout acceptance scenarios retain their prior outcomes. |
| [003:SC-012](../../../../specs/003-salon-commission-statement/spec.md#L251) | 08 / U | - SC-012: All eight required language and viewport combinations pass preparation, review and export journeys without horizontal page overflow or inaccessible actions. |

</details>


<details>
<summary>010 · 73 rows</summary>

| Source | Phase / signal | Source line |
|---|---|---|
| [010:FR-001](../../../../specs/010-salon-staff-file/spec.md#L183) | 03 / U | - FR-001 The system MUST provide a staff-file entry through the existing salon HR employee-management experience. |
| [010:FR-002](../../../../specs/010-salon-staff-file/spec.md#L184) | 03 / U | - FR-002 Each document MUST belong to one tenant and one staff user in that tenant. |
| [010:FR-003](../../../../specs/010-salon-staff-file/spec.md#L185) | 03 / U | - FR-003 The tenant users record MUST establish staff identity. An employee_profiles record MUST NOT be required. |
| [010:FR-004](../../../../specs/010-salon-staff-file/spec.md#L186) | 03 / U | - FR-004 Initial uploads and renewals MUST require an active staff user in the current tenant. |
| [010:FR-005](../../../../specs/010-salon-staff-file/spec.md#L187) | 03 / U | - FR-005 Supported document types MUST be residence_permit and health_certificate. |
| [010:FR-006](../../../../specs/010-salon-staff-file/spec.md#L188) | 03 / U | - FR-006 Every document MUST have a valid Gregorian expiry date, stored file, authenticated uploader and server-recorded upload time. |
| [010:FR-007](../../../../specs/010-salon-staff-file/spec.md#L189) | 03 / U | - FR-007 The system MUST independently identify missing, valid, expiring_soon, expires_today and expired for both supported types. |
| [010:FR-008](../../../../specs/010-salon-staff-file/spec.md#L190) | 03 / U | - FR-008 Authorized users MUST be able to review, download, replace and remove current documents. |
| [010:FR-009](../../../../specs/010-salon-staff-file/spec.md#L191) | 03 / U | - FR-009 The system MUST enforce one current revision per tenant, staff member and document type. |
| [010:FR-010](../../../../specs/010-salon-staff-file/spec.md#L192) | 03 / U | - FR-010 Replacement MUST preserve the previous current record until the new revision is successfully validated and committed. |
| [010:FR-011](../../../../specs/010-salon-staff-file/spec.md#L196) | 03 / U | - FR-011 Staff documents MUST be company-level HR records independent of branch assignment. |
| [010:FR-012](../../../../specs/010-salon-staff-file/spec.md#L197) | 03 / U | - FR-012 Each person-facing operation MUST require an authenticated active company actor, applicable active membership, company-wide scope and effective manageStaffDocuments. |
| [010:FR-013](../../../../specs/010-salon-staff-file/spec.md#L198) | 03 / U | - FR-013 An authenticated scoped user MUST receive 403 COMPANY_SCOPE_REQUIRED using the existing reason envelope before protected work. |
| [010:FR-014](../../../../specs/010-salon-staff-file/spec.md#L199) | 03 / U | - FR-014 Missing and foreign document or staff identifiers MUST be indistinguishable to the requester. |
| [010:FR-015](../../../../specs/010-salon-staff-file/spec.md#L200) | 03 / U | - FR-015 uploadFiles, manageFiles, deleteFiles, manageUsers, manageEmployees and viewPayroll MUST NOT independently grant staff-document access. |
| [010:FR-016](../../../../specs/010-salon-staff-file/spec.md#L201) | 03 / U | - FR-016 Each operation MUST perform fresh server-side authorization using current actor identity, membership, role, custom-role overrides and module access. All five handlers MUST follow the shared authorization mapping. |
| [010:FR-017](../../../../specs/010-salon-staff-file/spec.md#L202) | 03 / U | - FR-017 Generic file management, search, preview, thumbnail, collection, version, copy and attachment-linking operations MUST NOT disclose or manipulate staff documents. |
| [010:FR-018](../../../../specs/010-salon-staff-file/spec.md#L206) | 03 / U | - FR-018 Uploads MUST pass B3 checkUploadedFileType before permanent storage. |
| [010:FR-019](../../../../specs/010-salon-staff-file/spec.md#L207) | 03 / U | - FR-019 The allowlist MUST contain PDF, JPEG and PNG only. The maximum file size MUST be 10 MiB. |
| [010:FR-020](../../../../specs/010-salon-staff-file/spec.md#L208) | 03 / U | - FR-020 Reject empty files, unsupported signatures, contradictory declared MIME types and mismatched or missing extensions. Persist the detected MIME and canonical extension. |
| [010:FR-021](../../../../specs/010-salon-staff-file/spec.md#L209) | 03 / U | - FR-021 Preserve B3 INVALID_FILE_TYPE and FILE_TYPE_MISMATCH for localized presentation. |
| [010:FR-022](../../../../specs/010-salon-staff-file/spec.md#L210) | 03 / U | - FR-022 Enforce the existing storage quota before accepting uploads and maintain correct retained usage after upload, replacement, removal and storage recalculation. |
| [010:FR-023](../../../../specs/010-salon-staff-file/spec.md#L211) | 03 / U | - FR-023 Staff-document objects MUST use the private-attachments storage path exclusively, regardless of ATTACHMENTS_PRIVATE or tenant rollout settings. Production switch changes remain owner-reserved. |
| [010:FR-024](../../../../specs/010-salon-staff-file/spec.md#L212) | 03 / U | - FR-024 Staff documents MUST NOT reuse public objects, generic deduplication candidates or objects belonging to another tenant. |
| [010:FR-025](../../../../specs/010-salon-staff-file/spec.md#L213) | 03 / U | - FR-025 Responses MUST NOT expose raw storage keys, public CDN URLs, original storage paths or reusable signed URLs. |
| [010:FR-026](../../../../specs/010-salon-staff-file/spec.md#L214) | 03 / I | - FR-026 Downloads MUST use authenticated application endpoints, safe filenames, Cache-Control: private, no-store and X-Content-Type-Options: nosniff. |
| [010:FR-027](../../../../specs/010-salon-staff-file/spec.md#L215) | 03 / U | - FR-027 Failed mutations MUST NOT leave accessible orphan objects, incomplete document records or incorrect storage charges. Unreferenced staged objects MUST have recoverable cleanup. |
| [010:FR-028](../../../../specs/010-salon-staff-file/spec.md#L219) | 03 / U | - FR-028 Store expiry as a Gregorian calendar date in years 0001–9999. Use the tenant's configured timezone with Asia/Kuwait fallback. |
| [010:FR-029](../../../../specs/010-salon-staff-file/spec.md#L220) | 03 / I | - FR-029 Calculate D as the Gregorian calendar-day difference between expiry and the tenant's current date. The display window is 30 days. Evaluate each reminder threshold independently. |
| [010:FR-030](../../../../specs/010-salon-staff-file/spec.md#L231) | 03 / U | - FR-030 Automatically evaluate eligible documents at least once per tenant-local calendar day under normal operation. Run the scheduled invocation hourly. |
| [010:FR-031](../../../../specs/010-salon-staff-file/spec.md#L232) | 03 / P | - FR-031 Include missed and late eligible thresholds. For a successful upload or renewal with 1 ≤ D ≤ 7, evaluate all outstanding thresholds in the filing transaction. Never publish a new advance reminder when D ≤ 0. |
| [010:FR-032](../../../../specs/010-salon-staff-file/spec.md#L233) | 03 / P | - FR-032 Deliver at most one advance reminder per tenant, current revision, recipient account and threshold. |
| [010:FR-033](../../../../specs/010-salon-staff-file/spec.md#L234) | 03 / U | - FR-033 Duplicate prevention MUST survive concurrent evaluations, retries, application restarts, notification reading and dismissal. |
| [010:FR-034](../../../../specs/010-salon-staff-file/spec.md#L235) | 03 / U | - FR-034 Recipients MUST be distinct active linked accounts with active same-tenant users, active membership, company scope, enabled HR and effective manageStaffDocuments. |
| [010:FR-035](../../../../specs/010-salon-staff-file/spec.md#L236) | 03 / U | - FR-035 Use the existing persistent in-app account notification inbox and account-targeted realtime refresh. Publish the delivery claim and inbox record atomically. |
| [010:FR-036](../../../../specs/010-salon-staff-file/spec.md#L237) | 03 / U | - FR-036 Store a fixed message key and allowlisted string parameters. Each parameter value MUST contain at most 500 characters. Render generic translated title and message through i18n at read time. Exclude employee details, document identifiers, document numbers, filenames, contents and storage references from displayed copy, notification metadata and realtime payloads. |
| [010:FR-037](../../../../specs/010-salon-staff-file/spec.md#L238) | 03 / U | - FR-037 Opening a reminder MUST establish the intended authenticated company context and recheck authorization before displaying HR information. |
| [010:FR-038](../../../../specs/010-salon-staff-file/spec.md#L239) | 03 / U | - FR-038 Replacement and removal MUST invalidate the former revision's delivery state and linked inbox records. A new revision receives independent eligibility. |
| [010:FR-039](../../../../specs/010-salon-staff-file/spec.md#L240) | 03 / U | - FR-039 Exclude inactive staff, inactive recipients and locked, suspended or cancelled companies from new delivery. |
| [010:FR-040](../../../../specs/010-salon-staff-file/spec.md#L241) | 03 / U | - FR-040 Process documents in ascending (tenant_id, id) order using batches of at most 500 and persisted progress. Resume safely after interruption. A failing tenant MUST NOT indefinitely block another tenant. |
| [010:FR-041](../../../../specs/010-salon-staff-file/spec.md#L245) | 03 / U | - FR-041 Apply Q3 retention. Successful replacement MUST remove the superseded stored file after commit when unreferenced. Applicable file-row release MUST honor the platform dependency guard and return 409 FOREIGN_FILE_DEPENDENCIES without partial mutation on refusal. |
| [010:FR-042](../../../../specs/010-salon-staff-file/spec.md#L246) | 03 / U | - FR-042 Deactivation MUST preserve existing documents and authorized review, download and removal. |
| [010:FR-043](../../../../specs/010-salon-staff-file/spec.md#L247) | 03 / U | - FR-043 Permanent tenant deletion MUST remove staff documents, reminder state, matching global inbox records, associated audit rows and unreferenced private objects. |
| [010:FR-044](../../../../specs/010-salon-staff-file/spec.md#L248) | 03 / U | - FR-044 Support both cascadeDeleteTenant and the account company-deletion workflow. The explicit cascade MUST operate successfully with normal storage triggers. |
| [010:FR-045](../../../../specs/010-salon-staff-file/spec.md#L249) | 03 / U | - FR-045 Physically delete released objects only after the corresponding database commit. Retain identifiable, recoverable cleanup work after failure. |
| [010:FR-046](../../../../specs/010-salon-staff-file/spec.md#L250) | 03 / U | - FR-046 Preserve objects with surviving valid references. Verify tenant ownership before every physical removal. Reuse the integrated platform lifecycle helpers. |
| [010:FR-047](../../../../specs/010-salon-staff-file/spec.md#L251) | 03 / P | - FR-047 Upload, download, replacement and removal MUST produce a committed tenant-scoped audit record identifying actor, action, current revision and time. Replacement MUST additionally identify the previous revision. Exclude sensitive filenames and contents. |
| [010:FR-048](../../../../specs/010-salon-staff-file/spec.md#L255) | 03 / U | - FR-048 Deliver the schema through one PM-numbered M-413 migration with matching journal, snapshot and from-empty validation. |
| [010:FR-049](../../../../specs/010-salon-staff-file/spec.md#L256) | 03 / U | - FR-049 Every new tenant-owned table MUST carry a non-null tenant_id, enable and force RLS and implement the standard tenant_isolation_policy for app_user with USING and WITH CHECK. |
| [010:FR-050](../../../../specs/010-salon-staff-file/spec.md#L257) | 03 / U | - FR-050 Grant standard application DML and revoke TRUNCATE, TRIGGER and REFERENCES on new tenant tables. |
| [010:FR-051](../../../../specs/010-salon-staff-file/spec.md#L258) | 03 / U | - FR-051 Staff references MUST use (tenant_id, user_id) against users(tenant_id, id). Preserve same-tenant integrity for every tenant-owned relationship. |
| [010:FR-052](../../../../specs/010-salon-staff-file/spec.md#L259) | 03 / U | - FR-052 Use tenant wrappers and explicit tenant filters. The scheduler MUST enter withTenant independently for each company. Both permanent deletion paths MUST establish transaction-local app.tenant_id inside their existing transaction before any staff-document access. Tenant cleanup MUST remain atomic with company deletion. |
| [010:FR-053](../../../../specs/010-salon-staff-file/spec.md#L260) | 03 / U | - FR-053 Cover new routes, system callers and database access through the isolation inventory, reviewed allowlists, branch-scope tests and RLS coverage. Restrict system context to genuine system operations. |
| [010:FR-054](../../../../specs/010-salon-staff-file/spec.md#L261) | 03 / U | - FR-054 Two-tenant PGlite tests MUST establish isolation for metadata, relationships, renewal, removal, reminders, scheduler processing and permanent deletion. |
| [010:FR-055](../../../../specs/010-salon-staff-file/spec.md#L262) | 03 / U | - FR-055 Preserve existing attachment branch assignments, existing access rules and standard RLS policy structure. Introduce no additional restrictive RLS policies. |
| [010:FR-056](../../../../specs/010-salon-staff-file/spec.md#L266) | 03 / U | - FR-056 Follow existing HR navigation and company-only visibility rules. Permit document-only HR entry without granting manageEmployees. |
| [010:FR-057](../../../../specs/010-salon-staff-file/spec.md#L267) | 03 / U | - FR-057 Provide Arabic and English translations for every new label, document type, expiry status, validation refusal, confirmation and reminder. |
| [010:FR-058](../../../../specs/010-salon-staff-file/spec.md#L268) | 03 / U | - FR-058 Support Arabic RTL, English LTR, Gregorian dates, Latin digits and tenant formatting preferences. |
| [010:FR-059](../../../../specs/010-salon-staff-file/spec.md#L269) | 03 / U | - FR-059 Verify 390, 820, 1024 and 1440 px without horizontal page overflow. Touch targets below 1024 px MUST measure at least 44 × 44 px. |
| [010:FR-060](../../../../specs/010-salon-staff-file/spec.md#L270) | 03 / U | - FR-060 Preserve all table columns on phones with internal horizontal scrolling and smaller text. Follow ui-sdk adoption rules. |
| [010:FR-061](../../../../specs/010-salon-staff-file/spec.md#L271) | 03 / U | - FR-061 Distinguish loading, empty, unavailable, unauthorized, validation, conflict and successful operation states. |
| [010:FR-062](../../../../specs/010-salon-staff-file/spec.md#L272) | 03 / U | - FR-062 Communicate expiry status through text independently of color. |
| [010:SC-001](../../../../specs/010-salon-staff-file/spec.md#L288) | 03 / U | - SC-001 At least 90% of a minimum of ten representative filing trials complete within 60 seconds, measured from opening the filing workflow until the saved expiry status becomes visible. Include both languages and both document types. |
| [010:SC-002](../../../../specs/010-salon-staff-file/spec.md#L289) | 03 / U | - SC-002 Every valid upload remains associated with the correct tenant and staff member after reload and company switching. |
| [010:SC-003](../../../../specs/010-salon-staff-file/spec.md#L290) | 03 / U | - SC-003 Every invalid or mismatched fixture is rejected without a retained document, accessible object or permanent charge. |
| [010:SC-004](../../../../specs/010-salon-staff-file/spec.md#L291) | 03 / U | - SC-004 Under normal operation, each continuously eligible recipient receives exactly one reminder for each outstanding revision and threshold within 24 hours of eligibility and before the tenant-local expiry date. Successful uploads and renewals at 1 ≤ D ≤ 7 evaluate and publish eligible outstanding reminders during filing, including D = 1 immediately before midnight. Eligibility ends at D = 0. An interrupted evaluation or newly eligible recipient can catch up only while D ≥ 1. No new advance reminder is published on or after expiry. |
| [010:SC-005](../../../../specs/010-salon-staff-file/spec.md#L292) | 03 / U | - SC-005 Repeated, overlapping and resumed evaluations produce zero duplicate reminders. |
| [010:SC-006](../../../../specs/010-salon-staff-file/spec.md#L293) | 03 / U | - SC-006 All tenant-local calendar boundary cases produce the correct status, including midnight, month-end, year-end and leap day. |
| [010:SC-007](../../../../specs/010-salon-staff-file/spec.md#L294) | 03 / U | - SC-007 Unauthorized users receive zero staff metadata, file contents or storage references across the application access matrix with both rollout settings. Anonymous bucket/CDN denial requires separate operational evidence. |
| [010:SC-008](../../../../specs/010-salon-staff-file/spec.md#L295) | 03 / U | - SC-008 Every failed replacement preserves the previous available document, expiry, reminder state and retained charge, including an applicable foreign dependency refusal. |
| [010:SC-009](../../../../specs/010-salon-staff-file/spec.md#L296) | 03 / U | - SC-009 Both completed permanent deletion workflows leave zero current staff documents and outstanding staff reminders for the deleted tenant. Other tenants remain unchanged. The explicit cascade passes with normal triggers. |
| [010:SC-010](../../../../specs/010-salon-staff-file/spec.md#L297) | 03 / U | - SC-010 All eight language-and-viewport combinations pass responsive and localization checks. |
| [010:SC-011](../../../../specs/010-salon-staff-file/spec.md#L298) | 03 / U | - SC-011 Retained storage usage matches the expected document bytes after upload, replacement, removal and both recalculation paths. |

</details>


<details>
<summary>011 · 87 rows</summary>

| Source | Phase / signal | Source line |
|---|---|---|
| [011:FR-001](../../../../specs/011-salon-qr-attendance/spec.md#L327) | 09 / U | - FR-001: Support attendance for every business type with employees, including mixed-business tenants. |
| [011:FR-002](../../../../specs/011-salon-qr-attendance/spec.md#L328) | 09 / U | - FR-002: Require an authenticated company session, existing active local user and active membership for account-backed sessions. |
| [011:FR-003](../../../../specs/011-salon-qr-attendance/spec.md#L329) | 09 / U | - FR-003: Derive personal attendance exclusively from authenticated identity. Only dedicated manager correction may select another subject. Never provision or link employees. |
| [011:FR-004](../../../../specs/011-salon-qr-attendance/spec.md#L330) | 09 / U | - FR-004: Require an existing active employee_profiles row for every attendance subject and personal attendance read. |
| [011:FR-005](../../../../specs/011-salon-qr-attendance/spec.md#L331) | 09 / U | - FR-005: Apply current station 1.9 company, activity and direct branch scope. Fail closed when authorization cannot be resolved. |
| [011:FR-006](../../../../specs/011-salon-qr-attendance/spec.md#L332) | 09 / U | - FR-006: Independently verify tenant ownership, active branch and active parent activity. Check attendance enablement only through isAttendanceEnabledFor(tenant/activity) in src/lib/attendance/enablement.ts for branch selection, reads, writes and replay authorization. It returns true for all business types in 4.7. No attendance route or query may hard-code businessType = 'salon' or any business-type filter. |
| [011:FR-007](../../../../specs/011-salon-qr-attendance/spec.md#L333) | 09 / U | - FR-007: Require fresh displayAttendanceQr permission for issuance and configuration. Seed owner, manager and hr_manager. Preserve company and custom-role overrides and owner semantics. |
| [011:FR-008](../../../../specs/011-salon-qr-attendance/spec.md#L334) | 09 / U | - FR-008: Display access grants no employee-management, payroll or colleague attendance access. |
| [011:FR-009](../../../../specs/011-salon-qr-attendance/spec.md#L335) | 09 / U | - FR-009: Attendance works independently of POS profiles, warehouse assignments, cashier permissions and POS shifts. |
| [011:FR-010](../../../../specs/011-salon-qr-attendance/spec.md#L339) | 09 / U | - FR-010: An authorized operator can present branch name, branch code, current QR and remaining validity. |
| [011:FR-011](../../../../specs/011-salon-qr-attendance/spec.md#L340) | 09 / U | - FR-011: Automatically rotate aligned windows using exactly 30, 45 or 60 seconds, default 30. Support tenant defaults and authorized branch overrides. Changes apply to subsequent windows. |
| [011:FR-012](../../../../specs/011-salon-qr-attendance/spec.md#L341) | 09 / U | - FR-012: Authenticate version, exact purpose attendance, signing-key identity, tenant, branch, start, end and effective window length. |
| [011:FR-013](../../../../specs/011-salon-qr-attendance/spec.md#L342) | 09 / U | - FR-013: Use dedicated server-only attendance signing material. |
| [011:FR-014](../../../../specs/011-salon-qr-attendance/spec.md#L343) | 09 / U | - FR-014: Accept new personal QR actions only for authentic challenges matching the current tenant, confirmed branch and established branch window. |
| [011:FR-015](../../../../specs/011-salon-qr-attendance/spec.md#L344) | 09 / U | - FR-015: Apply window_start &lt;= server_now &lt; window_end without additional grace windows. Device time and local calendar boundaries cannot extend or reset a window. |
| [011:FR-016](../../../../specs/011-salon-qr-attendance/spec.md#L345) | 09 / U | - FR-016: Reject missing, malformed, unsupported, forged, expired, future or incorrectly scoped challenges without attendance mutation. |
| [011:FR-017](../../../../specs/011-salon-qr-attendance/spec.md#L346) | 09 / U | - FR-017: Exclude employee information, salaries, session credentials and signing material from QR payloads. |
| [011:FR-018](../../../../specs/011-salon-qr-attendance/spec.md#L347) | 09 / U | - FR-018: Reauthorize every issuance. Clear expired challenges even when refresh fails. |
| [011:FR-019](../../../../specs/011-salon-qr-attendance/spec.md#L348) | 09 / U | - FR-019: Support coordinated signing-key rotation, bounded previous-key verification and immediate compromised-key revocation. |
| [011:FR-020](../../../../specs/011-salon-qr-attendance/spec.md#L352) | 09 / U | - FR-020: Require deliberate Clock In or Clock Out selection and branch confirmation. Repeated decoding must never toggle the action. |
| [011:FR-021](../../../../specs/011-salon-qr-attendance/spec.md#L353) | 09 / U | - FR-021: Successful Clock In creates one open interval and one immutable personal action consumption. |
| [011:FR-022](../../../../specs/011-salon-qr-attendance/spec.md#L354) | 09 / U | - FR-022: Permit at most one open interval per company and subject, including concurrent cross-branch submissions. |
| [011:FR-023](../../../../specs/011-salon-qr-attendance/spec.md#L355) | 09 / U | - FR-023: Clock Out closes only the expected open attendance belonging to the validated subject at the same branch. |
| [011:FR-024](../../../../specs/011-salon-qr-attendance/spec.md#L356) | 09 / U | - FR-024: Reject missing, closed, changed or mismatched target intervals and chronologically invalid transitions. |
| [011:FR-025](../../../../specs/011-salon-qr-attendance/spec.md#L357) | 09 / U | - FR-025: Permit multiple completed intervals on one local date. |
| [011:FR-026](../../../../specs/011-salon-qr-attendance/spec.md#L358) | 09 / U | - FR-026: Permit overnight and multi-day intervals without automatic closure, splitting, rounding or duration adjustment. |
| [011:FR-027](../../../../specs/011-salon-qr-attendance/spec.md#L359) | 09 / U | - FR-027: Record the effective instant, timezone, Gregorian local date, local time and UTC offset independently for each QR or manual endpoint. Resolve the authorized branch timezone with tenant fallback through existing resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone }) in src/lib/utils/date-format.ts. Use the same resolution for every station 4.7 business-date calculation. Introduce no additional timezone resolver. |
| [011:FR-028](../../../../specs/011-salon-qr-attendance/spec.md#L360) | 09 / U | - FR-028: Preserve historical evidence through subsequent employee, timezone, grant and branch changes. |
| [011:FR-029](../../../../specs/011-salon-qr-attendance/spec.md#L364) | 09 / U | - FR-029: Permit one successful transition per tenant, employee, branch and authoritative submission window across both sources, regardless of action, device, display, recorder, signing key or retry key. |
| [011:FR-030](../../../../specs/011-salon-qr-attendance/spec.md#L365) | 09 / U | - FR-030: Independent eligible employees may consume the same challenge. |
| [011:FR-031](../../../../specs/011-salon-qr-attendance/spec.md#L366) | 09 / U | - FR-031: Generate one distinct UUID idempotency key per deliberate action and retain it for identical retries. |
| [011:FR-032](../../../../specs/011-salon-qr-attendance/spec.md#L367) | 09 / U | - FR-032: Return an identical retained committed result after current identity, membership, eligibility and stored-resource authorization. Do not reapply original QR freshness or correction-date eligibility to committed results. |
| [011:FR-033](../../../../specs/011-salon-qr-attendance/spec.md#L368) | 09 / U | - FR-033: Refuse changed intent, resources or evidence under the same retained key. Never release another actor's result. |
| [011:FR-034](../../../../specs/011-salon-qr-attendance/spec.md#L369) | 09 / U | - FR-034: Commit interval change, endpoint consumption, applicable correction audit and successful retry result in one transaction. Roll back attendance effects on failure. |
| [011:FR-035](../../../../specs/011-salon-qr-attendance/spec.md#L370) | 09 / U | - FR-035: Preserve database-enforced duplicate protection independently of retry retention and key changes. |
| [011:FR-036](../../../../specs/011-salon-qr-attendance/spec.md#L371) | 09 / U | - FR-036: Preserve single-open and personal-window guarantees across replicas, concurrent devices and both submission sources. |
| [011:FR-037](../../../../specs/011-salon-qr-attendance/spec.md#L372) | 09 / U | - FR-037: Enforce separate atomic issuance, scan, settings-write and correction-write allowances by tenant and local actor. Return actionable retry timing. Fail closed when allowance cannot be established. |
| [011:FR-038](../../../../specs/011-salon-qr-attendance/spec.md#L376) | 09 / U | - FR-038: Provide personal status, eligible branches, permitted actions and latest authorized successful action from either source. Under HR for every business type, show personal status to eligible employees and QR display/configuration to displayAttendanceQr holders within scope. Neither entry uses salonOnly. |
| [011:FR-039](../../../../specs/011-salon-qr-attendance/spec.md#L377) | 09 / U | - FR-039: Confirm action, branch and effective local timestamp. Identify recovered results separately from newly committed actions. |
| [011:FR-040](../../../../specs/011-salon-qr-attendance/spec.md#L378) | 09 / U | - FR-040: Translate loading, camera, decoder, invalid QR, expiry, branch, access, duplicate attendance, missing attendance, consumed window, throttling, offline, uncertain outcome, assistance, correction validation and service failure states. |
| [011:FR-041](../../../../specs/011-salon-qr-attendance/spec.md#L379) | 09 / U | - FR-041: Require online confirmation. Never queue attendance actions, backdate employee QR actions or indicate success before confirmation. |
| [011:FR-042](../../../../specs/011-salon-qr-attendance/spec.md#L380) | 09 / U | - FR-042: Request camera access only after explicit intent. Stop media tracks on completion, cancellation, navigation, unmount and visibility loss. Never record, upload or retain frames. |
| [011:FR-043](../../../../specs/011-salon-qr-attendance/spec.md#L381) | 09 / U | - FR-043: Active presentation exposes no employee identity, account controls, attendance history, unrelated notifications or management controls. |
| [011:FR-044](../../../../specs/011-salon-qr-attendance/spec.md#L382) | 09 / U | - FR-044: Support Arabic RTL and English LTR through existing translations, Latin digits, Gregorian dates and company date and clock preferences. |
| [011:FR-045](../../../../specs/011-salon-qr-attendance/spec.md#L383) | 09 / U | - FR-045: Verify every changed screen at 390, 820, 1024 and 1440 px in both directions. Prevent horizontal page scrolling. Provide touch targets of at least 44 px below 1024 px. Preserve table columns with internal scrolling. |
| [011:FR-046](../../../../specs/011-salon-qr-attendance/spec.md#L387) | 09 / U | - FR-046: Use authenticated tenant contexts and explicit tenant predicates. Validate every client-supplied resource against current ownership and scope. |
| [011:FR-047](../../../../specs/011-salon-qr-attendance/spec.md#L388) | 09 / U | - FR-047: Every new tenant table requires non-null tenant_id, ENABLE and FORCE RLS, and standard tenant_isolation_policy with USING and WITH CHECK for app_user. Introduce no RESTRICTIVE branch policy. |
| [011:FR-048](../../../../specs/011-salon-qr-attendance/spec.md#L389) | 09 / U | - FR-048: Use composite tenant-user, tenant-branch, tenant-recorder and tenant-attendance foreign keys for applicable references. |
| [011:FR-049](../../../../specs/011-salon-qr-attendance/spec.md#L390) | 09 / U | - FR-049: Register attendance tables and handlers in applicable tenant isolation and branch scope inventories. Preserve existing exemption boundaries. |
| [011:FR-050](../../../../specs/011-salon-qr-attendance/spec.md#L391) | 09 / U | - FR-050: Preserve attributable attendance evidence and atomic settings audits. Distinguish invalid signatures, replay, denied scope, throttling and signing failures through sanitized diagnostics. |
| [011:FR-051](../../../../specs/011-salon-qr-attendance/spec.md#L392) | 09 / U | - FR-051: Ordinary staff and display-only operators cannot edit, delete or backdate historical evidence. Preserve records after ordinary deactivation. Manager correction cannot alter an existing endpoint. |
| [011:FR-052](../../../../specs/011-salon-qr-attendance/spec.md#L393) | 09 / U | - FR-052: Authorized tenant deletion removes attendance records, consumptions, settings, counters, correction audits, applicable retries and dependent feature data in foreign-key-safe order while preserving other tenants. |
| [011:FR-053](../../../../specs/011-salon-qr-attendance/spec.md#L394) | 09 / U | - FR-053: Keep signing secrets and complete challenges out of URLs, logs, analytics, persistent browser storage, caches, error reports and stored retry responses. |
| [011:FR-054](../../../../specs/011-salon-qr-attendance/spec.md#L395) | 09 / P | - FR-054: Collect no coordinates or location permissions. Make no claim of physical-presence verification. |
| [011:FR-055](../../../../specs/011-salon-qr-attendance/spec.md#L399) | 09 / U | - FR-055: Prefer native BarcodeDetector with QR support. Fall back to local jsqr when native detection is unsupported or fails operationally, including applicable iOS Safari environments. |
| [011:FR-056](../../../../specs/011-salon-qr-attendance/spec.md#L400) | 09 / U | - FR-056: Pin jsqr to exactly 1.4.0. Verify the installed package and license against the published release. Record evidence under New dependencies in the PR. |
| [011:FR-057](../../../../specs/011-salon-qr-attendance/spec.md#L401) | 09 / U | - FR-057: Dynamically import jsqr only inside the active scanner fallback path. Exclude it from main, shared initial, scanner initial and unrelated route bundles. Require production build evidence. |
| [011:FR-058](../../../../specs/011-salon-qr-attendance/spec.md#L402) | 09 / U | - FR-058: On camera denial or unavailability, provide translated guidance, retry, personal status refresh, another supported camera-equipped device and explicit manager assistance. Forbid self-entered codes, pasted challenges, image uploads and employee-controlled alternatives. |
| [011:FR-059](../../../../specs/011-salon-qr-attendance/spec.md#L403) | 09 / U | - FR-059: A company-scoped permission holder can configure the tenant default. A branch-scoped permission holder can configure authorized branch overrides or restore inheritance. Audit actual changes atomically without duplicating unchanged-setting events. |
| [011:FR-060](../../../../specs/011-salon-qr-attendance/spec.md#L404) | 09 / U | - FR-060: Serve attendance API responses, including errors and replays, with Cache-Control: private, no-store. |
| [011:FR-061](../../../../specs/011-salon-qr-attendance/spec.md#L408) | 09 / U | - FR-061: Provide a dedicated manager correction operation and scoped selection interface. Require fresh manageEmployees permission and current station 1.9 access to the selected active branch with attendance enabled under FR-006 for reads, writes and replay disclosure. |
| [011:FR-062](../../../../specs/011-salon-qr-attendance/spec.md#L409) | 09 / U | - FR-062: Require another existing active tenant user with an active employee profile, applicable active membership and current authorization to work at the selected branch. Reject self-correction and cross-tenant, unavailable or ambiguous targets. |
| [011:FR-063](../../../../specs/011-salon-qr-attendance/spec.md#L410) | 09 / U | - FR-063: Require explicit action, branch, employee and trimmed reason of 1–500 Unicode code points. Clock Out additionally requires the expected attendance ID. Reject unknown fields and caller-supplied source, recorder or tenant identity. |
| [011:FR-064](../../../../specs/011-salon-qr-attendance/spec.md#L411) | 09 / U | - FR-064: Capture authoritative database recording time after blocking locks. Accept an optional effective instant only when it is no later than recording time and belongs to the same Gregorian business date as recording time in the timezone resolved under FR-027. Require append-only chronological order. Reject every earlier business date, including requests delayed across midnight. Do not use a rolling 24-hour allowance. |
| [011:FR-065](../../../../specs/011-salon-qr-attendance/spec.md#L412) | 09 / U | - FR-065: Persist immutable endpoint attribution. QR actions use source='qr', the employee as recorded_by, a null reason and identical recording and effective times. Manager actions use source='manual', the authenticated manager as recorded_by, a mandatory reason and independently preserved recording time. |
| [011:FR-066](../../../../specs/011-salon-qr-attendance/spec.md#L413) | 09 / U | - FR-066: Await logActivityTx from src/lib/utils/activity-log.ts inside the correction transaction. Record tenant, recorder, employee, branch, interval, action, effective time, recording time and reason. Failed audit prevents commitment. Authorized replay produces no additional audit. |
| [011:FR-067](../../../../specs/011-salon-qr-attendance/spec.md#L414) | 09 / U | - FR-067: Apply the common subject lock, single-open rule, expected-interval closure, shared submission-window uniqueness, transactional idempotency and chronological protections. An active display or signed QR is unnecessary for correction. |
| [011:FR-068](../../../../specs/011-salon-qr-attendance/spec.md#L415) | 09 / U | - FR-068: Provide translated manager selection, reason, effective business timezone and date, confirmation, recovery and validation states. Return minimum scoped employee and interval information. Keep reasons and recorder identities out of personal attendance, QR presentation, generic diagnostics and stored retry responses. |
| [011:SC-001](../../../../specs/011-salon-qr-attendance/spec.md#L434) | 09 / U | &#124; SC-001 &#124; At least 95% of eligible participants complete each action within 10 seconds of presenting a valid QR to an authorized camera. Measure Clock In and Clock Out separately. &#124; |
| [011:SC-002](../../../../specs/011-salon-qr-attendance/spec.md#L435) | 09 / U | &#124; SC-002 &#124; Thirty eligible employees scanning one current branch QR on a shared network each record exactly one intended action. &#124; |
| [011:SC-003](../../../../specs/011-salon-qr-attendance/spec.md#L436) | 09 / U | &#124; SC-003 &#124; At least 100 repeated and concurrent submission trials produce zero duplicate transitions, double-open intervals or unintended opposite actions. &#124; |
| [011:SC-004](../../../../specs/011-salon-qr-attendance/spec.md#L437) | 09 / U | &#124; SC-004 &#124; All tested forged, expired, future, foreign-company, unauthorized and ineligible submissions produce zero attendance changes. &#124; |
| [011:SC-005](../../../../specs/011-salon-qr-attendance/spec.md#L438) | 09 / U | &#124; SC-005 &#124; All tested authorized identical retries of retained committed operations recover the original result without another transition. &#124; |
| [011:SC-006](../../../../specs/011-salon-qr-attendance/spec.md#L439) | 09 / U | &#124; SC-006 &#124; Twenty consecutive automatic rotations at each supported duration produce no accepted expired challenge or overlapping branch window. &#124; |
| [011:SC-007](../../../../specs/011-salon-qr-attendance/spec.md#L440) | 09 / U | &#124; SC-007 &#124; All tested branch overrides, tenant fallbacks, differing branch and tenant dates, midnight boundaries, timezone changes, daylight-saving transitions and incorrect device clocks preserve expected endpoint evidence for both sources. &#124; |
| [011:SC-008](../../../../specs/011-salon-qr-attendance/spec.md#L441) | 09 / U | &#124; SC-008 &#124; Two-tenant PGlite tests including a retail tenant produce zero unauthorized reads, writes, references, replays or deletions. &#124; |
| [011:SC-009](../../../../specs/011-salon-qr-attendance/spec.md#L442) | 09 / U | &#124; SC-009 &#124; Every changed screen passes all eight viewport and language-direction combinations with translated states. &#124; |
| [011:SC-010](../../../../specs/011-salon-qr-attendance/spec.md#L443) | 09 / U | &#124; SC-010 &#124; Complete authorized deletion removes target attendance data with normal triggers enabled and preserves the surviving tenant. &#124; |
| [011:SC-011](../../../../specs/011-salon-qr-attendance/spec.md#L444) | 09 / U | &#124; SC-011 &#124; Attendance produces zero changes to cashier shifts, sales, refunds, cash balances, commissions, payroll or leave balances. &#124; |
| [011:SC-012](../../../../specs/011-salon-qr-attendance/spec.md#L445) | 09 / U | &#124; SC-012 &#124; Every tested rejection and interrupted submission provides a recoverable outcome without false success. &#124; |
| [011:SC-013](../../../../specs/011-salon-qr-attendance/spec.md#L446) | 09 / U | &#124; SC-013 &#124; Production builds contain zero jsqr modules in main or initial route bundles. Native successful scanning loads zero fallback chunks. Unsupported-native scanning loads the deferred decoder and succeeds. &#124; |
| [011:SC-014](../../../../specs/011-salon-qr-attendance/spec.md#L447) | 09 / U | &#124; SC-014 &#124; Camera denial, unavailability and decoder failure produce translated recovery in both languages, zero automatic attendance submissions and zero employee manual-code paths. Denial and unavailability explicitly direct staff to their manager. &#124; |
| [011:SC-015](../../../../specs/011-salon-qr-attendance/spec.md#L448) | 09 / U | &#124; SC-015 &#124; All six directed changes among 30, 45 and 60 seconds preserve active windows. Unauthorized settings changes and invalid durations produce zero configuration mutations. &#124; |
| [011:SC-016](../../../../specs/011-salon-qr-attendance/spec.md#L449) | 09 / U | &#124; SC-016 &#124; Every successful manual action creates exactly one correctly attributed endpoint and one matching activity-log entry. Failed audits leave zero committed correction effects. &#124; |
| [011:SC-017](../../../../specs/011-salon-qr-attendance/spec.md#L450) | 09 / U | &#124; SC-017 &#124; Unauthorized recorders, ineligible subjects, self-corrections, invalid reasons, future instants, earlier business dates and chronology violations produce zero attendance or correction-audit mutations. Verify the bound for both branch override and tenant fallback, including a lock wait across midnight. &#124; |
| [011:SC-018](../../../../specs/011-salon-qr-attendance/spec.md#L451) | 09 / U | &#124; SC-018 &#124; At least 50 additional mixed-source and competing-manager concurrency trials produce zero duplicate endpoints, double-open intervals, stale closures, duplicate audits or rewritten evidence. &#124; |
| [011:SC-019](../../../../specs/011-salon-qr-attendance/spec.md#L452) | 09 / U | &#124; SC-019 &#124; Both manager actions succeed without a camera or active QR display. All four source combinations preserve independent endpoint evidence and produce correct personal status without exposing correction reasons or recorder identities. &#124; |

</details>


<details>
<summary>012 · 52 rows</summary>

| Source | Phase / signal | Source line |
|---|---|---|
| [012:FR-001](../../../../specs/012-salon-location-shifts-lateness/spec.md#L127) | 09 / U | - FR-001: The system MUST require an active company, an authenticated active tenant-local user and active account_tenants membership for account-backed actors. Resolve the actor from the session and refuse ambiguous identities. |
| [012:FR-002](../../../../specs/012-salon-location-shifts-lateness/spec.md#L128) | 09 / U | - FR-002: Support all business types, including mixed companies. Use isAttendanceEnabledFor({ tenantId }) for company operations. For each branch verify tenant ownership, active branch and active same-tenant parent activity, then require isAttendanceEnabledFor({ tenantId, activityId }) with the verified parent ID. Apply this gate to navigation, selections, reads, previews, writes and replay. Fail closed if disabled or unresolved. Never test a company or activity business type. |
| [012:FR-003](../../../../specs/012-salon-location-shifts-lateness/spec.md#L129) | 10 / U | - FR-003: Apply current company, activity and direct branch scope to every selection, detail, aggregate, write and replay. An empty scope returns no branches. An unresolved scope MUST fail closed. A roster does not grant branch access. Show authorised attendance screens under HR via the existing lazy GET /api/my/attendance/navigation. Navigation flags never authorise an API operation. |
| [012:FR-004](../../../../specs/012-salon-location-shifts-lateness/spec.md#L130) | 09 / U | - FR-004: A punch, assignment or correction subject MUST be an active local user with an active employee_profiles record, applicable active membership and current access to the selected branch. Personal operations use the authenticated subject exclusively. |
| [012:FR-005](../../../../specs/012-salon-location-shifts-lateness/spec.md#L131) | 09 / U | - FR-005: Require fresh manageEmployees with HR module access and branch scope for branch areas, shifts and management reports. Apply company and custom-role overrides. The owner and company-scoped managers with employee management and HR access configure company grace. Only the owner sets the company lookback and grants or revokes correctPastAttendance (“correct past attendance”) by role or individual. Earlier-day access requires that distinct effective permission, HR and branch scope. manageEmployees alone is insufficient. No employee profile is required to manage others. |
| [012:FR-006](../../../../specs/012-salon-location-shifts-lateness/spec.md#L132) | 09 / U | - FR-006: displayAttendanceQr from 011, manageStaffDocuments, viewPayroll and cashier rights MUST confer no independent location, schedule, report or correction authority. Never expose confidential staff documents, salary fields or unrelated branch details. |
| [012:FR-007](../../../../specs/012-salon-location-shifts-lateness/spec.md#L136) | 09 / U | - FR-007: An authorised manager MUST be able to save, review and replace one branch centre and radius in metres. Default the radius to 100 m on creation. Require finite latitude from −90 to 90, longitude from −180 to 180 and radius 25–500 m inclusive. Audit changes and preserve prior settings on failure. |
| [012:FR-008](../../../../specs/012-salon-location-shifts-lateness/spec.md#L137) | 09 / U | - FR-008: Require an in-area reading for every new QR Clock In and Clock Out at every enabled branch. Require the selected branch, signed branch and, for Clock Out, expected open interval branch to agree independently of location. |
| [012:FR-009](../../../../specs/012-salon-location-shifts-lateness/spec.md#L138) | 09 / U | - FR-009: Explain why location is needed before a deliberate QR punch. Obtain one current reading per attempt. Stop on success, refusal, cancellation or leaving the screen. Never request staff location for display, personal status, manager entry or replay. |
| [012:FR-010](../../../../specs/012-salon-location-shifts-lateness/spec.md#L139) | 09 / U | - FR-010: The server MUST validate finite geographic coordinates, positive accuracy ≤150 m and reading age from -30 through +30 seconds at authoritative recording time, tolerating a phone clock up to 30 s ahead (owner decision 2026-12-16). For accuracy ≤50 m, accept unrounded surface distance ≤ the authorised radius; for 50 &lt; accuracy ≤150 m, accept only when unrounded surface distance + accuracy ≤ the authorised radius (owner decision 2026-12-24, 012-Q2-AMEND). Never expand the radius by subtracting accuracy. Refuse a client verdict, malformed evidence or missing settings. |
| [012:FR-011](../../../../specs/012-salon-location-shifts-lateness/spec.md#L140) | 09 / U | - FR-011: Save the check outcome and applicable setting revision for every successful new QR action. Distinguish pre-4.8 QR evidence without a location check from manual corrections. Never retain staff coordinates, precise distances or location histories in attendance, audits, retries, logs, caches or analytics. Restrict stored branch coordinates to authorised configuration. |
| [012:FR-012](../../../../specs/012-salon-location-shifts-lateness/spec.md#L141) | 09 / U | - FR-012: A failed check MUST leave the open state, personal window and successful retry evidence unchanged. Show translated guidance for permission denial, unavailable or inaccurate readings, outside area, missing settings and expiry. Permit a fresh attempt and direct staff to manager assistance. |
| [012:FR-013](../../../../specs/012-salon-location-shifts-lateness/spec.md#L142) | 09 / U | - FR-013: Retain 011's online signed QR, deliberate action, current window, subject eligibility, one open interval per tenant and employee, same-branch expected closure, throttling and shared QR/manual window protections. Never extend a token for location acquisition or permit employee-entered attendance. |
| [012:FR-014](../../../../specs/012-salon-location-shifts-lateness/spec.md#L143) | 09 / U | - FR-014: A retained, authorised, identical committed retry MUST recover its original result without rerunning location or time eligibility. Changing the actor, branch, action, signed challenge or expected interval cannot reuse that result. The transient location sample is never part of a stored retry fingerprint. Do not require a saved position to recover status. |
| [012:FR-015](../../../../specs/012-salon-location-shifts-lateness/spec.md#L147) | 09 / U | - FR-015: Managers MUST be able to name a branch shift, set local start and finish times, assign eligible staff on one date or selected weekdays within an inclusive date range, and preview each occurrence before publication. |
| [012:FR-016](../../../../specs/012-salon-location-shifts-lateness/spec.md#L148) | 09 / U | - FR-016: Reject blank names, invalid dates, reversed ranges, empty selections and identical start and end times. An earlier finish time means the next local date. Show both dates, branch and zone for overnight shifts. |
| [012:FR-017](../../../../specs/012-salon-location-shifts-lateness/spec.md#L149) | 09 / U | - FR-017: Use resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone }) from src/lib/utils/date-format.ts for branch operations. Use the valid branch zone, then tenant zone, then the resolver's Asia/Kuwait fallback. Determine business dates at local Gregorian midnight independently of device time. |
| [012:FR-018](../../../../specs/012-salon-location-shifts-lateness/spec.md#L150) | 10 / U | - FR-018: Preserve the resolved zone, local date and time, offsets and corresponding instants for each published occurrence. Use its start date as the working date. Changing a zone or shift definition MUST NOT silently reinterpret published work or 011 evidence. |
| [012:FR-019](../../../../specs/012-salon-location-shifts-lateness/spec.md#L151) | 09 / U | - FR-019: Allow one continuous shift per tenant, employee and local start date across all branches. Reject a second even without time overlap. Also reject overlapping instants across dates, branches and concurrent publications. Compare start-inclusive, end-exclusive instants. Show conflict details only within scope. Publish atomically. Staff clock out and back in for breaks within the same shift. |
| [012:FR-020](../../../../specs/012-salon-location-shifts-lateness/spec.md#L152) | 09 / U | - FR-020: Permit explicit replacement or cancellation of future unstarted assignments without recorded work. Recheck eligibility and conflicts and retain who changed what and when. Retiring a definition prevents new assignments and preserves published history. |
| [012:FR-021](../../../../specs/012-salon-location-shifts-lateness/spec.md#L153) | 10 / U | - FR-021: Staff MUST see only their own authorised dated roster and exceptions. Managers MUST be able to filter by authorised branch, staff member and date range. No schedule or POS opening is required to punch. |
| [012:FR-022](../../../../specs/012-salon-location-shifts-lateness/spec.md#L157) | 09 / U | - FR-022: Match a completed positive-duration visit to one occurrence for the same tenant, employee and branch by positive overlap. Include the entire matched visit, including early arrival and work past the finish. Never allocate the same instant twice. Flag ambiguous, zero-length or unmatched evidence separately. |
| [012:FR-023](../../../../specs/012-salon-location-shifts-lateness/spec.md#L158) | 09 / U | - FR-023: Group all clearly matched visits by occurrence. Use the earliest effective arrival and latest effective departure. Sum elapsed time in completed visits, excluding gaps. Compare instants before converting to whole minutes. Manual and QR evidence have equal weight. |
| [012:FR-024](../../../../specs/012-salon-location-shifts-lateness/spec.md#L159) | 09 / U | - FR-024: Measure lateness from scheduled start to first arrival and early departure from last finish to scheduled end. Subtract the configured company grace independently at each end, clamp at zero and discard any final fraction of a minute. Show the grace applied. Never offset one against the other or change worked time for grace. Preserve the applicable policy on published occurrences. |
| [012:FR-025](../../../../specs/012-salon-location-shifts-lateness/spec.md#L160) | 09 / U | - FR-025: Keep a result provisional until the occurrence ends and relevant visits close. Distinguish an open visit, no attendance after finish, unscheduled work and ambiguous evidence from an on-time result. Missing evidence MUST NOT generate a full-shift lateness value or a payroll deduction. |
| [012:FR-026](../../../../specs/012-salon-location-shifts-lateness/spec.md#L161) | 09 / U | - FR-026: Provide a date-ordered manager report with employee, branch, working date, scheduled and actual endpoints, worked minutes, late and early minutes, source, correction indicator and unresolved state. Personal results MUST omit recorder identities and reasons. |
| [012:FR-027](../../../../specs/012-salon-location-shifts-lateness/spec.md#L162) | 09 / U | - FR-027: Use the shared aggregate tenant zone for a multi-branch report's presentation. Preserve branch working dates and zones on each row. Never recompute a shift against a company-wide midnight. |
| [012:FR-028](../../../../specs/012-salon-location-shifts-lateness/spec.md#L163) | 10 / U | - FR-028: Make the same authorised facts available to 4.9 by tenant, user, branch, occurrence and working date, with source references, revision, scheduled and worked durations, exceptions and completeness. Preserve the exact elapsed durations before display rounding so 4.9 can take whole minutes once. Retain unscheduled evidence separately. Leave coverage, approved overtime and final absence treatment belong downstream. |
| [012:FR-029](../../../../specs/012-salon-location-shifts-lateness/spec.md#L167) | 09 / U | - FR-029: Keep the 4.7 current-day operation and its date bound intact. Provide a separate historical workflow with explicit employee, branch, missing action or visit, offset-bearing effective times, preview of affected results and a trimmed reason of 1–500 Unicode code points. Refuse self-correction, bulk edits and future times. |
| [012:FR-030](../../../../specs/012-salon-location-shifts-lateness/spec.md#L168) | 09 / U | - FR-030: Apply the owner-configured nonnegative whole number of previous Gregorian branch dates inclusively to each new earlier endpoint after any wait. Show the earliest eligible date. Require a reason and a different authorised recorder even for the owner. An overnight interval ending today still uses the current-day Clock Out rules. |
| [012:FR-031](../../../../specs/012-salon-location-shifts-lateness/spec.md#L169) | 09 / U | - FR-031: For a missing next endpoint, preserve 011 chronology, single-open protection, expected same-branch interval for closure and one consumption in the real submission window. A missing start MUST be no earlier than the latest effective endpoint, including complete adjustments. Record manual attribution and never invent a historical QR or signing key. |
| [012:FR-032](../../../../specs/012-salon-location-shifts-lateness/spec.md#L170) | 09 / U | - FR-032: Accept a fully missing earlier visit only as one complete, separately attributed historical adjustment with a positive duration in a verified gap. Check adjacent and open work across all branches. Include it once in derived history without inserting simulated punches into 011, consuming two live windows or changing live status. |
| [012:FR-033](../../../../specs/012-salon-location-shifts-lateness/spec.md#L171) | 09 / U | - FR-033: Never overwrite, delete or reopen an existing endpoint or change an employee or branch on recorded work. Refuse stale previews, duplicate visits, inverted times and overlaps. An inaccessible conflict MUST disclose no branch, person or time details. |
| [012:FR-034](../../../../specs/012-salon-location-shifts-lateness/spec.md#L172) | 10 / U | - FR-034: Check all affected working and endpoint dates against same-tenant salary_slips for the subject and relevant payroll_runs by period. Block processing and completed periods until formally reopened by payroll. Submitted slips or payment evidence also protect the period. Fail closed on uncertain coverage. Draft, failed or cancelled runs alone do not establish closure. Apply this guard to manual corrections and roster changes affecting dated facts, recheck at confirmation and share it with 4.9. A new live QR punch remains subject to its own window and location checks. |
| [012:FR-035](../../../../specs/012-salon-location-shifts-lateness/spec.md#L173) | 09 / U | - FR-035: On success, retain the original evidence, effective local and absolute times, actual recording time, subject, recorder, reason, branch, prior and revised results and affected source references. Make an adjustment visible by effective working date and separately traceable by recording date. |
| [012:FR-036](../../../../specs/012-salon-location-shifts-lateness/spec.md#L174) | 10 / U | - FR-036: Recompute each affected report result once and change its revision. Signal affected 4.9 decisions for re-evaluation once that station consumes the facts. Never implicitly approve overtime, reverse leave, rewrite a salary slip or reopen payroll. |
| [012:FR-037](../../../../specs/012-salon-location-shifts-lateness/spec.md#L178) | 09 / U | - FR-037: Require a distinct station 1.10 retry key per deliberate management change. Reauthorise retained results and reject changed intent under a reused key. Preserve 011 QR retry semantics. Concurrency and expired retry retention MUST NOT defeat duplicate or chronology checks. |
| [012:FR-038](../../../../specs/012-salon-location-shifts-lateness/spec.md#L179) | 09 / U | - FR-038: Commit each management change, updated facts, successful retry evidence and attributable logActivityTx audit together. On failure roll back all effects. Rejections and replays produce no duplicate success audit. Keep sensitive reasons out of general reports, diagnostics and retry payloads. |
| [012:FR-039](../../../../specs/012-salon-location-shifts-lateness/spec.md#L180) | 09 / U | - FR-039: Use withTenant / withTenantTransaction or authenticated equivalents, explicit tenant predicates, tenant-qualified references and non-null tenant_id with enforced standard RLS for new tenant records. Validate all supplied identifiers. Include new operations in branch and tenant coverage without widening exemptions. |
| [012:FR-040](../../../../specs/012-salon-location-shifts-lateness/spec.md#L181) | 09 / U | - FR-040: Preserve records through ordinary deactivation. Both authorised permanent tenant deletion paths MUST remove dependent settings, schedules, corrections, results, audits and retry evidence for that tenant alone with normal triggers enabled. |
| [012:FR-041](../../../../specs/012-salon-location-shifts-lateness/spec.md#L182) | 09 / U | - FR-041: Translate every prompt, status, error, recovery and confirmation for Arabic RTL and English LTR. Use Latin digits, Gregorian dates and company date and clock preferences. Present exceptions in words as well as any colour. |
| [012:FR-042](../../../../specs/012-salon-location-shifts-lateness/spec.md#L183) | 09 / U | - FR-042: Verify 390, 820, 1024 and 1440 px in both directions. Prevent page overflow, keep touch targets at least 44 × 44 px below 1024 px and preserve all phone table columns with smaller text and internal scrolling. Follow the project ui-sdk rules. |
| [012:SC-001](../../../../specs/012-salon-location-shifts-lateness/spec.md#L199) | 09 / U | - SC-001: At least 19 of 20 eligible trials per action (Clock In and Clock Out) with a valid QR, location permission and a usable in-area reading complete within 15 seconds of initiating the scan. |
| [012:SC-002](../../../../specs/012-salon-location-shifts-lateness/spec.md#L200) | 09 / U | - SC-002: Across at least 30 boundary, stale, denied, inaccurate, expired and wrong-branch trials, every decision matches the selected rules. Every refusal leaves personal status and window consumption unchanged. |
| [012:SC-003](../../../../specs/012-salon-location-shifts-lateness/spec.md#L201) | 09 / U | - SC-003: No tested display, personal report, audit, diagnostic or retained retry contains an employee's coordinates. No location collection continues after the attempted action ends. |
| [012:SC-004](../../../../specs/012-salon-location-shifts-lateness/spec.md#L202) | 10 / U | - SC-004: In 20 roster exercises including overnight and cross-zone work, all genuine overlaps are blocked and every permitted assignment appears on the correct employee's schedule. |
| [012:SC-005](../../../../specs/012-salon-location-shifts-lateness/spec.md#L203) | 09 / U | - SC-005: All reference shifts reconcile to the minute for grace boundaries, early departure, multiple visits, mixed sources, midnight, timezone changes and daylight-saving transitions. No incomplete result becomes a final absence. |
| [012:SC-006](../../../../specs/012-salon-location-shifts-lateness/spec.md#L204) | 09 / U | - SC-006: At least 9 of 10 managers can identify the employee, affected working date and explanation of a late or incomplete result within one minute without inspecting raw records. |
| [012:SC-007](../../../../specs/012-salon-location-shifts-lateness/spec.md#L205) | 09 / U | - SC-007: Across 50 competing, interrupted and replayed changes there are zero duplicate visits, overlapping assignments, overwritten endpoints or duplicate success audits. Every committed correction has exactly one corresponding audit. |
| [012:SC-008](../../../../specs/012-salon-location-shifts-lateness/spec.md#L206) | 09 / U | - SC-008: All tests of self-correction, revoked access, earlier-date limits, protected periods and failed audits leave zero unauthorised effects. Every accepted correction reconciles to a revised report and preserves the original evidence. |
| [012:SC-009](../../../../specs/012-salon-location-shifts-lateness/spec.md#L207) | 09 / U | - SC-009: Two-company tests demonstrate zero cross-company or out-of-scope disclosures or writes. Include a restaurant with enabled and disabled access, lazy HR navigation and a geofenced QR punch. Both permanent deletion flows preserve every surviving company's records. |
| [012:SC-010](../../../../specs/012-salon-location-shifts-lateness/spec.md#L208) | 09 / U | - SC-010: Every changed screen passes all eight viewport and language combinations. No scenario changes POS shifts, cash, commissions, payroll or leave balances. |

</details>


<details>
<summary>013 · 58 rows</summary>

| Source | Phase / signal | Source line |
|---|---|---|
| [013:FR-001](../../../../specs/013-salon-leave-overtime/spec.md#L161) | 10 / U | - FR-001: Require an authenticated active tenant users identity, active company and active account_tenants membership when account-backed. Derive personal identity from the verified session. Refuse ambiguous identities. |
| [013:FR-002](../../../../specs/013-salon-leave-overtime/spec.md#L162) | 10 / U | - FR-002: Require a current active employee_profiles record for employee self-service, new allocations and new decisions about that employee. Verify the employee's current assignment for new branch work. Existing approved coverage and worked overtime retain their recorded branch after a transfer. Active employee eligibility still applies to new decisions. An approver acting for others need not have an employee profile. |
| [013:FR-003](../../../../specs/013-salon-leave-overtime/spec.md#L163) | 10 / U | - FR-003: Support every business type, including mixed companies. Use only isAttendanceEnabledFor({ tenantId }) for company enablement and additionally isAttendanceEnabledFor({ tenantId, activityId }) for each active, tenant-qualified branch and active parent activity. Check actor and employee scopes independently. Apply the same gate to navigation, lists, previews, facts, writes and replay. For historical review and payroll apply FR-034 to the recorded branch and subject instead of current subject eligibility. |
| [013:FR-004](../../../../specs/013-salon-leave-overtime/spec.md#L164) | 10 / U | - FR-004: Recheck current role, company and custom-role overrides, applicable module access and resource scope for every read, change, notification destination and replay. Empty scope yields no branch data. Unresolved authority MUST fail closed. |
| [013:FR-005](../../../../specs/013-salon-leave-overtime/spec.md#L165) | 10 / U | - FR-005: Require fresh approveLeaveOvertime, HR module access and current branch scope for queues, decisions, cancellations and management period review. Only the actual owner may change the role, custom-role or personal grant. Follow the 4.8 denial rules. A branch manager or HR title alone grants no approval. Preserve the built-in owner invariant. For type and balance administration require company scope, HR module access and either a fresh effective role in {owner, hr_manager} or fresh manageLeaveBalances (company HR administration only, owner-controlled role/custom-role grant, default off, no personal grant). manageEmployees or approval alone is insufficient. Reject self-allocation and all decisions on one’s own requests or overtime. |
| [013:FR-006](../../../../specs/013-salon-leave-overtime/spec.md#L166) | 10 / U | - FR-006: manageEmployees, approveAdvances, manageStaffDocuments, viewPayroll, processPayroll and displayAttendanceQr MUST NOT independently grant leave or overtime approval. Limit ordinary staff to their own eligible records. Never expose documents, payroll amounts or colleagues’ leave. |
| [013:FR-007](../../../../specs/013-salon-leave-overtime/spec.md#L167) | 10 / U | - FR-007: Use resolveEffectiveTimeZone({ branchTimeZone, tenantTimeZone }) in src/lib/utils/date-format.ts. Resolve valid branch, then tenant, then Asia/Kuwait. Determine today's date at branch-local Gregorian midnight. Use preserved 4.8 working dates, zones and offsets for assigned shifts. |
| [013:FR-008](../../../../specs/013-salon-leave-overtime/spec.md#L168) | 10 / U | - FR-008: Present multi-branch summaries in the shared tenant aggregate zone. Preserve the branch working date on every line. Use the shift start date through overnight work, month end and year end. A later zone change MUST NOT move a confirmed date or balance entry. |
| [013:FR-009](../../../../specs/013-salon-leave-overtime/spec.md#L172) | 10 / U | - FR-009: Company HR defines company-local named leave types with stable identities and a paid or unpaid classification. Require a nonblank name. Localise labels and preserve the entered name and classification in history. Start with an empty catalogue. Every type requires an HR-entered balance. Store trimmed, case-sensitive company-unique names. Retire a mistaken type and create a new definition. Never delete a type or rewrite its history (Q6). |
| [013:FR-010](../../../../specs/013-salon-leave-overtime/spec.md#L173) | 10 / U | - FR-010: Company HR MUST record each employee’s opening available whole days per type and Gregorian year, inclusive of agreed carryover. Require a non-negative integer. Distinguish missing from explicit zero. A missing or exhausted balance blocks submission and approval. Never grant automatically, infer entitlement or borrow across types, years or employees. |
| [013:FR-011](../../../../specs/013-salon-leave-overtime/spec.md#L174) | 10 / U | - FR-011: Permit reasoned allowance adjustments with an identifiable actor, effective year, recorded time and signed change. Preserve the opening grant and prior entries. Reject duplicate openings, invalid units and adjustments that would leave a negative balance. |
| [013:FR-012](../../../../specs/013-salon-leave-overtime/spec.md#L175) | 10 / U | - FR-012: For every type show available days as opening days plus signed adjustments minus approved days plus valid cancellation credits. Show pending days and the projection for the selected request separately. Pending, withdrawn and rejected requests MUST NOT consume days. |
| [013:FR-013](../../../../specs/013-salon-leave-overtime/spec.md#L176) | 10 / U | - FR-013: Maintain one balance per tenant, employee, type and year across branch transfers. A branch decision maker may see the eligible employee's applicable available quantity without access to unrelated requests, dates, adjustment details or reasons. Transferred pending access is limited to FR-020. |
| [013:FR-014](../../../../specs/013-salon-leave-overtime/spec.md#L177) | 10 / U | - FR-014: Show the employee each type’s annual status and authorised history, including opening days with carryover, adjustments, approvals and cancellations. Keep paid and unpaid balances independent. For each cancellation credit show the original allowance year, days returned and available balance before and after in authorised employee and HR history using typed ar/en keys. |
| [013:FR-015](../../../../specs/013-salon-leave-overtime/spec.md#L181) | 10 / U | - FR-015: Accept a selected authorised branch, leave type, inclusive Gregorian start and end dates and optional private reason. Reject impossible or reversed dates and ranges longer than 366 inclusive days before expansion. Show every chargeable date, units, affected years and projected remaining quantities before confirmation. |
| [013:FR-016](../../../../specs/013-salon-leave-overtime/spec.md#L182) | 10 / U | - FR-016: Count every calendar date once from start through end, including holidays and days off even with no roster. Cover a scheduled overnight occurrence in full on its start date. Its end adds no day unless separately in the requested range. |
| [013:FR-017](../../../../specs/013-salon-leave-overtime/spec.md#L183) | 10 / U | - FR-017: Require a separate request per branch. Refuse a range spanning scheduled work at more than one branch and give scoped guidance. Detect conflicting dates or overlapping covered shifts for the same employee across types and branches without disclosing hidden work. |
| [013:FR-018](../../../../specs/013-salon-leave-overtime/spec.md#L184) | 10 / U | - FR-018: At submission recheck after waiting that the earliest date is no earlier than seven branch-local calendar days ago. No future start cutoff. Pending review, withdrawal and reasoned rejection have no lookback. An approver may cancel approved leave more than seven days back. Employee payroll protection is the only time limit on cancellation (Q4). Apply FR-038. |
| [013:FR-019](../../../../specs/013-salon-leave-overtime/spec.md#L185) | 10 / U | - FR-019: Reject conflicts with pending or approved leave and requests exceeding any required year's available balance. Display the applicant's relevant available and required quantities. A valid submission creates one pending request with a stable identity and reviewed dates. |
| [013:FR-020](../../../../specs/013-salon-leave-overtime/spec.md#L186) | 10 / U | - FR-020: Give employees My Requests with dates, type, quantity and status across transfers. Limit the branch picker, optional filter and withdrawal to current authorised branches. Give authorised approvers a queue by branch, date, employee and status with permitted details only. For pending requests use the employee’s current branch for queue visibility, filters, totals, detail and approve/reject authority. On transfer preserve pending state and claims until a currently scoped approver decides. Never auto-cancel or require restored access to the original branch. Never let employees edit an approved record or change a submitted request in place. |
| [013:FR-021](../../../../specs/013-salon-leave-overtime/spec.md#L187) | 10 / U | - FR-021: Allow exactly one transition from pending to approved, rejected or withdrawn. Rejection requires a nonblank reason. Recheck current employee branch and fresh approver scope after waits for approval and rejection. A transfer alone never changes the request version or coverage branch. Revalidate request revision, dates, current authority, overlaps, period and balances before approval. Rebind pending dates atomically at approval. Only new work at another branch warrants ROSTER_CHANGED. The inclusive day count never changes with the roster. |
| [013:FR-022](../../../../specs/013-salon-leave-overtime/spec.md#L188) | 10 / U | - FR-022: Approval MUST record the approver, time, covered occurrences, quantities and classification and debit each applicable allowance once as one operation. If any year or branch check fails, keep the request pending with no debit. Prevent simultaneous approvals from overspending a shared allowance. |
| [013:FR-023](../../../../specs/013-salon-leave-overtime/spec.md#L189) | 10 / U | - FR-023: An approver may cancel another eligible employee's approved leave only with current authority over the recorded coverage branch. A transfer does not change access to this history or require the employee to remain assigned to that branch. Require a reason and restore the original debits exactly once to their original years and types. When carryover is already entered, leave the new year's opening, balance and movements untouched by the prior-year credit. Only HR may adjust carryover manually through a separate reasoned movement. Preserve approval history. Cancelled, rejected and withdrawn requests are terminal. |
| [013:FR-024](../../../../specs/013-salon-leave-overtime/spec.md#L190) | 10 / U | - FR-024: Prevent a roster change from silently altering approved coverage. Require resolution of that leave before a conflicting schedule change. Reassess affected attendance results on approval or cancellation. Never generate a punch, change employment_status or erase evidence of work during leave. Return 409 LEAVE_COVERED with only scoped employee/date pairs. Overlay approved coverage on 4.8 personal and management results and flag worked-on-leave without exposing private details. |
| [013:FR-025](../../../../specs/013-salon-leave-overtime/spec.md#L191) | 10 / U | - FR-025: Display the outcome and relevant rejection or cancellation explanation to the employee. Skip inbox publication for a disabled account without blocking the decision. For eligible linked accounts issue one private in-app notice per approval, rejection or approver cancellation. Use translated generic text and reauthorise the destination. Keep sensitive reasons, type, dates and balances out of notification previews and metadata. |
| [013:FR-026](../../../../specs/013-salon-leave-overtime/spec.md#L195) | 10 / U | - FR-026: Use readAttendanceFacts for a subject and readAttendanceFactsBatch for queues in src/lib/attendance/results.ts in the verified transaction. For management overtime and the pending-items count use the original occurrence branch, even when the employee has since moved. Accept only complete results with occurrenceId, scheduledUs, workedUs and current revision. The projection accounts for QR, manual and historical corrections once. without_shift is informational only. After a manager publishes a retroactive 4.8 shift, recompute sourceRevision and allow eligible overtime against the new occurrence (Q5). Open, ambiguous, cancelled and unfinished work cannot generate a proposal. |
| [013:FR-027](../../../../specs/013-salon-leave-overtime/spec.md#L196) | 10 / U | - FR-027: Compute floor(max(0, workedUs − scheduledUs) / 60000000) once using exact integers. The projection already excludes gapsUs from work. Preserve the full scheduled duration. Never subtract gaps twice, apply grace, round each visit, deduct lateness or offset another day. |
| [013:FR-028](../../../../specs/013-salon-leave-overtime/spec.md#L197) | 10 / U | - FR-028: Present proposed and approved durations separately in hours and minutes by employee, branch and working date. Show scheduled time, worked time, excluded gaps, evidence references and decision state. A zero difference MUST NOT create an approval task. |
| [013:FR-029](../../../../specs/013-salon-leave-overtime/spec.md#L198) | 10 / U | - FR-029: A positive whole-minute result yields one pending proposal per occurrence and source revision. For initial and superseding decisions require fresh approver scope on the branch where the work occurred. A new-branch-only approver has no access to the original occurrence. Preserve the original working date and effective approved minutes in FR-034 payroll facts and apply FR-038 per employee. A distinct authorised approver may approve the full calculated amount, approve fewer positive whole minutes with a nonblank reason, or reject with a reason and zero approved minutes. Reject zero-minute approvals, fractions, increases, stale revisions and second conflicting decisions outside the explicit supersession path. To reverse a decision append a successor to the current tip with a mandatory replacement reason. Preserve the entire chain (Q6). |
| [013:FR-030](../../../../specs/013-salon-leave-overtime/spec.md#L199) | 10 / U | - FR-030: Preserve the decision maker, time, source revision, proposed minutes, approved minutes and applicable reason. Show the employee the outcome. Only current approved minutes may contribute to 4.12. Pending, rejected and superseded minutes contribute zero. |
| [013:FR-031](../../../../specs/013-salon-leave-overtime/spec.md#L200) | 10 / U | - FR-031: Approved paid or unpaid leave excludes both absence and overtime for covered work. Surface any conflicting attendance for authorised review without discarding it. A pending leave request flags the affected result for resolution before final use. |
| [013:FR-032](../../../../specs/013-salon-leave-overtime/spec.md#L201) | 10 / U | - FR-032: In open periods a correction, approved leave, cancellation or other change to relevant time evidence MUST invalidate dependent decisions for the old revision before they can be used again. Preserve earlier decisions for audit. Recompute from the new facts and require new approval for any remaining positive amount, even if the minute count is unchanged. Only approved and cancelled events enter the versioned overtime digest. Pending claims suspend eligibility separately. Freeze decisions in protected periods. |
| [013:FR-033](../../../../specs/013-salon-leave-overtime/spec.md#L202) | 10 / U | - FR-033: Serialise competing decisions against the same source result. If a correction and approval race, only an approval of the current evidence can remain effective. A failed correction MUST NOT invalidate a previously valid approval. |
| [013:FR-034](../../../../specs/013-salon-leave-overtime/spec.md#L206) | 10 / U | - FR-034: Define a read-only business interface for a verified tenant, employee, inclusive Gregorian date range and optional authorised branch filter. The filter may only narrow access. The later payroll consumer must establish its own payroll authority. Reading facts neither grants approval authority nor performs a payroll action. Use readHistoricalAttendanceFacts with fresh caller authority over the original evidence, even for inactive employees, changed assignments and inactive branches. Never require a subject's current access to past work. |
| [013:FR-035](../../../../specs/013-salon-leave-overtime/spec.md#L207) | 10 / U | - FR-035: Return one current result per scheduled occurrence and one day record for each approved or pending leave date without a shift. Never invent a shift to carry a day. Identify separate unmatched evidence as unresolved. The period view and 4.12 input MUST reconcile. Preserve identities and replacement revisions for corrected or cancelled sources even at zero contribution. Sign the cursor including server asOf, read leave and decisions in one statement and guarantee repeatability only for unchanged finished dates. |
| [013:FR-036](../../../../specs/013-salon-leave-overtime/spec.md#L219) | 10 / U | - FR-036: Mark a finished scheduled occurrence with no work and no approved coverage as a possible absence only when the evidence is clear and there is no pending conflict. Keep upcoming work, open visits, pending leave, ambiguous matches and unscheduled time out of that count. A partial day with recorded work is not a whole missed day. Where an unmatched visit could belong to a missed shift, mark the shift unresolved until reviewed. |
| [013:FR-037](../../../../specs/013-salon-leave-overtime/spec.md#L220) | 10 / U | - FR-037: Count covered day units and attendance evidence at most once per employee and calendar date. Deduplicate by stable identity and take the current revision on reread. Never add an entire multi-day request to each date. |
| [013:FR-038](../../../../specs/013-salon-leave-overtime/spec.md#L221) | 10 / U | - FR-038: Before any dated leave or overtime mutation acquire lockAttendancePeriods first, then follow atomic transition order. Pending withdrawal and rejection take the barrier and skip the employeePeriodsProtected refusal because they change no approved fact or balance. For submission, approval, cancellation and every overtime decision recheck employeePeriodsProtected after waits for every affected range including overnight endpoints. Return 409 PERIOD_PROTECTED on protection or uncertain coverage. Only a slip for this tenant and employee linked to a processing or completed run protects that run’s calendar month, including dates after the slip ends (Q3). Excluded employees, draft runs and unlinked slips remain open. Keep 4.8 periodsProtected unchanged. No reopening here. |
| [013:FR-039](../../../../specs/013-salon-leave-overtime/spec.md#L222) | 10 / U | - FR-039: Provide time, day quantities, classifications and references only. Exclude private reasons, coordinates, staff files and salary fields. Do not compute rates, premiums, wage deductions, payment days, commissions, taxes or net pay. Never write runs, slips, accounts, payouts or journal entries. Before processing show a read-only monthly pending-items warning under payroll authority, with typed Arabic and English copy explaining the 4.12 pay boundary. |
| [013:FR-040](../../../../specs/013-salon-leave-overtime/spec.md#L226) | 10 / U | - FR-040: Record every successful grant, type, allowance, request, coverage and overtime change with tenant, actor, subject, applicable branch, prior and new states, quantity, source references and authoritative time. Use logActivityTx for transactional activity history. Keep sensitive free text in authorised decision history and out of broad logs. Record the original allowance year, credit and before/after balance for each reversal, and distinguish the decision branch from the submitted branch on transferred requests. |
| [013:FR-041](../../../../specs/013-salon-leave-overtime/spec.md#L227) | 10 / U | - FR-041: Commit the business change, balance movement, affected revision, audit, applicable notice obligation and successful retry result together. A failure leaves no partial debit, credit, approval or success notice. Repeated notice delivery MUST NOT create duplicate inbox items. |
| [013:FR-042](../../../../specs/013-salon-leave-overtime/spec.md#L228) | 10 / U | - FR-042: Use distinct station 1.10 retry keys for deliberate changes. Recover an identical retained result after current authorisation, refuse changed intent or a different actor and preserve single-decision and balance guarantees beyond retry retention. Never queue offline approvals. |
| [013:FR-043](../../../../specs/013-salon-leave-overtime/spec.md#L229) | 10 / U | - FR-043: Use withTenant / withTenantTransaction or authenticated equivalents, explicit tenant predicates, verified same-tenant references, non-null tenant_id and enforced standard RLS for new tenant records. Validate every supplied identifier and include all operations in the branch and tenant coverage inventories. |
| [013:FR-044](../../../../specs/013-salon-leave-overtime/spec.md#L230) | 10 / U | - FR-044: Retain historical decisions and balances through ordinary deactivation. Both authorised permanent tenant deletion paths MUST remove the target's feature records, linked notices, retry evidence and audits in dependency order with normal triggers enabled. Preserve unrelated account notices and other companies. |
| [013:FR-045](../../../../specs/013-salon-leave-overtime/spec.md#L231) | 10 / U | - FR-045: Localise labels, reasons for refusal, calendar previews, empty states, status changes, conflicts and recovery instructions through matching typed ar/en i18n keys for Arabic RTL and English LTR. Use Gregorian dates, Latin digits and company formatting preferences. Explain statuses independently of colour. |
| [013:FR-046](../../../../specs/013-salon-leave-overtime/spec.md#L232) | 10 / U | - FR-046: Verify every changed screen at 390, 820, 1024 and 1440 px in both directions with no page overflow. Preserve phone table columns with smaller text and internal scrolling. Use touchTarget/button from src/components/attendance/presentation.ts for ≥44 × 44 px controls at every width. Verify the existing main export and assert both minimum-size classes in foundation. Follow project ui-sdk rules. |
| [013:FR-047](../../../../specs/013-salon-leave-overtime/spec.md#L234) | 10 / P | - FR-047: Use one fresh permission reader for correctPastAttendance and approveLeaveOvertime with separate grant sources and the same identity, module, effective role and denial rules. Recheck stored resources for replays. T015a selects the grant source. 4.8 T018a covers resource access and replay, reused by T017. |
| [013:FR-048](../../../../specs/013-salon-leave-overtime/spec.md#L235) | 10 / P | - FR-048: Deliver one migration, drizzle/0176_salon_leave_overtime.sql with journal idx: 176 and prevId from the 0175 bill-split snapshot. Mirror every CHECK and enum in src/lib/db/schema.ts. Require zero drift from npm run db:generate. Restrict new app_user privileges to new tables. Never grant UPDATE or any other privilege on existing or global tables. Use transaction advisory locks or rows the role can already update. Exercise every application write and lock path under SET ROLE app_user. |
| [013:SC-001](../../../../specs/013-salon-leave-overtime/spec.md#L253) | 10 / U | - SC-001: At least 18 of 20 representative employees submit a valid request and locate its pending status within 90 seconds. Exercise both languages and include requests spanning month end. |
| [013:SC-002](../../../../specs/013-salon-leave-overtime/spec.md#L254) | 10 / U | - SC-002: At least 9 of 10 authorised reviewers can explain the remaining days from the displayed allowance history and identify which pending request has no debit within one minute. |
| [013:SC-003](../../../../specs/013-salon-leave-overtime/spec.md#L255) | 10 / U | - SC-003: Every tested working-date, leap-day, rest-day, overnight, timezone and year-boundary example yields the expected covered dates and exact units in each year. No date is debited twice. |
| [013:SC-004](../../../../specs/013-salon-leave-overtime/spec.md#L256) | 10 / U | - SC-004: Across 100 concurrent or retried submissions, decisions, cancellations and adjustments there are zero negative balances, duplicate movements, duplicate decisions or duplicate notices. |
| [013:SC-005](../../../../specs/013-salon-leave-overtime/spec.md#L257) | 10 / U | - SC-005: Every eligible linked employee receives exactly one in-app notice per tested leave decision. All employees can see their authorised outcomes on the next successful refresh, including those without a linked account. |
| [013:SC-006](../../../../specs/013-salon-leave-overtime/spec.md#L258) | 10 / U | - SC-006: All worked-time examples reconcile to the whole minute. No gap, open visit, approved leave date, superseded approval or rejected proposal contributes unapproved overtime. |
| [013:SC-007](../../../../specs/013-salon-leave-overtime/spec.md#L259) | 10 / U | - SC-007: In 50 correction and approval races, every effective approval references the current evidence and no replaced result is counted again. Failed changes preserve the previous valid facts. |
| [013:SC-008](../../../../specs/013-salon-leave-overtime/spec.md#L260) | 10 / U | - SC-008: Every unchanged finished period reconciles to its dated details on repeated reads and adjacent-month comparisons. No approved leave date appears as an absence. Every protected-period refusal leaves the affected facts unchanged. |
| [013:SC-009](../../../../specs/013-salon-leave-overtime/spec.md#L261) | 10 / U | - SC-009: Two-company, multi-branch checks show zero unauthorised disclosures, self-approvals, foreign references or out-of-scope decisions. Both deletion paths leave all surviving company records and unrelated notices intact. |
| [013:SC-010](../../../../specs/013-salon-leave-overtime/spec.md#L262) | 10 / U | - SC-010: All eight viewport and direction combinations pass for each changed screen. All scenarios leave payroll, commissions, POS cash, accounting and staff documents unchanged. |

</details>


<details>
<summary>015 · 20 rows</summary>

| Source | Phase / signal | Source line |
|---|---|---|
| [015:FR-001](../../../../specs/015-salon-appointments-booking/spec.md#L104) | 04 / U | - FR-001: Serve a distinct branch/day and staff view with tenant-aware links, scoped search, detail and explicit pagination until the day is complete. Keep legacy list, detail, recurrence, conflict checks, work orders and automatic behaviour intact. Block legacy deep links for ineligible types. |
| [015:FR-002](../../../../specs/015-salon-appointments-booking/spec.md#L105) | 04 / U | - FR-002: Apply one activity eligibility rule to navigation, pages and all APIs. Refresh navigation on scope and catalogue changes without a company layout query. Verify current actor, membership, effective permission, branch and every supplied ID in tenant context. Enforce both branches on moves. The navigation contract defines tenant-wide service catalogue invalidation, branch-bound booking notifications and the booking sidebar entry within the existing Selling tab. See Q4–Q5. |
| [015:FR-003](../../../../specs/015-salon-appointments-booking/spec.md#L106) | 04 / U | - FR-003: Require a customer, named eligible employee, branch, service selection, date and time. Read positive durations from active 4.2 items. Reject supplied totals, status, tenant, prices, shares, vehicle and work-order fields. |
| [015:FR-004](../../../../specs/015-salon-appointments-booking/spec.md#L107) | 04 / U | - FR-004: Provide authorised per-service buffer editing and preview. Snapshot the duration and buffer at save. Display customer finish and employee release separately. Recheck preview inputs at commit. See Q2–Q3. |
| [015:FR-005](../../../../specs/015-salon-appointments-booking/spec.md#L108) | 04 / U | - FR-005: Resolve local time to an unambiguous instant and compare half-open elapsed ranges across dates and branches. Retain the original zone and offset. See Q8. |
| [015:FR-006](../../../../specs/015-salon-appointments-booking/spec.md#L109) | 04 / U | - FR-006: Enforce A1 in PostgreSQL on insert and every relevant update, including reactivation. Use tenant and staff equality, range overlap and partial WHERE (status NOT IN ('cancelled','no_show')). Reject empty, null or shortened ranges. Translate the named conflict to 409. |
| [015:FR-007](../../../../specs/015-salon-appointments-booking/spec.md#L110) | 04 / P | - FR-007: Check published occurrences and active approved leave across branches under the same locks as HR changes. Cover overnight and buffer time. Preserve 4.7 punches, 4.8 protections and 4.9 approval and payroll rules. See Q6–Q7. |
| [015:FR-008](../../../../specs/015-salon-appointments-booking/spec.md#L111) | 04 / U | - FR-008: Support atomic rescheduling, reassignment, branch change and reasoned cancellation with optimistic versions, scoped history and safe retries. Never delete to free a slot. Keep ordered confirmation available through the live interval for eligible performers only. Move and cancel only before start per Q10a. |
| [015:FR-009](../../../../specs/015-salon-appointments-booking/spec.md#L112) | 04 / U | - FR-009: After a scope or employment change revalidate both scheduler and performer. Preserve recorded branch and history. Reject branch deactivation while any blocking interval remains live. Prevent new service attribution or draft conversion for an ineligible performer. Expose only a generic unavailable result for an inaccessible conflict. |
| [015:FR-010](../../../../specs/015-salon-appointments-booking/spec.md#L113) | 04 / U | - FR-010: Prefill a scoped POS draft only after separate sales authorisation. Keep existing sales, 4.3 performer validation and commission calculation authoritative. |
| [015:FR-011](../../../../specs/015-salon-appointments-booking/spec.md#L114) | 04 / P | - FR-011: Translate all labels, errors, confirmations and accessibility text in Arabic RTL and English LTR. Use Gregorian dates, Latin digits and tenant formats. Test 390/820/1024/1440 px with 44 × 44 px minimum targets, keyboard access and no page overflow. |
| [015:FR-012](../../../../specs/015-salon-appointments-booking/spec.md#L115) | 04 / P | - FR-012: Enforce tenant isolation, least privilege, audited transitions and both permanent-deletion paths. Reject item deletion for buffers or lines and customer deletion or archival for any retained booking. No grants on existing or global tables. Enable and force RLS on every new table. |
| [015:FR-013](../../../../specs/015-salon-appointments-booking/spec.md#L116) | 04 / U | - FR-013: Validate migration inputs before adding the constraint. Preserve all legacy data. Supply a read-only preflight, owner stop condition and clean schema generation. Require exclusion index parity and extension registration across every PGlite journal replay. |
| [015:FR-014](../../../../specs/015-salon-appointments-booking/spec.md#L117) | 04 / U | - FR-014: Prove database behaviour with two tenants and independent real PostgreSQL races including removal of the exclusion as a negative control. |
| [015:SC-001](../../../../specs/015-salon-appointments-booking/spec.md#L127) | 04 / U | - SC-001: All six activity fixtures complete booking and reload with the right employee, finish and release. Zero legacy regressions or vehicle prompts on the new screen. |
| [015:SC-002](../../../../specs/015-salon-appointments-booking/spec.md#L128) | 04 / U | - SC-002: Across 100 contested pairs with valid distinct intents exactly one of each pair commits. Zero overlapping blocking ranges survive. Removing enforcement makes the direct-write proof fail. |
| [015:SC-003](../../../../specs/015-salon-appointments-booking/spec.md#L129) | 04 / U | - SC-003: Every tested failed move retains its old reservation. Each successful retry has exactly one effect. Every cancellation and no-show releases its range. |
| [015:SC-004](../../../../specs/015-salon-appointments-booking/spec.md#L130) | 04 / U | - SC-004: All calendar, transfer and payroll interleaves match the approved policy. Zero unauthorised reads or writes, duplicate debits or changed payroll facts from booking. |
| [015:SC-005](../../../../specs/015-salon-appointments-booking/spec.md#L131) | 04 / U | - SC-005: All approved journey checks pass at eight width/language combinations. The handoff posts nothing on open and an ordinary sale retains correct performers. |
| [015:SC-006](../../../../specs/015-salon-appointments-booking/spec.md#L132) | 04 / U | - SC-006: Empty, populated legacy and conflicting candidate upgrade fixtures produce the prescribed outcome with zero automatic data edits and zero existing ACL changes. |

</details>


<details>
<summary>016 · 38 rows</summary>

| Source | Phase / signal | Source line |
|---|---|---|
| [016:FR-001](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L198) | 05 / U | - FR-001 (1, 3) Reception MUST be able to queue a visible customer or contact with service, branch and preferred branch date. Preserve stable joining order and prevent duplicate active requests for the same identity, service and date without revealing hidden records. |
| [016:FR-002](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L199) | 05 / P | - FR-002 (2) When a slot frees, the system MUST suggest the earliest compatible request on screen. Reception may initiate an offer and proceed to booking after acceptance. Revalidate future time, active customer, service, named staff, full duration plus cleanup, one published working shift, leave and overlap before booking. Successful promotion and removal MUST succeed together. |
| [016:FR-003](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L200) | 05 / U | - FR-003 (4) Reception MUST be able to set any agreed nonnegative deposit per booking up to the quoted total of all booked service lines. Show terms before payment. Retain the quote and agreed amount through catalogue changes. Zero permits confirmation without a receipt, open payment shift or waiver. |
| [016:FR-004](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L201) | 05 / U | - FR-004 (4–6) At booking, reception MUST choose one enabled method per positive deposit from cash, terminal KNET/card, manual Wamd where eligible and tenant payment link. Require the operator's valid open POS shift for cash and terminal collection. Journey checks 5 and 6 apply to counter payments. FR-024 governs gateway settlement and FR-026 governs Wamd. Show amount, method, reference and payment state separately from visit status. |
| [016:FR-005](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L202) | 05 / P | - FR-005 (5, 11, 14) Record deposits as Customer Advances liabilities. Only application to a sale may recognise income. Refunds clear the corresponding liability and conversion to credit keeps it outstanding. Payment, refund, shift and daily records MUST reconcile by method. Only actual cash received or returned changes expected cash. Post each movement at most once, exactly once with automatic posting enabled. Required posting failure MUST prevent local financial success. |
| [016:FR-006](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L203) | 05 / U | - FR-006 (14, 15) Every permitted cancellation MUST release the slot and refund the full remaining deposit by a method reception selects under FR-025. No late fee or separate notice window applies. Require a reason and a scheduled or confirmed visit strictly before its current booked start using authoritative time. Preserve the cancellation time and full amount due until payout succeeds. |
| [016:FR-007](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L204) | 05 / U | - FR-007 (10–13) Only an authorised action on an unserved scheduled or confirmed visit strictly after start may record no_show. It MUST close and release the visit, retain one history event and count once on the scoped customer profile. Keep financial resolution separate from the absence count. Never forfeit the deposit or charge a no-show fee. |
| [016:FR-008](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L205) | 05 / U | - FR-008 (8, 9) Sell MUST show the available deposit as already paid. Successful checkout of that appointment's POS sale MUST automatically apply it up to the bill total for the matching customer and collect only the balance. Keep invoice pricing, tax, discounts and performer attribution visible. Compute commission once on the full eligible service after applicable discounts and before tax, without deducting the deposit. |
| [016:FR-009](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L206) | 05 / P | - FR-009 (16, 17) Authorised reception staff MUST be able to collect and handle routine refunds and credit decisions without manager approval regardless of original tender. Keep cashier authority for checkout. Exceptions, including waiving a required amount or changing terms after collection, require a manager and reason. Booking rights alone give no financial authority. Other scoped viewers have read-only access. Approval never bypasses balance, drawer or branch checks. |
| [016:FR-010](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L207) | 05 / P | - FR-010 (5, 6, 14, 16) All refunds MUST belong to the collecting branch. Cash requires its current eligible open shift and sufficient funds. Wamd and bank refunds have no cash shift or drawer effect. Preserve branch, operator, reference and applicable register and shift evidence for each movement. Never rewrite a closed shift. |
| [016:FR-011](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L208) | 05 / P | - FR-011 (4, 5, 15) The server MUST calculate exact amounts and reject mismatches, nonpositive receipts and excessive precision. Keep scale 3, round half-up per line to the tenant currency's minor unit and display KWD to three decimals. The lifetime refund cap is the amount collected minus the amounts applied to sales and converted to credit. Subtract prior refunds and active reservations before reserving a new payout. Never impose a per-payout-method collection cap on Q4/Q5. Record the source tender and actual payout method separately. Cash payouts MUST fit the available drawer. Overpayments belong to Customer Advances. |
| [016:FR-012](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L209) | 05 / P | - FR-012 (7, 8, 10, 15, 17) Every action MUST have one durable outcome. A retry of identical intent returns the authorised original result. Reject changed intent under the same key. Competing actions with different keys cannot spend the same funds or duplicate a promotion, count, sale or refund. Record each financial movement in the activity log with actor, time, booking, amount, method where applicable, branch, reference and outcome. Preserve the reason and approver for exceptions. |
| [016:FR-013](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L210) | 05 / P | - FR-013 (7, 17) Apply 1.10 idempotency and 1.11 outbox rules to deposit operations and provider-managed messages. Save the audit and required delivery requests with the successful operation. Rollback or replay creates no extra delivery. Send only after commit, track each recipient and channel, and surface unknown delivery for review. Delivery retries cannot repeat money movements. |
| [016:FR-014](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L211) | 05 / P | - FR-014 (16) Recheck tenant, membership, company, activity, branch, customer visibility and current rights on reads, writes and replay. Filter history by each recorded branch and counts by visible visits. Never reveal hidden customers, conflicts, HR details or receipts. Prove isolation with two tenants and revocation between attempts. |
| [016:FR-015](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L212) | 05 / U | - FR-015 (18) All journeys MUST work in Arabic RTL and English LTR at 390, 820, 1024 and 1440 px. Use translated feedback and accessible names, keyboard access, Gregorian dates, Latin digits and tenant clock settings. Keep all columns within locally scrolling tables, no horizontal page overflow and minimum 44 × 44 px targets. |
| [016:FR-016](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L213) | 05 / U | - FR-016 (8, 9, 15–17) For every excess, checkout MUST show the exact amount and require a fresh, explicit choice before settlement. For a link payment offer cash, Wamd where eligible, bank transfer or customer credit. For counter and Wamd deposits retain immediate cash or credit. A refund reserves only the excess at the collecting branch until confirmed under FR-025. The eligible methods follow the receipts that fund the excess: the deposit pays the bill with its oldest receipts first, so bank transfer and eligible Wamd are offered only when a receipt of a payment link is among the leftovers. No default, remembered choice or automatic fallback. |
| [016:FR-017](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L214) | 05 / U | - FR-017 (10–13, 16, 17) Once the booked start has passed without arrival, the existing dashboard MUST notify scoped staff of a scheduled or confirmed visit with a held deposit. Prompt for a manager-authorised full refund reservation or full conversion to credit for a later visit. Reception chooses an eligible payout method for a reserved refund. Apply FR-009, FR-010 and FR-025 to the payout. Recheck absence before acting. The notification alone cannot mark absence, move money or prevent late arrival. Keep the liability and pending action visible until resolved, including after staff record no_show. Dismiss stale prompts when the visit ceases to qualify. |
| [016:FR-018](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L215) | 05 / P | - FR-018 (5, 8, 14–17) An authorised pre-start branch transfer MUST allow the outstanding deposit to follow the booking atomically. Require both branch scopes and the normal move checks. Preserve the collected-by branch on the receipt, record the earned-by branch on sale and reconcile both without re-collection or duplicated income. Refunds remain with the collecting branch. |
| [016:FR-019](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L216) | 05 / P | - FR-019 (1, 2, 16) Reception MUST be able to phone the suggested contact or manually initiate a message via existing tenant SMS or email providers or a WhatsApp wa.me click-to-chat link opened on the device. Never send an automatic offer, call a WhatsApp API or infer delivery from opening a link. Contact alone cannot reserve a slot, promote a request or collect a deposit. |
| [016:FR-020](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L217) | 05 / P | - FR-020 (8, 10, 11, 15, 17) No-show and excess credit MUST reuse the existing customer_credit_transactions and Customer Advances. Link each credit to its source, make it available once for a later visit and prevent duplicate application or refund of the converted deposit. The plan determines the exact mechanism. |
| [016:FR-021](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L219) | 05 / U | - FR-021 (4–7, 16) The system MUST add a booking deposit target to tenant gateway transactions, exclusive of sale and platform targets. Reuse payment_connections and the Tap, MyFatoorah and UPayments connectors. Bind each attempt to the booking deposit, tenant, connection, mode, provider, collecting branch, agreed amount, currency and expiry. Permit one active link per deposit and prevent parallel collection. Never create a placeholder sale. |
| [016:FR-022](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L220) | 05 / P | - FR-022 (4, 7, 16, 17) Reception MUST be able to send an active link through existing tenant SMS and email providers or open WhatsApp click-to-chat via wa.me on the reception device. No WhatsApp API. Recheck scope and link validity for every send. Suppress duplicate delivery on replay and distinguish device handoff from confirmed delivery. |
| [016:FR-023](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L221) | 05 / P | - FR-023 (5, 7, 15, 17) Only a signature-verified webhook corroborated by a server-side paid status for the same tenant, connection, provider transaction, target, exact amount and currency may credit Customer Advances. Enforce durable idempotency by provider transaction ID within the issuing connection and mode, plus one collection per deposit. Commit receipt, liability, required ledger posting and audit atomically. Reject foreign targets and invalid signatures. Expired, cancelled or superseded links cannot credit. Keep late or mismatched external captures visible for review without mutating balances. Duplicate or out-of-order events cannot regress a settled result. |
| [016:FR-024](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L222) | 05 / P | - FR-024 (5, 6, 14, 17) The booking branch at link creation MUST remain the collecting branch after transfer. Gateway receipts require no register and enter no cash shift. Separate gross provider receipts, pending and review items by reference and branch day from manual payouts by actual method. Show outstanding refunds and net deposit movements without reducing gross gateway receipts. Attribute service income only to the sale branch. |
| [016:FR-025](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L224) | 05 / P | - FR-025 (8, 10, 14–17) Every deposit refund MUST be a staff-confirmed manual payout with a reference. For cancellation, no-show and link-paid excess choose only cash, eligible Wamd or bank transfer regardless of original tender. FR-016 governs other checkout excess. Require one reservation and one confirmed payout per obligation. Block competing action while selected or uncertain. Confirm a proven payout once or return a proven nonpayment to the same reserved obligation. Unknown outcomes remain owed. Reject provider payout requests. Existing gateway refund-status mapping is read-only for deposit settlement. |
| [016:FR-026](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L225) | 05 / P | - FR-026 (4–7, 16, 17) Wamd settings, collection and payout MUST be visible and accepted only when tenant country is KW and currency is KWD. Store the salon's registered Wamd mobile separately from its general phone. Show that number for collection. Reception must confirm actual receipt and record amount, mobile snapshot and transfer reference before recognising funds. No Wamd API. Bank transfer is a refund option here. |
| [016:FR-027](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L226) | 05 / P | - FR-027 (10, 14–17) Before a manual transfer reserve the unpaid amount once. Record the amount, customer's verified mobile reference for Wamd or IBAN reference for bank transfer, and a nonblank transfer reference on confirmation. Reject missing or reused evidence. Post against the selected method's tenant bank account. Show pending or uncertain payouts as outstanding. No automatic bank transfer. |
| [016:FR-028](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L227) | 05 / P | - FR-028 (7, 10, 14–17) Audit tenant, collecting and current booking branches, appointment, customer, deposit, source receipt and original method, purpose, actual payout method, amount, currency, before/after liability, initiator and confirmer, timestamps, operation ID, status, bank account or cash register and shift, masked destination, payout reference (cash receipt or transfer reference), original gateway reference where applicable, reason and any applicable exception approval. Restrict full destination evidence to authorised staff. Replays must not duplicate movements. |
| [016:FR-029](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L228) | 05 / U | - FR-029 (8, 14–17) A returned sale that a deposit funded MUST give the deposit share back to the deposit and never to the drawer. The share is the part of the return the deposit funded, taken in the order the receipts of the deposit funded the sale, and never more than the applied amount. The writer MUST append one unapply event per funding receipt, reverse the applied total of the deposit, and give the share back to the receipt that funded the sale. The share of a posted receipt reverses its Customer Advances account; the share of an unposted receipt returns to its collection account. The deposit MUST move to refund_due with one refund request of purpose return for the whole share, and the reservation MUST equal the amount of the open request. Staff MUST choose a refund by an allowed method under FR-025 or customer credit. Never credit automatically and never pay out without a choice. The share that no deposit funded MUST refund by the station 3.4 path with its caps and split validation. The consumed appointment MUST NOT become spendable again. |
| [016:SC-001](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L244) | 05 / U | - SC-001 (1–3) In every queue fixture the first eligible request is suggested, zero duplicates survive, and exactly one entry leaves per successful promotion. Failed attempts remove none. |
| [016:SC-002](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L245) | 05 / U | - SC-002 (4–7, 14–15) For cash and terminal KNET/card separately, receipts less refunds match shift and daily totals to 0.001 KWD. Zero counter collections without an open shift and zero duplicate movements after retry or concurrent submission. Every permitted cancellation returns the full deposit or shows the outstanding refund until paid. |
| [016:SC-003](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L246) | 05 / U | - SC-003 (8–11, 14–15) For every deposit, collected equals still held as a deposit plus applied, refunded and converted to credit, with no double counting. Cancellation and no-show income is always 0.000 KWD. An 8.000 KWD service with 2.000 KWD paid requires 6.000 KWD more and retains the full service commission basis. Every excess has an explicit cashier choice before settlement. |
| [016:SC-004](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L247) | 05 / U | - SC-004 (10–13) Zero premature or repeated no-shows. Every eligible missed visit with a deposit prompts staff and preserves the liability pending resolution. Each accepted absence releases one visit and adds exactly one visible count, including visits without deposits. |
| [016:SC-005](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L248) | 05 / U | - SC-005 (16–17) Zero unauthorised reads, actions or replays in the role and scope matrix. Every successful movement can be traced to its operator and supporting receipt. |
| [016:SC-006](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L249) | 05 / U | - SC-006 (18) All 18 checks must pass across all eight language and width combinations. Staff can complete each journey and identify any outstanding balance without a manual calculation. |
| [016:SC-007](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L251) | 05 / U | - SC-007 (4–7, 14–17) Across all three connectors, each valid payment credits exactly once. Invalid, mismatched, foreign, expired or cancelled attempts credit 0.000 KWD. Gateway-only movements change expected cash by 0.000 KWD and reconcile to the collecting branch's daily provider totals to 0.001 KWD. |
| [016:SC-008](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L252) | 05 / U | - SC-008 (4–7, 10, 14–17) Every funded source supports each eligible manual cancellation and no-show payout method without a method-change approval. Link excess offers the same three manual methods plus credit. Missing proof, duplicate transfers, foreign scope and excessive or competing payouts produce zero additional movements. Manual transfers change expected cash by 0.000 KWD. |
| [016:SC-009](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L253) | 05 / U | - SC-009 (8, 14–17) For every return of a deposit-funded sale, the drawer pays only the share that no deposit funded. The deposit share returns to the deposit as unapply events, the deposit waits in refund_due with one open request of purpose return, and no customer credit exists until staff choose it. Each funding receipt keeps its own account: a posted receipt reverses its advance account and an unposted receipt returns to its collection account. |

</details>


<details>
<summary>032 · 19 rows</summary>

| Source | Phase / signal | Source line |
|---|---|---|
| [032:FR-001](../../../../specs/032-salon-payroll/spec.md#L112) | 11 / U | - FR-001 Require fresh company payroll processing authority for mutations and evidence, payroll viewing authority for HR reads and own-slip authority for personal submitted slips. Isolate every company and validate every reference, including retries. |
| [032:FR-002](../../../../specs/032-salon-payroll/spec.md#L113) | 11 / U | - FR-002 Create one monthly draft per eligible active profile after optional branch, department and employment filters. Explain skips, prevent overlapping active slips and preserve historical branch and zone after transfer or termination. |
| [032:FR-003](../../../../specs/032-salon-payroll/spec.md#L114) | 11 / U | - FR-003 Replace the complete authorised period on refresh. Preserve dated evidence, corrections, unavailable values and unresolved items separately. Never count a repeated total or removed identity. |
| [032:FR-004](../../../../specs/032-salon-payroll/spec.md#L115) | 11 / U | - FR-004 Preserve paid leave. Never deduct from lateness, early departure, ambiguous, partial, pending, provisional or unscheduled work. D1 — Divide Basic by calendar days in the month. Reduce it once per date for payroll-confirmed absence or approved unpaid leave, including rest days covered by that leave. |
| [032:FR-005](../../../../specs/032-salon-payroll/spec.md#L116) | 11 / U | - FR-005 Exclude gaps, superseded decisions, leave, proposals and blocked minutes. Explain warnings before confirmation and retain existing payroll protections. D2 — Pay only effective approved minutes at 1× using a 480-minute day and the calendar-day divisor. Round once per shift. |
| [032:FR-006](../../../../specs/032-salon-payroll/spec.md#L117) | 11 / U | - FR-006 Include only approved payable salon editions for the same employee, month and currency. Preserve exact due, rounded payable, difference, exclusions and attribution. Never recalculate sales or consume carry twice. D3 — Preview eligible editions without reserving them. |
| [032:FR-007](../../../../specs/032-salon-payroll/spec.md#L118) | 11 / U | - FR-007 Make payroll and bank mutually exclusive, including races and retries. D3 — Reject stale submission after separate payment and require refresh. Allocate at submission and reflect the claim in statement details and settlement availability without changing historical approval or bank evidence. |
| [032:FR-008](../../../../specs/032-salon-payroll/spec.md#L119) | 11 / U | - FR-008 Compute all components, gross, deductions, employer contributions, net and run totals on the server in integer minor units with half-up line rounding. Reject overrides, overflow, negative net and stale inputs. |
| [032:FR-009](../../../../specs/032-salon-payroll/spec.md#L120) | 11 / U | - FR-009 Recover disbursed salary instalments once on submission up to outstanding balance. Show before and after balances. Reverse only the cancelled recoveries. |
| [032:FR-010](../../../../specs/032-salon-payroll/spec.md#L121) | 11 / U | - FR-010 Process, cancel and retry atomically with attributable history. Freeze submitted evidence. Correction requires reasoned cancellation and reissue. Apply equivalent safeguards to individual creation and submission. |
| [032:FR-011](../../../../specs/032-salon-payroll/spec.md#L122) | 11 / U | - FR-011 Balance every voucher and reverse the original posting once. No drawer, bank initiation or salary disbursement. D4 — Require an explicit boolean auto-post setting even for zero accrual. When ON, post each nonzero run once on the company processing day and record zero accrual separately without a voucher. For explicit OFF, skip the voucher and record the reason. Cancellation follows the frozen outcome. |
| [032:FR-012](../../../../specs/032-salon-payroll/spec.md#L123) | 11 / U | - FR-012 Enable positive salary multiples in hundredths in plan creation, editing, assignment and live pricing. Preserve frozen versions, pricing precision, scope, overrides, returns and salary privacy. D5 — Freeze profile Basic, including explicit zero, at the first eligible salary-multiple calculation each pool month. |
| [032:FR-013](../../../../specs/032-salon-payroll/spec.md#L124) | 11 / U | - FR-013 Provide real downloadable Arabic and English submitted payslips from the frozen breakdown. Exclude personal attendance evidence and other employees' data. |
| [032:FR-014](../../../../specs/032-salon-payroll/spec.md#L125) | 11 / U | - FR-014 Localise changed screens, warnings, explanations and errors. Use Latin digits, Gregorian dates, tenant settings, accessible controls and responsive tables in both directions. |
| [032:SC-001](../../../../specs/032-salon-payroll/spec.md#L143) | 11 / U | - SC-001 Require all 14 journey checks under D1–D5. Apply check 11’s posting requirement to nonzero ON accruals. Verify distinct ON zero-accrual and explicit OFF outcomes and atomic refusal of unknown settings. A 50-person fixture reconciles every employee and run to the smallest currency unit with zero duplicate days. |
| [032:SC-002](../../../../specs/032-salon-payroll/spec.md#L144) | 11 / U | - SC-002 In 50 competing or repeated submissions, settlements and cancellations, no double allocation, recovery or voucher survives. Every failed posting leaves zero partial effects. |
| [032:SC-003](../../../../specs/032-salon-payroll/spec.md#L145) | 11 / U | - SC-003 All six GCC currency fixtures, threshold boundary examples, cross-month reversals and corrected periods match independently calculated amounts. |
| [032:SC-004](../../../../specs/032-salon-payroll/spec.md#L146) | 11 / U | - SC-004 Two companies, three branches and revoked grants produce zero unauthorised records, amounts, retries or PDF bytes. |
| [032:SC-005](../../../../specs/032-salon-payroll/spec.md#L147) | 11 / U | - SC-005 Both languages at 390, 820, 1024 and 1440 px pass every changed screen. Both PDFs open offline and match every submitted amount, including multi-page slips. |

</details>


<details>
<summary>033 · 36 rows</summary>

| Source | Phase / signal | Source line |
|---|---|---|
| [033:FR-001](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L95) | 05 / P | - FR-001 Reception MUST see eligible overdue held deposits within current scope, including unresolved absences. Recheck before action, remove stale alerts and count each absence once. |
| [033:FR-002](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L96) | 05 / P | - FR-002 Cashiers MUST see gross receipts by provider, collecting branch, business day and currency, actual payouts by method, signed net by method and total, and outstanding refunds independently of service income. For each collecting branch construct the requested business date's local &#91;00:00:00, 24:00:00) window in its recorded IANA time zone. Convert start and next local midnight independently to instants. A single-branch report uses that window alone. A multi-branch report combines the authorised branches' separate windows, never one tenant-wide UTC day. Group by (currency, method, provider, collectingBranch) before rolling up within currency. Use collection and confirmed payout event timestamps for gross, payouts and signed net. |
| [033:FR-003](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L97) | 05 / P | - FR-003 Staff MUST see scoped pending and review counts with the latest 100 entries per category, masked references and a truncation notice when more exist. Pending and review are separate outstanding-at-cutoff subsets. Include items opened before the branch's exclusive end and unresolved at that cutoff, even from prior days. Merge authorised results before limiting. Sort newest-first by occurrence then descending stable ID. Return the latest 100 per subset with full count and truncation flag. The pending count (depositProviderPending) is a new API field. |
| [033:FR-004](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L98) | 05 / P | - FR-004 Staff MUST release funds once within remaining liability. Require manager disposition for absence, collecting-branch authority for payout and evidence for the chosen eligible method. Restore a returned deposit share without automatic cash or credit. |
| [033:FR-005](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L99) | 05 / U | - FR-005 Reception MUST respect the quoted ceiling, promote the first fitting consenting waitlist customer only after rechecking availability, and refuse stale or unauthorised retries. Only eligible Kuwait dinar companies in Kuwait may use Wamd. |
| [033:FR-006](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L100) | 11 / U | - FR-006 Payroll officers MUST create one monthly draft per request, exclude existing live slips per employee with an explanation, reject empty runs and abort the entire run on calculation failure. |
| [033:FR-007](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L101) | 11 / U | - FR-007 Officers MUST review complete monthly evidence across transfers, confirm absence dates, count unpaid dates once, pay approved overtime per shift and refresh changed facts before submission under decisions D1–D2. |
| [033:FR-008](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L102) | 11 / U | - FR-008 Payroll and bank settlement MUST have one owner per commission edition at submission. A valid cancellation releases the claim under D3. |
| [033:FR-009](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L103) | 11 / U | - FR-009 Payroll MUST apply advances, posting and submission together or leave all unchanged. Reject invalid settings, distinguish posting off from zero accrual, and reverse eligible unpaid runs once from recorded evidence under D4. |
| [033:FR-010](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L104) | 07 / U | - FR-010 Commission staff MUST use the first qualifying monthly Basic salary for salary thresholds, including explicit zero, and refuse a required missing Basic under D5. |
| [033:FR-011](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L105) | 11 / U | - FR-011 Authorised HR staff and employees MUST obtain legible downloadable payslips in Arabic or English for submitted pay only. Personal access is limited to one's own records. |
| [033:FR-012](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L106) | 06 / U | - FR-012 Only on eligible legacy single-tender sales, cashiers MUST cap applied customer credit at the unpaid balance after eligible tender and preserve unused credit, existing return limits and separate funding lines. Exclude returns, tenderPlan, paymentAttempt, new gift-card sales, gift_card tender and non-cash booking settlements. |
| [033:FR-013](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L107) | 06 / U | - FR-013 When the customer chooses credit, a mixed gift-card sale MUST credit retained cash excess to Customer Advances exactly once without changing gift-card value or leaving a negative receivable. For a 10.999 gift card and 2.000 item preserve 11.235 cash and 2.000 credit, 0.000 net AR and a 0.236 Customer Advances credit. Never apply FR-012 here. |
| [033:FR-014](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L108) | 03 / U | - FR-014 Staff MUST see a specific localised upload refusal, file units, unambiguous replace and remove prompts, and expiry notices in the account language. Transfers retain records. Failed renewal preserves the prior file, expiry, reminders and storage charge. |
| [033:FR-015](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L109) | 07 / P | - FR-015 Staff MUST see actionable missing-plan and branch eligibility guidance without broadening access. Show share errors before leaving the field and preserve correct reading order. |
| [033:FR-016](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L110) | 03 / U | - FR-016 Managers MUST be able to save scope then profile without reopening. Detect genuine concurrent edits and never overwrite them silently. |
| [033:FR-017](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L111) | 07 / U | - FR-017 Commission staff MUST clear corrected reference warnings immediately, see accounting setup guidance, readable actor and time, accurate unpaid labels and no unusable controls on denied screens. |
| [033:FR-018](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L112) | 10 / U | - FR-018 Employees MUST see correct leave plurals and date errors, matching preview and submission rules for starts over seven local days ago, one protection notice and accurate pending counts. Preserve decisions across transfer and roster changes. |
| [033:FR-019](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L113) | 15 / P | - FR-019 Staff MUST complete both attendance actions with location checks and clear recovery for permission, profile and lateness issues on supported phones. |
| [033:FR-020](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L114) | 04 / U | - FR-020 Reception MUST see consistent booking outcomes for contention, multiple services, branch time, leave, shift limits and busy retries, with all pages reachable. |
| [033:FR-021](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L115) | 13 / P | - FR-021 Every flow MUST enforce current company, branch and role rights on access, writes and retries. Workshop and legacy commission screens remain unavailable to salon staff. |
| [033:FR-022](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L116) | 13 / P | - FR-022 Changed screens MUST support keyboard use, Arabic and English, Latin digits, local Gregorian dates, consistent currency precision, complete scrollable tables and the following target sizes. For 4.11 deposit surfaces enforce 016 FR-015 targets &gt;=44 x 44 px at 390, 820, 1024 and 1440 px in both ar and en. Elsewhere apply Constitution V (&gt;=44 px below 1024 px) or the stronger originating contract. |
| [033:FR-023](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L117) | 14 / U | - FR-023 The lead MUST demonstrate stations 4.1–4.13 in one repeatable sequence including new customers, loyalty, gift cards, deposits, linked returns, commission settlement, payroll and payslips without real provider activity. |
| [033:FR-024](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L118) | 16 / P | - FR-024 The lead MUST publish a reconciled baseline, seven station accounts and a handover distinguishing verified results, outstanding gaps and recovery work on the same accepted product revision. |
| [033:SC-001](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L133) | 05 / U | - SC-001 All 18 deposit journeys pass. Five deliberately broken controls are detected and all restored cases pass. Zero duplicate or out-of-scope payments occur. |
| [033:SC-002](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L134) | 05 / U | - SC-002 Reconcile all three providers. Require exact integer minor-unit equality (0 fils tolerance) for 7.615 East, 1.009 West and 8.624 combined KWD, plus -1.500 cash and 0.500 total net KWD in the separate payout fixture. A 101-entry list shows 100 masked details and the full count. |
| [033:SC-003](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L135) | 11 / U | - SC-003 A 50-employee run reconciles to the minor unit, with zero duplicate slips, payments or recoveries. All five payroll lock scenarios and competing settlement, submission and salary changes preserve one valid outcome. |
| [033:SC-004](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L136) | 11 / U | - SC-004 Every sampled submitted payslip matches review in both languages across page breaks. Zero draft, cancelled, foreign or unauthorised personal downloads succeed. |
| [033:SC-005](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L137) | 06 / U | - SC-005 Both US3 examples reconcile to 0.000 KWD net receivable on first completion and retry, with separate 1.000 and 9.000 credits in the first and exactly 0.236 advanced in the second. |
| [033:SC-006](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L138) | 13 / U | - SC-006 All five live usability defects have successful recovery in both languages, including nine distinct upload causes. All failed renewals preserve the prior record and every genuine stale edit is refused. |
| [033:SC-007](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L139) | 13 / U | - SC-007 Scope modal readiness MUST meet p95 &lt;= 2.0 s over 30 warm openings per locale on the reference fixture (sorted observation 29 &lt;= 2000 ms, down from &#126;14 s). Every eligible participant remains selectable. |
| [033:SC-008](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L140) | 15 / U | - SC-008 At least 95% of eligible participants complete each attendance action within 10 seconds of presenting a valid code to an authorised camera, measured separately per action and device family. |
| [033:SC-009](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L141) | 04 / U | - SC-009 Exactly one booking succeeds in each of 100 competing pairs. Every outstanding staff-file, attendance, leave and booking check has a passing observation before closure. |
| [033:SC-010](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L142) | 13 / U | - SC-010 All eight layouts (Arabic and English at 390, 820, 1024 and 1440 px) have zero page overflow, no lost columns or keyboard traps. For 4.11 deposit surfaces enforce 016 FR-015 targets &gt;=44 x 44 px at 390, 820, 1024 and 1440 px in both ar and en. Elsewhere apply Constitution V (&gt;=44 px below 1024 px) or the stronger originating contract. |
| [033:SC-011](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L143) | 14 / U | - SC-011 The connected journey passes all 13 stations in all eight layouts with zero changes to the second company and zero live provider calls. |
| [033:SC-012](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L144) | 16 / U | - SC-012 All eight journey documents and one handover agree with the tested revision. Four missing station image sets are supplied and no skipped check is counted as a pass. |

</details>

<a id="scenarios"></a>
## 315 original acceptance scenarios

Source lines are excerpts. Follow the link to read the full context. Scenario numbers are scoped to their story and source line. No assertion is inferred from a link.


<details>
<summary>003 · 51 rows</summary>

| Source | Story | Source line |
|---|---|---|
| [003:L33](../../../../specs/003-salon-commission-statement/spec.md#L33) | User Story 1 - Prepare and reconcile a monthly commission statement (Priority: P1) | 1. Given earnings of KWD 12.500 and KWD 8.250 and a KWD 2.750 clawback, When the manager prepares the statement, Then it reports earnings of KWD 20.750, deductions of KWD 2.750 and net commission of KWD 18.000. |
| [003:L34](../../../../specs/003-salon-commission-statement/spec.md#L34) | User Story 1 - Prepare and reconcile a monthly commission statement (Priority: P1) | 2. Given a service performed by two employees, When either employee’s statement is prepared, Then it includes only that employee’s recorded commission share. |
| [003:L35](../../../../specs/003-salon-commission-statement/spec.md#L35) | User Story 1 - Prepare and reconcile a monthly commission statement (Priority: P1) | 3. Given an employee worked at multiple salon branches, When a company-wide manager prepares the statement, Then all qualifying events for that employee, month and currency are included exactly once. |
| [003:L36](../../../../specs/003-salon-commission-statement/spec.md#L36) | User Story 1 - Prepare and reconcile a monthly commission statement (Priority: P1) | 4. Given a November earning in Dubai and a return recorded in Kuwait at 2026-11-30T20:30:00Z, When the manager reviews both months, Then November contains the earning and December contains the clawback, including the original earning reference and date. |
| [003:L37](../../../../specs/003-salon-commission-statement/spec.md#L37) | User Story 1 - Prepare and reconcile a monthly commission statement (Priority: P1) | 5. Given the earning branch’s timezone subsequently changed, When either statement is reopened, Then event attribution remains unchanged. |
| [003:L38](../../../../specs/003-salon-commission-statement/spec.md#L38) | User Story 1 - Prepare and reconcile a monthly commission statement (Priority: P1) | 6. Given the first live month started midway through the month, When the statement is generated, Then it includes only recorded live earnings and reversals, with no reconstructed historical opening balance. |
| [003:L39](../../../../specs/003-salon-commission-statement/spec.md#L39) | User Story 1 - Prepare and reconcile a monthly commission statement (Priority: P1) | 7. Given an existing draft, When preparation is repeated, Then the existing draft is returned or refreshed without duplicating entitlements. |
| [003:L40](../../../../specs/003-salon-commission-statement/spec.md#L40) | User Story 1 - Prepare and reconcile a monthly commission statement (Priority: P1) | 8. Given the employee has no eligible new commission events for the selected month, When the manager requests preparation, Then the system displays an empty state and creates no payout. Outstanding carry remains visible and unconsumed. |
| [003:L41](../../../../specs/003-salon-commission-statement/spec.md#L41) | User Story 1 - Prepare and reconcile a monthly commission statement (Priority: P1) | 9. Given a previous approved statement carried KWD −3.000 and the selected month earned KWD 10.000, When the manager prepares the new statement, Then it shows current net KWD 10.000, opening carry KWD −3.000 and exact amount due KWD 7.000. |
| [003:L42](../../../../specs/003-salon-commission-statement/spec.md#L42) | User Story 1 - Prepare and reconcile a monthly commission statement (Priority: P1) | 10. Given recorded events sum to zero, When the statement is prepared, Then every event remains visible and the result is distinguishable from an empty month. |
| [003:L56](../../../../specs/003-salon-commission-statement/spec.md#L56) | User Story 2 - Approve a verified statement (Priority: P1) | 1. Given an eligible draft and a company-wide user holding manageCommissions, When approval succeeds, Then the statement becomes APPROVED and records the authenticated approver and server approval time. |
| [003:L57](../../../../specs/003-salon-commission-statement/spec.md#L57) | User Story 2 - Approve a verified statement (Priority: P1) | 2. Given an additional qualifying event arrived after review, When approval is attempted against the old draft, Then approval is refused until the refreshed evidence has been reviewed. |
| [003:L58](../../../../specs/003-salon-commission-statement/spec.md#L58) | User Story 2 - Approve a verified statement (Priority: P1) | 3. Given an approved statement, When a later-month return reverses an included earning, Then the approved evidence remains unchanged and the clawback belongs to its own statement month. |
| [003:L59](../../../../specs/003-salon-commission-statement/spec.md#L59) | User Story 2 - Approve a verified statement (Priority: P1) | 4. Given two concurrent approval attempts, When both finish, Then exactly one approval is recorded. |
| [003:L60](../../../../specs/003-salon-commission-statement/spec.md#L60) | User Story 2 - Approve a verified statement (Priority: P1) | 5. Given an approved statement, When someone attempts to change its amount, membership, carry or approval identity, Then the change is refused. |
| [003:L61](../../../../specs/003-salon-commission-statement/spec.md#L61) | User Story 2 - Approve a verified statement (Priority: P1) | 6. Given November has closed in Dubai and remains open in Kuwait, When both earning timezones apply to the employee’s November statement, Then approval remains unavailable until November has closed in Kuwait. |
| [003:L62](../../../../specs/003-salon-commission-statement/spec.md#L62) | User Story 2 - Approve a verified statement (Priority: P1) | 7. Given an event becomes visible after November’s statement was approved, When November is prepared again, Then a separately numbered November supplemental statement contains the previously unclaimed event. |
| [003:L63](../../../../specs/003-salon-commission-statement/spec.md#L63) | User Story 2 - Approve a verified statement (Priority: P1) | 8. Given an approved net amount due of KWD −3.000, When approval completes, Then the statement records a recoverable carry of KWD −3.000 without a payment or voucher. |
| [003:L64](../../../../specs/003-salon-commission-statement/spec.md#L64) | User Story 2 - Approve a verified statement (Priority: P1) | 9. Given an exact amount due of KWD 0.000, When approval completes, Then the statement is closed without payment, payer, voucher or outstanding carry. |
| [003:L65](../../../../specs/003-salon-commission-statement/spec.md#L65) | User Story 2 - Approve a verified statement (Priority: P1) | 10. Given an exact amount due of SAR 0.004, When approval completes, Then the full SAR 0.004 is carried forward without payment. |
| [003:L66](../../../../specs/003-salon-commission-statement/spec.md#L66) | User Story 2 - Approve a verified statement (Priority: P1) | 11. Given two drafts preview the same outstanding carry, When one draft consumes the carry through approval, Then approval of the other draft requires a fresh review and cannot consume the same carry again. |
| [003:L67](../../../../specs/003-salon-commission-statement/spec.md#L67) | User Story 2 - Approve a verified statement (Priority: P1) | 12. Given a previous negative carry and current earnings cancel exactly, When the new statement is approved, Then the previous carry is consumed once and the new result closes at zero. |
| [003:L81](../../../../specs/003-salon-commission-statement/spec.md#L81) | User Story 3 - Pay an approved commission statement (Priority: P1) | 1. Given an approved payable statement of KWD 18.000 and a company-wide payer with manageAccounting, When a completed bank transfer is recorded with a valid reference, Then the statement becomes PAID with KWD 18.000 settled, payer identity, payment time, method and reference. |
| [003:L82](../../../../specs/003-salon-commission-statement/spec.md#L82) | User Story 3 - Pay an approved commission statement (Priority: P1) | 2. Given two SAR earnings of 1.005 each, When the statement is settled, Then the exact total is SAR 2.010 and the payment is SAR 2.01. |
| [003:L83](../../../../specs/003-salon-commission-statement/spec.md#L83) | User Story 3 - Pay an approved commission statement (Priority: P1) | 3. Given an exact total of SAR 10.005, When it is settled, Then the payment is SAR 10.01 and the original three-decimal evidence and rounding difference remain visible. |
| [003:L84](../../../../specs/003-salon-commission-statement/spec.md#L84) | User Story 3 - Pay an approved commission statement (Priority: P1) | 4. Given a DRAFT statement, When payment is attempted, Then payment is refused without financial effects. |
| [003:L85](../../../../specs/003-salon-commission-statement/spec.md#L85) | User Story 3 - Pay an approved commission statement (Priority: P1) | 5. Given concurrent payment attempts or a retry following a lost response, When processing finishes, Then exactly one successful settlement and one applicable set of financial effects exist. |
| [003:L86](../../../../specs/003-salon-commission-statement/spec.md#L86) | User Story 3 - Pay an approved commission statement (Priority: P1) | 6. Given auto-post is ON and the accounts and period are valid, When payment succeeds, Then exactly one balanced commission payout voucher records the expense and bank movement. |
| [003:L87](../../../../specs/003-salon-commission-statement/spec.md#L87) | User Story 3 - Pay an approved commission statement (Priority: P1) | 7. Given auto-post is ON and a required account is missing, inactive, invalid or belongs to another company, When payment is attempted, Then the statement remains APPROVED without a settlement or surviving accounting effect. |
| [003:L88](../../../../specs/003-salon-commission-statement/spec.md#L88) | User Story 3 - Pay an approved commission statement (Priority: P1) | 8. Given auto-post is ON and the financial period is closed, When payment is attempted, Then payment is refused and the statement remains APPROVED. |
| [003:L89](../../../../specs/003-salon-commission-statement/spec.md#L89) | User Story 3 - Pay an approved commission statement (Priority: P1) | 9. Given auto-post is OFF, When a valid bank transfer is confirmed, Then the statement becomes PAID without a voucher and records posting skipped: auto-post off. |
| [003:L90](../../../../specs/003-salon-commission-statement/spec.md#L90) | User Story 3 - Pay an approved commission statement (Priority: P1) | 10. Given a blank bank reference, cash, cheque or another unsupported method, When payment is submitted, Then the request is refused without any financial effect. |
| [003:L91](../../../../specs/003-salon-commission-statement/spec.md#L91) | User Story 3 - Pay an approved commission statement (Priority: P1) | 11. Given an approved zero or carried result, When payment is attempted, Then the action is refused. |
| [003:L92](../../../../specs/003-salon-commission-statement/spec.md#L92) | User Story 3 - Pay an approved commission statement (Priority: P1) | 12. Given the same person holds both required permissions, When they approve and subsequently pay an eligible statement, Then both actions succeed and identify that person independently. |
| [003:L93](../../../../specs/003-salon-commission-statement/spec.md#L93) | User Story 3 - Pay an approved commission statement (Priority: P1) | 13. Given a PAID statement, When a conflicting payment or another status change is attempted, Then the original settlement remains unchanged. |
| [003:L94](../../../../specs/003-salon-commission-statement/spec.md#L94) | User Story 3 - Pay an approved commission statement (Priority: P1) | 14. Given an auto-post OFF settlement and a later switch to ON, When the original request is replayed, Then the original OFF result is returned without creating a voucher. |
| [003:L108](../../../../specs/003-salon-commission-statement/spec.md#L108) | User Story 4 - Export a commission statement (Priority: P2) | 1. Given a statement in any supported state, When an authorized user exports it, Then the CSV identifies the employee, currency, period, statement number, edition and state. |
| [003:L109](../../../../specs/003-salon-commission-statement/spec.md#L109) | User Story 4 - Export a commission statement (Priority: P2) | 2. Given a statement containing earnings and reversals, When it is exported, Then every included event appears exactly once with the correct signed amount and source reference. |
| [003:L110](../../../../specs/003-salon-commission-statement/spec.md#L110) | User Story 4 - Export a commission statement (Priority: P2) | 3. Given an approved or paid statement, When it is exported after subsequent commission activity, Then its financial evidence matches the frozen statement. |
| [003:L111](../../../../specs/003-salon-commission-statement/spec.md#L111) | User Story 4 - Export a commission statement (Priority: P2) | 4. Given Arabic text, commas, quotation marks, line breaks or text resembling a spreadsheet formula, When the CSV is opened, Then text remains readable and correctly separated and untrusted text is treated as text. |
| [003:L112](../../../../specs/003-salon-commission-statement/spec.md#L112) | User Story 4 - Export a commission statement (Priority: P2) | 5. Given a statement spans multiple displayed pages, When it is exported, Then the file contains the complete authorized statement. |
| [003:L113](../../../../specs/003-salon-commission-statement/spec.md#L113) | User Story 4 - Export a commission statement (Priority: P2) | 6. Given carried balances, a closed-zero result, a supplemental statement or an OFF settlement, When it is exported, Then the CSV identifies the applicable disposition, carry sources, payment and posting outcome. |
| [003:L127](../../../../specs/003-salon-commission-statement/spec.md#L127) | User Story 5 - Protect commission information and preserve existing commissions (Priority: P2) | 1. Given a user without manageCommissions, When they request commission management, full statement detail or CSV, Then access is refused. |
| [003:L128](../../../../specs/003-salon-commission-statement/spec.md#L128) | User Story 5 - Protect commission information and preserve existing commissions (Priority: P2) | 2. Given a branch- or business-limited manager or payer, When they request a company-wide statement operation, Then access is refused before statement details or totals are disclosed. |
| [003:L129](../../../../specs/003-salon-commission-statement/spec.md#L129) | User Story 5 - Protect commission information and preserve existing commissions (Priority: P2) | 3. Given two companies, When a user submits another company’s employee, statement, event, branch or account identifier, Then no foreign information is disclosed or changed. |
| [003:L130](../../../../specs/003-salon-commission-statement/spec.md#L130) | User Story 5 - Protect commission information and preserve existing commissions (Priority: P2) | 4. Given a staff member has both salon earnings and approved auto-service commissions, When a salon statement is prepared or paid, Then auto-service commissions remain unchanged. |
| [003:L131](../../../../specs/003-salon-commission-statement/spec.md#L131) | User Story 5 - Protect commission information and preserve existing commissions (Priority: P2) | 5. Given a salon statement exists, When legacy payout actions or employee self-service reads are attempted against it, Then they cannot expose or modify it. |
| [003:L132](../../../../specs/003-salon-commission-statement/spec.md#L132) | User Story 5 - Protect commission information and preserve existing commissions (Priority: P2) | 6. Given an employee was deactivated after earning commission, When an authorized manager prepares or settles the statement, Then recorded earnings remain available. |
| [003:L133](../../../../specs/003-salon-commission-statement/spec.md#L133) | User Story 5 - Protect commission information and preserve existing commissions (Priority: P2) | 7. Given a company-wide user holds only manageAccounting, When they open the settlement queue, Then they can review the minimum approved payment evidence and pay eligible statements without gaining commission management or export access. |
| [003:L134](../../../../specs/003-salon-commission-statement/spec.md#L134) | User Story 5 - Protect commission information and preserve existing commissions (Priority: P2) | 8. Given a user holds only manageCommissions, When they attempt payment, Then payment is refused. |
| [003:L135](../../../../specs/003-salon-commission-statement/spec.md#L135) | User Story 5 - Protect commission information and preserve existing commissions (Priority: P2) | 9. Given a payer loses authorization after opening the statement, When they confirm or replay payment, Then the request is refused. |

</details>


<details>
<summary>010 · 39 rows</summary>

| Source | Story | Source line |
|---|---|---|
| [010:L66](../../../../specs/010-salon-staff-file/spec.md#L66) | User Story 1 — Maintain a staff member's documents (Priority P1) | 1. Given an authorized company-wide HR user and active staff member, uploading a valid residence permit displays its type, expiry, status and upload date. |
| [010:L67](../../../../specs/010-salon-staff-file/spec.md#L67) | User Story 1 — Maintain a staff member's documents (Priority P1) | 2. Uploading a health certificate preserves the independently maintained residence permit. |
| [010:L68](../../../../specs/010-salon-staff-file/spec.md#L68) | User Story 1 — Maintain a staff member's documents (Priority P1) | 3. Opening a staff file without documents displays both missing document types and authorized actions. |
| [010:L69](../../../../specs/010-salon-staff-file/spec.md#L69) | User Story 1 — Maintain a staff member's documents (Priority P1) | 4. Invalid dates, unsupported content, incomplete requests and empty files produce localized refusals without creating a document. |
| [010:L70](../../../../specs/010-salon-staff-file/spec.md#L70) | User Story 1 — Maintain a staff member's documents (Priority P1) | 5. A valid historical document is accepted and immediately displays expired. |
| [010:L71](../../../../specs/010-salon-staff-file/spec.md#L71) | User Story 1 — Maintain a staff member's documents (Priority P1) | 6. Branch reassignment preserves the same company-level staff file. |
| [010:L72](../../../../specs/010-salon-staff-file/spec.md#L72) | User Story 1 — Maintain a staff member's documents (Priority P1) | 7. A valid upload with seven or fewer remaining calendar days evaluates all outstanding eligible thresholds during filing. |
| [010:L73](../../../../specs/010-salon-staff-file/spec.md#L73) | User Story 1 — Maintain a staff member's documents (Priority P1) | 8. Uploading a document expiring today creates the record without producing an advance reminder. |
| [010:L89](../../../../specs/010-salon-staff-file/spec.md#L89) | User Story 2 — Review documents securely (Priority P1) | 1. An authorized user receives the correct current file through the authenticated application endpoint. |
| [010:L90](../../../../specs/010-salon-staff-file/spec.md#L90) | User Story 2 — Review documents securely (Priority P1) | 2. Generic file permissions provide no access to staff-document content or metadata. |
| [010:L91](../../../../specs/010-salon-staff-file/spec.md#L91) | User Story 2 — Review documents securely (Priority P1) | 3. A branch-limited actor receives the company-scope refusal before protected work. |
| [010:L92](../../../../specs/010-salon-staff-file/spec.md#L92) | User Story 2 — Review documents securely (Priority P1) | 4. Missing and foreign identifiers produce indistinguishable responses. |
| [010:L93](../../../../specs/010-salon-staff-file/spec.md#L93) | User Story 2 — Review documents securely (Priority P1) | 5. Revoking authorization immediately prevents reuse of a previously obtained application link. |
| [010:L94](../../../../specs/010-salon-staff-file/spec.md#L94) | User Story 2 — Review documents securely (Priority P1) | 6. Staff documents use private storage with the general attachment rollout both enabled and disabled. |
| [010:L95](../../../../specs/010-salon-staff-file/spec.md#L95) | User Story 2 — Review documents securely (Priority P1) | 7. No staff-document response exposes a public URL, raw object key, storage path or reusable signed URL. |
| [010:L96](../../../../specs/010-salon-staff-file/spec.md#L96) | User Story 2 — Review documents securely (Priority P1) | 8. Every fresh-permission refusal produces the common documented HTTP response. |
| [010:L112](../../../../specs/010-salon-staff-file/spec.md#L112) | User Story 3 — Receive advance expiry alerts (Priority P2) | 1. Each eligible recipient receives one reminder per current revision and outstanding eligible threshold. |
| [010:L113](../../../../specs/010-salon-staff-file/spec.md#L113) | User Story 3 — Receive advance expiry alerts (Priority P2) | 2. A new document with five days remaining produces two reminders per eligible recipient when neither threshold has been delivered. |
| [010:L114](../../../../specs/010-salon-staff-file/spec.md#L114) | User Story 3 — Receive advance expiry alerts (Priority P2) | 3. A document previously notified at 30 days produces only its outstanding 7-day reminder when that window becomes eligible. |
| [010:L115](../../../../specs/010-salon-staff-file/spec.md#L115) | User Story 3 — Receive advance expiry alerts (Priority P2) | 4. A filing at D = 1 immediately before tenant-local midnight evaluates both outstanding thresholds during upload. |
| [010:L116](../../../../specs/010-salon-staff-file/spec.md#L116) | User Story 3 — Receive advance expiry alerts (Priority P2) | 5. A document at D = 0 or D &lt; 0 produces no new advance reminders. |
| [010:L117](../../../../specs/010-salon-staff-file/spec.md#L117) | User Story 3 — Receive advance expiry alerts (Priority P2) | 6. Repeated, concurrent and restarted evaluations create no duplicate delivery claims or inbox records. |
| [010:L118](../../../../specs/010-salon-staff-file/spec.md#L118) | User Story 3 — Receive advance expiry alerts (Priority P2) | 7. Interrupted scheduled evaluation resumes from persisted progress and catches up while the document remains eligible. |
| [010:L119](../../../../specs/010-salon-staff-file/spec.md#L119) | User Story 3 — Receive advance expiry alerts (Priority P2) | 8. An offline recipient finds the reminder in the existing inbox. |
| [010:L120](../../../../specs/010-salon-staff-file/spec.md#L120) | User Story 3 — Receive advance expiry alerts (Priority P2) | 9. Reading the same notification after changing the recipient's language displays the appropriate translation without republishing it. |
| [010:L121](../../../../specs/010-salon-staff-file/spec.md#L121) | User Story 3 — Receive advance expiry alerts (Priority P2) | 10. A renewed or removed revision produces no subsequent reminders. |
| [010:L122](../../../../specs/010-salon-staff-file/spec.md#L122) | User Story 3 — Receive advance expiry alerts (Priority P2) | 11. Revoked membership, permission or company eligibility prevents new delivery. |
| [010:L123](../../../../specs/010-salon-staff-file/spec.md#L123) | User Story 3 — Receive advance expiry alerts (Priority P2) | 12. Failure in one company allows other companies to progress. |
| [010:L124](../../../../specs/010-salon-staff-file/spec.md#L124) | User Story 3 — Receive advance expiry alerts (Priority P2) | 13. Processing more than 500 documents completes through multiple batches without starvation or cross-tenant reads. |
| [010:L140](../../../../specs/010-salon-staff-file/spec.md#L140) | User Story 4 — Renew or remove a staff document (Priority P3) | 1. Successful replacement creates a new revision and makes the previous revision inaccessible. |
| [010:L141](../../../../specs/010-salon-staff-file/spec.md#L141) | User Story 4 — Renew or remove a staff document (Priority P3) | 2. Successful replacement physically removes the superseded unreferenced stored file after commit. |
| [010:L142](../../../../specs/010-salon-staff-file/spec.md#L142) | User Story 4 — Renew or remove a staff document (Priority P3) | 3. Validation, quota, storage, authorization, audit or database failure preserves the previous revision. |
| [010:L143](../../../../specs/010-salon-staff-file/spec.md#L143) | User Story 4 — Renew or remove a staff document (Priority P3) | 4. Concurrent replacements against one revision produce one success and one conflict. |
| [010:L144](../../../../specs/010-salon-staff-file/spec.md#L144) | User Story 4 — Renew or remove a staff document (Priority P3) | 5. Confirmed removal invalidates the document and its outstanding reminder state. |
| [010:L145](../../../../specs/010-salon-staff-file/spec.md#L145) | User Story 4 — Renew or remove a staff document (Priority P3) | 6. A foreign dependency refusal during applicable file-row release produces 409 FOREIGN_FILE_DEPENDENCIES, preserving the previous document, file references, reminders and usage. |
| [010:L146](../../../../specs/010-salon-staff-file/spec.md#L146) | User Story 4 — Renew or remove a staff document (Priority P3) | 7. Deactivation preserves existing documents and suppresses new reminders. |
| [010:L147](../../../../specs/010-salon-staff-file/spec.md#L147) | User Story 4 — Renew or remove a staff document (Priority P3) | 8. Permanent company deletion removes the company's staff data and corresponding notifications while preserving other companies. |
| [010:L148](../../../../specs/010-salon-staff-file/spec.md#L148) | User Story 4 — Renew or remove a staff document (Priority P3) | 9. Failed physical cleanup after commit remains recoverable. |
| [010:L149](../../../../specs/010-salon-staff-file/spec.md#L149) | User Story 4 — Renew or remove a staff document (Priority P3) | 10. A normal-trigger cascade succeeds without disabling track_storage. |

</details>


<details>
<summary>011 · 71 rows</summary>

| Source | Story | Source line |
|---|---|---|
| [011:L147](../../../../specs/011-salon-qr-attendance/spec.md#L147) | User Story 1 — Clock in at an authorized branch (Priority: P1) | 1. Eligible staff without an open interval can scan a current authorized QR and open exactly one interval. |
| [011:L148](../../../../specs/011-salon-qr-attendance/spec.md#L148) | User Story 1 — Clock in at an authorized branch (Priority: P1) | 2. Two eligible employees scanning the same QR receive independent records. |
| [011:L149](../../../../specs/011-salon-qr-attendance/spec.md#L149) | User Story 1 — Clock in at an authorized branch (Priority: P1) | 3. An activity grant covers its eligible branches when the parent activity is active and attendance is enabled, regardless of business type. |
| [011:L150](../../../../specs/011-salon-qr-attendance/spec.md#L150) | User Story 1 — Clock in at an authorized branch (Priority: P1) | 4. A second Clock In leaves an existing open interval unchanged. |
| [011:L151](../../../../specs/011-salon-qr-attendance/spec.md#L151) | User Story 1 — Clock in at an authorized branch (Priority: P1) | 5. Attendance succeeds without a cashier assignment or POS shift. |
| [011:L152](../../../../specs/011-salon-qr-attendance/spec.md#L152) | User Story 1 — Clock in at an authorized branch (Priority: P1) | 6. Native QR detection succeeds without loading jsqr. |
| [011:L153](../../../../specs/011-salon-qr-attendance/spec.md#L153) | User Story 1 — Clock in at an authorized branch (Priority: P1) | 7. Unsupported native detection with an available camera loads the local fallback. |
| [011:L154](../../../../specs/011-salon-qr-attendance/spec.md#L154) | User Story 1 — Clock in at an authorized branch (Priority: P1) | 8. Camera denial or unavailability produces translated recovery instructions, including manager assistance. No employee attendance submission occurs. |
| [011:L155](../../../../specs/011-salon-qr-attendance/spec.md#L155) | User Story 1 — Clock in at an authorized branch (Priority: P1) | 9. A configured branch timezone determines the recorded local date even when the tenant's local date differs. |
| [011:L156](../../../../specs/011-salon-qr-attendance/spec.md#L156) | User Story 1 — Clock in at an authorized branch (Priority: P1) | 10. A branch without a configured timezone uses the tenant timezone. |
| [011:L170](../../../../specs/011-salon-qr-attendance/spec.md#L170) | User Story 2 — Clock out and verify completed attendance (Priority: P1) | 1. A valid later-window scan closes the expected open interval exactly once. |
| [011:L171](../../../../specs/011-salon-qr-attendance/spec.md#L171) | User Story 2 — Clock out and verify completed attendance (Priority: P1) | 2. Clock Out without an open interval creates no record. |
| [011:L172](../../../../specs/011-salon-qr-attendance/spec.md#L172) | User Story 2 — Clock out and verify completed attendance (Priority: P1) | 3. An authorized QR from a different branch leaves the original interval open. |
| [011:L173](../../../../specs/011-salon-qr-attendance/spec.md#L173) | User Story 2 — Clock out and verify completed attendance (Priority: P1) | 4. An interval crossing local midnight closes with chronological instants and independently resolved endpoint dates. |
| [011:L174](../../../../specs/011-salon-qr-attendance/spec.md#L174) | User Story 2 — Clock out and verify completed attendance (Priority: P1) | 5. A later Clock In on the same local date creates a separate interval. |
| [011:L175](../../../../specs/011-salon-qr-attendance/spec.md#L175) | User Story 2 — Clock out and verify completed attendance (Priority: P1) | 6. An old Clock Out request cannot close a newer interval. |
| [011:L176](../../../../specs/011-salon-qr-attendance/spec.md#L176) | User Story 2 — Clock out and verify completed attendance (Priority: P1) | 7. A QR Clock Out can close a manually opened interval while preserving its original attribution. |
| [011:L177](../../../../specs/011-salon-qr-attendance/spec.md#L177) | User Story 2 — Clock out and verify completed attendance (Priority: P1) | 8. A timezone change between endpoints affects only the newly recorded endpoint. |
| [011:L178](../../../../specs/011-salon-qr-attendance/spec.md#L178) | User Story 2 — Clock out and verify completed attendance (Priority: P1) | 9. QR validity remains governed by the authenticated submission window across local midnight. |
| [011:L179](../../../../specs/011-salon-qr-attendance/spec.md#L179) | User Story 2 — Clock out and verify completed attendance (Priority: P1) | 10. In a retail tenant, the employee clocks in and then clocks out at the same branch in a later window. One closed interval has two QR consumptions. Another tenant cannot see or close it. |
| [011:L193](../../../../specs/011-salon-qr-attendance/spec.md#L193) | User Story 3 — Display and configure the rotating branch QR (Priority: P1) | 1. The operator sees authorized branches of any business type, including retail, when the branch and its parent activity are active and attendance is enabled. |
| [011:L194](../../../../specs/011-salon-qr-attendance/spec.md#L194) | User Story 3 — Display and configure the rotating branch QR (Priority: P1) | 2. Expired challenges disappear before replacements are presented. |
| [011:L195](../../../../specs/011-salon-qr-attendance/spec.md#L195) | User Story 3 — Display and configure the rotating branch QR (Priority: P1) | 3. Changing branches clears the previous QR and discards stale responses. |
| [011:L196](../../../../specs/011-salon-qr-attendance/spec.md#L196) | User Story 3 — Display and configure the rotating branch QR (Priority: P1) | 4. Revoked permission, invalid membership, inactive branch or expired session stops subsequent issuance. |
| [011:L197](../../../../specs/011-salon-qr-attendance/spec.md#L197) | User Story 3 — Display and configure the rotating branch QR (Priority: P1) | 5. Network or signing failure cannot extend challenge validity. |
| [011:L198](../../../../specs/011-salon-qr-attendance/spec.md#L198) | User Story 3 — Display and configure the rotating branch QR (Priority: P1) | 6. Only numeric values 30, 45 and 60 are accepted. |
| [011:L199](../../../../specs/011-salon-qr-attendance/spec.md#L199) | User Story 3 — Display and configure the rotating branch QR (Priority: P1) | 7. A scoped operator may configure an authorized branch but cannot change the tenant default. |
| [011:L200](../../../../specs/011-salon-qr-attendance/spec.md#L200) | User Story 3 — Display and configure the rotating branch QR (Priority: P1) | 8. Existing issued windows remain valid after configuration changes. |
| [011:L201](../../../../specs/011-salon-qr-attendance/spec.md#L201) | User Story 3 — Display and configure the rotating branch QR (Priority: P1) | 9. Concurrent displays receive the same branch window. |
| [011:L202](../../../../specs/011-salon-qr-attendance/spec.md#L202) | User Story 3 — Display and configure the rotating branch QR (Priority: P1) | 10. Presentation reveals no employee information or unrelated management controls. |
| [011:L203](../../../../specs/011-salon-qr-attendance/spec.md#L203) | User Story 3 — Display and configure the rotating branch QR (Priority: P1) | 11. In a retail company, an operator with displayAttendanceQr can open QR display and configuration from HR without an employee profile. An employee without this permission cannot. |
| [011:L215](../../../../specs/011-salon-qr-attendance/spec.md#L215) | User Story 4 — Recover safely from interrupted or repeated scans (Priority: P2) | 1. An identical authorized retry returns the original committed result. |
| [011:L216](../../../../specs/011-salon-qr-attendance/spec.md#L216) | User Story 4 — Recover safely from interrupted or repeated scans (Priority: P2) | 2. Concurrent equivalent requests commit at most one transition. |
| [011:L217](../../../../specs/011-salon-qr-attendance/spec.md#L217) | User Story 4 — Recover safely from interrupted or repeated scans (Priority: P2) | 3. An already consumed personal window cannot perform the opposite action. |
| [011:L218](../../../../specs/011-salon-qr-attendance/spec.md#L218) | User Story 4 — Recover safely from interrupted or repeated scans (Priority: P2) | 4. Offline operation produces no queued attendance submission. |
| [011:L219](../../../../specs/011-salon-qr-attendance/spec.md#L219) | User Story 4 — Recover safely from interrupted or repeated scans (Priority: P2) | 5. An uncertain operation offers status refresh and, while available, an identical retry. |
| [011:L220](../../../../specs/011-salon-qr-attendance/spec.md#L220) | User Story 4 — Recover safely from interrupted or repeated scans (Priority: P2) | 6. Revoked membership, profile or branch grant prevents replay disclosure. |
| [011:L221](../../../../specs/011-salon-qr-attendance/spec.md#L221) | User Story 4 — Recover safely from interrupted or repeated scans (Priority: P2) | 7. Changed action, QR, branch or expected interval using a retained key is refused. |
| [011:L222](../../../../specs/011-salon-qr-attendance/spec.md#L222) | User Story 4 — Recover safely from interrupted or repeated scans (Priority: P2) | 8. Failed mutation leaves no personal consumption, completed retry result or partial attendance change. |
| [011:L223](../../../../specs/011-salon-qr-attendance/spec.md#L223) | User Story 4 — Recover safely from interrupted or repeated scans (Priority: P2) | 9. An authorized committed replay after midnight preserves the original calendar evidence. |
| [011:L235](../../../../specs/011-salon-qr-attendance/spec.md#L235) | User Story 5 — Verify personal attendance without exposing colleagues (Priority: P2) | 1. Accessible open attendance returns its branch and recorded start evidence. |
| [011:L236](../../../../specs/011-salon-qr-attendance/spec.md#L236) | User Story 5 — Verify personal attendance without exposing colleagues (Priority: P2) | 2. Closed attendance returns Clocked Out and the latest authorized action. |
| [011:L237](../../../../specs/011-salon-qr-attendance/spec.md#L237) | User Story 5 — Verify personal attendance without exposing colleagues (Priority: P2) | 3. Inaccessible open attendance produces an assistance-required state without exposing inaccessible details. |
| [011:L238](../../../../specs/011-salon-qr-attendance/spec.md#L238) | User Story 5 — Verify personal attendance without exposing colleagues (Priority: P2) | 4. Another employee's identifier cannot be used through personal attendance routes. |
| [011:L239](../../../../specs/011-salon-qr-attendance/spec.md#L239) | User Story 5 — Verify personal attendance without exposing colleagues (Priority: P2) | 5. A resolved empty scope returns no branch data or permitted attendance actions. |
| [011:L240](../../../../specs/011-salon-qr-attendance/spec.md#L240) | User Story 5 — Verify personal attendance without exposing colleagues (Priority: P2) | 6. An unresolved scope fails closed. |
| [011:L241](../../../../specs/011-salon-qr-attendance/spec.md#L241) | User Story 5 — Verify personal attendance without exposing colleagues (Priority: P2) | 7. Historical local evidence survives timezone and presentation preference changes. |
| [011:L242](../../../../specs/011-salon-qr-attendance/spec.md#L242) | User Story 5 — Verify personal attendance without exposing colleagues (Priority: P2) | 8. A manager-recorded endpoint appears in authorized personal status without exposing manager identity or correction reason. |
| [011:L243](../../../../specs/011-salon-qr-attendance/spec.md#L243) | User Story 5 — Verify personal attendance without exposing colleagues (Priority: P2) | 9. Eligible employees of any business type can open personal status from HR without display, HR management or payroll permissions. |
| [011:L257](../../../../specs/011-salon-qr-attendance/spec.md#L257) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 1. A manager with current manageEmployees and branch access can record Clock In for another eligible employee. |
| [011:L258](../../../../specs/011-salon-qr-attendance/spec.md#L258) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 2. A manager without an employee profile can perform the authorized correction. |
| [011:L259](../../../../specs/011-salon-qr-attendance/spec.md#L259) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 3. A manager can close the expected open interval at its original branch. |
| [011:L260](../../../../specs/011-salon-qr-attendance/spec.md#L260) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 4. An employee, display-only operator or manager without branch access cannot submit a correction. |
| [011:L261](../../../../specs/011-salon-qr-attendance/spec.md#L261) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 5. A manager cannot record their own attendance through the correction route. |
| [011:L262](../../../../specs/011-salon-qr-attendance/spec.md#L262) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 6. Missing, blank or overlength reasons are rejected without attendance or audit mutations. |
| [011:L263](../../../../specs/011-salon-qr-attendance/spec.md#L263) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 7. Inactive users, missing or inactive profiles, invalid memberships and out-of-scope employees are unavailable. |
| [011:L264](../../../../specs/011-salon-qr-attendance/spec.md#L264) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 8. An earlier instant on the current effective business date is accepted when chronological and otherwise eligible. |
| [011:L265](../../../../specs/011-salon-qr-attendance/spec.md#L265) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 9. Previous-business-day, future and chronologically invalid instants are refused. |
| [011:L266](../../../../specs/011-salon-qr-attendance/spec.md#L266) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 10. An overnight open interval may receive a current-business-day Clock Out. |
| [011:L267](../../../../specs/011-salon-qr-attendance/spec.md#L267) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 11. A duplicate action, stale Clock Out or competing QR submission cannot create a second transition or overwrite evidence. |
| [011:L268](../../../../specs/011-salon-qr-attendance/spec.md#L268) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 12. Mixed QR and manual endpoints preserve their independent attribution. |
| [011:L269](../../../../specs/011-salon-qr-attendance/spec.md#L269) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 13. Failed activity-log insertion rolls back attendance, endpoint evidence and successful retry evidence. |
| [011:L270](../../../../specs/011-salon-qr-attendance/spec.md#L270) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 14. An authorized identical retry returns the original result without a second audit entry. |
| [011:L271](../../../../specs/011-salon-qr-attendance/spec.md#L271) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 15. Revoked manager permission or branch access prevents subsequent writes and replay disclosure. |
| [011:L272](../../../../specs/011-salon-qr-attendance/spec.md#L272) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 16. Correction requires neither a camera nor QR signing. |
| [011:L273](../../../../specs/011-salon-qr-attendance/spec.md#L273) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 17. An inaccessible open interval produces assistance without disclosing its branch or timestamps. |
| [011:L274](../../../../specs/011-salon-qr-attendance/spec.md#L274) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 18. Branch-local midnight is inclusive. An immediate predecessor belongs to the previous business day and is rejected. |
| [011:L275](../../../../specs/011-salon-qr-attendance/spec.md#L275) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 19. Tenant timezone determines eligibility when the authorized branch has no valid configured timezone. |
| [011:L276](../../../../specs/011-salon-qr-attendance/spec.md#L276) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 20. Different branch and tenant calendar dates are resolved in favor of the configured branch timezone. |
| [011:L277](../../../../specs/011-salon-qr-attendance/spec.md#L277) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 21. A request delayed across midnight is evaluated against authoritative time after lock acquisition. |
| [011:L278](../../../../specs/011-salon-qr-attendance/spec.md#L278) | User Story 6 — Record missing attendance for an employee (Priority: P2) | 22. An authorized replay of an already committed correction after midnight returns the original result without creating another action. |

</details>


<details>
<summary>012 · 27 rows</summary>

| Source | Story | Source line |
|---|---|---|
| [012:L31](../../../../specs/012-salon-location-shifts-lateness/spec.md#L31) | User Story 1 - Clock in and out at the right branch (Priority: P1) | 1. Given a manager authorised for branch A, When they save its centre and permitted radius and reopen the settings, Then the same values appear for A and branch B is unchanged. |
| [012:L32](../../../../specs/012-salon-location-shifts-lateness/spec.md#L32) | User Story 1 - Clock in and out at the right branch (Priority: P1) | 2. Given a 100 m radius and a fresh accurate reading exactly 100 m from A with accuracy 50 m and reading age within -30 to +30 seconds, When the employee confirms A and scans its valid QR, Then one interval opens at A and the employee sees the recorded branch and local time. |
| [012:L33](../../../../specs/012-salon-location-shifts-lateness/spec.md#L33) | User Story 1 - Clock in and out at the right branch (Priority: P1) | 3. Given the same QR but a reading 101 m away inside B, When the employee tries again with no open interval, Then the refusal explains that they are outside A without exposing its coordinates, changing branches or consuming a punch. |
| [012:L34](../../../../specs/012-salon-location-shifts-lateness/spec.md#L34) | User Story 1 - Clock in and out at the right branch (Priority: P1) | 4. Given overlapping areas, When the employee selects A but scans B's QR, Then the branch mismatch prevents attendance even if the employee may work at both. |
| [012:L35](../../../../specs/012-salon-location-shifts-lateness/spec.md#L35) | User Story 1 - Clock in and out at the right branch (Priority: P1) | 5. Given denied, stale, unavailable or imprecise location, When the location check fails, Then the employee can retry or seek manager assistance. No code entry, upload or unverified employee punch is offered. |
| [012:L36](../../../../specs/012-salon-location-shifts-lateness/spec.md#L36) | User Story 1 - Clock in and out at the right branch (Priority: P1) | 6. Given an open interval at A at closing time, When the employee scans a valid later QR at A to leave, Then only a fresh, accurate in-area reading closes it once. Outside A, a denied reading or a QR at B leaves it open. |
| [012:L37](../../../../specs/012-salon-location-shifts-lateness/spec.md#L37) | User Story 1 - Clock in and out at the right branch (Priority: P1) | 7. Given a successful punch whose response was lost, When the still-authorised employee retries the same action after expiry, Then the original confirmation is recoverable without collecting a second reading or creating another action. |
| [012:L51](../../../../specs/012-salon-location-shifts-lateness/spec.md#L51) | User Story 2 - Publish a roster staff can rely on (Priority: P1) | 1. Given an eligible employee, When the manager assigns Sunday and Tuesday from 20:00 to 02:00 for two complete weeks, Then four occurrences appear, each with its start date, next-day end, branch and local zone. |
| [012:L52](../../../../specs/012-salon-location-shifts-lateness/spec.md#L52) | User Story 2 - Publish a roster staff can rely on (Priority: P1) | 2. Given a 20:00–02:00 assignment, When another manager tries to start a second shift at 01:30 the next day in the same zone, Then the conflict prevents publication. A 02:00 start on a different working date has no overlap. A separate afternoon assignment on the original working date is refused even across branches. |
| [012:L53](../../../../specs/012-salon-location-shifts-lateness/spec.md#L53) | User Story 2 - Publish a roster staff can rely on (Priority: P1) | 3. Given an overlapping assignment at a branch the manager cannot read, When they try to publish a conflicting roster, Then they see a scheduling conflict without that branch's name, times or staff list. |
| [012:L54](../../../../specs/012-salon-location-shifts-lateness/spec.md#L54) | User Story 2 - Publish a roster staff can rely on (Priority: P1) | 4. Given a published shift already worked and another next week, When the manager changes future hours, Then the employee sees the new future hours and the completed shift keeps its original schedule. |
| [012:L55](../../../../specs/012-salon-location-shifts-lateness/spec.md#L55) | User Story 2 - Publish a roster staff can rely on (Priority: P1) | 5. Given two eligible colleagues, When one checks their schedule, Then only their own authorised assignments are visible and neither employee can change a roster through self-service. |
| [012:L69](../../../../specs/012-salon-location-shifts-lateness/spec.md#L69) | User Story 3 - Explain late arrivals and early departures (Priority: P1) | 1. Given a 09:00–17:00 shift published with company grace set to 5 minutes, When the first arrival is 09:07 and final departure 16:49, Then the report shows 2 late minutes and 6 early minutes alongside the actual times. |
| [012:L70](../../../../specs/012-salon-location-shifts-lateness/spec.md#L70) | User Story 3 - Explain late arrivals and early departures (Priority: P1) | 2. Given the same shift, When the employee works 08:55–12:00 and 13:00–17:05, Then both exceptions are zero. Worked time is 430 minutes and excludes the gap. |
| [012:L71](../../../../specs/012-salon-location-shifts-lateness/spec.md#L71) | User Story 3 - Explain late arrivals and early departures (Priority: P1) | 3. Given a 22:00–06:00 shift over month end with 5 minutes of configured grace, When the employee finishes at 05:52, Then the start date owns one result with 3 early minutes. Both endpoint dates remain visible. |
| [012:L72](../../../../specs/012-salon-location-shifts-lateness/spec.md#L72) | User Story 3 - Explain late arrivals and early departures (Priority: P1) | 4. Given a recorded start with no finish, When the shift ends, Then the report shows an incomplete interval, without a guessed departure, final worked total or absence. |
| [012:L73](../../../../specs/012-salon-location-shifts-lateness/spec.md#L73) | User Story 3 - Explain late arrivals and early departures (Priority: P1) | 5. Given no assigned shift, When a valid QR punch succeeds, Then the manager sees “Without shift” and no lateness. A finished shift with no attendance appears separately as missing attendance. |
| [012:L74](../../../../specs/012-salon-location-shifts-lateness/spec.md#L74) | User Story 3 - Explain late arrivals and early departures (Priority: P1) | 6. Given an employee and a manager with different branch access, When they open the same date range, Then each sees only authorised results and the employee cannot inspect a colleague's times. |
| [012:L75](../../../../specs/012-salon-location-shifts-lateness/spec.md#L75) | User Story 3 - Explain late arrivals and early departures (Priority: P1) | 7. Given a company manager sets grace to 2 minutes for a new shift, When arrival is 3 minutes 59 seconds late and departure 2 minutes early, Then the result shows one late minute and zero early minutes. Earlier published results retain their grace. |
| [012:L89](../../../../specs/012-salon-location-shifts-lateness/spec.md#L89) | User Story 4 - Recover missing attendance from an earlier date (Priority: P2) | 1. Given yesterday's open Clock In at A, When a permitted manager records a missing Clock Out effective yesterday after that start, Then the expected interval closes once, preserving the original start and recording who supplied the finish, when and why. |
| [012:L90](../../../../specs/012-salon-location-shifts-lateness/spec.md#L90) | User Story 4 - Recover missing attendance from an earlier date (Priority: P2) | 2. Given a completely missing visit between two finished visits under Q6, When the manager confirms both times, Then the report includes that visit exactly once as a historical adjustment. The later visits and latest personal punch stay unchanged. |
| [012:L91](../../../../specs/012-salon-location-shifts-lateness/spec.md#L91) | User Story 4 - Recover missing attendance from an earlier date (Priority: P2) | 3. Given an existing endpoint, When a manager attempts to move it, reopen it, delete it or add overlapping work at another branch, Then the original evidence and totals remain unchanged. |
| [012:L92](../../../../specs/012-salon-location-shifts-lateness/spec.md#L92) | User Story 4 - Recover missing attendance from an earlier date (Priority: P2) | 4. Given an owner-configured lookback of seven earlier dates, When the branch date is 14 December, Then 7 December is eligible and 6 December is refused. A finish on 14 December for a start on 13 December follows 4.7. |
| [012:L93](../../../../specs/012-salon-location-shifts-lateness/spec.md#L93) | User Story 4 - Recover missing attendance from an earlier date (Priority: P2) | 5. Given an otherwise valid correction touching a protected period under Q8, When the manager submits, Then the change is blocked with a payroll review message and no salary amount or protected record details. |
| [012:L94](../../../../specs/012-salon-location-shifts-lateness/spec.md#L94) | User Story 4 - Recover missing attendance from an earlier date (Priority: P2) | 6. Given two managers competing to close the same interval, When both confirm, Then only one change and matching audit commit. An authorised retry recovers that result. |
| [012:L95](../../../../specs/012-salon-location-shifts-lateness/spec.md#L95) | User Story 4 - Recover missing attendance from an earlier date (Priority: P2) | 7. Given a failed audit or a revoked grant, When confirmation is attempted, Then neither a partial correction nor a changed attendance result is visible. |
| [012:L96](../../../../specs/012-salon-location-shifts-lateness/spec.md#L96) | User Story 4 - Recover missing attendance from an earlier date (Priority: P2) | 8. Given only employee management rights, When a manager opens past corrections, Then access is refused. An owner grant to their role or directly to them enables a reasoned correction for another eligible employee within scope. No grant permits self-correction. |

</details>


<details>
<summary>013 · 39 rows</summary>

| Source | Story | Source line |
|---|---|---|
| [013:L38](../../../../specs/013-salon-leave-overtime/spec.md#L38) | User Story 1 - Check leave and submit a request (Priority: P1) | 1. Given three scheduled working dates and one rest day from 30 January through 2 February, When the employee requests the full range, Then the preview lists four chargeable dates, including the rest day. |
| [013:L39](../../../../specs/013-salon-leave-overtime/spec.md#L39) | User Story 1 - Check leave and submit a request (Priority: P1) | 2. Given five available days for a company-defined Annual type, When the employee submits that four-day request without a reason, Then My Requests shows “Pending”, five available and one projected after approval. No debit has occurred. |
| [013:L40](../../../../specs/013-salon-leave-overtime/spec.md#L40) | User Story 1 - Check leave and submit a request (Priority: P1) | 3. Given one available day, When the employee requests two days, Then the refusal states the available and required quantities. An unpaid type also requires its own sufficient balance. |
| [013:L41](../../../../specs/013-salon-leave-overtime/spec.md#L41) | User Story 1 - Check leave and submit a request (Priority: P1) | 4. Given a pending request, When the employee withdraws it twice, Then one withdrawal is recorded, the decision queue clears and the balance is unchanged. |
| [013:L42](../../../../specs/013-salon-leave-overtime/spec.md#L42) | User Story 1 - Check leave and submit a request (Priority: P1) | 5. Given a reversed date range, an impossible date or overlap with an approved request of another type, When the employee submits, Then a translated explanation appears and no new request is created. |
| [013:L43](../../../../specs/013-salon-leave-overtime/spec.md#L43) | User Story 1 - Check leave and submit a request (Priority: P1) | 6. Given a shift starting on 31 December and ending on 1 January, When the employee requests its working date, Then the full shift belongs to 31 December once, even when the phone already shows 1 January. |
| [013:L57](../../../../specs/013-salon-leave-overtime/spec.md#L57) | User Story 2 - Decide leave in the right branch (Priority: P1) | 1. Given a five-day balance and a three-day pending request, When an authorised approver approves, Then the request becomes approved, the balance becomes two, and the employee sees the decision and one notice. |
| [013:L58](../../../../specs/013-salon-leave-overtime/spec.md#L58) | User Story 2 - Decide leave in the right branch (Priority: P1) | 2. Given a pending request, When the approver rejects without an explanation, Then it stays pending. A reasoned rejection leaves the balance unchanged and shows the explanation to the employee. |
| [013:L59](../../../../specs/013-salon-leave-overtime/spec.md#L59) | User Story 2 - Decide leave in the right branch (Priority: P1) | 3. Given an approver who is also the applicant, When they try to approve their own leave, Then no decision is made. A different authorised person must act. |
| [013:L60](../../../../specs/013-salon-leave-overtime/spec.md#L60) | User Story 2 - Decide leave in the right branch (Priority: P1) | 4. Given an approver limited to A, When they list, open or attempt to decide B's request for a shared employee, Then B's request and history remain private. |
| [013:L61](../../../../specs/013-salon-leave-overtime/spec.md#L61) | User Story 2 - Decide leave in the right branch (Priority: P1) | 5. Given three days left and two non-overlapping two-day requests, When A commits while B waits, Then A is approved, B stays pending with an insufficient-balance explanation and one day remains. |
| [013:L62](../../../../specs/013-salon-leave-overtime/spec.md#L62) | User Story 2 - Decide leave in the right branch (Priority: P1) | 6. Given an approved three-day request still eligible for cancellation, When an authorised approver cancels with a reason and retries, Then three days return exactly once to their original allowance and the prior approval remains in history. |
| [013:L63](../../../../specs/013-salon-leave-overtime/spec.md#L63) | User Story 2 - Decide leave in the right branch (Priority: P1) | 7. Given a roster change after submission, When approval runs, Then rebind the same dates to current shifts or days off at the requested branch. Only work at another branch causes a roster refusal. Leave the request pending and disclose no hidden schedule. |
| [013:L64](../../../../specs/013-salon-leave-overtime/spec.md#L64) | User Story 2 - Decide leave in the right branch (Priority: P1) | 8. Given a pending A request and a transfer from A to B, When the queues refresh, Then B’s authorised approver sees it once and A-only access ends. The request stays pending without a debit or notice. B may approve or reject with the usual checks even without A scope. |
| [013:L65](../../../../specs/013-salon-leave-overtime/spec.md#L65) | User Story 2 - Decide leave in the right branch (Priority: P1) | 9. Given an approved two-day 2025 request and a 2026 opening including carryover, When cancellation succeeds and is retried, Then only 2025 gains two days once. The audit and localised history show the 2025 balance before and after. The 2026 allowance stays unchanged until a separate HR adjustment. |
| [013:L79](../../../../specs/013-salon-leave-overtime/spec.md#L79) | User Story 3 - Maintain and explain leave balances (Priority: P1) | 1. Given an eligible new employee without an allowance, When they open balances, Then a missing balance shows “Not set” and an explicit zero shows zero. Neither allows a request. |
| [013:L80](../../../../specs/013-salon-leave-overtime/spec.md#L80) | User Story 3 - Maintain and explain leave balances (Priority: P1) | 2. Given ten annual days and three sick days, When HR records a justified increase of two annual days, Then the employee sees twelve annual and three sick days with the change explained. |
| [013:L81](../../../../specs/013-salon-leave-overtime/spec.md#L81) | User Story 3 - Maintain and explain leave balances (Priority: P1) | 3. Given four days already used, When HR tries to reduce the total allowance to three, Then the change is refused without altering the prior history. |
| [013:L82](../../../../specs/013-salon-leave-overtime/spec.md#L82) | User Story 3 - Maintain and explain leave balances (Priority: P1) | 4. Given an employee transferred from A to B, When the new authorised approver checks eligibility, Then the available company allowance follows the employee without exposing unrelated requests or reasons from A. FR-020 permits the transferred pending item. |
| [013:L83](../../../../specs/013-salon-leave-overtime/spec.md#L83) | User Story 3 - Maintain and explain leave balances (Priority: P1) | 5. Given 31 December off and 1 January scheduled, When either year's allowance is insufficient, Then neither year is debited. With both available, approval debits one day from each. |
| [013:L84](../../../../specs/013-salon-leave-overtime/spec.md#L84) | User Story 3 - Maintain and explain leave balances (Priority: P1) | 6. Given company-defined paid and unpaid types, When HR enters the latter’s days including carryover, Then the former remains unset until entered separately. A new year starts unset. No type can borrow from another. |
| [013:L98](../../../../specs/013-salon-leave-overtime/spec.md#L98) | User Story 4 - Check and approve extra time (Priority: P1) | 1. Given a 09:00–17:00 shift and work from 09:10–12:00 and 12:30–18:00, When the approver reviews that date, Then 500 worked minutes against 480 scheduled produce 20 proposed minutes. The 30-minute gap contributes nothing. |
| [013:L99](../../../../specs/013-salon-leave-overtime/spec.md#L99) | User Story 4 - Check and approve extra time (Priority: P1) | 2. Given a 09:00–17:00 shift worked from 09:30–17:30, When the day closes, Then no overtime is proposed. The late arrival remains separately visible. |
| [013:L100](../../../../specs/013-salon-leave-overtime/spec.md#L100) | User Story 4 - Check and approve extra time (Priority: P1) | 3. Given 20 proposed minutes, When a different authorised approver approves the current result, Then exactly 20 minutes become approved. An identical retry adds nothing. |
| [013:L101](../../../../specs/013-salon-leave-overtime/spec.md#L101) | User Story 4 - Check and approve extra time (Priority: P1) | 4. Given an open interval, an ambiguous match or an unscheduled visit, When the approver reviews exceptions, Then the evidence is visible for review with no approvable minutes. |
| [013:L102](../../../../specs/013-salon-leave-overtime/spec.md#L102) | User Story 4 - Check and approve extra time (Priority: P1) | 5. Given approved leave covering the working date, When attendance is recorded, Then the conflict is flagged. Neither absence nor overtime is supplied for that date while the leave stands. |
| [013:L103](../../../../specs/013-salon-leave-overtime/spec.md#L103) | User Story 4 - Check and approve extra time (Priority: P1) | 6. Given an approved 20 minutes, When an allowed 4.8 correction increases the excess to 35 minutes, Then the previous decision remains traceable and contributes nothing to the current result. The 35 minutes require a fresh decision. |
| [013:L104](../../../../specs/013-salon-leave-overtime/spec.md#L104) | User Story 4 - Check and approve extra time (Priority: P1) | 7. Given a current proposal, When the authorised approver rejects with a reason, Then the employee sees the decision and the rejected time contributes no approved minutes. |
| [013:L105](../../../../specs/013-salon-leave-overtime/spec.md#L105) | User Story 4 - Check and approve extra time (Priority: P1) | 8. Given 20 proposed minutes, When a permitted approver accepts 12 with a reason, Then the employee sees 20 proposed and 12 approved and only 12 reach the period. Blank reduction reason, 0, 12.5 or 21 approved minutes leave the proposal pending. |
| [013:L106](../../../../specs/013-salon-leave-overtime/spec.md#L106) | User Story 4 - Check and approve extra time (Priority: P1) | 9. Given an informational unscheduled visit, When a manager publishes a matching past shift through 4.8, Then the source revision changes and eligible excess minutes can be approved only on the new revision. |
| [013:L107](../../../../specs/013-salon-leave-overtime/spec.md#L107) | User Story 4 - Check and approve extra time (Priority: P1) | 10. Given a current approval in an open employee month, When an authorised approver reverses it with a reason, Then a superseding rejection contributes zero minutes. The earlier approval stays in history. Missing reasons and stale predecessors leave the chain unchanged. |
| [013:L121](../../../../specs/013-salon-leave-overtime/spec.md#L121) | User Story 5 - Reconcile the facts for a payroll period (Priority: P2) | 1. Given the five working dates above, When the reviewer opens the period, Then only the missed shift is an absence candidate. The incomplete visit is unresolved and both leave dates are covered. |
| [013:L122](../../../../specs/013-salon-leave-overtime/spec.md#L122) | User Story 5 - Reconcile the facts for a payroll period (Priority: P2) | 2. Given a shift ending in the next month, When the two adjacent months are reviewed, Then the shift and its approved minutes occur once in the start month. |
| [013:L123](../../../../specs/013-salon-leave-overtime/spec.md#L123) | User Story 5 - Reconcile the facts for a payroll period (Priority: P2) | 3. Given the same finished dates queried twice, When the source records are unchanged, Then the same identities, revisions and quantities are returned without a second approval or debit. |
| [013:L124](../../../../specs/013-salon-leave-overtime/spec.md#L124) | User Story 5 - Reconcile the facts for a payroll period (Priority: P2) | 4. Given a permitted cancellation, When the reviewer refreshes, Then the affected working date is reassessed from its original attendance and a new revision replaces the old result. |
| [013:L125](../../../../specs/013-salon-leave-overtime/spec.md#L125) | User Story 5 - Reconcile the facts for a payroll period (Priority: P2) | 5. Given a protected period, When an approver attempts a change that would alter payroll inputs, Then no decision, balance, published fact, run or slip changes. |
| [013:L126](../../../../specs/013-salon-leave-overtime/spec.md#L126) | User Story 5 - Reconcile the facts for a payroll period (Priority: P2) | 6. Given approved leave on a rest day, When the reviewer reconciles that date, Then it contributes one covered day, no scheduled minutes, no absence and no overtime. |
| [013:L127](../../../../specs/013-salon-leave-overtime/spec.md#L127) | User Story 5 - Reconcile the facts for a payroll period (Priority: P2) | 7. Given a termination, transfer from A to B or branch closure mid-month, When an authorised company reviewer or payroll caller reads that month, Then prior facts remain under their original branch. A B-only reviewer gets no A rows or totals. |
| [013:L128](../../../../specs/013-salon-leave-overtime/spec.md#L128) | User Story 5 - Reconcile the facts for a payroll period (Priority: P2) | 8. Given pending leave or overtime in the run month, When payroll opens processing confirmation, Then show counts and explain that pay effects arrive in 4.12. The warning is advisory. |

</details>


<details>
<summary>015 · 18 rows</summary>

| Source | Story | Source line |
|---|---|---|
| [015:L36](../../../../specs/015-salon-appointments-booking/spec.md#L36) | User Story 1 - Book a service with a named employee (Priority: P1) | 1. Given a 30-minute service with ten minutes of cleanup, When booked at 09:00, Then show 09:30 finish and 09:40 release. A 09:39 start conflicts. A 09:40 start fits. |
| [015:L37](../../../../specs/015-salon-appointments-booking/spec.md#L37) | User Story 1 - Book a service with a named employee (Priority: P1) | 2. Given that booking, When an earlier request ends at 08:55 with ten minutes of buffer, Then refuse it too. A different employee may accept either time. |
| [015:L38](../../../../specs/015-salon-appointments-booking/spec.md#L38) | User Story 1 - Book a service with a named employee (Priority: P1) | 3. Given two successful previews, When two desks submit different keys for that employee at overlapping times, Then one saves and the other sees a translated conflict. Switching branch does not free the employee. |
| [015:L39](../../../../specs/015-salon-appointments-booking/spec.md#L39) | User Story 1 - Book a service with a named employee (Priority: P1) | 4. Given two services of 30 and 20 minutes with buffers of ten and five, When booked together at 09:00 under Q2, Then show 09:50 finish and 10:05 release, with one reservation. Editing either catalogue entry later cannot shorten it. |
| [015:L40](../../../../specs/015-salon-appointments-booking/spec.md#L40) | User Story 1 - Book a service with a named employee (Priority: P1) | 5. Given eligible salon, retail, restaurant, supermarket, auto-service and dealership activities, When an authorised user opens the new page, Then the same booking journey works in each. Legacy vehicle appointments remain separate for their existing audience. |
| [015:L41](../../../../specs/015-salon-appointments-booking/spec.md#L41) | User Story 1 - Book a service with a named employee (Priority: P1) | 6. Given 60 rows for one branch day including released visits, When the first 50 load, Then mark the agenda incomplete and offer the remaining page. Never show the unexamined time as free. |
| [015:L55](../../../../specs/015-salon-appointments-booking/spec.md#L55) | User Story 2 - Move or release a reservation (Priority: P1) | 1. Given a move into another booking's buffer, When the scheduler saves, Then refuse the whole change. A valid move releases the old range and takes the new one atomically. |
| [015:L56](../../../../specs/015-salon-appointments-booking/spec.md#L56) | User Story 2 - Move or release a reservation (Priority: P1) | 2. Given a cancelled or no_show row, When its time is reused, Then accept it. Any attempt to restore a conflicting blocking status must fail even through a direct database write. |
| [015:L57](../../../../specs/015-salon-appointments-booking/spec.md#L57) | User Story 2 - Move or release a reservation (Priority: P1) | 3. Given concurrent move and cancel, When both use one version, Then at most one transition wins. A lost response retried with the original key creates no second event. Cancellation history retains the actor, time and reason. |
| [015:L58](../../../../specs/015-salon-appointments-booking/spec.md#L58) | User Story 2 - Move or release a reservation (Priority: P1) | 4. Given a branch transfer, When an old booking needs attention, Then retain the recorded branch and block the same person everywhere until reassigned, moved or released. New branch access alone never exposes the old customer. |
| [015:L59](../../../../specs/015-salon-appointments-booking/spec.md#L59) | User Story 2 - Move or release a reservation (Priority: P1) | 5. Given an eligible performer and a scheduled 09:00–12:00 visit, When the customer checks in at 09:00:01, Then allow confirm then arrive in order. At 09:02 refuse a move or cancellation even for needsResolution under Q10a. Show the release time. The next slot starts at blocked_until without a status edit. |
| [015:L60](../../../../specs/015-salon-appointments-booking/spec.md#L60) | User Story 2 - Move or release a reservation (Priority: P1) | 6. Given a transferred or terminated performer and needsResolution, When a scheduled/confirmed visit is still in the future, Then an authorised scheduler may move it to an eligible performer or cancel with a reason. From start onward, show the release time and refuse moves and cancellation. Never confirm, register arrival, complete or prefill a sale against an ineligible performer. An authorised seller can use ordinary POS separately with the actual eligible performer. Keep the original interval and history intact. |
| [015:L74](../../../../specs/015-salon-appointments-booking/spec.md#L74) | User Story 3 - Respect the working calendar (Priority: P1) | 1. Given a 22:00–02:00 occurrence, When the buffer ends exactly at 02:00, Then accept. Refuse 02:01, a missing or cancelled shift and a shift in another branch. |
| [015:L75](../../../../specs/015-salon-appointments-booking/spec.md#L75) | User Story 3 - Respect the working calendar (Priority: P1) | 2. Given approved coverage of the working date, When booking the after-midnight tail, Then refuse. Pending leave alone does not block. A later approval colliding with a live reservation must leave both the pending request and balance intact. |
| [015:L76](../../../../specs/015-salon-appointments-booking/spec.md#L76) | User Story 3 - Respect the working calendar (Priority: P1) | 3. Given a protected run, When a scheduler attempts a change, Then apply the recorded Q7 outcome for the action and affected months. Booking never modifies payroll or attendance facts. Protected leave and roster changes still fail under their own rules. |
| [015:L77](../../../../specs/015-salon-appointments-booking/spec.md#L77) | User Story 3 - Respect the working calendar (Priority: P1) | 4. Given an otherwise deactivatable branch, When a blocking appointment has any time remaining, Then refuse deactivation with 409 even during cleanup. Once the last such booking moves out, is released or expires, allow the usual hierarchy checks to decide. |
| [015:L91](../../../../specs/015-salon-appointments-booking/spec.md#L91) | User Story 4 - Prepare a sale (Priority: P2, Q9) | 1. Given an arrived or completed appointment, both permissions and matching branch, When opening POS, Then show each service with the named performer, without creating a sale, collecting money or changing booking status. |
| [015:L92](../../../../specs/015-salon-appointments-booking/spec.md#L92) | User Story 4 - Prepare a sale (Priority: P2, Q9) | 2. Given expired sales rights, changed performer eligibility or a different branch, When opening the draft, Then refuse without leaking details or replacing an existing basket. |

</details>


<details>
<summary>016 · 38 rows</summary>

| Source | Story | Source line |
|---|---|---|
| [016:L50](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L50) | User Story 1 - Collect a booking deposit (Priority: P1) | 1. Given services quoted at 8.000 KWD and 4.000 KWD, When reception sets the deposit, Then allow confirmation at 0.000 KWD without a payment or waiver, accept amounts through 12.000 KWD inclusive and reject 12.001 KWD without charging. |
| [016:L51](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L51) | User Story 1 - Collect a booking deposit (Priority: P1) | 2. Given the open shift above, When reception collects 2.000 KWD cash at booking, Then show the amount, method and receipt on the booking. Expected cash is 22.000 KWD and the daily summary shows one deposit. Customer Advances increases by 2.000 KWD and income by 0.000 KWD. |
| [016:L52](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L52) | User Story 1 - Collect a booking deposit (Priority: P1) | 3. Given the same opening balance in a separate case, When reception collects 2.000 KWD by terminal KNET/card, Then terminal receipts and Customer Advances each rise by 2.000 KWD and expected cash stays 20.000 KWD. |
| [016:L53](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L53) | User Story 1 - Collect a booking deposit (Priority: P1) | 4. Given no open shift, When cash or terminal KNET/card collection is attempted, Then explain that a shift must be opened and record no payment. Given a lost success response, When the same operation is retried, Then show the original receipt with no second charge, posting or activity entry. |
| [016:L54](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L54) | User Story 1 - Collect a booking deposit (Priority: P1) | 5. Given a KW/KWD tenant with a registered salon Wamd mobile and enabled bank mapping, When a customer sends 2.000 KWD to that number, Then showing the number alone records 0.000 KWD. Once reception checks receipt and records the transfer reference, record 2.000 KWD in Customer Advances and Wamd receipts, with 0.000 KWD drawer impact and no shift required. |
| [016:L55](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L55) | User Story 1 - Collect a booking deposit (Priority: P1) | 6. Given the same transfer, When another desk reuses its reference on another booking, Then refuse a second receipt. Reject an empty reference or an unconfirmed transfer. Preserve the original recipient snapshot after settings change. |
| [016:L56](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L56) | User Story 1 - Collect a booking deposit (Priority: P1) | 7. Given a non-KW country or non-KWD currency, When staff open settings, collection or refund actions, Then hide Wamd and reject direct requests. For KW/KWD without a registered salon number, allow configuration but prevent Wamd collection. |
| [016:L70](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L70) | User Story 2 - Settle the visit at the till (Priority: P1) | 1. Given a current arrived or completed visit, When an authorised cashier opens Sell, Then the draft shows 8.000 KWD total, 2.000 KWD already paid and 6.000 KWD due. Opening, refreshing and abandoning it change no balances, status or commission. |
| [016:L71](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L71) | User Story 2 - Settle the visit at the till (Priority: P1) | 2. Given two tills with that draft and a 10% commission with no tax or discounts, When both submit, Then one checkout automatically applies 2.000 KWD, invoices 8.000 KWD, collects 6.000 KWD and awards 0.800 KWD commission once. The other till must refresh before collecting anything. |
| [016:L72](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L72) | User Story 2 - Settle the visit at the till (Priority: P1) | 3. Given a 2.000 KWD cash deposit at this branch and a final bill reduced to 1.500 KWD, When the cashier checks out, Then show 0.000 KWD due and require a fresh choice for the 0.500 KWD excess. Dismissing the prompt leaves the sale unsettled and the deposit intact. |
| [016:L73](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L73) | User Story 2 - Settle the visit at the till (Priority: P1) | 4. Given that excess in two independent checkouts, When the cashier chooses cash, Then apply 1.500 KWD and return 0.500 KWD now from the open drawer. When the cashier chooses credit, Then apply 1.500 KWD and record 0.500 KWD in customer credit with no drawer movement. Both cases recognise 1.500 KWD in service income assuming no tax. |
| [016:L74](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L74) | User Story 2 - Settle the visit at the till (Priority: P1) | 5. Given the same 0.500 KWD excess after a branch transfer, When cash is requested at the destination, Then explain that only the collecting branch can pay it, preserve the 0.500 KWD claim and never select credit for the cashier. |
| [016:L88](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L88) | User Story 3 - Cancel and return money (Priority: P1) | 1. Given a 2.000 KWD card deposit in Kuwait, When reception cancels with a reason and confirms a 2.000 KWD Wamd transfer to the customer's mobile, Then record the mobile reference and transfer reference, clear the liability once and leave terminal receipts and cash unchanged. No manager approval is required. |
| [016:L89](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L89) | User Story 3 - Cancel and return money (Priority: P1) | 2. Given a scheduled 16:00 visit with 2.000 KWD paid in cash, When reception cancels at 15:59 and chooses cash, Then return 2.000 KWD with a fee of 0.000 KWD. If the drawer cannot pay, release the slot and show 2.000 KWD due until paid. At or after 16:00 refuse cancellation under 4.10 Q10a. |
| [016:L90](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L90) | User Story 3 - Cancel and return money (Priority: P1) | 3. Given 2.000 KWD collected, When staff request 2.001 KWD, a second payout or a competing payout while the first is uncertain, Then refuse without moving money. Show the actual outstanding amount. |
| [016:L91](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L91) | User Story 3 - Cancel and return money (Priority: P1) | 4. Given a 2.000 KWD Wamd deposit, When reception cancels and chooses cash, Then require an open funded drawer at the collecting branch and decrease it by 2.000 KWD once. Keep the Wamd receipt intact. No manager approval is required. |
| [016:L105](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L105) | User Story 4 - Record a missed visit (Priority: P1) | 1. Given a 10:00 booking, When staff try to mark it missed before or exactly at 10:00, Then refuse. At 10:00:01, if still scheduled or confirmed with 2.000 KWD held, show the dashboard notification with refund and credit choices. Waiting changes neither status nor count and leaves 2.000 KWD in Customer Advances. |
| [016:L106](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L106) | User Story 4 - Record a missed visit (Priority: P1) | 2. Given an eligible unserved visit after start, When staff confirm absence, Then close the visit, release remaining reserved time and increment the visible profile count once. If the financial decision is pending, keep the prompt and liability. With 0.000 KWD paid, record only the absence. |
| [016:L107](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L107) | User Story 4 - Record a missed visit (Priority: P1) | 3. Given two missed visits with 2.000 KWD cash deposits, When reception chooses a bank refund on one and credit on the other, Then record a 2.000 KWD bank transfer with the customer's IBAN reference and transfer reference without a shift or manager approval. Add 2.000 KWD credit on the other. Each produces 0.000 KWD income and cannot be settled again. Using that credit on a later 8.000 KWD sale leaves 6.000 KWD due. |
| [016:L108](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L108) | User Story 4 - Record a missed visit (Priority: P1) | 4. Given arrival already won, When staff act on a stale notification, Then reject the no-show and money action without changing the count. Arrived, completed and cancelled visits produce no absence prompt. If absence won, refuse arrival and Sell. |
| [016:L122](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L122) | User Story 5 - Fill a freed appointment (Priority: P2) | 1. Given a named customer or contact details, When reception adds the requested service and preferred date, Then show the entry in joining order. A repeat for the same customer, service and date leaves one active request even across concurrent submissions. |
| [016:L123](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L123) | User Story 5 - Fill a freed appointment (Priority: P2) | 2. Given Mona is first in line for a haircut with an eligible stylist, When the 40-minute slot frees, Then show “The slot is free and suits Mona” and leave the earlier colour request in place. Send nothing, reserve no time and take no money. |
| [016:L124](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L124) | User Story 5 - Fill a freed appointment (Priority: P2) | 3. Given that suggestion for an 8.000 KWD haircut, When reception initiates contact, Then allow a phone call, a staff-triggered SMS or email through the tenant's configured provider, or a wa.me link opening WhatsApp on the device for manual sending. Opening the link proves no delivery. The request stays active with 0.000 KWD collected. |
| [016:L125](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L125) | User Story 5 - Fill a freed appointment (Priority: P2) | 4. Given Mona accepts and her customer record is verified, When the normal booking checks pass and the booking succeeds, Then remove just her request from the active list and show the linked booking. If another desk took the time or the roster changed, keep the request and its place. Never create two bookings from one request. |
| [016:L139](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L139) | User Story 6 - Control exceptions and reconcile the day (Priority: P1) | 1. Given the scheduler can see the booking, When they try to collect, refund or waive without the corresponding right, Then show the existing balance and refuse the change. Revoking the right also prevents replay of a prior receipt. |
| [016:L140](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L140) | User Story 6 - Control exceptions and reconcile the day (Priority: P1) | 2. Given a collected 2.000 KWD deposit, When reception requests a change to 1.500 KWD, Then require a manager's approval and reason before any adjustment. Record the actor, approver, booking and actual financial effect without rewriting the receipt. Initial zero terms need no waiver. |
| [016:L141](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L141) | User Story 6 - Control exceptions and reconcile the day (Priority: P1) | 3. Given yesterday's closed shift received 2.000 KWD cash, When an authorised operator refunds it today from an eligible open drawer, Then yesterday's totals stay fixed, today's expected cash falls by 2.000 KWD and neither operator gains visibility into an unauthorised branch. |
| [016:L142](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L142) | User Story 6 - Control exceptions and reconcile the day (Priority: P1) | 4. Given Salmiya collected 2.000 KWD for a future visit, When staff with access to both branches transfer it to Hawally, Then Hawally can invoice 8.000 KWD and collect 6.000 KWD. Show Salmiya as collected-by for the deposit and Hawally as earned-by for the sale. A failed or unauthorised move preserves both the visit and its deposit. |
| [016:L143](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L143) | User Story 6 - Control exceptions and reconcile the day (Priority: P1) | 5. Given the same transfer in a separate case, When reception cancels before start, Then Hawally cannot pay the refund. Salmiya returns 2.000 KWD once on its current open shift. |
| [016:L144](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L144) | User Story 6 - Control exceptions and reconcile the day (Priority: P1) | 6. Given an agreed but unpaid requirement of 2.000 KWD, When reception attempts to waive it, Then require a scoped manager decision and reason. Close any pending link, retain the previous terms and record 0.000 KWD of movement. A late capture cannot fund the waived deposit. |
| [016:L158](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L158) | User Story 7 - Take a deposit by payment link before a sale (Priority: P1) | 1. Given Salmiya creates a link, When reception sends it by tenant SMS or email or opens a WhatsApp draft via the device's wa.me button, Then reuse the same active link. No sale, receipt, credit or cash shift is created. Neither sending nor a browser return proves payment. |
| [016:L159](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L159) | User Story 7 - Take a deposit by payment link before a sale (Priority: P1) | 2. Given a valid live link and a verified 2.000 KWD payment, When the signed webhook arrives and is replayed with the same provider transaction ID, even concurrently or with a new event ID, Then record one receipt, one 2.000 KWD liability and one posting when enabled. Report 2.000 KWD in Salmiya gateway receipts and 0.000 KWD drawer impact, even after a move to Hawally. |
| [016:L160](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L160) | User Story 7 - Take a deposit by payment link before a sale (Priority: P1) | 3. Given a link for 2.000 KWD, When the confirmed amount is 2.001 KWD or currency differs, Then hold the discrepancy for review with 0.000 KWD credited. An invalid signature creates no financial or booking change. |
| [016:L161](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L161) | User Story 7 - Take a deposit by payment link before a sale (Priority: P1) | 4. Given a webhook signed for tenant A's connection referencing tenant B's deposit, When processed, Then neither tenant receives a credit, booking change or information about the other tenant. |
| [016:L162](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L162) | User Story 7 - Take a deposit by payment link before a sale (Priority: P1) | 5. Given an expired link or an unpaid link cancelled by staff or booking cancellation, When a late paid webhook arrives, Then never reopen it or credit the deposit. Flag confirmed external funds for reconciliation once. A later failure cannot reverse an already accepted receipt. |
| [016:L163](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L163) | User Story 7 - Take a deposit by payment link before a sale (Priority: P1) | 6. Given a verified 2.000 KWD link payment, When reception cancels before start, Then release the slot and reserve 2.000 KWD once. On confirmation of a manual cash refund with a payout reference, reduce the collecting branch's open drawer by 2.000 KWD. Replay the webhook and cancellation. The online receipt stays intact and no second payment or payout occurs. |
| [016:L164](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L164) | User Story 7 - Take a deposit by payment link before a sale (Priority: P1) | 7. Given a separate link-paid cancellation, When reception selects bank transfer or eligible Wamd, Then keep 2.000 KWD owed until a manual transfer with the customer destination and transfer reference is confirmed. Require no manager or shift. A refund-status signal from the provider can flag review but cannot confirm this payout or change the liability. |
| [016:L165](../../../../specs/016-salon-waitlist-deposit-noshow/spec.md#L165) | User Story 7 - Take a deposit by payment link before a sale (Priority: P1) | 8. Given 2.000 KWD paid by link and a 1.500 KWD final bill, When checkout applies 1.500 KWD, Then require a choice of cash, eligible Wamd, bank transfer or customer credit for 0.500 KWD. Repeat for each choice. Only a confirmed cash payout affects the drawer. Dismissing the prompt leaves the draft unsettled. No provider refund is offered or sent. |

</details>


<details>
<summary>032 · 18 rows</summary>

| Source | Story | Source line |
|---|---|---|
| [032:L42](../../../../specs/032-salon-payroll/spec.md#L42) | User Story 1 - Review a monthly salary draft (Priority: P1) | 1. Given staff in A and B, When payroll selects A or clears the filter, Then show the selected roster, prior slips and exclusions. Include all authorised original work for each selected employee once. |
| [032:L43](../../../../specs/032-salon-payroll/spec.md#L43) | User Story 1 - Review a monthly salary draft (Priority: P1) | 2. Given Basic 300.000 KWD and one finished scheduled absence candidate, When payroll confirms the date, Then show 10.000 less Basic and the calculation. Without confirmation deduct zero. |
| [032:L44](../../../../specs/032-salon-payroll/spec.md#L44) | User Story 1 - Review a monthly salary draft (Priority: P1) | 3. Given one approved paid date and one approved unpaid rest day, When reviewing, Then show two covered dates, zero absences and a separate 10.000 unpaid reduction. A worked-on-leave conflict requires review. |
| [032:L45](../../../../specs/032-salon-payroll/spec.md#L45) | User Story 1 - Review a monthly salary draft (Priority: P1) | 4. Given 90 proposed minutes and 60 effectively approved on an overnight shift, When the month closes, Then credit 1.250 in the starting month only. Pending leave withholds that credit. |
| [032:L46](../../../../specs/032-salon-payroll/spec.md#L46) | User Story 1 - Review a monthly salary draft (Priority: P1) | 5. Given corrected time or cancelled leave, When refreshing, Then replace old quantities, show the change and invalidate affected confirmations. |
| [032:L58](../../../../specs/032-salon-payroll/spec.md#L58) | User Story 2 - Include approved commission once (Priority: P1) | 1. Given payable approvals of 20.000 and 5.000 KWD, When calculating, Then add 25.000 exactly once, identify both editions and show why draft, carried, zero and paid amounts are excluded. |
| [032:L59](../../../../specs/032-salon-payroll/spec.md#L59) | User Story 2 - Include approved commission once (Priority: P1) | 2. Given an open salary draft, When accounting records the transfer first, Then refuse the stale submission. Refresh removes that amount with a paid-by-bank explanation. |
| [032:L60](../../../../specs/032-salon-payroll/spec.md#L60) | User Story 2 - Include approved commission once (Priority: P1) | 3. Given a submitted allocation, When accounting attempts bank settlement or another slip claims it, Then refuse both and show the payroll reference. A later supplement leaves the submitted slip unchanged. |
| [032:L73](../../../../specs/032-salon-payroll/spec.md#L73) | User Story 3 - Submit and correct payroll (Priority: P1) | 1. Given pending items or unavailable warning counts, When opening confirmation, Then distinguish both counts from unavailable, allow confirmation and never convert uncertainty to a deduction. |
| [032:L74](../../../../specs/032-salon-payroll/spec.md#L74) | User Story 3 - Submit and correct payroll (Priority: P1) | 2. Given 40.000 outstanding and a 15.000 instalment, When submitting twice, Then deduct 15.000 once, show 25.000 remaining, submit the slips and complete one run. |
| [032:L75](../../../../specs/032-salon-payroll/spec.md#L75) | User Story 3 - Submit and correct payroll (Priority: P1) | 3. Given posting enabled, When a required account is missing or the fiscal period is closed, Then identify the problem and leave drafts, balances, allocations and books unchanged. |
| [032:L76](../../../../specs/032-salon-payroll/spec.md#L76) | User Story 3 - Submit and correct payroll (Priority: P1) | 4. Given a completed unpaid run, When cancellation succeeds, Then retain the original, reverse its posted entries and recoveries once, release its commissions and permit a fresh issue. Refuse a failed reversal or paid cancellation atomically. |
| [032:L77](../../../../specs/032-salon-payroll/spec.md#L77) | User Story 3 - Submit and correct payroll (Priority: P1) | 5. Given auto-post explicitly OFF, When payroll submits, Then complete the run without a voucher and record the skip reason. |
| [032:L89](../../../../specs/032-salon-payroll/spec.md#L89) | User Story 4 - Set salary-based commission bands (Priority: P1) | 1. Given Basic 300.000 and a 10% marginal band from 2.00× with no base award, When qualifying sales move from 590.000 to 620.000, Then award 2.000 KWD. |
| [032:L90](../../../../specs/032-salon-payroll/spec.md#L90) | User Story 4 - Set salary-based commission bands (Priority: P1) | 2. Given missing salary evidence, When a sale requires that band, Then reject the operation without partial earnings. An explicit service price remains independent. |
| [032:L91](../../../../specs/032-salon-payroll/spec.md#L91) | User Story 4 - Set salary-based commission bands (Priority: P1) | 3. Given a salary change, When more sales post in the same pool month, Then retain that month's basis. Next month uses the new Basic. A return uses original evidence. |
| [032:L101](../../../../specs/032-salon-payroll/spec.md#L101) | User Story 5 - Download a private payslip (Priority: P2) | 1. Given a submitted slip, When either authorised viewer downloads, Then an actual PDF opens offline with matching company, employee, period, components, adjustments, advance balance and net. |
| [032:L102](../../../../specs/032-salon-payroll/spec.md#L102) | User Story 5 - Download a private payslip (Priority: P2) | 2. Given another employee, company, draft or cancellation, When a personal link is opened, Then reveal no slip or document. Revoke access on the next request. |

</details>


<details>
<summary>033 · 14 rows</summary>

| Source | Story | Source line |
|---|---|---|
| [033:L28](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L28) | User Story 1 - Close the deposit day (US1, Track 1, Priority: P1) | 1. Given a held deposit past the start and no arrival, when an authorised branch receptionist opens the dashboard, then the prompt remains through confirmed absence until resolved. An unrelated branch sees nothing. |
| [033:L29](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L29) | User Story 1 - Close the deposit day (US1, Track 1, Priority: P1) | 2. Given a payment link created in East, when the booking moves and payment succeeds twice for the same transfer, then East has one receipt and West earns only its eventual service income. |
| [033:L30](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L30) | User Story 1 - Close the deposit day (US1, Track 1, Priority: P1) | 3. Given a partial return, when staff restore its deposit share, then that share awaits a single explicit disposition at the collecting branch. |
| [033:L41](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L41) | User Story 2 - Approve one defensible monthly payroll (US2, Track 2, Priority: P1) | 1. Given an existing live slip and an eligible colleague, when the officer creates and retries the month, then one draft includes only the colleague and explains the exclusion. |
| [033:L42](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L42) | User Story 2 - Approve one defensible monthly payroll (US2, Track 2, Priority: P1) | 2. Given a commission paid separately after review, when the officer submits, then submission stops until refreshed and the paid amount disappears from payroll. |
| [033:L43](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L43) | User Story 2 - Approve one defensible monthly payroll (US2, Track 2, Priority: P1) | 3. Given submitted pay, when an employee opens a payslip in either language, then it agrees with approved amounts and another employee's document is inaccessible. |
| [033:L54](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L54) | User Story 3 - Settle excess tender correctly (US3, Track 3, Priority: P1) | 1. Given an eligible legacy single-tender sale with 10.000 due, when the cashier offers 15.000 credit with 1.000 cash, then 9.000 credit is used and 6.000 remains. |
| [033:L55](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L55) | User Story 3 - Settle excess tender correctly (US3, Track 3, Priority: P1) | 2. Given a 10.999 gift card and 2.000 item, when staff take 11.235 cash and 2.000 credit and the customer chooses to retain excess as credit, then receivables clear and 0.236 becomes a customer advance once. |
| [033:L66](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L66) | User Story 4 - Resolve staff and booking exceptions (US4, Track 4, Priority: P2) | 1. Given an invalid renewal, when staff submit, then they see the cause and retain the prior document and reminders. |
| [033:L67](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L67) | User Story 4 - Resolve staff and booking exceptions (US4, Track 4, Priority: P2) | 2. Given a saved scope, when the same editor saves the profile, then it succeeds unless another change intervened. |
| [033:L68](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L68) | User Story 4 - Resolve staff and booking exceptions (US4, Track 4, Priority: P2) | 3. Given a missing plan, unassigned technician or incomplete bank setup, when staff attempt the action, then they see the next permitted step without bypassing eligibility. |
| [033:L69](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L69) | User Story 4 - Resolve staff and booking exceptions (US4, Track 4, Priority: P2) | 4. Given two simultaneous requests for one staff slot, when both finish, then only one wins and the other user can recover. |
| [033:L80](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L80) | User Story 5 - Demonstrate the whole salon day (US5, Track 5, Priority: P3) | 1. Given two companies with two branches each, when four restricted roles complete one connected salon journey, then every station has observable evidence and the control company is unchanged. |
| [033:L81](../../../../specs/033-salon-phase4-e2e-closure/spec.md#L81) | User Story 5 - Demonstrate the whole salon day (US5, Track 5, Priority: P3) | 2. Given a skipped or failed step, when the lead prepares handover, then it stays visible with its owner and prevents a complete verdict. |

</details>

<a id="tests"></a>
## Test selection by file

352 mapped paths. Use paths and named receipts together, then add affected consumers. A file pass is scoped to its run. Unmatched paths need a current result. The credit test used as an extra lead in 06 is listed separately below.


<details>
<summary>PG · 27</summary>

| Test path | Packages | Phases | Run IDs with file passes |
|---|---|---|---|
| [src/lib/accounting/__tests__/salon-4-6-gl-cancel-deadlock.pg.test.ts](../../../../src/lib/accounting/__tests__/salon-4-6-gl-cancel-deadlock.pg.test.ts) | GL, SALQA | — | SALON46migrated, gl12gift56 |
| [src/lib/accounting/__tests__/salon-4-6-gl-interleave.pg.test.ts](../../../../src/lib/accounting/__tests__/salon-4-6-gl-interleave.pg.test.ts) | GL, LEAVE, SALQA | 10 | SALON46migrated, gl12gift56 |
| [src/lib/accounting/__tests__/salon-4-6-gl-multi-year.pg.test.ts](../../../../src/lib/accounting/__tests__/salon-4-6-gl-multi-year.pg.test.ts) | GL, SALQA | — | SALON46migrated, gl12gift56 |
| [src/lib/appointments/__tests__/service-deposit-cap.pg.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-cap.pg.test.ts) | DEP | 05 | deposit |
| [src/lib/appointments/__tests__/service-deposit-checkout.pg.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-checkout.pg.test.ts) | DEP | 05 | deposit, checkoutExact, giftPgCheckoutR4, discount-pgcurrent |
| [src/lib/appointments/__tests__/service-deposit-lock.pg.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-lock.pg.test.ts) | DEP | 05 | deposit |
| [src/lib/appointments/__tests__/service-deposit-noshow.pg.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-noshow.pg.test.ts) | DEP | 05 | deposit |
| [src/lib/appointments/__tests__/service-deposit-refund.pg.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-refund.pg.test.ts) | DEP | 05 | deposit |
| [src/lib/appointments/__tests__/service-deposit-shift.pg.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-shift.pg.test.ts) | DEP | 05 | deposit |
| [src/lib/appointments/__tests__/service-waitlist.pg.test.ts](../../../../src/lib/appointments/__tests__/service-waitlist.pg.test.ts) | DEP, SALQA | 05 | deposit |
| [src/lib/appointments/booking/__tests__/booking.pg.test.ts](../../../../src/lib/appointments/booking/__tests__/booking.pg.test.ts) | BOOK | 04 | booking, bookingFixed, restored |
| [src/lib/appointments/booking/__tests__/calendar.pg.test.ts](../../../../src/lib/appointments/booking/__tests__/calendar.pg.test.ts) | BOOK | 04 | bookingFixed |
| [src/lib/appointments/booking/__tests__/workorder-lock-inversion.pg.test.ts](../../../../src/lib/appointments/booking/__tests__/workorder-lock-inversion.pg.test.ts) | BOOK | 04 | bookingFixed |
| [src/lib/attendance/__tests__/clock-concurrency.pg.test.ts](../../../../src/lib/attendance/__tests__/clock-concurrency.pg.test.ts) | MONEY, ATT, SALQA | 09, 10 | SALON413 |
| [src/lib/attendance/__tests__/past-correction.pg.test.ts](../../../../src/lib/attendance/__tests__/past-correction.pg.test.ts) | ATT, SALQA | 09, 10 | SALON413 |
| [src/lib/attendance/__tests__/period-protection.pg.test.ts](../../../../src/lib/attendance/__tests__/period-protection.pg.test.ts) | ATT, SALQA | 09, 10 | period |
| [src/lib/attendance/__tests__/roster.pg.test.ts](../../../../src/lib/attendance/__tests__/roster.pg.test.ts) | ATT, SALQA | 09, 10 | SALON413 |
| [src/lib/auth/__tests__/require-fresh-permission-interleave.pg.test.ts](../../../../src/lib/auth/__tests__/require-fresh-permission-interleave.pg.test.ts) | ID, ACL, LEAVE | 10 | SALON46migrated, gl12gift56 |
| [src/lib/commissions/__tests__/salary-multiple.pg.test.ts](../../../../src/lib/commissions/__tests__/salary-multiple.pg.test.ts) | COMM, REV | 07, 08 | payF5round2 |
| [src/lib/commissions/__tests__/salon-4-6-payment-interleave.pg.test.ts](../../../../src/lib/commissions/__tests__/salon-4-6-payment-interleave.pg.test.ts) | COMM, LEAVE, SALQA, REV | 07, 08, 10 | SALON46migrated, gl12gift56 |
| [src/lib/leave/__tests__/approval-grants.pg.test.ts](../../../../src/lib/leave/__tests__/approval-grants.pg.test.ts) | LEAVE | 10 | SALON49, leaveFixed |
| [src/lib/leave/__tests__/leave-decisions.pg.test.ts](../../../../src/lib/leave/__tests__/leave-decisions.pg.test.ts) | LEAVE | 10 | leaveFixed |
| [src/lib/leave/__tests__/overtime.pg.test.ts](../../../../src/lib/leave/__tests__/overtime.pg.test.ts) | LEAVE | 10 | leaveFixed |
| [src/lib/payroll/__tests__/process.pg.test.ts](../../../../src/lib/payroll/__tests__/process.pg.test.ts) | PAYROLL, SALQA | 11 | payF5round2 |
| [src/lib/payroll/__tests__/settlement.pg.test.ts](../../../../src/lib/payroll/__tests__/settlement.pg.test.ts) | PAYROLL, SALQA | 11 | payF5round2 |
| [src/lib/payroll/__tests__/transaction-locks.pg.test.ts](../../../../src/lib/payroll/__tests__/transaction-locks.pg.test.ts) | PAYROLL, SALQA | 11 | payF5round2 |
| [src/lib/staff-documents/__tests__/concurrency.pg.test.ts](../../../../src/lib/staff-documents/__tests__/concurrency.pg.test.ts) | MONEY, HR | 03 | SALON413 |

</details>


<details>
<summary>PGlite · 164</summary>

| Test path | Packages | Phases | Run IDs with file passes |
|---|---|---|---|
| [src/__tests__/salon-business-type-migration.pglite.test.ts](../../../../src/__tests__/salon-business-type-migration.pglite.test.ts) | ORG, SALQA | — | salon28-sale0 |
| [src/__tests__/salon-item-kind-migration.pglite.test.ts](../../../../src/__tests__/salon-item-kind-migration.pglite.test.ts) | SALQA | — | salon28-sale0 |
| [src/app/api/__tests__/attendance-access.pglite.test.ts](../../../../src/app/api/__tests__/attendance-access.pglite.test.ts) | ATT, SALQA | 01, 09, 10, 13 | setup02 |
| [src/app/api/__tests__/attendance-app-user.pglite.test.ts](../../../../src/app/api/__tests__/attendance-app-user.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr0 |
| [src/app/api/__tests__/attendance-area.pglite.test.ts](../../../../src/app/api/__tests__/attendance-area.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr0 |
| [src/app/api/__tests__/attendance-clock-out.pglite.test.ts](../../../../src/app/api/__tests__/attendance-clock-out.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr0 |
| [src/app/api/__tests__/attendance-clock.pglite.test.ts](../../../../src/app/api/__tests__/attendance-clock.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr0 |
| [src/app/api/__tests__/attendance-controls-access.pglite.test.ts](../../../../src/app/api/__tests__/attendance-controls-access.pglite.test.ts) | ATT, SALQA | 01, 09, 10, 13 | setup02 |
| [src/app/api/__tests__/attendance-display-token.pglite.test.ts](../../../../src/app/api/__tests__/attendance-display-token.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr0 |
| [src/app/api/__tests__/attendance-history.pglite.test.ts](../../../../src/app/api/__tests__/attendance-history.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr0 |
| [src/app/api/__tests__/attendance-limits.pglite.test.ts](../../../../src/app/api/__tests__/attendance-limits.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr0 |
| [src/app/api/__tests__/attendance-location.pglite.test.ts](../../../../src/app/api/__tests__/attendance-location.pglite.test.ts) | ATT, SALQA | 09, 10, 15 | clock09leave10ui13 |
| [src/app/api/__tests__/attendance-manager-correction.pglite.test.ts](../../../../src/app/api/__tests__/attendance-manager-correction.pglite.test.ts) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/app/api/__tests__/attendance-navigation.pglite.test.ts](../../../../src/app/api/__tests__/attendance-navigation.pglite.test.ts) | ATT, SALQA | 01, 09, 10, 13 | setup02 |
| [src/app/api/__tests__/attendance-past-corrections.pglite.test.ts](../../../../src/app/api/__tests__/attendance-past-corrections.pglite.test.ts) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/app/api/__tests__/attendance-punch-policy.pglite.test.ts](../../../../src/app/api/__tests__/attendance-punch-policy.pglite.test.ts) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/app/api/__tests__/attendance-replay.pglite.test.ts](../../../../src/app/api/__tests__/attendance-replay.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr0 |
| [src/app/api/__tests__/attendance-results.pglite.test.ts](../../../../src/app/api/__tests__/attendance-results.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr0 |
| [src/app/api/__tests__/attendance-roster.pglite.test.ts](../../../../src/app/api/__tests__/attendance-roster.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr0 |
| [src/app/api/__tests__/attendance-settings.pglite.test.ts](../../../../src/app/api/__tests__/attendance-settings.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr0 |
| [src/app/api/__tests__/commission-plans.pglite.test.ts](../../../../src/app/api/__tests__/commission-plans.pglite.test.ts) | BILL, COMM, REV | 07, 08 | comm78 |
| [src/app/api/__tests__/commission-rates-money-guard.pglite.test.ts](../../../../src/app/api/__tests__/commission-rates-money-guard.pglite.test.ts) | MONEY, COMM, REV | 07, 08 | comm78 |
| [src/app/api/__tests__/deposit-provider-daily.pglite.test.ts](../../../../src/app/api/__tests__/deposit-provider-daily.pglite.test.ts) | DEP | 05 | salon28-sale0 |
| [src/app/api/__tests__/gl-cash-change.pglite.test.ts](../../../../src/app/api/__tests__/gl-cash-change.pglite.test.ts) | DEP | 05, 12 | salon28-sale0 |
| [src/app/api/__tests__/leave-allowances.pglite.test.ts](../../../../src/app/api/__tests__/leave-allowances.pglite.test.ts) | LEAVE | 10 | salon28-hr0 |
| [src/app/api/__tests__/leave-decisions.pglite.test.ts](../../../../src/app/api/__tests__/leave-decisions.pglite.test.ts) | LEAVE | 10 | clock09leave10ui13 |
| [src/app/api/__tests__/leave-notifications.pglite.test.ts](../../../../src/app/api/__tests__/leave-notifications.pglite.test.ts) | LEAVE, MSG | 10 | salon28-hr1 |
| [src/app/api/__tests__/leave-overtime.pglite.test.ts](../../../../src/app/api/__tests__/leave-overtime.pglite.test.ts) | LEAVE | 10 | salon28-hr1 |
| [src/app/api/__tests__/leave-period.pglite.test.ts](../../../../src/app/api/__tests__/leave-period.pglite.test.ts) | LEAVE | 10 | salon28-hr1 |
| [src/app/api/__tests__/leave-personal.pglite.test.ts](../../../../src/app/api/__tests__/leave-personal.pglite.test.ts) | LEAVE | 10 | salon28-hr1 |
| [src/app/api/__tests__/leave-retirement.pglite.test.ts](../../../../src/app/api/__tests__/leave-retirement.pglite.test.ts) | LEAVE | 10 | salon28-hr1 |
| [src/app/api/__tests__/leave-transfer.pglite.test.ts](../../../../src/app/api/__tests__/leave-transfer.pglite.test.ts) | LEAVE | 10 | salon28-hr1 |
| [src/app/api/__tests__/money-commissions.pglite.test.ts](../../../../src/app/api/__tests__/money-commissions.pglite.test.ts) | MONEY, COMM, REV | 07, 08 | comm78 |
| [src/app/api/__tests__/payment-deposit-bounds.pglite.test.ts](../../../../src/app/api/__tests__/payment-deposit-bounds.pglite.test.ts) | DEP | 05 | salon28-sale0 |
| [src/app/api/__tests__/payroll-pending-items.pglite.test.ts](../../../../src/app/api/__tests__/payroll-pending-items.pglite.test.ts) | CAT, PAYROLL, SALQA | 11 | salon28-hr1 |
| [src/app/api/__tests__/payroll-runs-attendance.pglite.test.ts](../../../../src/app/api/__tests__/payroll-runs-attendance.pglite.test.ts) | ATT, PAYROLL, SALQA | 09, 10, 11 | salon28-hr1 |
| [src/app/api/__tests__/payroll-runs-money-guard.pglite.test.ts](../../../../src/app/api/__tests__/payroll-runs-money-guard.pglite.test.ts) | MONEY, PAYROLL, SALQA | 00, 11, 13 | salon28-hr1 |
| [src/app/api/__tests__/payroll-runs-warnings.pglite.test.ts](../../../../src/app/api/__tests__/payroll-runs-warnings.pglite.test.ts) | PAYROLL, SALQA | 11 | salon28-hr1 |
| [src/app/api/__tests__/salary-slip-pdf.pglite.test.ts](../../../../src/app/api/__tests__/salary-slip-pdf.pglite.test.ts) | PAYROLL, SALQA, ATT | 09, 10, 11 | payslips |
| [src/app/api/__tests__/salary-slips-warnings.pglite.test.ts](../../../../src/app/api/__tests__/salary-slips-warnings.pglite.test.ts) | PAYROLL | 11 | salon28-hr1 |
| [src/app/api/__tests__/salon-4-5-cancellation.pglite.test.ts](../../../../src/app/api/__tests__/salon-4-5-cancellation.pglite.test.ts) | SALQA | — | salon28-sale0 |
| [src/app/api/__tests__/salon-4-5-legacy-ownership.pglite.test.ts](../../../../src/app/api/__tests__/salon-4-5-legacy-ownership.pglite.test.ts) | SALQA | — | salon28-sale0 |
| [src/app/api/__tests__/salon-4-5-return-clawback.pglite.test.ts](../../../../src/app/api/__tests__/salon-4-5-return-clawback.pglite.test.ts) | SALQA | — | salon28-sale0 |
| [src/app/api/__tests__/salon-4-5-rule-lock.pglite.test.ts](../../../../src/app/api/__tests__/salon-4-5-rule-lock.pglite.test.ts) | SALQA | — | salon28-sale0 |
| [src/app/api/__tests__/salon-4-5-sale-posting.pglite.test.ts](../../../../src/app/api/__tests__/salon-4-5-sale-posting.pglite.test.ts) | GL, SALQA | 06 | salesExact, salesR4, discount-linked2 |
| [src/app/api/__tests__/salon-4-5-step7-rollout.pglite.test.ts](../../../../src/app/api/__tests__/salon-4-5-step7-rollout.pglite.test.ts) | SALQA | — | salon28-sale0 |
| [src/app/api/__tests__/salon-4-6-access.pglite.test.ts](../../../../src/app/api/__tests__/salon-4-6-access.pglite.test.ts) | SALQA | 01, 13 | setup02 |
| [src/app/api/__tests__/salon-4-6-approve.pglite.test.ts](../../../../src/app/api/__tests__/salon-4-6-approve.pglite.test.ts) | SALQA | — | salon28-sale0 |
| [src/app/api/__tests__/salon-4-6-export.pglite.test.ts](../../../../src/app/api/__tests__/salon-4-6-export.pglite.test.ts) | REPORT, SALQA | — | commissionUI08 |
| [src/app/api/__tests__/salon-4-6-legacy.pglite.test.ts](../../../../src/app/api/__tests__/salon-4-6-legacy.pglite.test.ts) | SALQA | — | salon28-sale0 |
| [src/app/api/__tests__/salon-4-6-payment.pglite.test.ts](../../../../src/app/api/__tests__/salon-4-6-payment.pglite.test.ts) | SALQA | — | commissionUI08 |
| [src/app/api/__tests__/salon-4-6-prepare.pglite.test.ts](../../../../src/app/api/__tests__/salon-4-6-prepare.pglite.test.ts) | SALQA | — | salon28-sale1 |
| [src/app/api/__tests__/salon-411-checkout-commission-return.pglite.test.ts](../../../../src/app/api/__tests__/salon-411-checkout-commission-return.pglite.test.ts) | SALQA, REV | — | salon28-sale1 |
| [src/app/api/__tests__/salon-411-fix-p0-1.pglite.test.ts](../../../../src/app/api/__tests__/salon-411-fix-p0-1.pglite.test.ts) | SALQA | — | salon28-sale1 |
| [src/app/api/__tests__/salon-411-fix-p1-2.pglite.test.ts](../../../../src/app/api/__tests__/salon-411-fix-p1-2.pglite.test.ts) | SALQA | — | salon28-sale1 |
| [src/app/api/__tests__/salon-commission-business-type.pglite.test.ts](../../../../src/app/api/__tests__/salon-commission-business-type.pglite.test.ts) | ORG, SALQA, REV | — | salon28-sale1 |
| [src/app/api/__tests__/salon-cutover-away-statements.pglite.test.ts](../../../../src/app/api/__tests__/salon-cutover-away-statements.pglite.test.ts) | SALQA | — | salon28-sale1 |
| [src/app/api/__tests__/salon-cutover-legacy-payouts.pglite.test.ts](../../../../src/app/api/__tests__/salon-cutover-legacy-payouts.pglite.test.ts) | SALQA | — | salon28-sale1 |
| [src/app/api/__tests__/salon-cutover-legacy-writers.pglite.test.ts](../../../../src/app/api/__tests__/salon-cutover-legacy-writers.pglite.test.ts) | SALQA | — | salon28-sale1 |
| [src/app/api/__tests__/salon-payroll-access.pglite.test.ts](../../../../src/app/api/__tests__/salon-payroll-access.pglite.test.ts) | PAYROLL, SALQA | 01, 11, 13 | setup02 |
| [src/app/api/__tests__/salon-payroll-draft.pglite.test.ts](../../../../src/app/api/__tests__/salon-payroll-draft.pglite.test.ts) | PAYROLL, SALQA | 11 | salon28-hr1 |
| [src/app/api/__tests__/salon-payroll-process.pglite.test.ts](../../../../src/app/api/__tests__/salon-payroll-process.pglite.test.ts) | PAYROLL, SALQA | 11 | f5round2 |
| [src/app/api/__tests__/salon-qa-guards.pglite.test.ts](../../../../src/app/api/__tests__/salon-qa-guards.pglite.test.ts) | SALQA | 00, 13 | clock09leave10ui13 |
| [src/app/api/__tests__/service-appointment-changes.pglite.test.ts](../../../../src/app/api/__tests__/service-appointment-changes.pglite.test.ts) | BOOK | 02, 04 | setup02 |
| [src/app/api/__tests__/service-appointment-pos.pglite.test.ts](../../../../src/app/api/__tests__/service-appointment-pos.pglite.test.ts) | BOOK | 02, 04 | setup02 |
| [src/app/api/__tests__/tenant-refs-appointments.pglite.test.ts](../../../../src/app/api/__tests__/tenant-refs-appointments.pglite.test.ts) | BOOK | 04 | salon28-sale1 |
| [src/app/api/account/companies/__tests__/delete-attendance-controls.pglite.test.ts](../../../../src/app/api/account/companies/__tests__/delete-attendance-controls.pglite.test.ts) | ACC, ATT, SALQA | 09, 10 | salon28-hr2 |
| [src/app/api/account/companies/__tests__/delete-leave-overtime.pglite.test.ts](../../../../src/app/api/account/companies/__tests__/delete-leave-overtime.pglite.test.ts) | ACC, LEAVE | 10 | salon28-hr2 |
| [src/app/api/account/companies/__tests__/delete-staff-documents.pglite.test.ts](../../../../src/app/api/account/companies/__tests__/delete-staff-documents.pglite.test.ts) | ACC, HR | 03 | salon28-hr2 |
| [src/app/api/hr/staff-documents/__tests__/delete-staff-document.pglite.test.ts](../../../../src/app/api/hr/staff-documents/__tests__/delete-staff-document.pglite.test.ts) | HR | 03 | staff03gl12 |
| [src/app/api/hr/staff-documents/__tests__/generic-files.pglite.test.ts](../../../../src/app/api/hr/staff-documents/__tests__/generic-files.pglite.test.ts) | HR, FILE | 03 | staff03gl12 |
| [src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts](../../../../src/app/api/hr/staff-documents/__tests__/routes.pglite.test.ts) | HR | 03 | staff03gl12 |
| [src/lib/accounting/__tests__/salon-4-6-gl-late-year.pglite.test.ts](../../../../src/lib/accounting/__tests__/salon-4-6-gl-late-year.pglite.test.ts) | GL, SALQA | — | staff03gl12 |
| [src/lib/accounting/__tests__/salon-4-6-posting-lock.pglite.test.ts](../../../../src/lib/accounting/__tests__/salon-4-6-posting-lock.pglite.test.ts) | GL, SALQA | — | salon28-sale1 |
| [src/lib/accounting/__tests__/salon-4-6-posting.pglite.test.ts](../../../../src/lib/accounting/__tests__/salon-4-6-posting.pglite.test.ts) | GL, SALQA | — | salon28-sale1 |
| [src/lib/accounting/__tests__/salon-payroll.pglite.test.ts](../../../../src/lib/accounting/__tests__/salon-payroll.pglite.test.ts) | GL, PAYROLL, SALQA | 11, 12 | salon28-hr2 |
| [src/lib/appointments/__tests__/salon-411-fix-rest.pglite.test.ts](../../../../src/lib/appointments/__tests__/salon-411-fix-rest.pglite.test.ts) | SALQA | — | salon28-sale1 |
| [src/lib/appointments/__tests__/service-deposit-access.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-access.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-carbon-r4-booking.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-carbon-r4-booking.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-carbon-r5.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-carbon-r5.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-carbon-r6-lock-order.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-carbon-r6-lock-order.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-carbon-r6.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-carbon-r6.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-collect.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-collect.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-core.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-core.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-gl.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-gl.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-guard.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-guard.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-noshow-lock-order.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-noshow-lock-order.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-noshow.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-noshow.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-refund.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-refund.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-return-property.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-return-property.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-return-share.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-return-share.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-round2.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-round2.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-work.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-work.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-waitlist.pglite.test.ts](../../../../src/lib/appointments/__tests__/service-waitlist.pglite.test.ts) | DEP, SALQA | 05 | depLocal |
| [src/lib/appointments/booking/__tests__/access.pglite.test.ts](../../../../src/lib/appointments/booking/__tests__/access.pglite.test.ts) | BOOK | 04 | salon28-sale2 |
| [src/lib/appointments/booking/__tests__/calendar.pglite.test.ts](../../../../src/lib/appointments/booking/__tests__/calendar.pglite.test.ts) | BOOK | 04 | salon28-sale2 |
| [src/lib/appointments/booking/__tests__/transaction.pglite.test.ts](../../../../src/lib/appointments/booking/__tests__/transaction.pglite.test.ts) | BOOK | 04 | salon28-sale2 |
| [src/lib/attendance/__tests__/attendance-regression.pglite.test.ts](../../../../src/lib/attendance/__tests__/attendance-regression.pglite.test.ts) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/lib/attendance/__tests__/clock-out.pglite.test.ts](../../../../src/lib/attendance/__tests__/clock-out.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr2 |
| [src/lib/attendance/__tests__/clock.pglite.test.ts](../../../../src/lib/attendance/__tests__/clock.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr2 |
| [src/lib/attendance/__tests__/controls-fixture.pglite.test.ts](../../../../src/lib/attendance/__tests__/controls-fixture.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr2 |
| [src/lib/attendance/__tests__/historical-facts.pglite.test.ts](../../../../src/lib/attendance/__tests__/historical-facts.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr2 |
| [src/lib/attendance/__tests__/history-controls.pglite.test.ts](../../../../src/lib/attendance/__tests__/history-controls.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr2 |
| [src/lib/attendance/__tests__/leave-results.pglite.test.ts](../../../../src/lib/attendance/__tests__/leave-results.pglite.test.ts) | ATT, LEAVE, SALQA | 09, 10 | salon28-hr2 |
| [src/lib/attendance/__tests__/manager-correction.pglite.test.ts](../../../../src/lib/attendance/__tests__/manager-correction.pglite.test.ts) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/lib/attendance/__tests__/period-protection.pglite.test.ts](../../../../src/lib/attendance/__tests__/period-protection.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr2 |
| [src/lib/attendance/__tests__/policy.pglite.test.ts](../../../../src/lib/attendance/__tests__/policy.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr2 |
| [src/lib/attendance/__tests__/rate-limit.pglite.test.ts](../../../../src/lib/attendance/__tests__/rate-limit.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr3 |
| [src/lib/attendance/__tests__/windows.pglite.test.ts](../../../../src/lib/attendance/__tests__/windows.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr3 |
| [src/lib/auth/__tests__/attendance-controls-permission.pglite.test.ts](../../../../src/lib/auth/__tests__/attendance-controls-permission.pglite.test.ts) | ID, ATT, SALQA | 01, 09, 10 | setup02 |
| [src/lib/auth/__tests__/attendance-permission.pglite.test.ts](../../../../src/lib/auth/__tests__/attendance-permission.pglite.test.ts) | ID, ATT, SALQA | 01, 09, 10 | setup02 |
| [src/lib/auth/__tests__/leave-overtime-permission.pglite.test.ts](../../../../src/lib/auth/__tests__/leave-overtime-permission.pglite.test.ts) | ID, LEAVE | 10 | salon28-hr3 |
| [src/lib/billing/__tests__/delete-tenant-attendance-controls.pglite.test.ts](../../../../src/lib/billing/__tests__/delete-tenant-attendance-controls.pglite.test.ts) | BILL, ATT, SALQA | 09, 10 | salon28-hr3 |
| [src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts](../../../../src/lib/billing/__tests__/delete-tenant-attendance.pglite.test.ts) | BILL, ATT, SALQA | 09, 10 | salon28-hr3 |
| [src/lib/billing/__tests__/delete-tenant-leave-overtime.pglite.test.ts](../../../../src/lib/billing/__tests__/delete-tenant-leave-overtime.pglite.test.ts) | BILL, LEAVE | 10 | salon28-hr3 |
| [src/lib/billing/__tests__/delete-tenant-salon-commissions.pglite.test.ts](../../../../src/lib/billing/__tests__/delete-tenant-salon-commissions.pglite.test.ts) | BILL, COMM, SALQA, REV | 07, 08 | salon28-sale2 |
| [src/lib/billing/__tests__/delete-tenant-staff-documents.pglite.test.ts](../../../../src/lib/billing/__tests__/delete-tenant-staff-documents.pglite.test.ts) | BILL, HR | 03 | salon28-hr3 |
| [src/lib/commissions/__tests__/salary-multiple.pglite.test.ts](../../../../src/lib/commissions/__tests__/salary-multiple.pglite.test.ts) | COMM, REV | 07, 08 | comm78 |
| [src/lib/commissions/__tests__/salon-4-5-activation.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-5-activation.pglite.test.ts) | COMM, SALQA, REV | 07, 08 | comm78 |
| [src/lib/commissions/__tests__/salon-4-5-cutover.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-5-cutover.pglite.test.ts) | COMM, SALQA, REV | 07, 08 | comm78 |
| [src/lib/commissions/__tests__/salon-4-5-migration-0158.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-5-migration-0158.pglite.test.ts) | COMM, SALQA, REV | 07, 08 | salon28-sale2 |
| [src/lib/commissions/__tests__/salon-4-5-override-delete.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-5-override-delete.pglite.test.ts) | COMM, SALQA, REV | 07, 08 | comm78 |
| [src/lib/commissions/__tests__/salon-4-5-posting.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-5-posting.pglite.test.ts) | GL, COMM, SALQA, REV | 07, 08 | comm78, discount-linked2 |
| [src/lib/commissions/__tests__/salon-4-5-reversals.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-5-reversals.pglite.test.ts) | COMM, SALQA, REV | 07, 08 | comm78 |
| [src/lib/commissions/__tests__/salon-4-5-rule-guard.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-5-rule-guard.pglite.test.ts) | COMM, SALQA, REV | 00, 07, 08, 13 | comm78 |
| [src/lib/commissions/__tests__/salon-4-5-step7-first-sale.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-5-step7-first-sale.pglite.test.ts) | COMM, SALQA, REV | 06, 07, 08 | salon28-sale2 |
| [src/lib/commissions/__tests__/salon-4-6-carry.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-6-carry.pglite.test.ts) | COMM, SALQA, REV | 07, 08 | comm78 |
| [src/lib/commissions/__tests__/salon-4-6-cutoff.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-6-cutoff.pglite.test.ts) | COMM, SALQA, REV | 07, 08 | comm78 |
| [src/lib/commissions/__tests__/salon-4-6-payment-concurrency.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-6-payment-concurrency.pglite.test.ts) | MONEY, COMM, SALQA, REV | 07, 08 | comm78 |
| [src/lib/commissions/__tests__/salon-4-6-prepare.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-6-prepare.pglite.test.ts) | COMM, SALQA, REV | 07, 08 | comm78 |
| [src/lib/commissions/__tests__/salon-4-6-schema.pglite.test.ts](../../../../src/lib/commissions/__tests__/salon-4-6-schema.pglite.test.ts) | COMM, SALQA, REV | 07, 08 | salon28-sale2 |
| [src/lib/db/__tests__/attendance-controls-migration.pglite.test.ts](../../../../src/lib/db/__tests__/attendance-controls-migration.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr3 |
| [src/lib/db/__tests__/attendance-controls-rls.pglite.test.ts](../../../../src/lib/db/__tests__/attendance-controls-rls.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr3 |
| [src/lib/db/__tests__/attendance-migration.pglite.test.ts](../../../../src/lib/db/__tests__/attendance-migration.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr3 |
| [src/lib/db/__tests__/attendance-rls.pglite.test.ts](../../../../src/lib/db/__tests__/attendance-rls.pglite.test.ts) | ATT, SALQA | 09, 10 | salon28-hr3 |
| [src/lib/db/__tests__/document-number.pglite.test.ts](../../../../src/lib/db/__tests__/document-number.pglite.test.ts) | HR | 03 | salon28-hr3 |
| [src/lib/db/__tests__/leave-overtime-migration.pglite.test.ts](../../../../src/lib/db/__tests__/leave-overtime-migration.pglite.test.ts) | LEAVE | 10 | salon28-hr4 |
| [src/lib/db/__tests__/leave-overtime-rls.pglite.test.ts](../../../../src/lib/db/__tests__/leave-overtime-rls.pglite.test.ts) | LEAVE | 10 | salon28-hr4 |
| [src/lib/db/__tests__/migration-salon-staff-documents.pglite.test.ts](../../../../src/lib/db/__tests__/migration-salon-staff-documents.pglite.test.ts) | HR, SALQA | 03 | salon28-hr4 |
| [src/lib/db/__tests__/salon-4-5-source-marks.pglite.test.ts](../../../../src/lib/db/__tests__/salon-4-5-source-marks.pglite.test.ts) | SALQA | — | salon28-sale2 |
| [src/lib/db/__tests__/salon-4-5-step7-populated-upgrade.pglite.test.ts](../../../../src/lib/db/__tests__/salon-4-5-step7-populated-upgrade.pglite.test.ts) | SALQA | — | salon28-sale2 |
| [src/lib/db/__tests__/salon-4-5-storage.pglite.test.ts](../../../../src/lib/db/__tests__/salon-4-5-storage.pglite.test.ts) | SALQA, FILE | — | salon28-sale2 |
| [src/lib/db/__tests__/salon-payroll.pglite.test.ts](../../../../src/lib/db/__tests__/salon-payroll.pglite.test.ts) | PAYROLL, SALQA | 11 | salon28-hr4 |
| [src/lib/db/__tests__/service-deposit-migration.pglite.test.ts](../../../../src/lib/db/__tests__/service-deposit-migration.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/db/__tests__/service-deposit-regression.pglite.test.ts](../../../../src/lib/db/__tests__/service-deposit-regression.pglite.test.ts) | DEP | 05 | depLocal |
| [src/lib/leave/__tests__/access-leave-overtime.pglite.test.ts](../../../../src/lib/leave/__tests__/access-leave-overtime.pglite.test.ts) | LEAVE | 10 | salon28-hr4 |
| [src/lib/leave/__tests__/allowances.pglite.test.ts](../../../../src/lib/leave/__tests__/allowances.pglite.test.ts) | LEAVE | 10 | salon28-hr4 |
| [src/lib/leave/__tests__/notices.pglite.test.ts](../../../../src/lib/leave/__tests__/notices.pglite.test.ts) | LEAVE | 10 | salon28-hr4 |
| [src/lib/leave/__tests__/period-facts.pglite.test.ts](../../../../src/lib/leave/__tests__/period-facts.pglite.test.ts) | LEAVE | 10 | salon28-hr4 |
| [src/lib/leave/__tests__/period-protection.pglite.test.ts](../../../../src/lib/leave/__tests__/period-protection.pglite.test.ts) | LEAVE | 10 | salon28-hr4 |
| [src/lib/leave/__tests__/preview.pglite.test.ts](../../../../src/lib/leave/__tests__/preview.pglite.test.ts) | LEAVE | 10 | salon28-hr4 |
| [src/lib/leave/__tests__/roster-coverage.pglite.test.ts](../../../../src/lib/leave/__tests__/roster-coverage.pglite.test.ts) | LEAVE | 10 | salon28-hr4 |
| [src/lib/payroll/__tests__/period.pglite.test.ts](../../../../src/lib/payroll/__tests__/period.pglite.test.ts) | PAYROLL, SALQA | 11 | salon28-hr4 |
| [src/lib/payroll/__tests__/statements.pglite.test.ts](../../../../src/lib/payroll/__tests__/statements.pglite.test.ts) | PAYROLL, SALQA | 11 | salon28-hr5 |
| [src/lib/payroll/__tests__/transaction.pglite.test.ts](../../../../src/lib/payroll/__tests__/transaction.pglite.test.ts) | PAYROLL, SALQA | 11 | salon28-hr5 |
| [src/lib/setup/__tests__/create-seed-data.salon.pglite.test.ts](../../../../src/lib/setup/__tests__/create-seed-data.salon.pglite.test.ts) | ORG, SALQA | 01 | setup02 |
| [src/lib/staff-documents/__tests__/audit.pglite.test.ts](../../../../src/lib/staff-documents/__tests__/audit.pglite.test.ts) | HR, AUDIT | 03 | staff03gl12 |
| [src/lib/staff-documents/__tests__/cleanup.pglite.test.ts](../../../../src/lib/staff-documents/__tests__/cleanup.pglite.test.ts) | HR | 03 | staff03gl12 |
| [src/lib/staff-documents/__tests__/documents.pglite.test.ts](../../../../src/lib/staff-documents/__tests__/documents.pglite.test.ts) | HR | 03 | staff03gl12 |
| [src/lib/staff-documents/__tests__/reminders.pglite.test.ts](../../../../src/lib/staff-documents/__tests__/reminders.pglite.test.ts) | HR | 03 | staff03gl12 |
| [src/lib/staff-documents/__tests__/scheduler-runtime-retention.pglite.test.ts](../../../../src/lib/staff-documents/__tests__/scheduler-runtime-retention.pglite.test.ts) | HR | 03 | staff03gl12 |
| [src/lib/staff-documents/__tests__/scheduler-runtime.pglite.test.ts](../../../../src/lib/staff-documents/__tests__/scheduler-runtime.pglite.test.ts) | HR | 03 | staff03gl12 |
| [src/lib/staff-documents/__tests__/storage.pglite.test.ts](../../../../src/lib/staff-documents/__tests__/storage.pglite.test.ts) | HR, FILE | 03 | staff03gl12 |
| [src/lib/uom/__tests__/commissions.pglite.test.ts](../../../../src/lib/uom/__tests__/commissions.pglite.test.ts) | REV, COMM | 07, 08 | salon28-sale2 |

</details>


<details>
<summary>PostgreSQL · 1</summary>

| Test path | Packages | Phases | Run IDs with file passes |
|---|---|---|---|
| [src/app/api/__tests__/salon-void-usage-commission-order.pg.test.ts](../../../../src/app/api/__tests__/salon-void-usage-commission-order.pg.test.ts) | REV, COMM | 06, 07, 08 | voidsalon |

</details>


<details>
<summary>browser · 7</summary>

| Test path | Packages | Phases | Run IDs with file passes |
|---|---|---|---|
| [e2e/tests/attendance/salon-qr-attendance.spec.ts](../../../../e2e/tests/attendance/salon-qr-attendance.spec.ts) | ATT, SALQA | 09, 10, 14, 15 | — |
| [e2e/tests/salon-commission-statements.spec.ts](../../../../e2e/tests/salon-commission-statements.spec.ts) | SALON, SALQA, REV | 08, 14 | — |
| [e2e/tests/salon/deposits.spec.ts](../../../../e2e/tests/salon/deposits.spec.ts) | DEP, SALQA | 05, 14 | — |
| [e2e/tests/salon/leave-overtime-t097.spec.ts](../../../../e2e/tests/salon/leave-overtime-t097.spec.ts) | LEAVE, SALQA | 10, 14 | — |
| [e2e/tests/salon/phase4-closure.spec.ts](../../../../e2e/tests/salon/phase4-closure.spec.ts) | SALQA | 00, 14, 16 | — |
| [e2e/tests/salon/staff-file-t096.spec.ts](../../../../e2e/tests/salon/staff-file-t096.spec.ts) | SALQA | 14 | — |
| [e2e/tests/salon/stations-48-410-t089.spec.ts](../../../../e2e/tests/salon/stations-48-410-t089.spec.ts) | SALQA | 14 | — |

</details>


<details>
<summary>unit or mixed · 153</summary>

| Test path | Packages | Phases | Run IDs with file passes |
|---|---|---|---|
| [src/__tests__/attendance-bundle.test.ts](../../../../src/__tests__/attendance-bundle.test.ts) | ATT, SALQA | 09, 10, 13 | clock09leave10ui13 |
| [src/__tests__/attendance-inventory.test.ts](../../../../src/__tests__/attendance-inventory.test.ts) | ATT, SALQA | 09, 10 | salon28-components0 |
| [src/__tests__/leave-overtime-inventory.test.ts](../../../../src/__tests__/leave-overtime-inventory.test.ts) | LEAVE | 10 | salon28-components0 |
| [src/__tests__/session-provider-config.test.tsx](../../../../src/__tests__/session-provider-config.test.tsx) | ID, ACC, ATT | 09, 10 | salon28-components0 |
| [src/app/api/appointments/__tests__/post-order.test.ts](../../../../src/app/api/appointments/__tests__/post-order.test.ts) | BOOK | 04 | salon28-components0 |
| [src/app/api/appointments/__tests__/service-center-only.test.ts](../../../../src/app/api/appointments/__tests__/service-center-only.test.ts) | BOOK | 02, 04 | setup02 |
| [src/app/api/commission-service-overrides/__tests__/salon-only.test.ts](../../../../src/app/api/commission-service-overrides/__tests__/salon-only.test.ts) | SALQA, REV | — | commissionUI08 |
| [src/app/api/salon-statements/__tests__/salon-only.test.ts](../../../../src/app/api/salon-statements/__tests__/salon-only.test.ts) | SALON, SALQA | 08 | commissionUI08 |
| [src/app/c/[slug]/__tests__/layout-leave-approver-routes.test.tsx](../../../../src/app/c/%5Bslug%5D/__tests__/layout-leave-approver-routes.test.tsx) | LEAVE | 10 | clock09leave10ui13 |
| [src/app/c/[slug]/__tests__/layout-tenant-binding.test.tsx](../../../../src/app/c/%5Bslug%5D/__tests__/layout-tenant-binding.test.tsx) | ATT | 09, 10, 13 | salon28-components0 |
| [src/app/c/[slug]/appointments/__tests__/create-flow.test.tsx](../../../../src/app/c/%5Bslug%5D/appointments/__tests__/create-flow.test.tsx) | BOOK | 04 | salon28-components0 |
| [src/app/c/[slug]/appointments/__tests__/page.test.tsx](../../../../src/app/c/%5Bslug%5D/appointments/__tests__/page.test.tsx) | BOOK | 04 | salon28-components0 |
| [src/app/c/[slug]/customers/__tests__/salon-labels.test.tsx](../../../../src/app/c/%5Bslug%5D/customers/__tests__/salon-labels.test.tsx) | CUS, SALQA | — | salon28-components0 |
| [src/app/c/[slug]/hr/__tests__/staff-i18n.test.tsx](../../../../src/app/c/%5Bslug%5D/hr/__tests__/staff-i18n.test.tsx) | HR, LANG | 03 | salon28-components0 |
| [src/app/c/[slug]/hr/staff-documents/__tests__/StaffFile.test.tsx](../../../../src/app/c/%5Bslug%5D/hr/staff-documents/__tests__/StaffFile.test.tsx) | HR | 03 | staff03gl12 |
| [src/app/c/[slug]/my/commissions/__tests__/layout.test.tsx](../../../../src/app/c/%5Bslug%5D/my/commissions/__tests__/layout.test.tsx) | COMM, REV | 07, 08 | salon28-components0 |
| [src/app/c/[slug]/pos/__tests__/cancel-return-deposit.test.ts](../../../../src/app/c/%5Bslug%5D/pos/__tests__/cancel-return-deposit.test.ts) | DEP | 05 | salon28-components0 |
| [src/app/c/[slug]/pos/__tests__/deposit-draft-reload.test.tsx](../../../../src/app/c/%5Bslug%5D/pos/__tests__/deposit-draft-reload.test.tsx) | DEP | 05 | salon28-components0 |
| [src/app/c/[slug]/pos/__tests__/held-sale-recall-deposit.test.tsx](../../../../src/app/c/%5Bslug%5D/pos/__tests__/held-sale-recall-deposit.test.tsx) | DEP | 05 | salon28-components0 |
| [src/app/c/[slug]/sales/__tests__/salon-labels.test.tsx](../../../../src/app/c/%5Bslug%5D/sales/__tests__/salon-labels.test.tsx) | SALQA | 06 | salon28-components0 |
| [src/app/c/[slug]/settings/commission-plans/[id]/__tests__/page.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/commission-plans/%5Bid%5D/__tests__/page.test.tsx) | BILL, COMM, REV | 07, 08 | salon28-components0 |
| [src/app/c/[slug]/settings/commission-plans/__tests__/page.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/commission-plans/__tests__/page.test.tsx) | BILL, COMM, REV | 07, 08 | salon28-components0 |
| [src/app/c/[slug]/settings/commissions/__tests__/layout.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/commissions/__tests__/layout.test.tsx) | COMM, REV | 07, 08 | salon28-components0 |
| [src/app/c/[slug]/settings/salon-statements/__tests__/page.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/salon-statements/__tests__/page.test.tsx) | SALON, SALQA | 08 | salon28-components0 |
| [src/app/c/[slug]/settings/salon-statements/__tests__/salon-4-6-export.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/salon-statements/__tests__/salon-4-6-export.test.tsx) | REPORT, SALON, SALQA | 08 | commissionUI08 |
| [src/app/c/[slug]/settings/salon-statements/__tests__/salon-4-6-prepare.test.tsx](../../../../src/app/c/%5Bslug%5D/settings/salon-statements/__tests__/salon-4-6-prepare.test.tsx) | SALON, SALQA | 08 | commissionUI08 |
| [src/app/c/[slug]/setup/_components/__tests__/SalonConfig.test.tsx](../../../../src/app/c/%5Bslug%5D/setup/_components/__tests__/SalonConfig.test.tsx) | ORG, SALQA | 01 | setup02 |
| [src/app/pay/[orderRef]/__tests__/public-payment-page.test.tsx](../../../../src/app/pay/%5BorderRef%5D/__tests__/public-payment-page.test.tsx) | DEP | 05 | salon28-components0 |
| [src/components/appointments/__tests__/BookingActions.deposit.test.tsx](../../../../src/components/appointments/__tests__/BookingActions.deposit.test.tsx) | DEP | 05 | salon28-components0 |
| [src/components/appointments/__tests__/BookingActions.test.tsx](../../../../src/components/appointments/__tests__/BookingActions.test.tsx) | BOOK | 04 | salon28-components0 |
| [src/components/appointments/__tests__/DepositCollection.test.tsx](../../../../src/components/appointments/__tests__/DepositCollection.test.tsx) | DEP | 05 | salon28-components0 |
| [src/components/appointments/__tests__/DepositLink.test.tsx](../../../../src/components/appointments/__tests__/DepositLink.test.tsx) | DEP | 05 | salon28-components0 |
| [src/components/appointments/__tests__/DepositRefund.test.tsx](../../../../src/components/appointments/__tests__/DepositRefund.test.tsx) | DEP | 05 | salon28-components0 |
| [src/components/appointments/__tests__/NoShowAttention.test.tsx](../../../../src/components/appointments/__tests__/NoShowAttention.test.tsx) | DEP | 05 | salon28-components1 |
| [src/components/appointments/__tests__/ServiceAppointments.test.tsx](../../../../src/components/appointments/__tests__/ServiceAppointments.test.tsx) | BOOK | 02, 04 | setup02 |
| [src/components/appointments/__tests__/ServiceDepositJourneys.test.tsx](../../../../src/components/appointments/__tests__/ServiceDepositJourneys.test.tsx) | DEP | 05 | depLocal |
| [src/components/appointments/__tests__/ServiceWaitlist.test.tsx](../../../../src/components/appointments/__tests__/ServiceWaitlist.test.tsx) | DEP, SALQA | 05 | salon28-components1 |
| [src/components/appointments/__tests__/navigation.test.tsx](../../../../src/components/appointments/__tests__/navigation.test.tsx) | BOOK | 04 | salon28-components1 |
| [src/components/attendance/__tests__/AttendanceArea.test.tsx](../../../../src/components/attendance/__tests__/AttendanceArea.test.tsx) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/components/attendance/__tests__/AttendanceAreaUnset.test.tsx](../../../../src/components/attendance/__tests__/AttendanceAreaUnset.test.tsx) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/components/attendance/__tests__/AttendanceClockOut.test.tsx](../../../../src/components/attendance/__tests__/AttendanceClockOut.test.tsx) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/components/attendance/__tests__/AttendanceDecoder.test.tsx](../../../../src/components/attendance/__tests__/AttendanceDecoder.test.tsx) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/components/attendance/__tests__/AttendanceDisplay.test.tsx](../../../../src/components/attendance/__tests__/AttendanceDisplay.test.tsx) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/components/attendance/__tests__/AttendanceManagerCorrection.test.tsx](../../../../src/components/attendance/__tests__/AttendanceManagerCorrection.test.tsx) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/components/attendance/__tests__/AttendanceNavigation.test.tsx](../../../../src/components/attendance/__tests__/AttendanceNavigation.test.tsx) | ATT, SALQA | 01, 09, 10, 13 | setup02, clock09leave10ui13 |
| [src/components/attendance/__tests__/AttendancePolicy.test.tsx](../../../../src/components/attendance/__tests__/AttendancePolicy.test.tsx) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/components/attendance/__tests__/AttendanceRecovery.test.tsx](../../../../src/components/attendance/__tests__/AttendanceRecovery.test.tsx) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/components/attendance/__tests__/AttendanceResults.test.tsx](../../../../src/components/attendance/__tests__/AttendanceResults.test.tsx) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/components/attendance/__tests__/AttendanceRoster.test.tsx](../../../../src/components/attendance/__tests__/AttendanceRoster.test.tsx) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/components/attendance/__tests__/AttendanceRotationSettings.test.tsx](../../../../src/components/attendance/__tests__/AttendanceRotationSettings.test.tsx) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/components/attendance/__tests__/AttendanceScanner.test.tsx](../../../../src/components/attendance/__tests__/AttendanceScanner.test.tsx) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/components/attendance/__tests__/AttendanceStatus.test.tsx](../../../../src/components/attendance/__tests__/AttendanceStatus.test.tsx) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/components/attendance/__tests__/PastCorrection.test.tsx](../../../../src/components/attendance/__tests__/PastCorrection.test.tsx) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/components/attendance/__tests__/presentation.test.ts](../../../../src/components/attendance/__tests__/presentation.test.ts) | ATT, SALQA | 09, 10 | — |
| [src/components/commissions/__tests__/errors.test.ts](../../../../src/components/commissions/__tests__/errors.test.ts) | COMM, REV | 07, 08 | salon28-components1 |
| [src/components/commissions/__tests__/payroll-allocation.test.tsx](../../../../src/components/commissions/__tests__/payroll-allocation.test.tsx) | COMM, PAYROLL, SALQA, REV | 07, 08, 11, 15 | comm78 |
| [src/components/commissions/__tests__/plan-body.test.ts](../../../../src/components/commissions/__tests__/plan-body.test.ts) | BILL, COMM, REV | 07, 08 | salon28-components1 |
| [src/components/commissions/__tests__/plan-form-dialog.percent.test.tsx](../../../../src/components/commissions/__tests__/plan-form-dialog.percent.test.tsx) | BILL, COMM, REV | 07, 08 | salon28-components1 |
| [src/components/commissions/__tests__/plan-percent-required.test.ts](../../../../src/components/commissions/__tests__/plan-percent-required.test.ts) | BILL, COMM, REV | 07, 08 | salon28-components1 |
| [src/components/commissions/__tests__/plan-rule-editor.test.tsx](../../../../src/components/commissions/__tests__/plan-rule-editor.test.tsx) | BILL, COMM, REV | 07, 08 | salon28-components1 |
| [src/components/commissions/__tests__/plan-scope.test.ts](../../../../src/components/commissions/__tests__/plan-scope.test.ts) | BILL, COMM, REV | 07, 08 | salon28-components1 |
| [src/components/commissions/__tests__/salon-4-6-approval.test.tsx](../../../../src/components/commissions/__tests__/salon-4-6-approval.test.tsx) | COMM, SALQA, REV | 07, 08 | commissionUI08 |
| [src/components/commissions/__tests__/salon-4-6-detail-pagination.test.tsx](../../../../src/components/commissions/__tests__/salon-4-6-detail-pagination.test.tsx) | COMM, SALQA, REV | 07, 08 | commissionUI08 |
| [src/components/commissions/__tests__/salon-4-6-detail-settlement.test.tsx](../../../../src/components/commissions/__tests__/salon-4-6-detail-settlement.test.tsx) | COMM, SALQA, REV | 07, 08 | commissionUI08 |
| [src/components/commissions/__tests__/salon-4-6-detail-status.test.tsx](../../../../src/components/commissions/__tests__/salon-4-6-detail-status.test.tsx) | COMM, SALQA, REV | 07, 08 | commissionUI08 |
| [src/components/commissions/__tests__/salon-4-6-settlement.test.tsx](../../../../src/components/commissions/__tests__/salon-4-6-settlement.test.tsx) | COMM, SALQA, REV | 07, 08 | commissionUI08 |
| [src/components/commissions/__tests__/salon-4-6-stale-answers.test.tsx](../../../../src/components/commissions/__tests__/salon-4-6-stale-answers.test.tsx) | COMM, SALQA, REV | 07, 08 | commissionUI08 |
| [src/components/commissions/__tests__/salon-4-6-statements-list.test.tsx](../../../../src/components/commissions/__tests__/salon-4-6-statements-list.test.tsx) | COMM, SALQA, REV | 07, 08 | commissionUI08 |
| [src/components/commissions/__tests__/salon-4-6-touch-targets.test.tsx](../../../../src/components/commissions/__tests__/salon-4-6-touch-targets.test.tsx) | COMM, SALQA, REV | 07, 08 | commissionUI08 |
| [src/components/commissions/__tests__/settlement-feedback.test.tsx](../../../../src/components/commissions/__tests__/settlement-feedback.test.tsx) | COMM, REV | 07, 08 | salon28-components1 |
| [src/components/landing/salon/__tests__/salon.math.test.ts](../../../../src/components/landing/salon/__tests__/salon.math.test.ts) | SALQA, WEB | — | salon28-components1 |
| [src/components/landing/salon/__tests__/salon.page.test.tsx](../../../../src/components/landing/salon/__tests__/salon.page.test.tsx) | SALQA, WEB | — | salon28-components1 |
| [src/components/leave/__tests__/LeaveAllowances.test.tsx](../../../../src/components/leave/__tests__/LeaveAllowances.test.tsx) | LEAVE | 10 | clock09leave10ui13 |
| [src/components/leave/__tests__/LeaveDecisions.test.tsx](../../../../src/components/leave/__tests__/LeaveDecisions.test.tsx) | LEAVE | 10 | clock09leave10ui13 |
| [src/components/leave/__tests__/MyLeave.test.tsx](../../../../src/components/leave/__tests__/MyLeave.test.tsx) | LEAVE | 10 | clock09leave10ui13 |
| [src/components/leave/__tests__/Overtime.test.tsx](../../../../src/components/leave/__tests__/Overtime.test.tsx) | LEAVE | 10 | clock09leave10ui13 |
| [src/components/leave/__tests__/PayrollPendingItems.test.tsx](../../../../src/components/leave/__tests__/PayrollPendingItems.test.tsx) | CAT, LEAVE, PAYROLL, SALQA | 10, 11 | clock09leave10ui13 |
| [src/components/leave/__tests__/PeriodFacts.test.tsx](../../../../src/components/leave/__tests__/PeriodFacts.test.tsx) | LEAVE | 10 | clock09leave10ui13 |
| [src/components/leave/__tests__/StationScreens.test.tsx](../../../../src/components/leave/__tests__/StationScreens.test.tsx) | LEAVE | 10 | clock09leave10ui13 |
| [src/components/modals/__tests__/CategoryFormModal.salon.test.tsx](../../../../src/components/modals/__tests__/CategoryFormModal.salon.test.tsx) | SALQA | — | salon28-components1 |
| [src/components/payroll/__tests__/Payslip.test.tsx](../../../../src/components/payroll/__tests__/Payslip.test.tsx) | PAYROLL, SALQA | 11 | payslips |
| [src/components/payroll/__tests__/Review.test.tsx](../../../../src/components/payroll/__tests__/Review.test.tsx) | PAYROLL, SALQA | 11 | salon28-components1 |
| [src/components/pos/__tests__/BookingDraft.test.tsx](../../../../src/components/pos/__tests__/BookingDraft.test.tsx) | ATT | 09, 10 | salon28-components1 |
| [src/components/pos/__tests__/DepositExcess.test.tsx](../../../../src/components/pos/__tests__/DepositExcess.test.tsx) | DEP | 05 | salon28-components1 |
| [src/components/pos/__tests__/POSPaymentModal.deposit.test.tsx](../../../../src/components/pos/__tests__/POSPaymentModal.deposit.test.tsx) | DEP | 05 | salon28-components1 |
| [src/components/pos/__tests__/ShiftStatus.test.tsx](../../../../src/components/pos/__tests__/ShiftStatus.test.tsx) | ATT | 09, 10 | clock09leave10ui13 |
| [src/components/ui/__tests__/document-viewer.test.tsx](../../../../src/components/ui/__tests__/document-viewer.test.tsx) | HR | 03 | salon28-components1 |
| [src/hooks/__tests__/useTerminology.salon.test.tsx](../../../../src/hooks/__tests__/useTerminology.salon.test.tsx) | SALQA | — | salon28-components1 |
| [src/i18n/__tests__/salon-copy.test.ts](../../../../src/i18n/__tests__/salon-copy.test.ts) | SALQA, LANG | — | salon28-components1 |
| [src/lib/__tests__/terminology-salon.test.ts](../../../../src/lib/__tests__/terminology-salon.test.ts) | SALQA | — | salon28-components1 |
| [src/lib/__tests__/terminology.salon.test.ts](../../../../src/lib/__tests__/terminology.salon.test.ts) | SALQA | — | salon28-components1 |
| [src/lib/appointments/__tests__/service-deposit-carbon-r4-unit.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-carbon-r4-unit.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-carbon-r5-unit.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-carbon-r5-unit.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-leftovers-unit.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-leftovers-unit.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-lock-order.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-lock-order.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-pg-target.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-pg-target.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/__tests__/service-deposit-route-error.test.ts](../../../../src/lib/appointments/__tests__/service-deposit-route-error.test.ts) | DEP | 05 | depLocal |
| [src/lib/appointments/booking/__tests__/foundation.test.ts](../../../../src/lib/appointments/booking/__tests__/foundation.test.ts) | BOOK | 04 | salon28-components1 |
| [src/lib/appointments/booking/__tests__/time.test.ts](../../../../src/lib/appointments/booking/__tests__/time.test.ts) | BOOK | 04 | salon28-components1 |
| [src/lib/appointments/booking/__tests__/timeout.test.ts](../../../../src/lib/appointments/booking/__tests__/timeout.test.ts) | BOOK | 04 | salon28-components2 |
| [src/lib/attendance/__tests__/location.test.ts](../../../../src/lib/attendance/__tests__/location.test.ts) | ATT, SALQA | 09, 10, 15 | clock09leave10ui13 |
| [src/lib/attendance/__tests__/privacy.test.ts](../../../../src/lib/attendance/__tests__/privacy.test.ts) | ATT, SALQA | 09, 10 | salon28-components2 |
| [src/lib/attendance/__tests__/punch-policy.test.ts](../../../../src/lib/attendance/__tests__/punch-policy.test.ts) | ATT, SALQA | 09, 10 | clock09leave10ui13 |
| [src/lib/attendance/__tests__/results.test.ts](../../../../src/lib/attendance/__tests__/results.test.ts) | ATT, SALQA | 09, 10 | salon28-components2 |
| [src/lib/attendance/__tests__/roster-time.test.ts](../../../../src/lib/attendance/__tests__/roster-time.test.ts) | ATT, SALQA | 09, 10 | salon28-components2 |
| [src/lib/attendance/__tests__/token.test.ts](../../../../src/lib/attendance/__tests__/token.test.ts) | ATT, SALQA | 09, 10 | salon28-components2 |
| [src/lib/attendance/test-support/__tests__/real-device-timing-evidence.test.ts](../../../../src/lib/attendance/test-support/__tests__/real-device-timing-evidence.test.ts) | ATT, SALQA | 09, 10 | payslips |
| [src/lib/commissions/__tests__/salon-4-6-csv.test.ts](../../../../src/lib/commissions/__tests__/salon-4-6-csv.test.ts) | COMM, SALQA, REV | 07, 08 | commissionUI08 |
| [src/lib/commissions/__tests__/salon-4-6-money.test.ts](../../../../src/lib/commissions/__tests__/salon-4-6-money.test.ts) | MONEY, COMM, SALQA, REV | 07, 08 | comm78 |
| [src/lib/commissions/engine/__tests__/coverage-accumulation.test.ts](../../../../src/lib/commissions/engine/__tests__/coverage-accumulation.test.ts) | COMM, REV | 07, 08 | comm78 |
| [src/lib/commissions/engine/__tests__/coverage-comparison.test.ts](../../../../src/lib/commissions/engine/__tests__/coverage-comparison.test.ts) | COMM, REV | 07, 08 | comm78 |
| [src/lib/commissions/engine/__tests__/d55-salon-plan.test.ts](../../../../src/lib/commissions/engine/__tests__/d55-salon-plan.test.ts) | BILL, COMM, SALQA, REV | 07, 08 | salon28-components2 |
| [src/lib/commissions/engine/__tests__/d55-salon-staff-plans.test.ts](../../../../src/lib/commissions/engine/__tests__/d55-salon-staff-plans.test.ts) | BILL, COMM, SALQA, REV | 07, 08 | salon28-components2 |
| [src/lib/commissions/engine/__tests__/d55-showcase-plans.test.ts](../../../../src/lib/commissions/engine/__tests__/d55-showcase-plans.test.ts) | BILL, COMM, REV | 07, 08 | salon28-components2 |
| [src/lib/commissions/engine/__tests__/engine-ii-matrix.test.ts](../../../../src/lib/commissions/engine/__tests__/engine-ii-matrix.test.ts) | COMM, REV | 07, 08 | salon28-components2 |
| [src/lib/commissions/engine/__tests__/engine-ii-packages.test.ts](../../../../src/lib/commissions/engine/__tests__/engine-ii-packages.test.ts) | COMM, REV | 07, 08 | salon28-components2 |
| [src/lib/commissions/engine/__tests__/engine-ii-period.test.ts](../../../../src/lib/commissions/engine/__tests__/engine-ii-period.test.ts) | COMM, REV | 07, 08 | comm78 |
| [src/lib/commissions/engine/__tests__/engine-ii-tiers.test.ts](../../../../src/lib/commissions/engine/__tests__/engine-ii-tiers.test.ts) | COMM, REV | 07, 08 | comm78 |
| [src/lib/commissions/engine/__tests__/engine-ii-transitions.test.ts](../../../../src/lib/commissions/engine/__tests__/engine-ii-transitions.test.ts) | COMM, REV | 07, 08 | comm78 |
| [src/lib/commissions/engine/__tests__/engine-ii-validation.test.ts](../../../../src/lib/commissions/engine/__tests__/engine-ii-validation.test.ts) | COMM, REV | 07, 08 | salon28-components2 |
| [src/lib/commissions/engine/__tests__/engine-ii-versions-salary.test.ts](../../../../src/lib/commissions/engine/__tests__/engine-ii-versions-salary.test.ts) | COMM, REV | 07, 08 | comm78 |
| [src/lib/commissions/engine/__tests__/invoice-discount.test.ts](../../../../src/lib/commissions/engine/__tests__/invoice-discount.test.ts) | COMM, REV | 06, 07, 08 | comm78, discount-pos3 |
| [src/lib/commissions/engine/__tests__/line-commission.test.ts](../../../../src/lib/commissions/engine/__tests__/line-commission.test.ts) | COMM, REV | 07, 08 | comm78 |
| [src/lib/commissions/engine/__tests__/line-order-and-shares.test.ts](../../../../src/lib/commissions/engine/__tests__/line-order-and-shares.test.ts) | COMM, REV | 07, 08 | comm78 |
| [src/lib/commissions/engine/__tests__/line-sequence.test.ts](../../../../src/lib/commissions/engine/__tests__/line-sequence.test.ts) | COMM, REV | 07, 08 | comm78 |
| [src/lib/commissions/engine/__tests__/marginal-tiers.test.ts](../../../../src/lib/commissions/engine/__tests__/marginal-tiers.test.ts) | COMM, REV | 07, 08 | comm78 |
| [src/lib/commissions/engine/__tests__/period-input-assembly.test.ts](../../../../src/lib/commissions/engine/__tests__/period-input-assembly.test.ts) | COMM, REV | 07, 08 | comm78 |
| [src/lib/commissions/engine/__tests__/plan-commissionable-lines.test.ts](../../../../src/lib/commissions/engine/__tests__/plan-commissionable-lines.test.ts) | BILL, COMM, REV | 07, 08 | comm78 |
| [src/lib/commissions/engine/__tests__/plan-wire.test.ts](../../../../src/lib/commissions/engine/__tests__/plan-wire.test.ts) | BILL, COMM, REV | 07, 08 | salon28-components2 |
| [src/lib/commissions/engine/__tests__/posting-basis.test.ts](../../../../src/lib/commissions/engine/__tests__/posting-basis.test.ts) | GL, COMM, REV | 07, 08 | comm78, discount-pos3 |
| [src/lib/commissions/engine/__tests__/service-rule.test.ts](../../../../src/lib/commissions/engine/__tests__/service-rule.test.ts) | COMM, REV | 02, 07, 08 | setup02, comm78 |
| [src/lib/commissions/engine/__tests__/validation-exports.test.ts](../../../../src/lib/commissions/engine/__tests__/validation-exports.test.ts) | REPORT, COMM, REV | 07, 08 | salon28-components2 |
| [src/lib/leave/__tests__/calendar.test.ts](../../../../src/lib/leave/__tests__/calendar.test.ts) | LEAVE | 10 | salon28-components2 |
| [src/lib/leave/__tests__/overtime.test.ts](../../../../src/lib/leave/__tests__/overtime.test.ts) | LEAVE | 10 | salon28-components2 |
| [src/lib/navigation/__tests__/leave-overtime-sidebar.test.ts](../../../../src/lib/navigation/__tests__/leave-overtime-sidebar.test.ts) | LEAVE | 10 | salon28-components2 |
| [src/lib/navigation/__tests__/module-sidebar.my-commissions.test.ts](../../../../src/lib/navigation/__tests__/module-sidebar.my-commissions.test.ts) | COMM, REV | 07, 08 | salon28-components2 |
| [src/lib/navigation/__tests__/module-sidebar.salon-only.test.ts](../../../../src/lib/navigation/__tests__/module-sidebar.salon-only.test.ts) | SALQA | 01, 13 | setup02, clock09leave10ui13 |
| [src/lib/navigation/__tests__/module-sidebar.salon.test.ts](../../../../src/lib/navigation/__tests__/module-sidebar.salon.test.ts) | SALQA | 01, 13 | setup02, clock09leave10ui13 |
| [src/lib/navigation/__tests__/module-sidebar.settings-commissions.test.ts](../../../../src/lib/navigation/__tests__/module-sidebar.settings-commissions.test.ts) | COMM, REV | 07, 08 | salon28-components2 |
| [src/lib/navigation/__tests__/salon-4-6-navigation.test.ts](../../../../src/lib/navigation/__tests__/salon-4-6-navigation.test.ts) | SALQA | 01, 13 | setup02, clock09leave10ui13 |
| [src/lib/navigation/__tests__/staff-documents.test.ts](../../../../src/lib/navigation/__tests__/staff-documents.test.ts) | HR | 01, 03 | setup02 |
| [src/lib/payroll/__tests__/compute-salary-slip-proration.test.ts](../../../../src/lib/payroll/__tests__/compute-salary-slip-proration.test.ts) | PAYROLL, SALQA | 11 | payslips |
| [src/lib/payroll/__tests__/compute-salary-slip.money.test.ts](../../../../src/lib/payroll/__tests__/compute-salary-slip.money.test.ts) | MONEY, PAYROLL, SALQA | 11 | payslips |
| [src/lib/payroll/__tests__/compute-salary-slip.test.ts](../../../../src/lib/payroll/__tests__/compute-salary-slip.test.ts) | PAYROLL, SALQA | 11 | payslips |
| [src/lib/payroll/__tests__/formula-engine.test.ts](../../../../src/lib/payroll/__tests__/formula-engine.test.ts) | PAYROLL, SALQA | 11 | salon28-components2 |
| [src/lib/payroll/__tests__/monthly.test.ts](../../../../src/lib/payroll/__tests__/monthly.test.ts) | PAYROLL, SALQA | 11 | salon28-components2 |
| [src/lib/staff-documents/__tests__/expiry.test.ts](../../../../src/lib/staff-documents/__tests__/expiry.test.ts) | BATCH, HR | 03 | staff03gl12 |
| [src/lib/staff-documents/__tests__/lifecycle.test.ts](../../../../src/lib/staff-documents/__tests__/lifecycle.test.ts) | HR | 03 | salon28-components2 |
| [src/lib/staff-documents/__tests__/release.test.ts](../../../../src/lib/staff-documents/__tests__/release.test.ts) | HR | 03 | salon28-components2 |
| [src/lib/staff-documents/__tests__/upload-validation.test.ts](../../../../src/lib/staff-documents/__tests__/upload-validation.test.ts) | HR | 03 | staff03gl12 |
| [src/lib/validation/schemas/__tests__/commission-plan-percent.test.ts](../../../../src/lib/validation/schemas/__tests__/commission-plan-percent.test.ts) | BILL, COMM, REV | 07, 08 | salon28-components2 |
| [src/lib/validation/schemas/__tests__/payment-deposit-schema.test.ts](../../../../src/lib/validation/schemas/__tests__/payment-deposit-schema.test.ts) | DEP | 05 | salon28-components2 |
| [src/lib/payroll/__tests__/payslip-selection.test.ts](../../../../src/lib/payroll/__tests__/payslip-selection.test.ts) | PAYROLL, SALQA | 11 | payslips |

</details>

Additional lead — [src/app/api/__tests__/credit-overpay-receivable.pglite.test.ts](../../../../src/app/api/__tests__/credit-overpay-receivable.pglite.test.ts)

<a id="api"></a>
## API contracts to inspect

Use the mapped handler and its actual caller. Check tenant and permission scope, validation, payload, idempotency and persisted effects. Guard names are static leads. Do not exercise these endpoints against live company data.


<details>
<summary>102 source handlers</summary>

| Source route | Methods | Packages | Guard leads |
|---|---|---|---|
| [/api/appointments/&#91;id&#93;](../../../../src/app/api/appointments/%5Bid%5D/route.ts) | DELETE, GET, PUT | BOOK | assertRowFoundInScope, auth, requireBranchAccess, withTenant, withTenantTransaction |
| [/api/appointments/check-conflicts](../../../../src/app/api/appointments/check-conflicts/route.ts) | POST | BOOK | withTenant |
| [/api/appointments/check-customer](../../../../src/app/api/appointments/check-customer/route.ts) | POST | BOOK | withTenant |
| [/api/appointments](../../../../src/app/api/appointments/route.ts) | GET, POST | BOOK | auth, requireBranchAccess, requireQuota, withTenant, withTenantTransaction |
| [/api/attendance/area](../../../../src/app/api/attendance/area/route.ts) | GET, PUT | ATT, SALQA | withTenantTransaction |
| [/api/attendance/clock](../../../../src/app/api/attendance/clock/route.ts) | POST | ATT, SALQA | withTenantTransaction |
| [/api/attendance/display-token](../../../../src/app/api/attendance/display-token/route.ts) | POST | ATT, SALQA | requireBranchAccess, withTenantTransaction |
| [/api/attendance/manager-correction](../../../../src/app/api/attendance/manager-correction/route.ts) | GET, POST | ATT, SALQA | withTenantTransaction |
| [/api/attendance/past-corrections/preview](../../../../src/app/api/attendance/past-corrections/preview/route.ts) | POST | ATT, SALQA | withTenantTransaction |
| [/api/attendance/past-corrections](../../../../src/app/api/attendance/past-corrections/route.ts) | GET, POST | ATT, SALQA | withTenantTransaction |
| [/api/attendance/past-grants](../../../../src/app/api/attendance/past-grants/route.ts) | GET, PUT | ATT, SALQA | requireCompanyScreen, withTenantTransaction |
| [/api/attendance/policy](../../../../src/app/api/attendance/policy/route.ts) | GET, PUT | ATT, SALQA | requireCompanyScreen, withTenantTransaction |
| [/api/attendance/results](../../../../src/app/api/attendance/results/route.ts) | GET | ATT, SALQA | withTenantTransaction |
| [/api/attendance/roster/preview](../../../../src/app/api/attendance/roster/preview/route.ts) | POST | ATT, SALQA | withTenantTransaction |
| [/api/attendance/roster](../../../../src/app/api/attendance/roster/route.ts) | GET, POST | ATT, SALQA | withTenantTransaction |
| [/api/attendance/settings](../../../../src/app/api/attendance/settings/route.ts) | GET, PUT | ATT, SALQA | withTenantTransaction |
| [/api/attendance/shifts](../../../../src/app/api/attendance/shifts/route.ts) | GET, PUT | ATT, SALQA | withTenantTransaction |
| [/api/commission-payouts/&#91;id&#93;](../../../../src/app/api/commission-payouts/%5Bid%5D/route.ts) | GET, PUT | COMM | auth, requireCompanyScreen, requireNonSalonBusinessType, requirePermission, withTenant |
| [/api/commission-payouts/options](../../../../src/app/api/commission-payouts/options/route.ts) | GET | COMM | auth, requireCompanyScreen, requireNonSalonBusinessType, requirePermission, withTenant |
| [/api/commission-payouts](../../../../src/app/api/commission-payouts/route.ts) | GET, POST | COMM | auth, requireCompanyScreen, requireNonSalonBusinessType, requirePermission, requireQuota, withTenant |
| [/api/commission-plan-versions/&#91;id&#93;](../../../../src/app/api/commission-plan-versions/%5Bid%5D/route.ts) | GET | BILL, COMM | auth, requireCompanyScreen, requirePermission, requireSalonBusinessType, withTenant |
| [/api/commission-plans/&#91;id&#93;](../../../../src/app/api/commission-plans/%5Bid%5D/route.ts) | DELETE, GET, PUT | BILL, COMM | auth, requireCompanyScreen, requirePermission, requireSalonBusinessType, withTenant |
| [/api/commission-plans/&#91;id&#93;/versions/apply-all](../../../../src/app/api/commission-plans/%5Bid%5D/versions/apply-all/route.ts) | POST | BILL, COMM | auth, requireCompanyScreen, requirePermission, requireSalonBusinessType, withTenant |
| [/api/commission-plans/&#91;id&#93;/versions](../../../../src/app/api/commission-plans/%5Bid%5D/versions/route.ts) | GET, POST | BILL, COMM | auth, requireCompanyScreen, requirePermission, requireSalonBusinessType, withTenant |
| [/api/commission-plans](../../../../src/app/api/commission-plans/route.ts) | GET, POST | BILL, COMM | auth, requireCompanyScreen, requirePermission, requireSalonBusinessType, withTenant |
| [/api/commission-plans/staff-options](../../../../src/app/api/commission-plans/staff-options/route.ts) | GET | BILL, COMM | auth, requireCompanyScreen, requirePermission, requireSalonBusinessType, withTenant |
| [/api/commission-rates/&#91;id&#93;](../../../../src/app/api/commission-rates/%5Bid%5D/route.ts) | DELETE, GET, PUT | COMM | auth, requireCompanyScreen, requireNonSalonBusinessType, requirePermission, withTenant |
| [/api/commission-rates/matrix](../../../../src/app/api/commission-rates/matrix/route.ts) | GET, PUT | COMM | auth, requireCompanyScreen, requireNonSalonBusinessType, requirePermission, withTenant, withTenantTransaction |
| [/api/commission-rates](../../../../src/app/api/commission-rates/route.ts) | GET, POST | COMM | auth, requireCompanyScreen, requireNonSalonBusinessType, requirePermission, requireQuota, withTenant |
| [/api/commission-service-overrides/&#91;id&#93;](../../../../src/app/api/commission-service-overrides/%5Bid%5D/route.ts) | DELETE | COMM | auth, requireCompanyScreen, requirePermission, requireSalonBusinessType, withTenant |
| [/api/commission-service-overrides](../../../../src/app/api/commission-service-overrides/route.ts) | GET, POST | COMM | auth, requireCompanyScreen, requirePermission, requireSalonBusinessType, withTenant |
| [/api/commissions/&#91;id&#93;](../../../../src/app/api/commissions/%5Bid%5D/route.ts) | GET, PUT | COMM | assertRowFoundInScope, auth, requireNonSalonBusinessType, requirePermission, withTenant |
| [/api/commissions/calculate](../../../../src/app/api/commissions/calculate/route.ts) | POST | COMM | auth, requireCompanyScreen, requireNonSalonBusinessType, requirePermission, requireQuota, withTenant |
| [/api/commissions](../../../../src/app/api/commissions/route.ts) | GET | COMM | auth, requireNonSalonBusinessType, requirePermission, withTenant |
| [/api/employee-advances/&#91;id&#93;/approve](../../../../src/app/api/employee-advances/%5Bid%5D/approve/route.ts) | POST | HR | auth, requireCompanyScreen, requirePermission, requireQuota, withTenant |
| [/api/employee-advances/&#91;id&#93;/cancel](../../../../src/app/api/employee-advances/%5Bid%5D/cancel/route.ts) | POST | HR | auth, requireCompanyScreen, requirePermission, requireQuota, withTenantTransaction |
| [/api/employee-advances/&#91;id&#93;/disburse](../../../../src/app/api/employee-advances/%5Bid%5D/disburse/route.ts) | POST | HR | auth, requireCompanyScreen, requirePermission, requireQuota, withTenantTransaction |
| [/api/employee-advances/&#91;id&#93;](../../../../src/app/api/employee-advances/%5Bid%5D/route.ts) | GET, PUT | HR | auth, requireCompanyScreen, requirePermission, withTenant |
| [/api/employee-advances](../../../../src/app/api/employee-advances/route.ts) | GET, POST | HR | auth, requireCompanyScreen, requirePermission, requireQuota, withTenant |
| [/api/employee-profiles/&#91;id&#93;](../../../../src/app/api/employee-profiles/%5Bid%5D/route.ts) | DELETE, GET, PUT | HR, FILE | auth, requireCompanyScreen, requirePermission, withTenant |
| [/api/employee-profiles](../../../../src/app/api/employee-profiles/route.ts) | GET, POST | HR, FILE | auth, requireCompanyScreen, requirePermission, requireQuota, withTenant |
| [/api/hr/staff-documents/&#91;userId&#93;/&#91;documentId&#93;/download](../../../../src/app/api/hr/staff-documents/%5BuserId%5D/%5BdocumentId%5D/download/route.ts) | GET | HR | requireCompanyScreen, withAuthTenant |
| [/api/hr/staff-documents/&#91;userId&#93;/&#91;documentId&#93;](../../../../src/app/api/hr/staff-documents/%5BuserId%5D/%5BdocumentId%5D/route.ts) | DELETE | HR | requireCompanyScreen, withAuthTenant, withAuthTenantTransaction |
| [/api/hr/staff-documents/&#91;userId&#93;](../../../../src/app/api/hr/staff-documents/%5BuserId%5D/route.ts) | GET | HR | requireCompanyScreen, withAuthTenant |
| [/api/hr/staff-documents/&#91;userId&#93;/upload](../../../../src/app/api/hr/staff-documents/%5BuserId%5D/upload/route.ts) | POST | HR | requireCompanyScreen, withAuthTenant, withAuthTenantTransaction |
| [/api/hr/staff-documents](../../../../src/app/api/hr/staff-documents/route.ts) | GET | HR | requireCompanyScreen, withAuthTenant |
| [/api/leave/allowances/&#91;id&#93;/adjustments](../../../../src/app/api/leave/allowances/%5Bid%5D/adjustments/route.ts) | POST | LEAVE | requireCompanyScreen, withTenantTransaction |
| [/api/leave/allowances](../../../../src/app/api/leave/allowances/route.ts) | GET, POST | LEAVE | requireCompanyScreen, withTenantTransaction |
| [/api/leave/approval-grants](../../../../src/app/api/leave/approval-grants/route.ts) | GET, PUT | LEAVE | requireCompanyScreen, withTenantTransaction |
| [/api/leave/overtime/&#91;occurrenceId&#93;/decision](../../../../src/app/api/leave/overtime/%5BoccurrenceId%5D/decision/route.ts) | POST | LEAVE | withTenantTransaction |
| [/api/leave/overtime](../../../../src/app/api/leave/overtime/route.ts) | GET | LEAVE | withTenantTransaction |
| [/api/leave/period](../../../../src/app/api/leave/period/route.ts) | GET | LEAVE | withTenantTransaction |
| [/api/leave/requests/&#91;id&#93;/decision](../../../../src/app/api/leave/requests/%5Bid%5D/decision/route.ts) | POST | LEAVE | withTenantTransaction |
| [/api/leave/requests/&#91;id&#93;](../../../../src/app/api/leave/requests/%5Bid%5D/route.ts) | GET | LEAVE | withTenantTransaction |
| [/api/leave/requests](../../../../src/app/api/leave/requests/route.ts) | GET | LEAVE | withTenantTransaction |
| [/api/leave/types/&#91;id&#93;/retire](../../../../src/app/api/leave/types/%5Bid%5D/retire/route.ts) | POST | LEAVE | requireCompanyScreen, withTenantTransaction |
| [/api/leave/types](../../../../src/app/api/leave/types/route.ts) | GET, POST | LEAVE | requireCompanyScreen, withTenantTransaction |
| [/api/my/advances](../../../../src/app/api/my/advances/route.ts) | GET, POST | HR | auth, requirePermission, requireQuota, withTenant |
| [/api/my/attendance/navigation](../../../../src/app/api/my/attendance/navigation/route.ts) | GET | ATT, SALQA | withTenantTransaction |
| [/api/my/attendance/results](../../../../src/app/api/my/attendance/results/route.ts) | GET | ATT, SALQA | withTenantTransaction |
| [/api/my/attendance/roster](../../../../src/app/api/my/attendance/roster/route.ts) | GET | ATT, SALQA | withTenantTransaction |
| [/api/my/attendance](../../../../src/app/api/my/attendance/route.ts) | GET | ATT, SALQA | withTenantTransaction |
| [/api/my/commissions](../../../../src/app/api/my/commissions/route.ts) | GET | COMM | auth, requireNonSalonBusinessType, requirePermission, withTenant |
| [/api/my/leave/&#91;id&#93;/withdraw](../../../../src/app/api/my/leave/%5Bid%5D/withdraw/route.ts) | POST | LEAVE | withTenantTransaction |
| [/api/my/leave/balances](../../../../src/app/api/my/leave/balances/route.ts) | GET | LEAVE | withTenantTransaction |
| [/api/my/leave/overtime](../../../../src/app/api/my/leave/overtime/route.ts) | GET | LEAVE | withTenantTransaction |
| [/api/my/leave/preview](../../../../src/app/api/my/leave/preview/route.ts) | POST | LEAVE | withTenantTransaction |
| [/api/my/leave](../../../../src/app/api/my/leave/route.ts) | GET, POST | LEAVE | withTenantTransaction |
| [/api/my/salary-slips/&#91;id&#93;/pdf](../../../../src/app/api/my/salary-slips/%5Bid%5D/pdf/route.ts) | GET | PAYROLL | auth, requirePermission, withTenant |
| [/api/my/salary-slips/&#91;id&#93;](../../../../src/app/api/my/salary-slips/%5Bid%5D/route.ts) | GET | PAYROLL | auth, requirePermission, withTenant |
| [/api/my/salary-slips](../../../../src/app/api/my/salary-slips/route.ts) | GET | PAYROLL | auth, requirePermission, withTenant |
| [/api/my/scope](../../../../src/app/api/my/scope/route.ts) | GET | HR | auth, withTenant |
| [/api/payroll-runs/&#91;id&#93;/cancel](../../../../src/app/api/payroll-runs/%5Bid%5D/cancel/route.ts) | POST | PAYROLL, SALQA | auth, requireCompanyScreen, requireFreshPayrollAuthorityWithScope, requirePermission, requireQuota, withTenant, withTenantTransaction |
| [/api/payroll-runs/&#91;id&#93;/pending-items](../../../../src/app/api/payroll-runs/%5Bid%5D/pending-items/route.ts) | GET | CAT, VAR, PAYROLL, SALQA | auth, requireCompanyScreen, requireFreshPermission, withTenantTransaction |
| [/api/payroll-runs/&#91;id&#93;/process](../../../../src/app/api/payroll-runs/%5Bid%5D/process/route.ts) | POST | PAYROLL, SALQA | auth, requireCompanyScreen, requireFreshPayrollAuthorityWithScope, requirePermission, requireQuota, withTenant, withTenantTransaction |
| [/api/payroll-runs/&#91;id&#93;/review](../../../../src/app/api/payroll-runs/%5Bid%5D/review/route.ts) | POST | PAYROLL, SALQA | auth, requireCompanyScreen, requirePermission, requireQuota, withTenant |
| [/api/payroll-runs/&#91;id&#93;](../../../../src/app/api/payroll-runs/%5Bid%5D/route.ts) | GET | PAYROLL, SALQA | auth, requireCompanyScreen, requirePermission, withTenant |
| [/api/payroll-runs](../../../../src/app/api/payroll-runs/route.ts) | GET, POST | PAYROLL, SALQA | auth, requireCompanyScreen, requireFreshPayrollAuthorityWithScope, requirePermission, requireQuota, withTenant, withTenantTransaction |
| [/api/salary-components/&#91;id&#93;](../../../../src/app/api/salary-components/%5Bid%5D/route.ts) | DELETE, GET, PUT | PAYROLL | auth, requireCompanyScreen, requirePermission, withTenant |
| [/api/salary-components](../../../../src/app/api/salary-components/route.ts) | GET, POST | PAYROLL | auth, requireCompanyScreen, requirePermission, requireQuota, withTenant |
| [/api/salary-slips/&#91;id&#93;/cancel](../../../../src/app/api/salary-slips/%5Bid%5D/cancel/route.ts) | POST | PAYROLL | auth, requireCompanyScreen, requireFreshPayrollAuthorityWithScope, requirePermission, requireQuota, withTenant, withTenantTransaction |
| [/api/salary-slips/&#91;id&#93;/pdf](../../../../src/app/api/salary-slips/%5Bid%5D/pdf/route.ts) | GET | PAYROLL | auth, requireCompanyScreen, requireFreshPermission, requirePermission, withTenant |
| [/api/salary-slips/&#91;id&#93;](../../../../src/app/api/salary-slips/%5Bid%5D/route.ts) | GET, PUT | PAYROLL | auth, requireCompanyScreen, requireFreshPayrollAuthorityWithScope, requirePermission, withTenant |
| [/api/salary-slips/&#91;id&#93;/submit](../../../../src/app/api/salary-slips/%5Bid%5D/submit/route.ts) | POST | PAYROLL | auth, requireCompanyScreen, requireFreshPayrollAuthorityWithScope, requirePermission, requireQuota, withTenant, withTenantTransaction |
| [/api/salary-slips/options](../../../../src/app/api/salary-slips/options/route.ts) | GET | PAYROLL | auth, requireCompanyScreen, requireFreshPayrollAuthorityWithScope, requirePermission, withTenant |
| [/api/salary-slips](../../../../src/app/api/salary-slips/route.ts) | GET, POST | PAYROLL | auth, requireCompanyScreen, requireFreshPayrollAuthorityWithScope, requirePermission, requireQuota, withTenant, withTenantTransaction |
| [/api/salary-structures/&#91;id&#93;](../../../../src/app/api/salary-structures/%5Bid%5D/route.ts) | DELETE, GET, PUT | PAYROLL | auth, requireCompanyScreen, requirePermission, withTenant |
| [/api/salary-structures](../../../../src/app/api/salary-structures/route.ts) | GET, POST | PAYROLL | auth, requireCompanyScreen, requirePermission, requireQuota, withTenant |
| [/api/salon-statements/&#91;id&#93;/approve](../../../../src/app/api/salon-statements/%5Bid%5D/approve/route.ts) | POST | SALON, SALQA | auth, requireCompanyScreen, requireSalonBusinessType, withTenant |
| [/api/salon-statements/&#91;id&#93;/export](../../../../src/app/api/salon-statements/%5Bid%5D/export/route.ts) | GET | REPORT, SALON, SALQA, DATA | auth, requireCompanyScreen, requireSalonBusinessType, withTenant |
| [/api/salon-statements/&#91;id&#93;/pay](../../../../src/app/api/salon-statements/%5Bid%5D/pay/route.ts) | POST | SALON, SALQA | auth, requireCompanyScreen, requireSalonBusinessType, withTenant |
| [/api/salon-statements/&#91;id&#93;](../../../../src/app/api/salon-statements/%5Bid%5D/route.ts) | GET | SALON, SALQA | auth, requireCompanyScreen, requireSalonBusinessType, withTenant |
| [/api/salon-statements/payable](../../../../src/app/api/salon-statements/payable/route.ts) | GET | SALON, SALQA | auth, requireCompanyScreen, requireSalonBusinessType, withTenant |
| [/api/salon-statements](../../../../src/app/api/salon-statements/route.ts) | GET, POST | SALON, SALQA | auth, requireCompanyScreen, requireSalonBusinessType, withTenant |
| [/api/salon-statements/staff](../../../../src/app/api/salon-statements/staff/route.ts) | GET | SALON, SALQA | auth, requireCompanyScreen, requireSalonBusinessType, withTenant |
| [/api/service-appointments/&#91;id&#93;/deposit](../../../../src/app/api/service-appointments/%5Bid%5D/deposit/route.ts) | GET, PUT | AUTO, DEP | auth, withTenant |
| [/api/service-appointments](../../../../src/app/api/service-appointments/route.ts) | GET, POST | BOOK, AUTO, SALQA | auth, withTenant |
| [/api/service-appointments/waitlist/&#91;entryId&#93;/message](../../../../src/app/api/service-appointments/waitlist/%5BentryId%5D/message/route.ts) | POST | DEP, SALQA, AUTO | auth, withTenant |
| [/api/service-appointments/waitlist/&#91;entryId&#93;/promote](../../../../src/app/api/service-appointments/waitlist/%5BentryId%5D/promote/route.ts) | POST | DEP, SALQA, AUTO | auth, withTenant |
| [/api/service-appointments/waitlist/matches](../../../../src/app/api/service-appointments/waitlist/matches/route.ts) | GET | DEP, SALQA, AUTO | auth, withTenant |
| [/api/service-appointments/waitlist](../../../../src/app/api/service-appointments/waitlist/route.ts) | GET, POST, PUT | DEP, SALQA, AUTO | auth, withTenant |
| [/api/vehicles/&#91;id&#93;/appointments](../../../../src/app/api/vehicles/%5Bid%5D/appointments/route.ts) | GET | BOOK | auth, requirePermission, requireServiceCenterBusinessType, withTenant |

</details>

<a id="runs"></a>
## Run ledger at capture

Read the [test ledger](SALON-TESTING.md) for the harness and original heads. For local patches the Git parent is shown. Failures, controls, reruns and overlapping batches are preserved separately. Never sum these rows into coverage. The 46-case native adapter overlaps the credit suite.

| Run | Revision / context | Paths | Passed | Failed | Pending |
|---|---|---:|---:|---:|---:|
| booking | see ledger  | 3 | 8 | 29 | 0 |
| bookingFixed | see ledger  | 3 | 37 | 0 | 0 |
| negative | see ledger  | 1 | 1 | 0 | 0 |
| restored | see ledger  | 1 | 8 | 0 | 0 |
| deposit | see ledger  | 8 | 47 | 0 | 0 |
| period | see ledger  | 1 | 5 | 0 | 0 |
| SALON413 | see ledger  | 4 | 38 | 0 | 0 |
| SALON49 | see ledger  | 3 | 78 | 7 | 0 |
| leaveFixed | see ledger  | 3 | 85 | 0 | 0 |
| SALON46 | see ledger  | 5 | 0 | 10 | 0 |
| SALON46migrated | see ledger  | 5 | 10 | 0 | 0 |
| giftRed | see ledger  | 1 | 26 | 1 | 0 |
| depLocal | af00b109dc  | 32 | 250 | 0 | 0 |
| payslips | af00b109dc  | 7 | 98 | 0 | 0 |
| checkoutExact | af00b109dc  | 1 | 6 | 0 | 0 |
| salesExact | af00b109dc  | 11 | 110 | 0 | 0 |
| commissionUI08 | 56d90481fa  | 15 | 179 | 0 | 0 |
| setup02 | 56d90481fa  | 19 | 197 | 0 | 0 |
| setupServiceAccess | 56d90481fa  | 10 | 75 | 0 | 0 |
| staff03gl12 | 56d90481fa  | 20 | 312 | 0 | 0 |
| salesR4 | 56d90481fa  | 17 | 181 | 0 | 0 |
| r4-finalUTC | 56d90481fa  | 1 | 40 | 0 | 0 |
| giftPgCheckoutR4 | 56d90481fa  | 1 | 6 | 0 | 0 |
| comm78 | 56d90481fa  | 31 | 415 | 0 | 0 |
| clock09leave10ui13 | 56d90481fa  | 38 | 317 | 0 | 0 |
| gl12gift56 | 56d90481fa  | 6 | 15 | 0 | 0 |
| f5round2 | d23c3d3324  | 4 | 28 | 0 | 0 |
| payF5round2 | d23c3d3324  | 4 | 52 | 0 | 0 |
| voidsalon | d23c3d3324  | 1 | 2 | 0 | 0 |
| salon28-components0 | 56d90481fa  | 24 | 143 | 0 | 0 |
| salon28-components1 | 56d90481fa  | 24 | 307 | 0 | 0 |
| salon28-components2 | 56d90481fa  | 24 | 522 | 0 | 0 |
| salon28-hr0 | 56d90481fa  | 12 | 52 | 0 | 0 |
| salon28-hr1 | 56d90481fa  | 12 | 100 | 0 | 0 |
| salon28-hr2 | 56d90481fa  | 12 | 57 | 0 | 0 |
| salon28-hr3 | 56d90481fa  | 12 | 66 | 0 | 0 |
| salon28-hr4 | 56d90481fa  | 12 | 156 | 0 | 0 |
| salon28-hr5 | 56d90481fa  | 2 | 53 | 0 | 0 |
| salon28-sale0 | 56d90481fa  | 12 | 125 | 0 | 0 |
| salon28-sale1 | 56d90481fa  | 12 | 158 | 0 | 0 |
| salon28-sale2 | 56d90481fa  | 11 | 99 | 0 | 0 |
| discount-pos3 | 56d90481fa PM local edits on base SHA, not a clean commit | 17 | 308 | 0 | 0 |
| discount-gift5 | 56d90481fa PM local edits on base SHA, not a clean commit | 4 | 106 | 0 | 0 |
| discount-linked2 | 56d90481fa PM local edits on base SHA, not a clean commit | 12 | 159 | 0 | 0 |
| discount-pgcurrent | 56d90481fa PM local edits on base SHA, not a clean commit | 2 | 21 | 1 | 0 |
| discount-pgoriginal2 | 56d90481fa branch export with import remap | 1 | 15 | 1 | 0 |

[Back to start](#start) · [Existing plan](SALON-MASTER-PLAN.md) · [Route inventory](SALON-ROUTES.md) · [Current tasks](SALON-TASKS.md) · [Historical evidence](evidence/README.md)
