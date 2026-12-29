# Security Policy

## Supported Versions

Security updates are applied directly to the `main` branch of **CollabOS**.

| Version / Branch | Supported |
|---|---|
| `main` (latest) | Yes |
| Older commits | No |

---

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues, pull requests, or discussions.**

If you discover a security vulnerability in CollabOS—especially involving authentication/RBAC bypasses, exam or answer-key leaks, Docker/sandbox escapes, Yjs crash vectors, CSRF/CORS/CSP flaws, or AI/RAG data leakage—please report it privately:

1. **GitHub Private Vulnerability Reporting** *(preferred)*: Use the **Security -> Advisories -> Report a vulnerability** workflow on https://github.com/Harsh-Codes-77/Collab_OS/security/advisories/new.
2. **Email**: Contact **pharshpathak703@gmail.com** with `[CollabOS Security]` in the subject line.

Please include:

- A clear description of the vulnerability and its security impact
- Exact reproduction steps, minimal proof-of-concept script, or failing test case
- Affected file paths, endpoints, or socket events
- Any suggested remediation if known

---

## Response Timeline

- **Acknowledgment**: Within 48 hours of receipt
- **Triage & Assessment**: Within 5 business days
- **Fix & Advisory**: Coordinated once a verified regression test and patch are ready

Please allow reasonable time for investigation and remediation before publicly disclosing details.
