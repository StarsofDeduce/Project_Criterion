import type { CriterionRule } from '@criterion/core';

const FORBIDDEN_ARTIFACT_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'environment secrets file', regex: /(^|\/)\.env(\.(?!example|sample|template)[^/]+)?$/i },
  { label: 'private key file', regex: /\.(pem|key|p12|pfx|jks)$/i },
  { label: 'SSH private key', regex: /(^|\/)(id_rsa|id_ed25519|id_ecdsa)$/i },
  { label: 'local credential store', regex: /(^|\/)(\.npmrc|\.pypirc|credentials\.json|service-account.*\.json)$/i },
];

export const gitSyncRules: CriterionRule[] = [
  {
    id: 'git-sync/remote-sync',
    domain: 'git-sync',
    title: 'Remote branch synchronization check',
    description: 'Verifies local branch is synced with remote upstream before starting work or pushing.',
    events: ['session_start', 'pre_tool_use', 'git_pre_push', 'manual_check'],
    minTier: 'standard',
    defaultAction: 'nudge',
    estimatedTokensWhenRun: 120,
    evaluate(ctx) {
      if (!ctx.git.isRepo || !ctx.git.hasRemote) return null;

      // On pre_tool_use, only trigger when pushing or editing first file
      if (ctx.event.event === 'pre_tool_use') {
        const isPush = /\bgit\s+push\b/i.test(ctx.event.command ?? '');
        if (!isPush) return null;
      }

      if (ctx.git.diverged) {
        const isPush =
          ctx.event.event === 'git_pre_push' ||
          /\bgit\s+push\b/i.test(ctx.event.command ?? '');
        return {
          action: isPush ? 'block' : 'nudge',
          severity: isPush ? 'error' : 'warn',
          summary: `Branch '${ctx.git.branch}' diverged from '${ctx.git.upstream}' (+${ctx.git.ahead} / -${ctx.git.behind}).`,
          suggestion: `Run \`git pull --rebase\` (or merge '${ctx.git.upstream}') before continuing or pushing.`,
          fingerprint: `diverged:${ctx.git.branch}:${ctx.git.ahead}:${ctx.git.behind}`,
        };
      }

      if (ctx.git.behind > 0) {
        const isPush =
          ctx.event.event === 'git_pre_push' ||
          /\bgit\s+push\b/i.test(ctx.event.command ?? '');
        return {
          action: isPush ? 'block' : 'nudge',
          severity: isPush ? 'error' : 'warn',
          summary: `Branch '${ctx.git.branch}' is behind '${ctx.git.upstream}' by ${ctx.git.behind} commit(s).`,
          suggestion: 'Sync with remote first (`git pull --rebase` or `git fetch && git status`) to avoid stale-base edits.',
          fingerprint: `behind:${ctx.git.branch}:${ctx.git.behind}`,
        };
      }

      if (ctx.event.event === 'session_start' && !ctx.git.remoteChecked) {
        return {
          action: 'nudge',
          severity: 'info',
          summary: `Repository has remote(s), but remote sync could not be verified automatically.`,
          suggestion: 'Consider running `git fetch --prune` before making changes.',
          fingerprint: `unchecked:${ctx.git.branch}`,
        };
      }

      return null;
    },
  },
  {
    id: 'git-sync/protected-branch',
    domain: 'git-sync',
    title: 'Protected branch guardrail',
    description: 'Prevents force-pushing or accidentally committing directly on protected branches.',
    events: ['pre_tool_use', 'git_pre_commit', 'git_pre_push', 'manual_check'],
    minTier: 'chill',
    defaultAction: 'ask',
    evaluate(ctx) {
      if (!ctx.git.isRepo || !ctx.git.isProtectedBranch) return null;

      const cmd = ctx.event.command ?? '';
      const isForcePush = /\bgit\s+push\b.*(--force\b|-f\b|--force-with-lease\b)/i.test(cmd);
      if (isForcePush) {
        return {
          action: 'block',
          severity: 'error',
          summary: `Blocked force-push on protected branch '${ctx.git.branch}'.`,
          suggestion: 'Never rewrite history on a protected branch. Use a feature branch and PR instead.',
          fingerprint: `force-push:${ctx.git.branch}`,
        };
      }

      if (ctx.effectiveTier === 'chill') return null;

      // Allow initial repository bootstrap commit / first upstream push on a brand-new repo
      if (ctx.git.commitCount === 0 || (ctx.git.commitCount === 1 && !ctx.git.upstream)) {
        return null;
      }

      const isCommitOrPush =
        ctx.event.event === 'git_pre_commit' ||
        ctx.event.event === 'git_pre_push' ||
        /\bgit\s+(commit|push)\b/i.test(cmd);

      if (!isCommitOrPush) return null;

      return {
        action: ctx.effectiveTier === 'paranoid' ? 'block' : 'nudge',
        severity: 'warn',
        summary: `Operating directly on protected branch '${ctx.git.branch}'.`,
        suggestion: 'Create a dedicated feature/fix branch (`git checkout -b feat/...`) unless intentionally releasing.',
        fingerprint: `protected-direct:${ctx.git.branch}`,
      };
    },
  },
  {
    id: 'git-sync/forbidden-artifacts',
    domain: 'git-sync',
    title: 'Sensitive/accidental artifact staging guard',
    description: 'Prevents committing .env files, private keys, or credential stores.',
    events: ['git_pre_commit', 'git_pre_push', 'pre_tool_use', 'manual_check'],
    minTier: 'chill',
    defaultAction: 'block',
    evaluate(ctx) {
      if (!ctx.git.isRepo) return null;
      if (
        ctx.event.event === 'pre_tool_use' &&
        !/\bgit\s+(add|commit|push)\b/i.test(ctx.event.command ?? '')
      ) {
        return null;
      }

      const filesToCheck =
        ctx.git.stagedFiles.length > 0 ? ctx.git.stagedFiles : ctx.git.changedFiles;
      const hits: string[] = [];

      for (const file of filesToCheck) {
        const norm = file.replace(/\\/g, '/');
        for (const pat of FORBIDDEN_ARTIFACT_PATTERNS) {
          if (pat.regex.test(norm)) {
            hits.push(`${file} (${pat.label})`);
            break;
          }
        }
      }

      if (hits.length === 0) return null;

      return {
        action: 'block',
        severity: 'error',
        summary: `Blocked sensitive artifact(s) from version control: ${hits.slice(0, 4).join(', ')}`,
        suggestion: 'Unstage these files (`git reset HEAD <file>`) and add them to `.gitignore`.',
        fingerprint: `artifacts:${hits.sort().join('|')}`,
      };
    },
  },
];
