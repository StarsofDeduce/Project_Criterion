import { readCombinedDiff, type CriterionRule } from '@criterion/core';

const SECRET_PATTERNS: Array<{ label: string; regex: RegExp; allowPlaceholderSkip?: boolean }> = [
  { label: 'AWS Access Key ID', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: 'GitHub Personal Access Token', regex: /\b(ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,})\b/ },
  { label: 'Slack Token', regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/ },
  { label: 'Google API Key', regex: /\bAIza[0-9A-Za-z\-_]{35}\b/ },
  { label: 'OpenAI / Anthropic Secret Key', regex: /\bsk-(?:proj-|ant-)?[A-Za-z0-9\-_]{24,}\b/ },
  { label: 'Private Key PEM Block', regex: /-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/ },
  {
    label: 'Hardcoded Secret Assignment',
    regex: /\b(api_?key|secret_?key|access_?token|private_?key|db_?password|auth_?token)\s*[:=]\s*["'][A-Za-z0-9+/=._\-]{16,}["']/i,
    allowPlaceholderSkip: true,
  },
];

const PLACEHOLDER_RE = /(example|sample|placeholder|dummy|fake|test_?key|your[_-]|changeme|replace[_-]|xxxx|0000)/i;

interface SinkPattern {
  label: string;
  regex: RegExp;
  fileExt?: RegExp;
}

