---
name: criterion-release-gate
description: >-
  On-demand skill awakened by Criterion during release-stage pushes or tags to
  verify sync, build/tests, migrations, and rollback readiness.
---

# Criterion Release Readiness Gate

Verify the following before pushing or publishing a release:

1. **Remote Sync**: Branch is up to date with upstream and no unintended local edits remain untracked or unstaged.
2. **Verification**: Full test suite, typecheck, and production build have passed on the exact commit being released.
3. **Security & Secrets**: No debug flags, hardcoded secrets, or unreviewed sensitive-path changes.
4. **Versioning & Compatibility**: Version bump / changelog / migration notes / breaking changes are explicit.
5. **Rollback**: Confirm how this release can be reverted cleanly if a regression surfaces.
