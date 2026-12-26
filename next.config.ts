import type { NextConfig } from "next";
import { writeFileSync } from 'node:fs';
import createNextIntlPlugin from 'next-intl/plugin';
import packageJson from './package.json';
import { contentSecurityPolicy, r2PublicOrigin } from './src/lib/security/content-security-policy';

// The app's translations (docs/pospay/specs/i18n-foundation.md). Only the
// app-side layouts render the provider; the landing site is not wrapped.
const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  // The dev indicator badge covers controls on a phone viewport in the
  // Playwright suites; e2e runs turn it off (it never exists in production).
  ...(process.env.PLAYWRIGHT_E2E === '1' ? { devIndicators: false as const } : {}),
  // Opt-in client stats for a production next build --webpack.
  ...(process.env.ATTENDANCE_BUNDLE_STATS === '1' && {
    webpack(config, { dev, isServer }) {
      if (!dev && !isServer) {
        config.plugins.push({
          apply(compiler: { hooks: { done: { tap(name: string, callback: (stats: {
            toJson(options: Record<string, boolean>): unknown
          }) => void): void } } }) {
            compiler.hooks.done.tap('AttendanceBundle', stats => {
              const evidence = stats.toJson({ all: false, ids: true, chunks: true, modules: true, nestedModules: true, reasons: true })
              writeFileSync('.next/attendance-stats.json', JSON.stringify(evidence))
            })
          },
        })
      }
      return config
    },
  }),
  env: {
    APP_VERSION: packageJson.version,
  },
  serverExternalPackages: ['pdfkit'],
  // Restrict image optimization to known domains
  images: {
    remotePatterns: [
      {
        // The public file CDN (R2_PUBLIC_URL, by default cdn.pospay.systems).
        protocol: 'https',
        hostname: new URL(r2PublicOrigin()).hostname,
      },
      {
        protocol: 'https',
        hostname: 'lh3.googleusercontent.com',
      },
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
    ],
    qualities: [75, 85, 90],
  },
  typescript: {
    ignoreBuildErrors: false,
    tsconfigPath: 'tsconfig.build.json',
  },
  // Security headers
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'X-DNS-Prefetch-Control',
            value: 'on'
          },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload'
          },
          {
            key: 'X-Frame-Options',
            value: 'SAMEORIGIN'
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff'
          },
          {
            key: 'X-XSS-Protection',
            value: '1; mode=block'
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin'
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(self), microphone=(self), geolocation=(self)'
          },
          {
            key: 'Content-Security-Policy',
            value: contentSecurityPolicy(r2PublicOrigin()),
          }
        ]
      },
      {
        source: '/fonts/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
    ]
  }
};

export default withNextIntl(nextConfig);
