/** @jest-environment node */

import type { NextConfig } from 'next'
import { PHASE_PRODUCTION_SERVER } from 'next/constants'
import { normalizeConfig } from 'next/dist/server/config-shared'
import nextConfig from '../../next.config'

it('allows same-origin geolocation and camera access for QR attendance', async () => {
  const config: NextConfig = await normalizeConfig(PHASE_PRODUCTION_SERVER, nextConfig)
  const rules = await config.headers!()
  const policies = rules.flatMap(({ source, headers }) =>
    headers
      .filter(({ key }) => key.toLowerCase() === 'permissions-policy')
      .map(({ value }) => ({ source, directives: value.split(',').map(part => part.trim()) }))
  )

  expect(policies).toHaveLength(1)
  expect(policies[0].source).toBe('/:path*')
  expect(policies[0].directives).toContain('geolocation=(self)')
  expect(policies[0].directives).not.toContain('geolocation=()')
  expect(policies[0].directives).toContain('camera=(self)')
  expect(policies[0].directives).toContain('microphone=(self)')
})
