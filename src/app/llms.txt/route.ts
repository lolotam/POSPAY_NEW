import { NextResponse } from 'next/server'

export const dynamic = 'force-static'

export async function GET() {
  const content = `# PosPay System

> AI-powered cloud POS and ERP platform for retail stores, restaurants, supermarkets, auto service centers, and vehicle dealerships. All features on every plan. Unlimited users. Try it free for one month, then subscribe.

PosPay System is a multi-tenant SaaS business management system built for five business types. It provides point of sale, inventory management, double-entry accounting, HR and payroll, kitchen display, work order management, and AI-powered analytics in a single platform. Every plan includes every feature with no feature gating. The first month of the first company per account is free with no credit card required; after it, continued use needs a subscription.

## Key Pages

- [Home](https://pospay.systems/): Product overview and value proposition
- [Features](https://pospay.systems/features): Complete feature list across all modules
- [Pricing](https://pospay.systems/pricing): Transparent storage-based pricing, all features included
- [Retail POS](https://pospay.systems/retail): Barcode scanning, inventory, loyalty programs, gift cards
- [Restaurant](https://pospay.systems/restaurant): Kitchen display, table management, floor plan, reservations, recipes
- [Supermarket](https://pospay.systems/supermarket): High-volume checkout, department management, batch tracking
- [Auto Service](https://pospay.systems/auto-service): Work orders, vehicle tracking, inspections, insurance estimates
- [Vehicle Dealership](https://pospay.systems/dealership): Vehicle inventory, sales pipeline, trade-ins, test drives

## Company

- [About](https://pospay.systems/about): Our mission and technology
- [Contact](https://pospay.systems/contact): Support and inquiries
- [Privacy Policy](https://pospay.systems/privacy): Data handling and security practices
- [Terms of Service](https://pospay.systems/terms): Usage terms and conditions

## Getting Started

- [Register](https://pospay.systems/register): Create an account; your free month starts when you add your first company — no credit card required
- [Login](https://pospay.systems/login): Sign in to your account
- [Full Product Details](/llms-full.txt): Extended product information for AI systems
`

  return new NextResponse(content, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=86400, s-maxage=86400',
    },
  })
}
