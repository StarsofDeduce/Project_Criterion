import { detectExecutionLoop, type CriterionRule } from '@criterion/core';

const DESTRUCTIVE_PATTERNS: Array<{ label: string; regex: RegExp; hardBlock: boolean }> = [
  { label: 'recursive delete of root/home/workspace', regex: /\brm\s+-[a-z]*r[a-z]*f[a-z]*\s+(\/|~|\.|"\."|\*)(\s|$)/i, hardBlock: true },
  { label: 'PowerShell recursive force remove', regex: /\bRemove-Item\b.*-Recurse.*-Force/i, hardBlock: false },
  { label: 'git reset --hard', regex: /\bgit\s+reset\s+--hard\b/i, hardBlock: false },
  { label: 'git clean -fd', regex: /\bgit\s+clean\s+-[a-z]*f[a-z]*d/i, hardBlock: false },
  { label: 'git push --force', regex: /\bgit\s+push\b.*(\s-f\b|\s--force\b)/i, hardBlock: false },
  { label: 'SQL DROP/TRUNCATE statement', regex: /\b(DROP\s+(TABLE|DATABASE|SCHEMA)|TRUNCATE\s+TABLE)\b/i, hardBlock: true },
  { label: 'insecure recursive chmod 777', regex: /\bchmod\s+-R\s+777\b/i, hardBlock: true },
];

const MANIFEST_TO_LOCKFILE: Record<string, string[]> = {
  'package.json': ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'bun.lock'],
  'cargo.toml': ['cargo.lock'],
  'pyproject.toml': ['poetry.lock', 'uv.lock'],
  'go.mod': ['go.sum'],
};

const LOCKFILE_TO_MANIFEST: Record<string, string> = {
  'package-lock.json': 'package.json',
  'pnpm-lock.yaml': 'package.json',
  'yarn.lock': 'package.json',
  'bun.lock': 'package.json',
  'cargo.lock': 'cargo.toml',
  'poetry.lock': 'pyproject.toml',
  'uv.lock': 'pyproject.toml',
  'go.sum': 'go.mod',
};

