import { NextResponse } from 'next/server'
import { CONTACT_EMAILS } from '@/lib/config/contact'

export const dynamic = 'force-static'

export async function GET() {
  const content = `# PosPay System — Full Product Information

> AI-powered cloud POS and ERP platform for retail stores, restaurants, supermarkets, auto service centers, and vehicle dealerships. All features on every plan. Unlimited users. Try it free for one month, then subscribe.

## Overview

PosPay System is a multi-tenant SaaS business management system supporting five business types: retail, restaurant, supermarket, auto service, and vehicle dealership. Built with modern web technology, it provides a complete suite of business tools in a single platform with real-time synchronization and AI-powered insights.

Every plan includes every feature — businesses only pay for storage as they grow. The first month of the first company per account is free with no credit card required; after it, continued use needs a subscription, and a company without one is locked until it subscribes.

Website: https://pospay.systems

## Features by Module

### Point of Sale (POS)
- Fast checkout with barcode scanning
- Multiple payment methods (cash, card, bank transfer, credit, gift card)
- Split payments and partial payments
- Customer-facing display
- Receipt printing and email receipts
- POS shift management and cash drawer tracking
- End-of-day closing reports
- Offline-capable transactions

### Inventory Management
- Multi-warehouse stock tracking
- Stock transfers between warehouses
- Serial number tracking
- Batch and expiry date management
- Reorder point alerts with AI suggestions
- Stock takes and physical counts
- Barcode and SKU management
- Import/export via Excel

### Accounting
- Double-entry bookkeeping
- Chart of accounts
- Journal entries
- Bank reconciliation
- Budget management with cost centers
- Tax templates and calculations
- Payment entries (receive, pay, internal transfer)
- Financial reports (P&L, balance sheet, trial balance)
- Period closing

### HR & Payroll
- Employee management
- Salary structures and components
- Payroll processing
- Salary slips
- Employee advances and deductions
- Attendance tracking
- Employment type management (full-time, part-time, contract)

### Restaurant Management
- Kitchen Display System (KDS)
- Table management with floor plan editor
- Reservations
- Dine-in, takeaway, drive-through, and delivery orders
- Recipe costing and management
- Modifier groups for menu customization
- Waste tracking
- Multi-kitchen routing

### Auto Service
- Work order management
- Vehicle tracking and history
- Multi-point vehicle inspections
- Insurance estimate creation and tracking
- Parts inventory with OEM cross-references
- Core return tracking
- Appointment scheduling
- Service type management

### Vehicle Dealership
- Vehicle inventory management
- Sales pipeline tracking
- Customer inquiries and follow-ups
- Test drive scheduling
- Trade-in management
- Vehicle costing and profit tracking

### AI-Powered Features
- AI chat assistant for business questions
- Smart reorder suggestions
- Anomaly detection alerts
- Intelligent error logging and resolution suggestions
- AI-powered analytics dashboards

### Platform Features
- Unlimited users on every plan
- Unlimited locations and warehouses
- Role-based access control (owner, manager, cashier, technician, chef, waiter, and more)
- Real-time WebSocket synchronization across all devices
- Row-level security for tenant data isolation
- Multi-currency support
- Activity logging and audit trail
- Import/export with Excel support
- Custom letter heads and print templates
- Loyalty programs and gift cards
- Commission tracking
- Customer and supplier management

## Pricing

All plans include every feature. Pricing is based on storage only.

### Free First Month
- Price: Free for one month (first company per account), then a paid plan
- Database storage: 80 MB
- File storage: 100 MB
- All features included
- Unlimited users
- No credit card required

### Starter Plan
- Price: Rs. 1,990/month (annual: Rs. 1,592/month)
- Database storage: 500 MB
- File storage: 1 GB
- All features included
- Unlimited users

### Professional Plan
- Price: Rs. 4,990/month (annual: Rs. 3,992/month)
- Database storage: 2 GB
- File storage: 5 GB
- All features included
- Unlimited users

### Enterprise Plan
- Price: Rs. 9,990/month (annual: Rs. 7,992/month)
- Database storage: 10 GB
- File storage: 20 GB
- All features included
- Unlimited users

## Getting Started

1. **Register**: Create an account at https://pospay.systems/register — no credit card needed; the free month starts with your first company
2. **Create your company**: Choose your business type (retail, restaurant, supermarket, auto service, or dealership)
3. **Configure**: Set up categories, add items or services, invite your team
4. **Start selling**: Open the POS terminal and process your first transaction

## Technology

- Built with Next.js, React, and PostgreSQL
- Real-time updates via WebSocket
- Row-level security for database-level tenant isolation
- AI integrations for smart business insights
- Progressive Web App (PWA) support
- Cloud-hosted with automatic backups
- SSL/TLS encryption

## Business Types Supported

| Type | Key Use Case | URL |
|------|-------------|-----|
| Retail | Stores, shops, boutiques | https://pospay.systems/retail |
| Restaurant | Cafes, restaurants, food service | https://pospay.systems/restaurant |
| Supermarket | Grocery, departments, high-volume | https://pospay.systems/supermarket |
| Auto Service | Workshops, garages, service centers | https://pospay.systems/auto-service |
| Dealership | Vehicle sales, showrooms | https://pospay.systems/dealership |

## Contact

- Website: https://pospay.systems
- Support: ${CONTACT_EMAILS.support}
- About: https://pospay.systems/about
- Contact form: https://pospay.systems/contact

## Legal

- Privacy Policy: https://pospay.systems/privacy
- Terms of Service: https://pospay.systems/terms
`

  return new NextResponse(content, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=86400, s-maxage=86400',
    },
  })
}
