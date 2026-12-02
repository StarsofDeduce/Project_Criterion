import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import YAML from 'yaml';
import { getCriterionHomeDir } from './config.js';
import { readCombinedDiff } from './git.js';
import { matchesAnyGlob } from './matcher.js';
import type {
  CriterionRule,
  DeclarativeRuleSpec,
  EventKind,
  ResolvedTier,
  RiskLevel,
  RuleDomain,
} from './types.js';

export function getCustomRulesFilePath(): string {
  return path.join(getCriterionHomeDir(), 'custom-rules.yaml');
}

export function getPluginsDirPath(): string {
  return path.join(getCriterionHomeDir(), 'plugins');
}

const VALID_DOMAINS = new Set<RuleDomain>([
  'git-sync',
  'scope-guard',
  'verification',
  'security',
  'delivery',
  'docs-sync',
]);

function compileDeclarativeRule(spec: DeclarativeRuleSpec): CriterionRule | null {
  if (!spec || typeof spec.id !== 'string' || !spec.id.trim()) return null;
  const domain: RuleDomain = VALID_DOMAINS.has(spec.domain as RuleDomain)
    ? (spec.domain as RuleDomain)
    : 'scope-guard';
  const events: EventKind[] =
    Array.isArray(spec.events) && spec.events.length > 0
      ? spec.events
      : ['pre_tool_use', 'manual_check'];
  const minTier: Exclude<ResolvedTier, 'off'> = spec.minTier ?? 'standard';
  const defaultAction = spec.action ?? 'nudge';

  const commandRe = spec.commandRegex ? new RegExp(spec.commandRegex, 'i') : null;
  const diffRe = spec.diffAddedRegex ? new RegExp(spec.diffAddedRegex) : null;
  const branchRe = spec.branchRegex ? new RegExp(spec.branchRegex, 'i') : null;
  const fileGlobs = Array.isArray(spec.filePathGlobs) ? spec.filePathGlobs : [];

  return {
    id: spec.id.trim(),
    domain,
    title: spec.title ?? spec.id,
    description: spec.description ?? 'User declarative custom rule',
    events,
    minTier,
    stages: spec.stages,
    minRisk: spec.minRisk as RiskLevel | undefined,
    defaultAction,
    source: 'declarative',
    evaluate(ctx) {
      let matched = false;
      const matchedReasons: string[] = [];

      if (commandRe) {
        if (ctx.event.command && commandRe.test(ctx.event.command)) {
          matched = true;
          matchedReasons.push(`command matched /${spec.commandRegex}/`);
        } else {
          return null;
        }
      }

      if (branchRe) {
        if (ctx.git.isRepo && branchRe.test(ctx.git.branch)) {
          matched = true;
          matchedReasons.push(`branch '${ctx.git.branch}' matched /${spec.branchRegex}/`);
        } else {
          return null;
        }
      }

      if (fileGlobs.length > 0) {
        const candidates = Array.from(
          new Set([...(ctx.event.filePaths ?? []), ...ctx.git.changedFiles]),
        );
        const hits = candidates.filter((f) => matchesAnyGlob(f, fileGlobs));
        if (hits.length > 0) {
          matched = true;
          matchedReasons.push(`files matched: ${hits.slice(0, 4).join(', ')}`);
        } else {
          return null;
        }
      }

      if (diffRe) {
        if (!ctx.git.isRepo) return null;
        const diff = readCombinedDiff(ctx.git.repoRoot);
        const addedHit = diff
          .split(/\r?\n/)
          .find((l) => l.startsWith('+') && !l.startsWith('+++') && diffRe.test(l.slice(1)));
        if (addedHit) {
          matched = true;
          matchedReasons.push(`added diff line matched /${spec.diffAddedRegex}/`);
        } else {
          return null;
        }
      }

      if (!matched) return null;

      return {
        action: defaultAction,
        severity: defaultAction === 'block' || defaultAction === 'ask' ? 'error' : 'warn',
        summary: spec.summary ?? `Custom rule '${spec.id}' triggered.`,
        detail: matchedReasons.join('; '),
        suggestion: spec.suggestion,
        skillToWake: spec.skillToWake,
        skillContext: matchedReasons.join('; '),
        fingerprint: `custom:${spec.id}:${matchedReasons.join('|')}`,
      };
    },
  };
}

