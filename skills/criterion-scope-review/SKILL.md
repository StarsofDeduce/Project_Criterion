---
name: criterion-scope-review
description: >-
  On-demand skill awakened by Criterion when change blast radius exceeds scope-drift
  thresholds, preventing unintended AI refactors from slipping into commits.
---

# Criterion Scope & Blast-Radius Review

Criterion detected an unusually wide change set across files or modules.

## Quick Triage (Stay Concise)
1. Inspect `git status` and `git diff --stat`.
2. Classify touched files into:
   - **Core**: Directly required by the user's request.
   - **Incidental**: Formatting churn, opportunistic refactors, or unrelated edits.
3. **Action**:
   - Revert incidental edits that add review noise or risk without clear value.
   - If the scope is legitimately large, group changes into logical, atomic commits rather than one giant commit.
   - Report the cleaned scope briefly before committing or finishing.
