import { readCombinedDiff, type CriterionRule } from '@criterion/core';

const SOURCE_CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|cs|cpp|c|rb|php|swift)$/i;
const TEST_FILE_PATTERN =
  /(^|\/)(__tests__|tests?|spec)(\/|$)|\.(test|spec)\.[^.]+$|_test\.go$|^test_.*\.py$|\/test_[^/]+\.py$/i;

interface ResiduePattern {
  label: string;
  regex: RegExp;
  fileExt?: RegExp;
  ignoreInTests?: boolean;
  ignoreInCli?: boolean;
}

const RESIDUE_PATTERNS: ResiduePattern[] = [
  { label: 'debugger statement', regex: /^\+\s*debugger\s*;?\s*$/, fileExt: /\.(ts|tsx|js|jsx|mjs|cjs)$/i },
  { label: 'empty catch block swallowing errors', regex: /^\+.*\bcatch\s*(\([^)]*\))?\s*\{\s*\}/, fileExt: /\.(ts|tsx|js|jsx|mjs|cjs|java|kt|cs)$/i },
  { label: '@ts-ignore suppression', regex: /^\+.*@ts-ignore\b/, fileExt: /\.(ts|tsx)$/i },
  { label: 'console.log debug residue', regex: /^\+\s*console\.log\(/, fileExt: /\.(ts|tsx|js|jsx|mjs|cjs)$/i, ignoreInTests: true, ignoreInCli: true },
  { label: 'Python breakpoint()/pdb residue', regex: /^\+\s*(breakpoint\(\)|import\s+pdb|pdb\.set_trace\(\))/, fileExt: /\.py$/i },
  { label: 'Python bare except swallowing errors', regex: /^\+\s*except\s*:\s*(#.*)?$/, fileExt: /\.py$/i },
  { label: 'Rust dbg!/todo! macro residue', regex: /^\+.*\b(dbg!|todo!)\s*\(/, fileExt: /\.rs$/i, ignoreInTests: true },
  { label: 'Go fmt.Println debug residue', regex: /^\+\s*fmt\.Println\(/, fileExt: /\.go$/i, ignoreInTests: true, ignoreInCli: true },
];

export const verificationRules: CriterionRule[] = [
  {
    id: 'verification/verify-before-stop',
    domain: 'verification',
    title: 'Verification closure before completing task',
    description:
      'Ensures source code edits are backed by at least one passing test, typecheck, lint, or build run before stopping, suggesting exact commands for the detected project stack.',
    events: ['stop'],
    minTier: 'strict',
    stages: ['deliver', 'release'],
    defaultAction: 'block',
    estimatedTokensWhenRun: 800,
    evaluate(ctx) {
      const edited = Array.from(new Set([...ctx.session.editedFiles, ...ctx.git.changedFiles]));
      const codeEdits = edited.filter((f) => SOURCE_CODE_EXT.test(f));
      if (codeEdits.length === 0) return null;

      const passingRuns = ctx.session.verificationRuns.filter((r) => r.ok);
      if (passingRuns.length > 0) return null;

      const failedRuns = ctx.session.verificationRuns.filter((r) => !r.ok);
      const detail =
        failedRuns.length > 0
          ? `Last verification attempt failed: \`${failedRuns[failedRuns.length - 1]!.command}\`.`
          : `Edited ${codeEdits.length} source file(s) without running tests, typecheck, lint, or build in this session.`;

      const suggestedCmd =
        ctx.stack.suggestedVerifyCommands.length > 0
          ? `Suggested for this stack (${ctx.stack.languages.join('/') || 'repo'}): \`${ctx.stack.suggestedVerifyCommands.join(' && ')}\``
          : 'Run the relevant test / typecheck / build command before declaring completion.';

      return {
        action: ctx.effectiveTier === 'strict' || ctx.effectiveTier === 'paranoid' ? 'block' : 'nudge',
        severity: 'warn',
        summary: 'Code was modified without a passing verification check before finishing.',
        detail,
        suggestion: `${suggestedCmd} (or waive via \`criterion waive verification/verify-before-stop\`).`,
        fingerprint: `unverified:${codeEdits.length}:${failedRuns.length}`,
      };
    },
  },
  {
    id: 'verification/code-hygiene',
    domain: 'verification',
    title: 'Multi-language agent residue & code hygiene fast-scan',
    description:
      '0-token diff check across JS/TS, Python, Go, and Rust for debug breakpoints, empty/bare error catches, @ts-ignore, and stray debug logs.',
    events: ['git_pre_commit', 'stop', 'manual_check'],
    minTier: 'standard',
    stages: ['deliver', 'release'],
    defaultAction: 'nudge',
    estimatedTokensWhenRun: 300,
    evaluate(ctx) {
      if (!ctx.git.isRepo || ctx.git.changedFiles.length === 0) return null;

      const diff = readCombinedDiff(ctx.git.repoRoot);
      if (!diff) return null;

      let currentFile = '';
      const findings: string[] = [];

      for (const line of diff.split(/\r?\n/)) {
        if (line.startsWith('+++ b/')) {
          currentFile = line.slice(6).trim();
          continue;
        }
        if (!line.startsWith('+') || line.startsWith('+++')) continue;
        if (!SOURCE_CODE_EXT.test(currentFile)) continue;

        const isTest = TEST_FILE_PATTERN.test(currentFile);
        const isCli = /(^|\/)(cli|cmd|bin)\//i.test(currentFile);

        for (const pat of RESIDUE_PATTERNS) {
          if (pat.fileExt && !pat.fileExt.test(currentFile)) continue;
          if (pat.ignoreInTests && isTest) continue;
          if (pat.ignoreInCli && isCli) continue;
          if (pat.regex.test(line)) {
            findings.push(`${currentFile}: ${pat.label}`);
            break;
          }
        }
        if (findings.length >= 6) break;
      }

      if (findings.length === 0) return null;

      return {
        action: ctx.effectiveTier === 'paranoid' ? 'block' : 'nudge',
        severity: 'warn',
        summary: `Detected ${findings.length} code hygiene residue item(s) in added lines.`,
        detail: findings.slice(0, 5).join('; '),
        suggestion: 'Clean up debug residue, handle caught errors explicitly, or justify suppressions.',
        fingerprint: `hygiene:${findings.join('|')}`,
      };
    },
  },
  {
    id: 'verification/test-coverage-nudge',
    domain: 'verification',
    title: 'Missing test update nudge for new/changed source modules',
    description:
      'Nudges when substantive source files are modified or added at deliver/release stage without any corresponding test file changes.',
    events: ['stop', 'git_pre_push', 'manual_check'],
    minTier: 'strict',
    stages: ['deliver', 'release'],
    defaultAction: 'nudge',
    estimatedTokensWhenRun: 350,
    evaluate(ctx) {
      if (!ctx.git.isRepo || ctx.git.changedFiles.length === 0) return null;

      const prodCodeFiles = ctx.git.changedFiles.filter(
        (f) => SOURCE_CODE_EXT.test(f) && !TEST_FILE_PATTERN.test(f),
      );
      if (prodCodeFiles.length === 0) return null;
      // Ignore tiny trivial edits (< 25 lines and only 1 file)
      if (prodCodeFiles.length === 1 && ctx.risk.changedLines < 25) return null;

      const hasTestChanges = ctx.git.changedFiles.some((f) => TEST_FILE_PATTERN.test(f));
      if (hasTestChanges) return null;

      return {
        action: 'nudge',
        severity: 'info',
        summary: `Changed ${prodCodeFiles.length} source file(s) (${ctx.risk.changedLines} lines) without adding or updating tests.`,
        detail: `Files: ${prodCodeFiles.slice(0, 5).join(', ')}`,
        suggestion: 'Consider adding targeted unit/integration test coverage for new logic or edge cases.',
        fingerprint: `no-tests:${prodCodeFiles.sort().join('|')}`,
      };
    },
  },
];
