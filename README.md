# POSPAY_NEW

A multi-tenant SaaS Point of Sale and ERP system built with **Next.js 16**, **React 19**, and **PostgreSQL**. Supports five business types: Retail, Restaurant, Supermarket, Auto Service, and Dealership.

> POSPAY_NEW is a modified fork of the open-source Retail Smart ERP project, distributed under the GPL-3.0 licence. See [LICENSE](LICENSE).

## Resuming project work

Start with the [PosPay team handoff](docs/pospay/handoff/README.md) for the manager and six lead
briefs, the last verified checkpoints, and the work that a fresh clone does **not** contain.

## Features

### Core POS
- Real-time Point of Sale with barcode scanning
- Multi-payment method support (cash, card, bank transfer, cheque)
- Receipt printing and thermal printer integration
- Shift management with cash reconciliation
- Layaway and gift card support
- Loyalty program with points tracking

### Multi-Tenant Architecture
- Subdomain-based tenant isolation (`company.<your-domain>`)
- Row Level Security (RLS) at the database level
- Per-tenant settings, currency, and branding
- Role-based access control with 15+ roles
- Per-company storage quota tracking

### Business Type Modules

| Module | Business Types |
|--------|---------------|
| **Inventory & Items** | All |
| **Customers & Suppliers** | All |
| **Sales & Purchases** | All |
| **Accounting** | All (Chart of accounts, journal entries, bank reconciliation, budgets) |
| **HR & Payroll** | All (Employees, salary structures, payroll runs, advances) |
| **Work Orders** | Auto Service |
| **Vehicle Management** | Auto Service, Dealership |
| **Appointments** | Auto Service |
| **Insurance Estimates** | Auto Service |
| **Kitchen Display & Floor Plan** | Restaurant |
| **Table Reservations** | Restaurant |
| **Recipe Management** | Restaurant |
| **Dealership Sales** | Dealership |
| **Test Drives** | Dealership |

### Real-Time Updates
- WebSocket-powered live data sync across all connected clients
- Document presence awareness (see who else is editing)
- Instant POS updates across terminals

### AI Intelligence
- Smart warnings and anomaly detection
- AI-powered error logging and analysis
- Content analysis for file uploads

### Account Management
- Multi-company support from a single account
- Database and file storage usage tracking per company
- Wallet system with billing and payments
- Team management across companies

## Tech Stack

| Layer | Technology |
|-------|-----------|
| **Framework** | Next.js 16 (App Router) |
| **UI** | React 19, Tailwind CSS 4, Lucide Icons |
| **Database** | PostgreSQL with Drizzle ORM |
| **Auth** | NextAuth v5 (JWT strategy) |
| **Real-Time** | Custom WebSocket server |
| **State** | Zustand |
| **File Storage** | Cloudflare R2 |
| **AI** | DeepSeek (primary), Google Gemini (fallback) |
| **Email** | Resend |
| **Deployment** | Railway |

## Getting Started

### Prerequisites
- Node.js 20+
- PostgreSQL 15+
- npm

### Installation

