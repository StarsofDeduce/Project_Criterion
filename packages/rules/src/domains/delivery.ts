import type { CommitStyleConfig, CriterionRule } from '@criterion/core';

const VAGUE_MESSAGES = new Set([
  'fix',
  'fixed',
  'update',
  'updated',
  'wip',
  'test',
  'changes',
  'misc',
  'stuff',
  'tmp',
  'temp',
  'commit',
  'save',
  '修改',
  '更新',
  '修复',
  '提交',
  '优化',
]);

const HAS_CJK_RE = /[\u4e00-\u9fff]/;
const GITMOJI_PREFIX_RE = /^(:[a-z0-9_+-]+:|[\p{Extended_Pictographic}])\s+\S+/u;

export function extractCommitMessageFromCommand(command: string): string | null {
  if (!/\bgit\s+commit\b/i.test(command)) return null;
  if (/\b--amend\b.*--no-edit\b/i.test(command)) return null;

  const doubleQuoted = command.match(/(?:-m|--message(?:=|\s+))\s*"([^"]+)"/);
  if (doubleQuoted?.[1]) return doubleQuoted[1].trim();

  const singleQuoted = command.match(/(?:-m|--message(?:=|\s+))\s*'([^']+)'/);
  if (singleQuoted?.[1]) return singleQuoted[1].trim();

  return null;
}