const DANGEROUS_SINK_PATTERNS: SinkPattern[] = [
  // JS / TS
  { label: 'dynamic eval() execution', regex: /\beval\s*\(/, fileExt: /\.(ts|tsx|js|jsx|mjs|cjs|py)$/i },
  { label: 'dynamic Function constructor', regex: /\bnew\s+Function\s*\(/, fileExt: /\.(ts|tsx|js|jsx|mjs|cjs)$/i },
  { label: 'shell exec with template interpolation', regex: /\b(exec|execSync)\s*\(\s*`[^`]*\$\{/, fileExt: /\.(ts|tsx|js|jsx|mjs|cjs)$/i },
  { label: 'unsafe HTML injection (dangerouslySetInnerHTML / innerHTML)', regex: /\b(dangerouslySetInnerHTML|\.innerHTML\s*=)/, fileExt: /\.(ts|tsx|js|jsx|vue|svelte)$/i },
  { label: 'TLS certificate verification disabled (Node)', regex: /\brejectUnauthorized\s*:\s*false\b/, fileExt: /\.(ts|tsx|js|jsx|mjs|cjs)$/i },
  // Python
  { label: 'Python subprocess with shell=True', regex: /\bsubprocess\.\w+\([^)]*shell\s*=\s*True/, fileExt: /\.py$/i },
  { label: 'Python os.system() shell execution', regex: /\bos\.system\s*\(/, fileExt: /\.py$/i },
  { label: 'Python unsafe pickle deserialization', regex: /\bpickle\.loads?\s*\(/, fileExt: /\.py$/i },
  { label: 'Python yaml.load without SafeLoader', regex: /\byaml\.load\s*\((?![^)]*SafeLoader)/, fileExt: /\.py$/i },
  { label: 'Python SQL f-string interpolation', regex: /\bf["']\s*(SELECT|INSERT|UPDATE|DELETE)\b[^"']*\{/i, fileExt: /\.py$/i },
  // Go
  { label: 'Go TLS InsecureSkipVerify enabled', regex: /\bInsecureSkipVerify\s*:\s*true\b/, fileExt: /\.go$/i },
  { label: 'Go shell invocation via sh -c', regex: /\bexec\.Command\s*\(\s*"(sh|bash)"\s*,\s*"-c"/, fileExt: /\.go$/i },
  // Cross-language SQL template interpolation
  { label: 'raw SQL string interpolation', regex: /\b(SELECT|INSERT|UPDATE|DELETE)\b[^`"']*\$\{/i },
];

export const securityRules: CriterionRule[] = [
  {
    id: 'security/secrets-scan',
    domain: 'security',
    title: '0-token hardcoded secret & credential scanner',
    description: 'Blocks accidental commits or pushes containing API keys, tokens, or private keys.',
    events: ['git_pre_commit', 'git_pre_push', 'pre_tool_use', 'stop', 'manual_check'],
    minTier: 'chill',
    defaultAction: 'block',
    evaluate(ctx) {
      if (!ctx.git.isRepo || ctx.git.changedFiles.length === 0) return null;
      if (
        ctx.event.event === 'pre_tool_use' &&
        !/\bgit\s+(commit|push)\b/i.test(ctx.event.command ?? '')
      ) {
        return null;
      }

      const diff = readCombinedDiff(ctx.git.repoRoot);
      if (!diff) return null;

      let currentFile = '';
      const hits: string[] = [];

      for (const line of diff.split(/\r?\n/)) {
        if (line.startsWith('+++ b/')) {
          currentFile = line.slice(6).trim();
          continue;
        }
        if (!line.startsWith('+') || line.startsWith('+++')) continue;

        const content = line.slice(1);
        const isPlaceholder = PLACEHOLDER_RE.test(content);
        for (const pat of SECRET_PATTERNS) {
          if (pat.allowPlaceholderSkip && isPlaceholder) continue;
          if (pat.regex.test(content)) {
            hits.push(`${currentFile}: ${pat.label}`);
            break;
          }
        }
        if (hits.length >= 5) break;
      }

      if (hits.length === 0) return null;

      return {
        action: 'block',
        severity: 'error',
        summary: `Potential secret/credential detected in diff: ${hits.join('; ')}`,
        suggestion: 'Remove the secret from code, load via environment variables/secret store, and rotate if already exposed.',
        fingerprint: `secrets:${hits.join('|')}`,
      };
    },
  },
  {
    id: 'security/dangerous-patterns',
    domain: 'security',
    title: '0-token multi-language high-risk sink scan',
    description: 'Flags injection, unsafe deserialization, XSS, and TLS-bypass sinks across JS/TS, Python, and Go before delivery.',
    events: ['git_pre_commit', 'stop', 'manual_check'],
    minTier: 'standard',
    stages: ['deliver', 'release'],
    defaultAction: 'nudge',
    estimatedTokensWhenRun: 500,
    evaluate(ctx) {
      if (!ctx.git.isRepo || ctx.git.changedFiles.length === 0) return null;

      const diff = readCombinedDiff(ctx.git.repoRoot);
      if (!diff) return null;

      let currentFile = '';
      const hits: string[] = [];

      for (const line of diff.split(/\r?\n/)) {
        if (line.startsWith('+++ b/')) {
          currentFile = line.slice(6).trim();
          continue;
        }
        if (!line.startsWith('+') || line.startsWith('+++')) continue;
        if (/\.(md|txt)$|\.(test|spec)\.|_test\.go$/i.test(currentFile)) continue;

        const content = line.slice(1);
        for (const pat of DANGEROUS_SINK_PATTERNS) {
          if (pat.fileExt && !pat.fileExt.test(currentFile)) continue;
          if (pat.regex.test(content)) {
            hits.push(`${currentFile}: ${pat.label}`);
            break;
          }
        }
        if (hits.length >= 5) break;
      }

      if (hits.length === 0) return null;

      return {
        action: ctx.effectiveTier === 'paranoid' ? 'block' : 'nudge',
        severity: 'warn',
        summary: `High-risk security sink(s) detected in added code: ${hits.join('; ')}`,
        suggestion: 'Use parameterized queries, SafeLoader, argument-array process spawning, or proper sanitization.',
        fingerprint: `sinks:${hits.join('|')}`,
      };
    },
  },
  {
    id: 'security/targeted-audit-skill',
    domain: 'security',
    title: 'Stage- & risk-gated semantic vulnerability audit',
    description:
      'Skips LLM audit during low-risk/prototype work to save tokens; wakes focused security-audit micro-skill when high-risk paths change at deliver/release stage.',
    events: ['stop', 'git_pre_push', 'manual_check'],
    minTier: 'standard',
    stages: ['deliver', 'release'],
    minRisk: 'high',
    defaultAction: 'wake_skill',
    estimatedTokensWhenRun: 3500,
    evaluate(ctx) {
      if (!ctx.git.isRepo || ctx.git.changedFiles.length === 0) return null;

      const targets =
        ctx.risk.sensitiveFiles.length > 0
          ? ctx.risk.sensitiveFiles
          : ctx.git.changedFiles.slice(0, 8);

      return {
        action: 'wake_skill',
        severity: 'warn',
        summary: `High-risk change at '${ctx.stage}' stage warrants a targeted security audit.`,
        detail: `Risk reasons: ${ctx.risk.reasons.join('; ')}`,
        suggestion: 'Load `criterion-security-audit` and audit ONLY the listed sensitive files/call paths.',
        skillToWake: 'criterion-security-audit',
        skillContext: `Stack: ${ctx.stack.languages.join('/') || 'unknown'}; Focus files (${targets.length}): ${targets.slice(0, 10).join(', ')}`,
        fingerprint: `sec-audit:${ctx.stage}:${targets.sort().join('|')}`,
      };
    },
  },
];
