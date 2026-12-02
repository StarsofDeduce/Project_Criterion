---
name: criterion-pr-craft
description: >-
  On-demand skill awakened by Criterion to produce crisp, high-signal Pull Request
  and push descriptions grounded in actual diff, configured language/template,
  and verification evidence.
---

# Criterion PR & Delivery Craft

Produce a concise, reviewer-friendly description strictly grounded in the current branch diff.

## Template Respect
- If Criterion's `Scope` specifies `Lang` (`zh` or `en`) and `Sections`, follow that exact language and section order.
- Otherwise default to:
  1. **Summary (What & Why)**: 2–4 bullets explaining motivation and behavior change.
  2. **Impact & Risk**: Breaking changes, migrations, config/env updates, or sensitive paths touched.
  3. **Verification Evidence**: Cite exact commands actually run (tests, typecheck, build) and outcomes. Never fabricate runs.
  4. **Rollback / Follow-up** (only if non-trivial): Safe revert steps.

## Anti-Patterns to Avoid
- Vague titles like `update code` or `fix bug`.
- Claiming "all tests pass" without running them.
- Burying breaking changes or schema updates inside routine summaries.
