# Church Management Pro — delivery status

## Current online release

The production site is served from Vercel and uses the existing Neon PostgreSQL project. The existing database and owner account are preserved.

- Production URL: https://church-management-pro.vercel.app
- Source: https://github.com/jnrman-creator/church-management-pro
- Database: Neon PostgreSQL, existing project \`church-management-pro\`
- Default currency/timezone: GHS / Africa/Accra

## Implemented in this release

- Responsive sign-in and church registration screens.
- HttpOnly, Secure, SameSite session cookie; password hashing with bcrypt.
- Login attempt throttling and same-origin checks on writes.
- Church membership and branch-aware session context.
- Dashboard metrics for members, giving, expenses and upcoming events.
- Member records, branches, contributions, expenses, funds and events.
- Attendance session creation and session listing.
- Departments, staff, pastoral records, sermons, assets and pledges.
- Finance access restricted to owner/admin/accountant roles.
- Pastoral care access restricted to owner/admin/pastor roles.
- Basic church profile settings.
- Audit records for account creation, record creation, settings changes and pastoral reads.

## Important limitations — not yet production complete

The full specification contains substantially more than the current release. The following are still pending and must not be represented as complete:

- Email verification, password reset/recovery, MFA/passkeys, SSO and device/session management.
- Fine-grained configurable permissions, campus-scoped ABAC, database-enforced RLS and field-level encryption.
- Full people/family/guardian lifecycle, imports, duplicate merge and member portal.
- Online giving/payment processor integration, recurring gifts, receipts/statements, refunds and payment webhooks.
- Double-entry posting workflows, bank reconciliation, locked deposits and accounting exports.
- Named attendance roster, QR check-in, child check-in/pick-up security and offline sync.
- Group membership/messaging, event registration, room booking and calendar integrations.
- Volunteer rosters, background checks and swap workflows.
- Encrypted pastoral case notes, prayer visibility workflows and task assignments.
- Email/SMS campaigns, consent center, PWA push notifications and sermon media hosting.
- Full reporting, data exports, backups/restore drills, observability and load testing.
- Comprehensive end-to-end tests and independent security review.

## Deployment and verification

1. Configure \`DATABASE_URL\` as a server-only encrypted Vercel environment variable.
2. Confirm the production API health endpoint returns \`{"ok":true}\`:
   \`/api?action=health\`.
3. Run \`npm test\` before release.
4. Test sign-in with an existing owner account; do not reset the production database to recover access.
5. Test every role with separate accounts before granting access to real pastoral or financial data.

## Data safety

Do not store payment card numbers in this application. Do not use the current pastoral module for highly confidential counselling notes until field-level encryption, strict care-area permissions, and access-review controls are complete.
