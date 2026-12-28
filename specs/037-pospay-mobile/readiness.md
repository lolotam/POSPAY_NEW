# PosPay Mobile — 037 readiness

**2026-12-27 · mobile/pospay-app · Heavy · local work only**

The owner requested the Capacitor revision and direct, parallel implementation after Spec Kit. On 2026-12-28 the owner authorized publication of the final tested, release-signed Android APK and SHA-256 to `lolotam/POSPAY_NEW` after Android gates pass. This does not authorize debug/QA uploads, new signing keys, iOS publication, spend or production changes. Do not treat a checked planning item as product verification.

## Android prerelease authorization — 2026-12-28

The active target is a working GitHub prerelease of the isolated Android demo only. The dedicated service and verified App Links share the demo host api.pospay.systems. Use only pospay_android_demo, with no production accounts, sales, email or payment processing. The integration branch is release/037-android-beta; main auto-deploys and is not the merge target. Final hardware acceptance and iOS are deferred, not passed.

| Beta milestone | Evidence status |
| --- | --- |
| Phase 1 · T1–T3 | In progress. The environment coordinator reported an isolated SQL run applying 193 migrations and provisioning a separate store and branch for each of two owners. Under `app_user` the check returned one local user, one local branch and zero rows from the other company. This does not certify deployed connectivity or Android onboarding. |
| Phase 2 · T4–T5 | Pending Phase 1. |
| Phase 3 · T6–T7 | Pending verified sale, release signing, emulator checks and download verification. |

## Design and test ownership

