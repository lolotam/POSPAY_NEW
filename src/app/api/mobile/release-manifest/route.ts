import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'
import { mobileIngressRefusal, mobileJson } from '@/lib/mobile/contract'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * GET /api/mobile/release-manifest — the first-party Android release manifest
 * (037-H T048, FR-026). The exact approved stable release metadata is served
 * verbatim from the POSPAY_ANDROID_RELEASE_MANIFEST environment variable,
 * populated only after authorized publication: packageName, versionCode,
 * versionName, tag, apkUrl, sha256 and signerSha256, and nothing else. The
 * route consults no network, database or credential; an absent or invalid
 * manifest answers 204 without a body, so business use is never interrupted.
 * The apkUrl must be a version-specific github.com/lolotam/POSPAY_NEW asset
 * of the pinned tag — never the "latest" shortcut, another repository, or a
 * prerelease.
 */
const RELEASE_MANIFEST_ENV = 'POSPAY_ANDROID_RELEASE_MANIFEST'

const ANDROID_PACKAGE_NAME = 'systems.pospay.mobile'
const APK_PATH = '/lolotam/POSPAY_NEW/releases/download/'
const APK_FILE = '/PosPay.apk'

// A stable release only: three dot-separated numeric parts, no prerelease
// suffix and no "v" prefix. The tag is derived from it, so the version
// cannot drift from its release tag or APK asset.
const STABLE_VERSION_NAME = /^\d+\.\d+\.\d+$/
const HEX_SHA256 = /^[0-9a-f]{64}$/

// The manifest carries exactly these seven fields; anything more or missing
// is unapproved publication shape.
const MANIFEST_FIELDS = [
  'packageName', 'versionCode', 'versionName', 'tag', 'apkUrl', 'sha256', 'signerSha256',
] as const

type ReleaseManifest = Record<(typeof MANIFEST_FIELDS)[number], unknown>

function approvedReleaseManifest(raw: string | undefined): ReleaseManifest | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
  const manifest = parsed as Record<string, unknown>
  const fields = MANIFEST_FIELDS as readonly string[]
  const keys = Object.keys(manifest)
  if (keys.length !== fields.length || keys.some((key) => !fields.includes(key))) return null
  if (manifest.packageName !== ANDROID_PACKAGE_NAME) return null
  if (typeof manifest.versionCode !== 'number' || !Number.isSafeInteger(manifest.versionCode) ||
    manifest.versionCode < 1) return null
  if (typeof manifest.versionName !== 'string' || manifest.versionName.length > 64 ||
    !STABLE_VERSION_NAME.test(manifest.versionName)) return null
  // The tag pins the release: "android-v" plus the exact stable version name.
  const tag = `android-v${manifest.versionName}`
  if (manifest.tag !== tag) return null
  if (manifest.apkUrl !== `https://github.com${APK_PATH}${tag}${APK_FILE}`) return null
  if (typeof manifest.sha256 !== 'string' || !HEX_SHA256.test(manifest.sha256)) return null
  if (typeof manifest.signerSha256 !== 'string' || !HEX_SHA256.test(manifest.signerSha256)) return null
  return manifest as ReleaseManifest
}

export async function GET(request: NextRequest): Promise<Response> {
  const ingress = mobileIngressRefusal(request, '/api/mobile/release-manifest')
  if (ingress) return ingress
  const manifest = approvedReleaseManifest(process.env[RELEASE_MANIFEST_ENV])
  if (manifest === null) {
    return new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'private, no-store' } })
  }
  return mobileJson(manifest)
}
