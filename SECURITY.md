# Security Policy

## Privacy & Local-First Guarantee

Project Criterion is designed to run **100% locally**:
- Core rule evaluation, Git inspection, secret scanning, and trace logging never make external network requests (the only network operation is optional `git fetch` to your repository's own configured Git remote, bounded by a short timeout and TTL cache).
- No telemetry, source code, diffs, or credentials are uploaded to any third-party service.
- All personal configurations, session caches, waivers, and traces stay strictly inside `~/.criterion/` (or `CRITERION_HOME`).

## Reporting a Vulnerability

If you discover a security issue in Project Criterion (for example: command injection in hook adapters, bypass of secret-scanning rules, or unsafe plugin loading):

1. **Do not** open a public issue with exploit details for sensitive security bugs.
2. Use GitHub's **Private Vulnerability Reporting** (Security Advisories) in this repository, or contact the maintainer privately.
3. Include minimal reproduction steps, affected host adapter/OS, and suggested remediation if available.

We aim to acknowledge reports within 48 hours and release a fix promptly once confirmed.
