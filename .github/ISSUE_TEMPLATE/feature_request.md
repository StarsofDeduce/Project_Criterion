---
name: Feature / Rule / Adapter Request
about: Propose a new engineering rule, host adapter, or policy capability
title: "[Feature]: "
labels: enhancement
---

## Scenario / Pain Point
What AI-assisted development failure mode or workflow does this address?

## Proposed Solution
- Rule domain / Host adapter / Core engine change:
- Trigger event(s): (`session_start`, `pre_tool_use`, `post_tool_use`, `stop`, `git_*`)
- Can it run at 0 tokens (L1 deterministic) or does it require an on-demand micro-skill (L3)?

## Token & Ergonomics Considerations
When should this rule skip automatically (e.g., prototype stage, low risk, ignorePaths)?
