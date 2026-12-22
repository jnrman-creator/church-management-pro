# Cloud backend setup

## Hosting and database
- Host on Vercel with Node.js serverless functions.
- Use Neon PostgreSQL. Configure `DATABASE_URL` as an encrypted server-only Vercel environment variable for Production, Preview and Development.
- Never expose `DATABASE_URL` to browser code or commit secrets.

## Database migrations
Apply these files to the Neon database in order:
1. `db/0001_neon_core.sql`
2. `db/0002_operations.sql`
3. `db/0003_security.sql`

## API
The API is served from `/api`. Health check: `/api?action=health`.

## Operational caution
This build is a foundation and not a complete production church ERP. Test tenant isolation, permissions, account recovery, backups/restores and all workflows before onboarding real churches. Do not place sensitive pastoral-care notes in browser storage.
