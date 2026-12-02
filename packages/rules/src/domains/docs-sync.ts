import type { CriterionRule } from '@criterion/core';

const DOC_FILE_RE = /(^|\/)(readme|changelog|docs\/|contributing)|\.md$/i;

export const docsSyncRules: CriterionRule[] = [
  {
    id: 'docs-sync/contract-docs-sync',
    domain: 'docs-sync',
    title: 'Public contract & documentation drift nudge',
    description: 'Nudges when API/CLI/schema/export contracts change at delivery stage without matching doc updates.',
    events: ['stop', 'git_pre_push', 'manual_check'],
    minTier: 'strict',
    stages: ['deliver', 'release'],
    defaultAction: 'nudge',
    estimatedTokensWhenRun: 400,
    evaluate(ctx) {
      if (!ctx.git.isRepo || ctx.risk.contractFiles.length === 0) return null;

      const hasDocUpdate = ctx.git.changedFiles.some((f) => DOC_FILE_RE.test(f));
      if (hasDocUpdate) return null;

      return {
        action: 'nudge',
        severity: 'info',
        summary: `Modified ${ctx.risk.contractFiles.length} contract/API file(s) without updating docs.`,
        detail: `Contract files: ${ctx.risk.contractFiles.slice(0, 5).join(', ')}`,
        suggestion: 'Check whether README, CLI help, or API docs need a brief update.',
        fingerprint: `docs-sync:${ctx.risk.contractFiles.sort().join('|')}`,
      };
    },
  },
];
