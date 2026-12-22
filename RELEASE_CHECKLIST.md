# Release verification checklist

- [ ] Configure server-only `DATABASE_URL` in Vercel.
- [ ] Apply Neon SQL migrations in numeric order.
- [ ] Confirm `/api?action=health` returns healthy.
- [ ] Test church registration and sign-in from separate browsers/devices.
- [ ] Verify Church A cannot read or mutate Church B data.
- [ ] Verify staff branch-level access boundaries.
- [ ] Test login throttling, session expiry and logout.
- [ ] Add account recovery and email verification before broad launch.
- [ ] Complete invitations, role management and branch membership workflows.
- [ ] Complete attendance, departments and accounting workflows.
- [ ] Implement export, encrypted backup and a tested restore procedure.
- [ ] Implement offline write queue and conflict handling before claiming offline editing.
- [ ] Run automated integration, accessibility, browser and security testing.
- [ ] Obtain independent security review before storing sensitive church records.
