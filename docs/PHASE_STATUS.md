# Church Management Pro — current delivery status

## Live cloud release

- Production: https://church-management-pro.vercel.app
- Source: https://github.com/jnrman-creator/church-management-pro
- Hosting: Vercel
- Database: existing Neon PostgreSQL project
- Default currency/timezone: GHS / Africa/Accra

Existing church and owner records are preserved. Schema changes in migrations 0004 and 0005 are additive and idempotent.

## Implemented modules

- Sign-in and church registration with hashed passwords, secure session cookies and login throttling.
- Church dashboard, member register, branches, contributions, expenses, funds and events.
- Attendance service sessions and member attendance records.
- Department and staff records, sermons, pledges and asset register.
- Household records and household-member links, including guardian designation.
- Member CSV import with preview, required-field validation, duplicate email/phone skipping, and CSV export.
- Ministry groups and member assignments.
- Volunteer assignments.
- Child check-in with household guardian validation and one-time hashed pickup codes.
- Double-entry journal creation, balanced-journal validation and posting.
- Seeded chart of accounts for cash, bank, mobile money, funds, income and expenses.
- Contributions and expenses automatically create balanced posted journal entries.
- Trial balance, posted income/expense summaries and balance-sheet reporting.
- Confidential pastoral case notes encrypted at rest with AES-256-GCM using a server-only Vercel environment secret. The old unencrypted pastoral API is disabled.
- Giving-plan records, pending provider activation.
- Paystack hosted checkout initialization, signed webhook verification, duplicate-webhook protection and automatic contribution/ledger posting. Live checkout still requires the church's Paystack secret key.
- Email/SMS outbox interface with provider configuration checks.
- Installable PWA manifest and offline shell cache. Authenticated API responses are never cached.

## Provider setup still required

Live external services cannot be activated without the church's own provider credentials:

- Paystack secret key and webhook URL configuration for hosted giving; recurring billing subscription creation and webhook reconciliation still need finishing. Configure webhook URL as https://church-management-pro.vercel.app/api?action=paystack-webhook.
- Resend API key and verified sender domain for email delivery.
- Hubtel client credentials and sender ID for SMS delivery.

Giving plans remain pending_setup until hosted checkout and recurring billing webhooks are completed. Communications cannot be delivered by the outbox until a provider worker and credentials are configured.

## Security and production hardening still required

- Database-level row-level security with a dedicated least-privilege runtime role and request-scoped database context. Current API queries enforce church and branch scoping in application code; do not claim RLS is enabled.
- MFA/passkeys, account recovery and trusted-device/session controls.
- Independent penetration testing and access-control tests across multiple churches and branches.
- Automated encrypted backups, restore drills and documented recovery objectives.
- Field-level access policy review for child and pastoral records, plus data retention/deletion workflows.
- Full accounting period locks, bank reconciliation, statement exports, void/reversal workflows and accountant approval policies.
- Payment-provider hosted checkout, signed webhooks, idempotency and reconciliation.
- Real email/SMS worker, delivery retries, unsubscribe/consent controls and campaign management.
- Member self-service portal, member authentication, family portal and profile change approvals.
- Spreadsheet import with validation, preview, duplicate detection and rollback.
- Advanced dashboards, cash flow, fund restrictions, balance sheet and formal financial statements.
- Calendar, payment, identity and messaging integrations.
- End-to-end browser tests, concurrency/load testing and operational alerting.

## Safe release checklist

1. Verify the Vercel production deployment and /api?action=health.
2. Sign in using the existing owner account; do not reset the production database.
3. Test with a non-production member and a non-production child record before using child check-in in a live service.
4. Test journal creation with balanced debit and credit lines, then verify the trial balance.
5. Verify pastoral case visibility using separate owner and pastor accounts.
6. Configure payment, email and SMS credentials only in Vercel encrypted environment variables; never commit credentials.
7. Complete RLS, backup/restore and independent security testing before storing highly sensitive live data at scale.
