# PosPay Mobile — Capacitor V1.0

The mobile package builds a local React client, not the Next.js server. The server and PostgreSQL stay outside the app. Follow the [foundation contract](../specs/037-pospay-mobile/contracts/mobile.md#foundation-protocol-037-a) and [validation runbook](../specs/037-pospay-mobile/quickstart.md). This is not a distributable release.

## Station 037

- [Specification](../specs/037-pospay-mobile/spec.md), [requirements checklist](../specs/037-pospay-mobile/checklists/requirements.md) and [acceptance criteria](../specs/037-pospay-mobile/acceptance.md)
- [Research](../specs/037-pospay-mobile/research.md), [data model](../specs/037-pospay-mobile/data-model.md), [tasks](../specs/037-pospay-mobile/tasks.md) and [readiness](../specs/037-pospay-mobile/readiness.md)
- [Deferred iOS package](ios/App/CapApp-SPM/README.md)

## Reproduce the local build

From the worktree root on Node 24, run:

```sh
npm --prefix mobile ci
npm --prefix mobile run typecheck
npm --prefix mobile run lint
npm --prefix mobile run build
npm --prefix mobile test
```

Build before tests: the packaging suite checks the real files in `dist/`. On macOS, run `npm --prefix mobile run sync` before opening Xcode. On Windows without permission to create directory symlinks, use `npm --prefix mobile run sync:windows`. This runs Android sync and copies the same web assets and configuration to iOS. It does **not** resolve the Swift package or compile either binary. The Mac must still run a full sync and native tests. Do not edit the generated Swift dependency or enable global developer settings for this workaround.

## Android debug build

Use a new terminal after configuring the per-user `JAVA_HOME`, `ANDROID_HOME` and `Path`. The stable SDK package names in Android CLI are `platform-tools`, `platforms/android-37.0` and `build-tools/37.0.0`. After the Capacitor sync above, run from the worktree root in Git Bash:

```sh
bash mobile/android/gradlew -p mobile/android --max-workers=2 :app:assembleDebug :app:testDebugUnitTest :app:assembleDebugAndroidTest
```

The local output is `mobile/android/app/build/outputs/apk/debug/app-debug.apk`. `assembleDebugAndroidTest` compiles the instrumented test APK; it does not run it. The default unconfigured build must show setup, not a credential form. Use only a separate authorized QA build for the isolated endpoint and synthetic accounts. Debug signing is not release signing.

## Target toolchains

- Use Node 24 and the independent mobile lockfile. Pin Capacitor CLI, core, Android and iOS to the same 9.2.1 release. Build one local `dist/` and sync that build to both generated projects. Do not configure a remote `server.url`.
- Android: JDK 21, Android SDK 37 and the generated Gradle wrapper. Verify the generated minimum API and Android WebView compatibility on real hardware. Target WebView 111 or newer for Tailwind 4; an Android API level alone does not establish support.
- Apple: an authorized Mac with Xcode 27 and a supported iOS SDK. Validate both iPhone and iPad and target at least iOS 16.4 for the web layer. Verify the generated project's deployment setting before distribution.

The local app must start without downloading code. Only synthetic accounts and a dedicated, isolated HTTPS API may be used for testing. Without that API configuration the client must not request credentials. Never place signing material, private credentials, machine-specific SDK paths or production settings in the repository.