1. **Clone the repository**
   ```bash
   git clone <your-repository-url> pospay-new
   cd pospay-new
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Set up environment variables**
   ```bash
   cp .env.example .env
   ```
   Edit `.env` with your database credentials and API keys.

4. **Set up the database**
   ```bash
   # Run migrations (they create the app_user role that row-level security uses,
   # so the connecting user needs permission to create roles on a new database)
   npm run db:migrate

   # Create super admin user (reads SUPER_ADMIN_EMAIL and SUPER_ADMIN_PASSWORD)
   npm run db:seed-admin
   ```
   Keep `DATABASE_APP_ROLE=app_user` set; without it tenant queries run without row-level security
   in development, and `withTenant`/`withTenantTransaction` throw in production.

5. **Start the development server**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000).

### Available Scripts

```bash
npm run dev              # Start dev server with WebSocket support
npm run dev:next         # Start Next.js only (no WebSocket)
npm run build            # Production build
npm run start            # Run production server (does not run migrations)
npm run lint             # ESLint
npx tsc --noEmit         # TypeScript type checking
npm run db:generate      # Generate migration files from schema changes
npm run db:migrate       # Run pending migrations
npm run db:studio        # Open Drizzle Studio GUI
npm test                 # Run unit tests (Jest)
npm run test:e2e         # Run Playwright tests (needs the E2E_* variables)
```

### Production deployment

- Required environment variables, in addition to the database and auth settings:
  - `DATABASE_APP_ROLE`: tenant queries throw in production without it.
  - `DATABASE_URL` and `DATABASE_PRIVILEGED_URL`: two different logins (WSR-004). `DATABASE_URL` logs in as `pospay_tenant` and is used only for tenant-scoped queries; `DATABASE_PRIVILEGED_URL` logs in as the table owner and is used for everything else, including migrations. `server.ts` exits in production when `DATABASE_PRIVILEGED_URL` is missing or equal to `DATABASE_URL`.
  - Existing database, one-time setup before the first deploy that contains migration 0138, as the owner login: `CREATE ROLE pospay_tenant LOGIN PASSWORD '<new secret>' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE INHERIT; GRANT app_user TO pospay_tenant;`. Then set `DATABASE_PRIVILEGED_URL` to the current owner URL and `DATABASE_URL` to the `pospay_tenant` login, and deploy. The migration skips creating a role that exists and applies the grants; it runs on `DATABASE_URL_ADMIN`, else `DATABASE_PRIVILEGED_URL`.
  - New database: run `npm run db:migrate` with `DATABASE_URL_ADMIN` (or `DATABASE_PRIVILEGED_URL`) set to the owner login first; 0073 creates `app_user` and 0138 creates `pospay_tenant` with `NOLOGIN`. Then `ALTER ROLE pospay_tenant LOGIN PASSWORD '<new secret>';`, set `DATABASE_URL` to that login, and start the app.
  - The privileged login must be a superuser or have `BYPASSRLS`; owning the tables is not enough, because most tenant tables use `FORCE ROW LEVEL SECURITY`. In production `server.ts` checks both logins against the database before it listens, and exits when they are the same role, the tenant login can escalate, or the privileged login cannot bypass RLS. If `DATABASE_PRIVILEGED_URL` logs in as a different role from the one that ran the migrations, run `GRANT EXECUTE ON FUNCTION public.update_all_tenant_storage() TO <that role>`; the app refuses to start otherwise.
  - `INTERNAL_API_SECRET`: `server.ts` exits at startup without it. Use a value different from `NEXTAUTH_SECRET` (this is not checked). Generate one with `openssl rand -hex 32`.
- Migrations run as a separate deploy step, never inside `npm start`.
  - On Railway, `railway.json` sets `deploy.preDeployCommand` to `npm run db:migrate`, and a failed migration stops the deploy.
  - On other hosts, run `npm run db:migrate` before starting the new version.

## Project Structure

```
src/
├── app/
│   ├── (auth)/           # Login, register (no auth required)
│   ├── c/[slug]/         # Tenant-scoped pages
│   │   ├── dashboard/    # Dashboard
│   │   ├── pos/          # Point of Sale
│   │   ├── items/        # Inventory management
│   │   ├── customers/    # Customer management
│   │   ├── sales/        # Sales history
│   │   ├── work-orders/  # Auto service work orders
│   │   ├── accounting/   # Chart of accounts, journals, budgets
│   │   ├── hr/           # Employees, payroll
│   │   ├── restaurant/   # Kitchen, tables, orders, recipes
│   │   └── settings/     # Tenant settings
│   ├── account/          # Cross-tenant account management
│   ├── api/              # RESTful API routes
│   └── sys-control/      # System admin panel
├── components/
│   ├── layout/           # Sidebar, Navbar
│   ├── modals/           # 30+ modal components
│   └── ui/               # Reusable UI components
├── hooks/                # Custom React hooks
└── lib/
    ├── auth/             # NextAuth config, roles, permissions
    ├── ai/               # AI integrations
    ├── db/               # Drizzle ORM, schema, RLS helpers
    └── websocket/        # WebSocket server & client
```

## Contributing

We welcome contributions! Here's how to get started:

1. **Fork** this repository
2. **Create** a feature branch (`git checkout -b feature/amazing-feature`)
3. **Commit** your changes (`git commit -m 'Add amazing feature'`)
4. **Push** to the branch (`git push origin feature/amazing-feature`)
5. **Open** a Pull Request

### Guidelines
- Follow the existing code style and patterns
- All API routes must use `validateBody()` for request validation
- Include tenant filtering in all database queries
- Use real-time hooks (`useRealtimeData`) for data-displaying components
- Use server-side pagination (`usePaginatedData`) for list pages
- Test your changes locally before submitting

## License

This project is licensed under the [GNU General Public License v3.0](LICENSE). It is a modified version of Retail Smart ERP; upstream copyright notices are retained as the licence requires.
