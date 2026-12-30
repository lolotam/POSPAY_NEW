# 037-H Android demo prerelease evidence

Scope: isolated demo only. No production database, stable publication, physical device certification or iOS release.

## T047 — packaged artwork at dc6912d6e

The adaptive launcher XML references the PosPay foreground in all five density buckets. The measured foreground radius at alpha above 8 is 31.6–31.9 dp on a 108 dp layer, inside the 33 dp safe radius. The monochrome vector bounding corners are within 32.0 dp. AuthHero and BootScreen use the patterned BrandMark alongside the PosPay wordmark.

| Packaged derivative | SHA-256 |
| --- | --- |
| `mobile/resources/launcher-foreground.svg` | `2bd58429dac5a561c1a17d5366a376db449c63db739f6f72317e46a69953b957` |
| `mobile/public/pospay-mark.png` | `fbc7e0b56bba0cd9977f4d07e1cd545c6aab819c5e8af43cf5ea9ee8e3a02e22` |

Git comparison against 5ce1b04e4 found no changes in either derivative or the launcher mipmap resources. The original external Favicon SVG and Redraw PNG baseline hashes were unavailable in this checkout. Derivative hashes alone do not verify those originals. Installed light and dark launcher captures remain pending.

## T049 — upgrade baseline

The local [beta.1 release](https://github.com/lolotam/POSPAY_NEW/releases/tag/android-v1.0.0-beta.1) APK passed Android Build Tools 37.0.0 apksigner verification and matched its accompanying checksum. aapt reported package `systems.pospay.mobile`, version `1.0.0-beta.1`, code `2`.

- APK SHA-256: `216d752eb208532425384bb174cf19dc9bfcd4741aca6a2a004860d85c1ac030`
- Signer certificate SHA-256: `10724f04f85211195a016409e47a4633279518cc3b4e7db509085edb2c714176`

## T042 / T048 / T049 — beta.2 candidate

- Packaged-client Playwright layout suite: 24 cases passed with ordered bridge initialization and a fresh page for the French locale fallback (390, 820, 1024 and 1440 px, English and Arabic).
- Phone API 37 debug instrumentation: `ReleaseTest` passed 15/15, including current and older manifests, single-flight checks, replacement and withdrawal of offers, transient failure, the dismiss button, per-version cooldown and reoffer, opening and closing the system keyboard, automatic theme and language changes, and reopening the activity's isolated draft and pending operation stores. The release manifest excludes the debug-only activity. This is not a signed APK upgrade test.
- Release build: `systems.pospay.mobile`, `1.0.0-beta.2`, code `3`. `apksigner verify` passed v2 and v3 with the same signer certificate SHA-256 as beta.1.
- Candidate `PosPay.apk` SHA-256: `37870f2136af9f5c8dfaf007080cfac7d4d25afa4c43b6c085998eb8a97b5420`.
- Pending: signed clean install, upgrade, launch and demo connection on phone and tablet, and published download verification. Do not treat the candidate as certified.