export function validateCommitSubject(
  rawMessage: string,
  style?: Partial<CommitStyleConfig>,
): string | null {
  const firstLine = rawMessage
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0 && !l.startsWith('#'));

  if (!firstLine) return 'Commit message is empty.';
  if (/^(Merge |Revert "|Initial commit)/i.test(firstLine)) return null;

  const convention = style?.convention ?? 'conventional';
  const language = style?.language ?? 'any';
  const minLen = style?.minSubjectLength ?? 8;
  const maxLen = style?.maxSubjectLength ?? 72;
  const allowedTypes = style?.allowedTypes ?? [
    'feat',
    'fix',
    'docs',
    'style',
    'refactor',
    'perf',
    'test',
    'build',
    'ci',
    'chore',
    'revert',
  ];

  const lower = firstLine.toLowerCase();
  if (VAGUE_MESSAGES.has(lower) || firstLine.length < minLen) {
    return `Commit subject '${firstLine}' is too vague or short (< ${minLen} chars).`;
  }

  // Allow small grace margin of +16 chars over ideal maxLen before hard failing unless strictly exceeded
  if (firstLine.length > Math.max(maxLen + 16, maxLen)) {
    return `Commit subject is ${firstLine.length} chars (configured target <= ${maxLen} chars).`;
  }

  let descriptionBody = firstLine;

  if (convention === 'conventional') {
    const typesAlt = allowedTypes.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    const scopePart = style?.requireScope ? '\\([a-z0-9._/-]+\\)' : '(\\([a-z0-9._/-]+\\))?';
    const convRe = new RegExp(`^(${typesAlt})${scopePart}!?:\\s+(.+)$`, 'i');
    const match = firstLine.match(convRe);
    if (!match) {
      const hint = style?.requireScope
        ? '`<type>(<scope>): <description>` (scope is required)'
        : '`<type>(<scope>): <description>`';
      return `Subject does not follow Conventional Commits format: ${hint}.`;
    }
    descriptionBody = match[match.length - 1] ?? firstLine;
  } else if (convention === 'gitmoji') {
    if (!GITMOJI_PREFIX_RE.test(firstLine)) {
      return 'Subject should start with a Gitmoji prefix (e.g. `✨ add token refresh` or `:sparkles: add token refresh`).';
    }
    descriptionBody = firstLine.replace(/^(:[a-z0-9_+-]+:|[\p{Extended_Pictographic}])\s+/u, '');
  }

  if (language === 'zh' && !HAS_CJK_RE.test(descriptionBody)) {
    return 'Commit description is configured to use Chinese (`commitStyle.language: zh`).';
  }
  if (language === 'en' && HAS_CJK_RE.test(descriptionBody)) {
    return 'Commit description is configured to use English (`commitStyle.language: en`).';
  }

  if (style?.requireIssueRef) {
    const issueRe = new RegExp(style.issuePattern ?? '#\\d+');
    if (!issueRe.test(rawMessage)) {
      return `Commit message is missing an issue reference matching /${style.issuePattern ?? '#\\d+'}/.` ;
    }
  }

  return null;
}

export const deliveryRules: CriterionRule[] = [
  {
    id: 'delivery/commit-message-spec',
    domain: 'delivery',
    title: 'Configurable commit message specification check',
    description:
      'Enforces your configured commit style (Conventional / Gitmoji / Freeform-clear), language preference, and optional scope/issue ref.',
    events: ['git_commit_msg', 'pre_tool_use'],
    minTier: 'standard',
    defaultAction: 'block',
    evaluate(ctx) {
      const msg =
        ctx.event.commitMessage ??
        (ctx.event.command ? extractCommitMessageFromCommand(ctx.event.command) : null);
      if (!msg) return null;

      const problem = validateCommitSubject(msg, ctx.config.commitStyle);
      if (!problem) return null;

      const example =
        ctx.config.commitStyle.convention === 'gitmoji'
          ? '`✨ feat summary`'
          : ctx.config.commitStyle.language === 'zh'
            ? '`feat(auth): 增加刷新令牌过期校验`'
            : '`feat(auth): validate refresh token expiry`';

      return {
        action: ctx.effectiveTier === 'chill' ? 'nudge' : 'block',
        severity: 'error',
        summary: `Commit message failed specification: ${problem}`,
        suggestion: `Follow configured style (${ctx.config.commitStyle.convention}/${ctx.config.commitStyle.language}), e.g. ${example}.`,
        fingerprint: `commit-msg:${msg.slice(0, 60)}`,
      };
    },
  },
  {
    id: 'delivery/branch-naming',
    domain: 'delivery',
    title: 'Branch naming convention check',
    description: 'Ensures working branches follow clean semantic prefixes (feat/, fix/, refactor/, docs/, wip/, etc.).',
    events: ['git_pre_commit', 'git_pre_push', 'manual_check'],
    minTier: 'strict',
    stages: ['deliver', 'release'],
    defaultAction: 'nudge',
    evaluate(ctx) {
      if (!ctx.git.isRepo || !ctx.git.branch || ctx.git.branch === 'HEAD') return null;

      let re: RegExp;
      try {
        re = new RegExp(ctx.config.branchNamePattern, 'i');
      } catch {
        return null;
      }

      if (re.test(ctx.git.branch)) return null;

      return {
        action: 'nudge',
        severity: 'info',
        summary: `Branch name '${ctx.git.branch}' does not match configured naming pattern.`,
        suggestion: 'Prefer semantic branch names like `feat/<topic>`, `fix/<issue>`, `refactor/<area>`, or `wip/<idea>`.',
        fingerprint: `branch-name:${ctx.git.branch}`,
      };
    },
  },
  {
    id: 'delivery/push-readiness-gate',
    domain: 'delivery',
    title: 'Push readiness & release checklist gate',
    description: 'Checks for forgotten uncommitted changes before push and wakes release-gate skill at release stage.',
    events: ['git_pre_push', 'pre_tool_use'],
    minTier: 'standard',
    defaultAction: 'nudge',
    estimatedTokensWhenRun: 1200,
    evaluate(ctx) {
      if (!ctx.git.isRepo) return null;
      if (
        ctx.event.event === 'pre_tool_use' &&
        !/\bgit\s+push\b/i.test(ctx.event.command ?? '')
      ) {
        return null;
      }

      if (ctx.stage === 'release' && ctx.effectiveTier !== 'chill') {
        return {
          action: 'wake_skill',
          severity: 'warn',
          summary: `Pushing in 'release' stage on '${ctx.git.branch}' — confirm release checklist.`,
          detail:
            ctx.git.dirtyFiles.length > 0
              ? `Also detected ${ctx.git.dirtyFiles.length} uncommitted modified file(s).`
              : undefined,
          suggestion: 'Load `criterion-release-gate` to verify version, rollback plan, and verification evidence.',
          skillToWake: 'criterion-release-gate',
          skillContext: `Branch: ${ctx.git.branch}, ahead: ${ctx.git.ahead}, risk: ${ctx.risk.level}, verifyCmds: ${ctx.stack.suggestedVerifyCommands.join(', ') || 'none'}`,
          fingerprint: `release-push:${ctx.git.branch}:${ctx.git.ahead}`,
        };
      }

      if (ctx.git.dirtyFiles.length > 0) {
        return {
          action: 'nudge',
          severity: 'warn',
          summary: `Pushing while ${ctx.git.dirtyFiles.length} tracked file(s) have uncommitted local changes.`,
          detail: `Modified: ${ctx.git.dirtyFiles.slice(0, 5).join(', ')}`,
          suggestion: 'Double-check whether these edits should be committed before pushing.',
          fingerprint: `dirty-push:${ctx.git.dirtyFiles.sort().join('|')}`,
        };
      }

      return null;
    },
  },
  {
    id: 'delivery/pr-craft-guide',
    domain: 'delivery',
    title: 'Structured PR & push description craft',
    description: 'Wakes PR craft micro-skill with your configured language and template sections when creating a PR or substantive delivery.',
    events: ['pre_tool_use', 'manual_check'],
    minTier: 'standard',
    stages: ['deliver', 'release'],
    defaultAction: 'wake_skill',
    estimatedTokensWhenRun: 900,
    evaluate(ctx) {
      const cmd = ctx.event.command ?? '';
      const isPrCreate = /\bgh\s+pr\s+create\b/i.test(cmd);
      if (ctx.event.event === 'pre_tool_use' && !isPrCreate) {
        return null;
      }
      if (ctx.event.event === 'manual_check' && ctx.git.changedFiles.length < 3) {
        return null;
      }

      const tpl = ctx.config.prTemplate;
      return {
        action: 'wake_skill',
        severity: 'info',
        summary: `Ensure PR/delivery summary follows your ${tpl.language.toUpperCase()} template sections.`,
        skillToWake: 'criterion-pr-craft',
        skillContext: `Lang: ${tpl.language}; Sections: [${tpl.sections.join(' | ')}]; Branch: ${ctx.git.branch}, files: ${ctx.git.changedFiles.length}, risk: ${ctx.risk.level}`,
        fingerprint: `pr-craft:${ctx.git.branch}:${ctx.git.changedFiles.length}`,
      };
    },
  },
];
