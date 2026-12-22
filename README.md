# CHURCH MANAGEMENT PRO

Cloud-first church operations application for people, branches, contributions, expenses, events, attendance and ministry administration.

## Production

- https://church-management-pro.vercel.app
- Source repository: https://github.com/jnrman-creator/church-management-pro
- Hosting: Vercel
- Database: Neon PostgreSQL

## Local development

Requirements: Node.js 20 or newer and a PostgreSQL database.

\`\`\`bash
npm install
cp .env.example .env
# Set DATABASE_URL in .env (never commit secrets)
npm test
\`\`\`

The API is served under \`/api\`; the health endpoint is \`/api?action=health\`. The browser app is \`index.html\` plus \`app.js\`.

## Existing database

This project is connected to an existing Neon database. Do not run destructive reset scripts or replace the database to troubleshoot sign-in. See \`db/\` for historical migration files and \`docs/PHASE_STATUS.md\` for the actual delivered scope and remaining work.

## Security notes

Passwords are hashed, session tokens are stored as SHA-256 hashes, session cookies are HttpOnly/Secure/SameSite, and writes enforce same-origin checks. Role checks are applied to finance and pastoral routes. Database-level row security, MFA, encrypted pastoral fields, formal recovery, and independent penetration testing remain pending. Do not store highly sensitive care notes until those controls are complete.
