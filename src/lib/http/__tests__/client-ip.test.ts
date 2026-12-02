import { getClientIp } from '@/lib/http/client-ip'

type ClientIpCase = {
  scenario: string
  hops: string | undefined
  headers: Record<string, string>
  expected: string | null
}

function makeReader(headers: Record<string, string>) {
  const normalized = new Map<string, string>()
  for (const [key, value] of Object.entries(headers)) {
    normalized.set(key.toLowerCase(), value)
  }
  return (name: string) => normalized.get(name.toLowerCase()) ?? null
}

describe('getClientIp', () => {
  const originalHops = process.env.TRUSTED_PROXY_HOPS

  afterEach(() => {
    if (originalHops === undefined) {
      delete process.env.TRUSTED_PROXY_HOPS
    } else {
      process.env.TRUSTED_PROXY_HOPS = originalHops
    }
  })

  test.each<ClientIpCase>([
    {
      scenario: 'hops unset ignores forged leftmost XFF entry and returns rightmost IPv4',
      hops: undefined,
      headers: { 'x-forwarded-for': '1.1.1.1, 203.0.113.5' },
      expected: '203.0.113.5',
    },
    {
      scenario: 'hops=2 selects the second entry from the right in XFF',
      hops: '2',
      headers: { 'x-forwarded-for': '9.9.9.9, 198.51.100.7, 10.0.0.1' },
      expected: '198.51.100.7',
    },
    {
      scenario: 'hops=2 with a single XFF entry clamps to the only available entry',
      hops: '2',
      headers: { 'x-forwarded-for': '198.51.100.7' },
      expected: '198.51.100.7',
    },
    {
      scenario: 'hops=0 distrusts XFF and x-real-ip and returns null',
      hops: '0',
      headers: {
        'x-forwarded-for': '203.0.113.5',
        'x-real-ip': '203.0.113.8',
      },
      expected: null,
    },
    {
      scenario: 'non-numeric hops "abc" falls back to 1',
      hops: 'abc',
      headers: { 'x-forwarded-for': '1.1.1.1, 203.0.113.5' },
      expected: '203.0.113.5',
    },
    {
      scenario: 'negative hops "-1" falls back to 1',
      hops: '-1',
      headers: { 'x-forwarded-for': '1.1.1.1, 203.0.113.5' },
      expected: '203.0.113.5',
    },
    {
      scenario: 'IPv6 rightmost XFF entry is accepted',
      hops: undefined,
      headers: { 'x-forwarded-for': '198.51.100.1, 2001:db8::1' },
      expected: '2001:db8::1',
    },
    {
      scenario: 'invalid rightmost XFF "unknown" falls back to x-real-ip',
      hops: undefined,
      headers: {
        'x-forwarded-for': '198.51.100.1, unknown',
        'x-real-ip': '203.0.113.8',
      },
      expected: '203.0.113.8',
    },
    {
      scenario: 'hostname rightmost XFF "evil.example.com" falls back to x-real-ip',
      hops: undefined,
      headers: {
        'x-forwarded-for': '198.51.100.1, evil.example.com',
        'x-real-ip': '203.0.113.8',
      },
      expected: '203.0.113.8',
    },
    {
      scenario: 'rightmost XFF entry longer than 45 characters is rejected and returns null without x-real-ip',
      hops: undefined,
      headers: {
        'x-forwarded-for': `198.51.100.1, ${'a'.repeat(46)}`,
      },
      expected: null,
    },
    {
      scenario: 'no forwarded headers at all returns null',
      hops: undefined,
      headers: {},
      expected: null,
    },
  ])('$scenario', ({ hops, headers, expected }) => {
    if (hops === undefined) {
      delete process.env.TRUSTED_PROXY_HOPS
    } else {
      process.env.TRUSTED_PROXY_HOPS = hops
    }

    expect(getClientIp(makeReader(headers))).toBe(expected)
  })
})
