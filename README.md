# CHURCH MANAGEMENT PRO

Multi-church management application foundation with a Vercel serverless API and Neon PostgreSQL.

## Deploy

1. Import this repository into the Vercel team/project.
2. Configure `DATABASE_URL` as a server-only environment variable for Production, Preview and Development.
3. Apply SQL migrations in `db/` in numeric order to the Neon database.
4. Deploy and verify `/api?action=health`.

See `CLOUD_BACKEND_SETUP.md` and `RELEASE_CHECKLIST.md` before onboarding real churches.

## Current scope

Includes church registration and sign-in, session handling, summary data, branches, members, contributions, expenses and events. This is a foundation release, not a complete production church ERP. Review the checklist for missing workflows and controls.
