## Summary

<!-- Briefly describe what this PR changes and why. -->

Fixes #

## Type of Change

- [ ] Bug fix (non-breaking change with regression test)
- [ ] New feature (non-breaking change with automated tests)
- [ ] Security hardening
- [ ] Documentation / DX improvement
- [ ] Breaking change

## Security & Architecture Checklist

- [ ] All permissions and room access rules are enforced server-side (`canAccessRoom` / `resolveHttpIdentity`)
- [ ] Any new Socket.IO events use Zod schemas via `safeOn()`
- [ ] Exam / interview AI restrictions and hidden test/answer-key protections remain intact
- [ ] No secrets, `.env` files, or SQLite `.db` files are committed

## Verification

- [ ] `cd backend && npm test` passes
- [ ] `cd frontend && npm run lint` passes
- [ ] `cd frontend && npm run build` passes
- [ ] Screenshots attached (for UI changes)