- Scope: [spec](spec.md), [plan](plan.md), [tasks](tasks.md), [foundation protocol](contracts/mobile.md#foundation-protocol-037-a). The owner interview resolved product scope; the new stack supersedes custom WebView shells.
- Local document validation: 16/16 requirements checklist, 28 functional requirements, 7 success criteria, 47 acceptance rows (including four gate decisions), 53 ordered tasks, 16 constrained fields cited. No missing story or field mapping found. This is not software test evidence.
- Plan author: GPT-6.2 Sol High. The initial request for Gemini 4 Neon High on the Ultra connection was rejected before review; the Pro connection completed the debate with Gemini 4 Neon High. All four design objections have [PM dispositions](plan.md#design-debate-and-disposition); verify each in implementation.
- Staffing change (owner, 2026-12-27): all five remaining GLM 5.4 assignments stopped. Do not assign new work to that model. Resume A1 implementation on Cockpit GPT 6.2 Sol High; the owner selected High without a separate Fast toggle. Existing GPT-authored tests remain regression coverage. Gemini authored supplemental A1 tests before the 2026-12-28 routing change. Use two fresh read-only reviewers from distinct families outside all implementation families, with neither reviewer acting as test author. No code review round has run; recheck eligibility and availability before review.

- Owner routing (2026-12-28): new test author — Cockpit DeepInfra `deepinfra-deepseek-v4.1-flash` (catalog label accepted, `1214` not confirmed); first reviewer — Antigravity-PRO `gemini-4-neon`, Medium. The second independent review remains mandatory. This is a role assignment, not a completed review.

## Independent test baseline

T004/T005: The independent server author ran PGlite and Jest before implementation. Three fixture and web controls passed; 82 cases failed due to the absent mobile handlers and ingress policy. The independent client author supplied ten UI cases, three packaging cases and the guarded bilingual e2e fixtures. The initial Vitest attempt returned ENOENT on the missing mobile package, not an assertion failure. Build before the packaging suite. Native tests and physical runs remain separate.

## Local verification checkpoints (not a release gate pass)

- Root `npx tsc --noEmit --incremental false -p .` passed with an 8 GiB heap after the independent test author fixed six type errors in the server-error response double and process listener cleanup. The focused server-error suite passed 9/9 with no open handles. `npm run validate:migrations` passed (193 files). Root ESLint reported 0 errors and 156 warnings, none attributed to changed files in that run. Re-run on the final revision.
- Four isolation/routing suites passed 116 tests. Four password/session suites passed 32 tests, including the two previously failing transaction rollback cases. The password write and account session revocations now share a transaction.
- Independent Gemini testing confirmed that the raw PGlite driver interpreted a timestamp without time zone in host time. The fixture now reads that UTC column explicitly, retains the exact 15-minute comparison and verifies the raw stored value and enforcement before and after expiry. The mobile foundation suite passed 35/35 under each of `Asia/Kuwait` and `UTC`.
- Windows Jest discovery originally included five Vitest files and three non-test fixtures. After correcting path handling, `npx jest --ci --listTests --maxWorkers=2` found 1,792 suites, none of those eight files, and all three new server suites. Discovery is not a full Jest run.
- An in-memory Vite build check rejected all six prohibited imports tested: Next routing, server DB/schema, auth, mobile server sessions, the station 006 queue and Node filesystem access. Native boundary tests before integration identified the missing plugins. After the native source was added, both `native-boundary.test.ts` and `native-security.test.ts` passed (18/18 static checks). Parsing the Xcode project confirmed nine app Swift sources, the `AppTests` source and both English and Arabic camera usage strings assigned to the app resources. iOS compilation and permission dialogs on devices have not been verified.

### Full-suite status (2026-12-28)

The first two-worker Jest invocation was stopped by the 120-minute process limit without a final summary. Four failing suites appeared in its log. Standalone `Asia/Kuwait` reruns passed the modal suite (15/15) but reproduced four failures across `kitchen-stations-print`, `kitchen-stations-submission-recovery` and `gl-cash-change`. Those three suites passed 19/19 under process-local `TZ=UTC`. This comparison is not a fix or a full-suite pass. No system time zone or business setting was changed. After adding server error coverage, discovery confirmed four non-overlapping shards of 449, 448, 448 and 448 suites (1,793 total).

## A1 integration evidence

- Root ingress error handling: the independent red proof failed 7/9 cases. After adding a pre-dispatch mobile request flag and a fixed, no-store 503 response (or terminating a partial response), both the server-error and boundary suites passed, 60/60 combined. Web error handling is unchanged.
- `npm --prefix mobile run typecheck`, `lint`, `build` and `test` passed on the integrated UI (42/42 Vitest cases across five files). Initial failures included URL rewriting under jsdom, retrying without re-entering cleared credentials, and revalidation during logout. The revised tests preserve CSP, asset, credential-clearing and stale-result assertions.
- Chromium with an isolated, synthetic Capacitor bridge: 48 combinations of setup, sign-in and branch verification, Arabic/English, light/dark, 390/820/1024/1440 px. No page overflow, wrong direction or undersized visible controls through 1024 px. A first console-based check reported a blocked connection to the local logo around page teardown. With event capture before app startup and through network idle, there were no in-page CSP violations or external requests and all images decoded; the packaged CSP was not relaxed. Not a physical-device check.
- `npm --prefix mobile run sync` copied both bundles and updated Android, then failed at the iOS SwiftPM directory symlink (`EPERM`). `npm --prefix mobile run sync:windows` completed Android sync and iOS asset copy. All five Vite assets matched byte-for-byte in both targets. Both generated configurations use `systems.pospay.mobile`, local assets, no remote server URL and disabled generic HTTP/cookie plugins. Full iOS dependency sync still requires macOS.
- Android `HostTest.java` and iOS `HostTests.swift` are authored for the unconfigured build. The iOS `AppTests` target includes `HostTests.swift` and `MobilePolicyTests.swift`. The Android instrumented test APK compiled on 2026-12-28. At this checkpoint neither host suite had run. The later Android device results below supersede this checkpoint. Native tests are not included in the Vitest count.

## Brand input integrity

The locally supplied Favicon SVG (named as PNG) and Redraw PNG were read without modifying them. Their SHA-256 digests before and after preparation matched: `1411c14043976fc4d72d5518f9a7b5ae2d9daaf176dcdec3fa4e216a4ae6ac17` and `8bbb7214d77d8ab3b041d0c47bd8b4ab3250cd26218af149679f1d4bc8285dd4` respectively. The packaged UI mark uses a cropped transparent derivative. The foreground SVG omits the original full-canvas rectangle and metadata. Raster checks returned alpha 0 at the corner and 255 on the P and its inner detail. For the first device builds, the generated placeholder launcher and splash artwork was replaced with PosPay derivatives. All five Android foreground densities have transparent corners and the measured foreground radius at 50% alpha is at most 31.67 dp inside the 33 dp adaptive icon safe radius. The Android 13 monochrome layer is separate. The three iOS default/dark/tinted icons are 1024 × 1024 without alpha. The two original digests still match. T047 remains open for home-screen checks on installed builds and owner visual review.

## Local baseline and mandatory proof

Node 24.21.0 and npm 11.19.0 on Windows. The root lockfile installed with `npm ci --no-audit --no-fund`; `npm run validate:migrations` passed (193 files). No production or shared database changes. On 2026-12-28 the owner requested local installation and approved the stable Android SDK license. Only user-level development tools and environment paths were configured.

### Android build proof — 2026-12-28

Temurin 21.0.13.1, Gradle 9.8.2 (official wrapper and distribution hashes verified), SDK Platform 37.0 revision 2, Build Tools 37.0.0 and 36.0.0, Platform Tools 37.0.3. The first compilation failed because MainActivity referenced AndroidX WebKit directly without an app dependency. Declaring the existing pinned version 1.17.1 fixed it without removing the feature guard. [AndroidX WebKit dependency reference](https://developer.android.com/jetpack/androidx/releases/webkit).

The [debug build command](../../mobile/README.md#android-debug-build) completed all three targets. Six JVM tests passed (five MobilePolicy tests, one template test); the instrumentation suite was compiled only. The default unconfigured debug APK had 5,674,662 bytes and SHA-256 1231453809e4d8408545129d2bb417a07e2255180f19c598fc8567f7cac60e45. apksigner verified Android Debug v2 signing; aapt2 confirmed systems.pospay.mobile, target 37. This is a local foundation checkpoint, not a release-signed build or a connected POS.

### T009/T010 resumption — 2026-12-28

- **T009: deferred until Mac access, not passed.** The shared `App` scheme includes `AppTests` with `HostTests.swift` and `MobilePolicyTests.swift`. This worktree is on Windows, `command -v xcodebuild` and `command -v xcrun` found nothing, and no authorized macOS runner with this revision is available. The SwiftPM symlink is absent and the existing CI workflow has no Xcode job. No `xcodebuild` or XCTest run was possible.
- **T010: Android QA build only.** `bash mobile/android/gradlew -p mobile/android --offline --no-daemon --max-workers=2 --console=plain --init-script <temporary-output-redirect> -PPOSPAY_MOBILE_API_ORIGIN=https://api.pospay.test :app:assembleDebug` exited 0 in 1m 3s. The temporary init script redirected only `:app` output to `mobile/android/app/build/qa-foundation/` and was removed. The resulting `outputs/apk/debug/app-debug.apk` is 5,674,682 bytes, SHA-256 `2bfc2e794b0466b19a4f993d7fa264681020cd47f525a5ef8a69c61edc455e0b`. `apksigner verify --verbose` passed (v2); the packaged DEX contains the isolated HTTPS origin. The original unconfigured APK remained byte-identical.
- **Earlier T010 attempt (superseded below).** T3 lists both local Android AVDs as stopped, no open devices, and no iOS Simulator. The two previous phone opens exhausted the host video retry (`Android emulator video needs working ffmpeg with the libx264 encoder`). The user override exists but the current host environment has neither the override nor `ffmpeg` on PATH. No additional device open or alternate launch was attempted. `:app:connectedDebugAndroidTest` was not run without an active target. Both native host suites explicitly require an unconfigured build, not QA sign-in. `dns.lookup('api.pospay.test')` returned `ENOTFOUND` and `MOBILE_API_HOST` was unset. No scoped online check, TLS bypass, device installation or production connection occurred.
- **Existing UTC Jest logs, 2026-12-28** (read only; no reruns):
  - Shard 1: Test Suites: 17 skipped, 432 passed, 432 of 449 total; Tests: 144 skipped, 4886 passed, 5030 total
  - Shard 2: Test Suites: 17 skipped, 431 passed, 431 of 448 total; Tests: 127 skipped, 4952 passed, 5079 total
  - Shard 3: 433 suites passed, 1 failed, 14 skipped; 5,668 tests passed, 2 failed, 127 skipped, 1 todo. Both failures were in `mobile-server-errors.test.ts`: the extensionless server import resolved the generated `server.js` instead of `server.ts`. After pinning the source import, `TZ=UTC npx jest --ci --runInBand --silent --runTestsByPath src/__tests__/mobile-server-errors.test.ts` passed 9/9 with both files present. This focused correction does not change the original shard result.
  - Shard 4: Test Suites: 17 skipped, 431 passed, 431 of 448 total; Tests: 141 skipped, 1 todo, 5405 passed, 5547 total

### Android T010 device evidence — 2026-12-28

The owner authorized direct SDK and adb use after the T3 video-host failure. Android development passed against the working tree based on 238c0866865690aed68d24f20f3791f04876434a. Source fingerprint SHA-256: 9b546507c09883d93395012d33bfb92ec095c12add580d44653229db0ee2aea5 (154 sorted Git-visible files under mobile, src/lib/mobile and src/app/api/mobile plus server.ts, src/middleware.ts, src/lib/auth/session-manager.ts and src/lib/db/test-support/mobile-foundation.ts, each path + NUL + lowercase content SHA-256 + LF). This is uncommitted development evidence, not a reviewed release.

- PosPay_Phone_API_37, AOSP x86_64 CE2A.260420.051.A3, cold boot without snapshots. The unconfigured debug APK above passed all four instrumented tests via AndroidJUnitRunner (three HostTest checks plus template test). Verified packaged setup, unconfigured capability denials and blocked navigation. All five mobile/dist files matched the packaged assets byte for byte in both APKs.
- Configured debug APK version 1.0 (1), v2 signature verified, SHA-256 b9560da6df8ee90a394fb7694dee1e333ee43e74cdc45961da260c1ffb5f0d64. A temporary Gradle debug resource trusted the disposable CA only for api.pospay.test. No changes to release trust, no cleartext, no TLS bypass. The first resource merge rejected an OpenSSL serial file alongside the certificate. Moving it out of resources resolved the build. A loopback-only CONNECT proxy over adb reverse forwarded the two mobile routes to the custom server. Disposable PostgreSQL 18.7 replayed 193 migrations and seeded two synthetic tenants.
- On device: cold launch without service access showed sign-in without private views. Restoring the tunnel permitted cashier login (200). The first allowed read showed a recoverable error before reaching the proxy. A second submit returned 200 and displayed Alpha Main. Cross-tenant access returned 403 with a denial. Force-stop and cold relaunch revalidated online (200). Revoking the session during backgrounding returned 401 on resume, cleared local storage and restored sign-in. After the first successful read, the QA proxy used connection close for repeatable isolated requests. Separate HTTPS probes rejected unsupported version (400) and method (405).
- Camera denial showed manual fallback, a one-time grant was recognized, and manual entry accepted a synthetic barcode. The app-private no_backup session file was mode 0600, 116 bytes, protected by Android Keystore AES-GCM. App backup is disabled. A targeted scan of WebView data, cache, files, preferences, no_backup and app-process logs found no plaintext fixture credentials, bearer pattern, tested branch identifiers/name or barcode. This is a targeted check, not physical backup certification.
- With a successful branch response held for seven seconds, logout returned 200 before delivery. Sign-in remained visible after delivery, no branch appeared, no session file remained and the database had zero active mobile sessions. Removed the temporary proxy setting and tunnel, test installs, QA keys, local servers and disposable database. No production connection or distribution.

| Check | Evidence or blocker |
| --- | --- |
| Android | Phone API 37 emulator passed via owner-approved SDK route. Physical targets remain pending for T050. |
| iOS | Target Xcode 27 on macOS and iOS/iPadOS 16.4+ for the packaged web layer. No Mac or Xcode on the available device host. Verify deployment target, local Xcode build, simulator and physical install on an authorized Mac. Apple Developer membership was reported by the owner; build, signing and upload permissions are unverified. |
| Android development · A1 + A2 | Passed T008 and Android T010. Android 037-B is open. CI, review and release are separate gates. |
| iOS · T009 and iOS T010 | Deferred until authorized Mac access. No Xcode build or iOS Simulator pass recorded. Neither blocks Android 037-B; both remain required for the deferred iOS release. |
| Final release · T050–T053 | Not ready. Android phone/tablet checks, peripherals, security, owner-controlled release signing and upgrade checks, remaining CI/QA and independent reviews are required. T052 remains deferred, not passed. |

Owner decision, 2026-12-28: [development and release are separate](plan.md#development-and-final-release-gates). Evaluate T010 per platform, Android first; mock results and asset copies do not count. Collect physical-device evidence in parallel and require it for T050, not for 037-B.


## 037-B Android account and context evidence · 2026-12-28

Android T011–T016 verified on the isolated release branch. PR #556 (037-B) merged at 454835f81 and PR #557 (037-B T012) at f49ab0122. The Android-only status leaves iOS deferred. No production or stable release action was taken.

- T011, T013–T015. The mobile access PGlite suite passed 19 checks including two tenants, both invitation paths, revocation, role landing, registration, eligibility, reset and staff contact restrictions. Local PostgreSQL 18.7 applied 194 migrations. HTTP tests verified contact set and clear, unchanged sign-in, retained international and local numbers, cashier denial, tenant-first locking and denial after concurrent branch removal.
- T012. The isolated onboarding configuration passed 24 Playwright checks using the packaged client with a synthetic Capacitor bridge and test-only reset links. All 15 roles were represented. This is client evidence only. External email delivery was not tested. Follow-up test notes are recorded in GitHub issue #558.
- T016. Mobile Vitest passed 61 checks, including stale-response handling, workspace clearing, and theme changes. Gradle assembleDebug and testDebugUnitTest passed. The Android debug APK from f49ab0122 used an external QA-only application ID suffix and test CA, with SHA-256 2a94ccac1bf70054d938642f367f281e039b3ce00019806eefc4e44e3dde9e7f.
- Isolated HTTPS emulator run. The 1080×2400 phone showed owner management and team invitations. The 2560×1600 tablet showed the cashier POS and the open-shift form. Both revalidated session and context after Home and resume. The owner edited the cashier contact and reopened the team list after resume to confirm persistence. No sale was submitted. The QA packages and temporary proxy settings were removed. Physical-device checks remain at T050.
