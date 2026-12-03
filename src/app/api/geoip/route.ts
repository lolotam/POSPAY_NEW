import { NextRequest, NextResponse } from 'next/server'
import { logError } from '@/lib/ai/error-logger'
import { getClientIp } from '@/lib/http/client-ip'
import { DEFAULT_CURRENCY_CODE, getCurrencySymbol } from '@/lib/money/currencies'
import { getCountryByCode } from '@/lib/utils/countries'

interface GeoipResult {
  country: string      // ISO 3166-1 alpha-2
  currency: string     // ISO 4217
  symbol: string
  city?: string
}

/** The currency a country is billed in, taken from the shared country table. */
function currencyOf(countryCode: string): { currency: string; symbol: string } {
  const country = getCountryByCode(countryCode)
  if (!country) {
    return { currency: DEFAULT_CURRENCY_CODE, symbol: getCurrencySymbol(DEFAULT_CURRENCY_CODE) }
  }
  return { currency: country.currency, symbol: country.currencySymbol }
}

// GET /api/geoip - Detect visitor's country and currency
export async function GET(request: NextRequest) {
  try {
    // 1. Check Cloudflare's cf-ipcountry header first (most reliable behind CF proxy)
    const cfCountry = request.headers.get('cf-ipcountry')
    if (cfCountry && cfCountry !== 'XX' && cfCountry !== 'T1') {
      const countryCode = cfCountry.toUpperCase()
      const currencyInfo = currencyOf(countryCode)
      return NextResponse.json({
        country: countryCode,
        currency: currencyInfo.currency,
        symbol: currencyInfo.symbol,
        source: 'cloudflare',
      })
    }

    // 2. Try to get IP from headers (works behind proxies)
    const cfIp = request.headers.get('cf-connecting-ip')
    const ip = cfIp || getClientIp((name) => request.headers.get(name)) || ''

    // Skip for localhost/private IPs
    if (!ip || ip === '127.0.0.1' || ip === '::1' || ip.startsWith('192.168.') || ip.startsWith('10.')) {
      return NextResponse.json({
        country: 'KW',
        currency: DEFAULT_CURRENCY_CODE,
        symbol: getCurrencySymbol(DEFAULT_CURRENCY_CODE),
        source: 'default',
      })
    }

    // 3. Try ip-api.com (free, 45 req/min, no key needed)
    let result = await fetchFromIpApi(ip)

    // 4. Fallback to ipinfo.io
    if (!result) {
      result = await fetchFromIpinfo(ip)
    }

    // Default to Kuwait if all APIs fail
    if (!result) {
      return NextResponse.json({
        country: 'KW',
        currency: DEFAULT_CURRENCY_CODE,
        symbol: getCurrencySymbol(DEFAULT_CURRENCY_CODE),
        source: 'default',
      })
    }

    return NextResponse.json(result)
  } catch (error) {
    logError('api/geoip', error)
    return NextResponse.json({
      country: 'KW',
      currency: DEFAULT_CURRENCY_CODE,
      symbol: getCurrencySymbol(DEFAULT_CURRENCY_CODE),
      source: 'default',
    })
  }
}

async function fetchFromIpApi(ip: string): Promise<GeoipResult | null> {
  try {
    const response = await fetch(`http://ip-api.com/json/${ip}?fields=countryCode,city`, {
      signal: AbortSignal.timeout(3000),
    })
    if (!response.ok) return null

    const data = await response.json()
    if (data.status === 'fail') return null

    const countryCode = data.countryCode as string
    const currencyInfo = currencyOf(countryCode)

    return {
      country: countryCode,
      currency: currencyInfo.currency,
      symbol: currencyInfo.symbol,
      city: data.city,
    }
  } catch {
    return null
  }
}

async function fetchFromIpinfo(ip: string): Promise<GeoipResult | null> {
  try {
    const response = await fetch(`https://ipinfo.io/${ip}/json`, {
      signal: AbortSignal.timeout(3000),
    })
    if (!response.ok) return null

    const data = await response.json()
    const countryCode = data.country as string
    const currencyInfo = currencyOf(countryCode)

    return {
      country: countryCode,
      currency: currencyInfo.currency,
      symbol: currencyInfo.symbol,
      city: data.city,
    }
  } catch {
    return null
  }
}