export const scopeGuardRules: CriterionRule[] = [
  {
    id: 'scope-guard/loop-detector',
    domain: 'scope-guard',
    title: 'Agent execution loop & blind retry breaker',
    description:
      '0-token sliding-window detector that breaks repeated identical failures, no-progress command retries, and A-B oscillation loops.',
    events: ['pre_tool_use', 'stop', 'manual_check'],
    minTier: 'chill',
    defaultAction: 'block',
    evaluate(ctx) {
      const loop = detectExecutionLoop(ctx.session, ctx.event, {
        repeatThreshold: ctx.config.loopRepeatThreshold,
        windowSeconds: ctx.config.loopWindowSeconds,
        now: ctx.now,
      });
      if (!loop.detected) return null;

      const action =
        ctx.event.event === 'pre_tool_use'
          ? loop.kind === 'repeated-failure' || loop.kind === 'oscillation'
            ? 'block'
            : 'ask'
          : 'nudge';

      return {
        action,
        severity: action === 'nudge' ? 'warn' : 'error',
        summary: loop.summary ?? 'Execution loop detected.',
        detail: loop.detail,
        suggestion:
          'Stop retrying the same failing action blindly: inspect root cause, edit code/config first, cancel hung processes (`criterion kill-bad`), or ask the user.',
        fingerprint: `loop:${loop.kind}:${loop.fingerprint}`,
      };
    },
  },
  {
    id: 'scope-guard/destructive-command',
    domain: 'scope-guard',
    title: 'Destructive command safety gate',
    description: 'Intercepts irreversible shell or git commands before execution.',
    events: ['pre_tool_use'],
    minTier: 'chill',
    defaultAction: 'ask',
    evaluate(ctx) {
      const cmd = ctx.event.command;
      if (!cmd) return null;

      for (const pat of DESTRUCTIVE_PATTERNS) {
        if (pat.regex.test(cmd)) {
          return {
            action: pat.hardBlock || ctx.effectiveTier === 'paranoid' ? 'block' : 'ask',
            severity: 'error',
            summary: `Destructive command intercepted (${pat.label}).`,
            detail: `Command: ${cmd.slice(0, 140)}`,
            suggestion: 'Verify the exact target and prefer reversible alternatives (or explicitly confirm/waive).',
            fingerprint: `destructive:${pat.label}`,
          };
        }
      }
      return null;
    },
  },
  {
    id: 'scope-guard/scope-drift',
    domain: 'scope-guard',
    title: 'Change scope & blast-radius drift detector',
    description: 'Detects when edits expand across too many files or unrelated modules and wakes targeted scope review.',
    events: ['stop', 'git_pre_commit', 'manual_check'],
    minTier: 'strict',
    stages: ['deliver', 'release'],
    defaultAction: 'wake_skill',
    estimatedTokensWhenRun: 1800,
    evaluate(ctx) {
      if (!ctx.git.isRepo) return null;
      const fileCount = ctx.git.changedFiles.length;
      const moduleCount = ctx.risk.touchedModules.length;

      const overFiles = fileCount >= ctx.config.scopeDriftFileThreshold;
      const overModules = moduleCount >= ctx.config.scopeDriftModuleThreshold;
      if (!overFiles && !overModules) return null;

      return {
        action: 'wake_skill',
        severity: 'warn',
        summary: `Wide blast radius detected (${fileCount} files across ${moduleCount} modules).`,
        detail: `Modules touched: ${ctx.risk.touchedModules.slice(0, 8).join(', ')}`,
        suggestion: 'Check for unintended refactors or unrelated edits before committing/finishing.',
        skillToWake: 'criterion-scope-review',
        skillContext: `Changed ${fileCount} files (${ctx.risk.changedLines} lines) across: ${ctx.risk.touchedModules.join(', ')}`,
        fingerprint: `scope-drift:${fileCount}:${moduleCount}`,
      };
    },
  },
  {
    id: 'scope-guard/large-diff-chunking',
    domain: 'scope-guard',
    title: 'Oversized diff atomic-commit nudge',
    description: 'Suggests splitting oversized diffs (> largeDiffLineThreshold lines) into smaller reviewable commits.',
    events: ['git_pre_commit', 'stop', 'manual_check'],
    minTier: 'standard',
    stages: ['deliver', 'release'],
    defaultAction: 'nudge',
    estimatedTokensWhenRun: 500,
    evaluate(ctx) {
      if (!ctx.git.isRepo) return null;
      if (ctx.risk.changedLines < ctx.config.largeDiffLineThreshold) return null;

      return {
        action: 'nudge',
        severity: 'info',
        summary: `Large single diff detected (${ctx.risk.changedLines} lines across ${ctx.git.changedFiles.length} file(s)).`,
        suggestion: 'Consider splitting unrelated logical units into smaller atomic commits for easier review and rollback.',
        fingerprint: `large-diff:${Math.floor(ctx.risk.changedLines / 100)}`,
      };
    },
  },
  {
    id: 'scope-guard/dependency-change',
    domain: 'scope-guard',
    title: 'Dependency manifest & hallucination check',
    description: 'Flags added/changed dependencies to verify package validity and lockfile sync.',
    events: ['git_pre_commit', 'stop', 'manual_check'],
    minTier: 'standard',
    stages: ['deliver', 'release'],
    defaultAction: 'nudge',
    estimatedTokensWhenRun: 400,
    evaluate(ctx) {
      if (ctx.risk.dependencyFiles.length === 0) return null;

      const changedLower = new Set(
        ctx.git.changedFiles.map((f) => f.replace(/\\/g, '/').split('/').pop()!.toLowerCase()),
      );

      const missingLockNote: string[] = [];
      for (const depFile of ctx.risk.dependencyFiles) {
        const base = depFile.replace(/\\/g, '/').split('/').pop()!.toLowerCase();
        const expectedLocks = MANIFEST_TO_LOCKFILE[base];
        if (expectedLocks && !expectedLocks.some((lock) => changedLower.has(lock))) {
          missingLockNote.push(base);
        }
      }

      const detail =
        missingLockNote.length > 0
          ? `Manifest modified (${missingLockNote.join(', ')}) without a lockfile update in diff.`
          : `Dependency files modified: ${ctx.risk.dependencyFiles.join(', ')}.`;

      return {
        action: 'nudge',
        severity: 'warn',
        summary: 'Dependency manifest changed — verify package authenticity and lockfile sync.',
        detail,
        suggestion: 'Confirm all newly added packages exist, are necessary, and have updated lockfiles.',
        fingerprint: `dep-change:${ctx.risk.dependencyFiles.sort().join('|')}`,
      };
    },
  },
  {
    id: 'scope-guard/orphan-lockfile-edit',
    domain: 'scope-guard',
    title: 'Orphan lockfile modification guard',
    description: 'Warns if a lockfile changed without a corresponding dependency manifest update.',
    events: ['git_pre_commit', 'manual_check'],
    minTier: 'strict',
    stages: ['deliver', 'release'],
    defaultAction: 'nudge',
    evaluate(ctx) {
      if (!ctx.git.isRepo || ctx.git.changedFiles.length === 0) return null;

      const changedBasenames = new Set(
        ctx.git.changedFiles.map((f) => f.replace(/\\/g, '/').split('/').pop()!.toLowerCase()),
      );
      const orphanLocks: string[] = [];

      for (const [lockName, manifestName] of Object.entries(LOCKFILE_TO_MANIFEST)) {
        if (changedBasenames.has(lockName) && !changedBasenames.has(manifestName)) {
          orphanLocks.push(`${lockName} (without ${manifestName})`);
        }
      }

      if (orphanLocks.length === 0) return null;

      return {
        action: 'nudge',
        severity: 'warn',
        summary: `Lockfile changed without manifest update: ${orphanLocks.join(', ')}.`,
        suggestion: 'Verify this lockfile churn is intentional (e.g., security resolution) and not accidental package manager drift.',
        fingerprint: `orphan-lock:${orphanLocks.sort().join('|')}`,
      };
    },
  },
];