export function loadDeclarativeCustomRules(filePath = getCustomRulesFilePath()): CriterionRule[] {
  if (!fs.existsSync(filePath)) return [];
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return [];
    const parsed = YAML.parse(raw) as { rules?: DeclarativeRuleSpec[] } | DeclarativeRuleSpec[];
    const specs = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.rules)
        ? parsed.rules
        : [];
    const compiled: CriterionRule[] = [];
    for (const spec of specs) {
      const rule = compileDeclarativeRule(spec);
      if (rule) compiled.push(rule);
    }
    return compiled;
  } catch {
    return [];
  }
}

export async function loadPluginRules(pluginsDir = getPluginsDirPath()): Promise<CriterionRule[]> {
  if (!fs.existsSync(pluginsDir)) return [];
  const loaded: CriterionRule[] = [];

  for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!/\.(mjs|js)$/i.test(entry.name)) continue;

    const fullPath = path.join(pluginsDir, entry.name);
    try {
      const mod = (await import(pathToFileURL(fullPath).href)) as {
        rules?: CriterionRule[];
        default?: CriterionRule | CriterionRule[];
      };
      const candidates: CriterionRule[] = [];
      if (Array.isArray(mod.rules)) candidates.push(...mod.rules);
      if (Array.isArray(mod.default)) candidates.push(...mod.default);
      else if (mod.default && typeof mod.default === 'object') candidates.push(mod.default);

      for (const candidate of candidates) {
        if (
          candidate &&
          typeof candidate.id === 'string' &&
          typeof candidate.evaluate === 'function'
        ) {
          loaded.push({
            ...candidate,
            source: 'plugin',
          });
        }
      }
    } catch {
      // A faulty user plugin must never crash the hook pipeline
    }
  }

  return loaded;
}

export async function loadAllCustomRules(): Promise<CriterionRule[]> {
  const declarative = loadDeclarativeCustomRules();
  const plugins = await loadPluginRules();
  return [...declarative, ...plugins];
}

export function scaffoldDeclarativeRule(name: string): string {
  const filePath = getCustomRulesFilePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const ruleId = name.includes('/') ? name : `custom/${name}`;
  const sample: DeclarativeRuleSpec = {
    id: ruleId,
    domain: 'scope-guard',
    title: `Custom rule: ${name}`,
    description: 'User-defined zero-token declarative rule.',
    events: ['git_pre_commit', 'stop', 'manual_check'],
    minTier: 'standard',
    stages: ['deliver', 'release'],
    action: 'nudge',
    diffAddedRegex: 'TODO\\(urgent\\)',
    summary: `Matched custom rule '${ruleId}'.`,
    suggestion: 'Resolve or explain before committing.',
  };

  let existing: DeclarativeRuleSpec[] = [];
  if (fs.existsSync(filePath)) {
    try {
      const parsed = YAML.parse(fs.readFileSync(filePath, 'utf8')) as
        | { rules?: DeclarativeRuleSpec[] }
        | DeclarativeRuleSpec[];
      existing = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.rules)
          ? parsed.rules
          : [];
    } catch {
      existing = [];
    }
  }
  existing.push(sample);
  const header =
    '# Criterion declarative custom rules (0-token local evaluation)\n' +
    '# Fields: id, domain, title, events, minTier, stages, action, commandRegex, diffAddedRegex, filePathGlobs, branchRegex, summary, suggestion, skillToWake\n';
  fs.writeFileSync(filePath, header + YAML.stringify({ rules: existing }), 'utf8');
  return filePath;
}

export function scaffoldPluginRule(name: string): string {
  const pluginsDir = getPluginsDirPath();
  fs.mkdirSync(pluginsDir, { recursive: true });
  const safeFile = name.replace(/[^a-z0-9_-]/gi, '-').toLowerCase();
  const filePath = path.join(pluginsDir, `${safeFile}.mjs`);
  const ruleId = name.includes('/') ? name : `plugin/${safeFile}`;

  const template = `// Criterion ESM custom rule plugin
// Export \`rules\` array or default rule object. Executed in-process at 0 LLM tokens.

export const rules = [
  {
    id: '${ruleId}',
    domain: 'scope-guard',
    title: 'Custom plugin rule: ${safeFile}',
    description: 'Example scriptable rule plugin.',
    events: ['manual_check', 'stop'],
    minTier: 'standard',
    stages: ['deliver', 'release'],
    defaultAction: 'nudge',
    evaluate(ctx) {
      // Access ctx.git, ctx.stack, ctx.risk, ctx.stage, ctx.event, ctx.session
      if (ctx.git.changedFiles.length === 0) return null;
      return null;
    },
  },
];
`;
  fs.writeFileSync(filePath, template, 'utf8');
  return filePath;
}
