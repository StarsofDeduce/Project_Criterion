---
name: criterion-security-audit
description: >-
  Focused, token-efficient security audit skill awakened on-demand by Criterion
  when high-risk paths (auth, SQL, crypto, payment, CI, migrations) change at
  delivery or release stage.
---

# Criterion Targeted Security Audit

You were awakened because Criterion detected a **high-risk change** at a delivery or release checkpoint.

## Token Discipline (Strict)
1. **Audit ONLY the files listed in Criterion's `Scope` line** and their immediate callers/callees.
2. **Do NOT scan unrelated directories or files** across the repository.
3. Keep the report concise: only list real, exploitable, or concrete security gaps.

## Focused Checklist
Inspect the scoped diff for:
1. **Authentication & Authorization**: Missing auth checks, broken object-level access control (IDOR), privilege escalation, overly permissive defaults.
2. **Injection & Execution**: SQL/NoSQL injection, command/shell injection, template injection, path traversal (`../`), unsafe deserialization, SSRF.
3. **Secrets & Data Exposure**: Hardcoded credentials, sensitive fields leaked in logs/errors/responses, weak crypto or disabled TLS verification.
4. **Input Validation & Race Conditions**: Missing bounds/schema checks on untrusted input, TOCTOU / double-spend / missing idempotency on critical mutations.
5. **CI / Infra / Dependencies**: Untrusted PR workflow execution, overly broad permissions, suspicious newly added packages.

## Output Format
- **Status**: `PASS` | `FIX_REQUIRED`
- **Findings** (if any): `[Severity] file:line — concise root cause + minimal concrete fix`
- Fix any `High`/`Critical` findings before proceeding, or explicitly record a rationale if waived.
