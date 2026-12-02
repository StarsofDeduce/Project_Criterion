import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import YAML from 'yaml';
import { DEFAULT_CONFIG } from './presets.js';
import type {
  CriterionConfig,
  IntensityTier,
  PartialCriterionConfig,
  RuleDomain,
  RuleOverride,
  StageSetting,
} from './types.js';

export function getCriterionHomeDir(): string {
  const custom = process.env.CRITERION_HOME;
  if (custom && custom.trim().length > 0) {
    return path.resolve(custom.trim());
  }
  return path.join(os.homedir(), '.criterion');
}

export function getGlobalConfigPath(): string {
  return path.join(getCriterionHomeDir(), 'config.yaml');
}

export function getRepoId(repoRoot: string): string {
  const normalized = path.resolve(repoRoot).toLowerCase().replace(/\\/g, '/');
  return crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 12);
}

export function getProjectOverridePath(repoRoot: string): string {
  return path.join(getCriterionHomeDir(), 'projects', `${getRepoId(repoRoot)}.yaml`);
}

function readConfigFile(filePath: string): PartialCriterionConfig | null {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.trim()) return null;
    if (filePath.endsWith('.json')) {
      return JSON.parse(raw) as PartialCriterionConfig;
    }
    const parsed = YAML.parse(raw);
    if (parsed && typeof parsed === 'object') {
      return parsed as PartialCriterionConfig;
    }
    return null;
  } catch {
    return null;
  }
}

export function mergeConfig(
  base: CriterionConfig,
  ...layers: Array<PartialCriterionConfig | null | undefined>
): CriterionConfig {
  const out: CriterionConfig = {
    ...base,
    protectedBranches: [...base.protectedBranches],
    sensitivePathPatterns: [...base.sensitivePathPatterns],
    contractPathPatterns: [...base.contractPathPatterns],
    commitStyle: {
      ...base.commitStyle,
      allowedTypes: [...base.commitStyle.allowedTypes],
    },
    prTemplate: {
      ...base.prTemplate,
      sections: [...base.prTemplate.sections],
    },
    pathPolicies: [...base.pathPolicies],
    domains: { ...base.domains },
    rules: { ...base.rules },
  };

  for (const layer of layers) {
    if (!layer) continue;
    if (layer.version !== undefined) out.version = layer.version;
    if (layer.tier !== undefined) out.tier = layer.tier;
    if (layer.stage !== undefined) out.stage = layer.stage;
    if (layer.fetchRemoteOnSessionStart !== undefined) {
      out.fetchRemoteOnSessionStart = layer.fetchRemoteOnSessionStart;
    }
    if (layer.fetchTtlSeconds !== undefined) out.fetchTtlSeconds = layer.fetchTtlSeconds;
    if (layer.fetchTimeoutMs !== undefined) out.fetchTimeoutMs = layer.fetchTimeoutMs;
    if (layer.maxHookDepth !== undefined) out.maxHookDepth = layer.maxHookDepth;
    if (layer.loopRepeatThreshold !== undefined) out.loopRepeatThreshold = layer.loopRepeatThreshold;
    if (layer.loopWindowSeconds !== undefined) out.loopWindowSeconds = layer.loopWindowSeconds;
    if (layer.autoReapBadProcesses !== undefined) {
      out.autoReapBadProcesses = layer.autoReapBadProcesses;
    }
    if (layer.hookMaxLifetimeMs !== undefined) out.hookMaxLifetimeMs = layer.hookMaxLifetimeMs;
    if (layer.protectedBranches !== undefined) {
      out.protectedBranches = [...layer.protectedBranches];
    }
    if (layer.branchNamePattern !== undefined) {
      out.branchNamePattern = layer.branchNamePattern;
    }
    if (layer.sensitivePathPatterns !== undefined) {
      out.sensitivePathPatterns = [...layer.sensitivePathPatterns];
    }
    if (layer.contractPathPatterns !== undefined) {
      out.contractPathPatterns = [...layer.contractPathPatterns];
    }
    if (layer.scopeDriftFileThreshold !== undefined) {
      out.scopeDriftFileThreshold = layer.scopeDriftFileThreshold;
    }
    if (layer.scopeDriftModuleThreshold !== undefined) {
      out.scopeDriftModuleThreshold = layer.scopeDriftModuleThreshold;
    }
    if (layer.largeDiffLineThreshold !== undefined) {
      out.largeDiffLineThreshold = layer.largeDiffLineThreshold;
    }
    if (layer.deduplicateInSession !== undefined) {
      out.deduplicateInSession = layer.deduplicateInSession;
    }
    if (layer.maxNudgesPerEvent !== undefined) {
      out.maxNudgesPerEvent = layer.maxNudgesPerEvent;
    }
    if (layer.loadCustomRules !== undefined) {
      out.loadCustomRules = layer.loadCustomRules;
    }
    if (layer.commitStyle) {
      out.commitStyle = {
        ...out.commitStyle,
        ...layer.commitStyle,
        allowedTypes: layer.commitStyle.allowedTypes
          ? [...layer.commitStyle.allowedTypes]
          : out.commitStyle.allowedTypes,
      };
    }
    if (layer.prTemplate) {
      out.prTemplate = {
        ...out.prTemplate,
        ...layer.prTemplate,
        sections: layer.prTemplate.sections
          ? [...layer.prTemplate.sections]
          : out.prTemplate.sections,
      };
    }
    if (layer.pathPolicies !== undefined) {
      out.pathPolicies = [...out.pathPolicies, ...layer.pathPolicies];
    }
    if (layer.domains) {
      for (const [k, v] of Object.entries(layer.domains)) {
        if (typeof v === 'boolean') {
          out.domains[k as RuleDomain] = v;
        }
      }
    }
    if (layer.rules) {
      for (const [ruleId, override] of Object.entries(layer.rules)) {
        out.rules[ruleId] = {
          ...(out.rules[ruleId] ?? {}),
          ...override,
        };
      }
    }
  }

  return out;
}

function readEnvLayer(): PartialCriterionConfig | null {
  const layer: PartialCriterionConfig = {};
  let touched = false;

  const tier = process.env.CRITERION_TIER as IntensityTier | undefined;
  if (tier && ['off', 'chill', 'standard', 'strict', 'paranoid', 'auto'].includes(tier)) {
    layer.tier = tier;
    touched = true;
  }

  const stage = process.env.CRITERION_STAGE as StageSetting | undefined;
  if (stage && ['auto', 'prototype', 'implement', 'deliver', 'release'].includes(stage)) {
    layer.stage = stage;
    touched = true;
  }

  return touched ? layer : null;
}

export function loadConfig(repoRoot?: string): CriterionConfig {
  const globalLayer = readConfigFile(getGlobalConfigPath());
  const homeProjectLayer = repoRoot ? readConfigFile(getProjectOverridePath(repoRoot)) : null;
  const localYamlLayer = repoRoot
    ? readConfigFile(path.join(repoRoot, '.criterion.local.yaml'))
    : null;
  const localJsonLayer = repoRoot
    ? readConfigFile(path.join(repoRoot, '.criterion.local.json'))
    : null;
  const envLayer = readEnvLayer();

  return mergeConfig(
    DEFAULT_CONFIG,
    globalLayer,
    homeProjectLayer,
    localYamlLayer,
    localJsonLayer,
    envLayer,
  );
}

export function saveConfigLayer(
  targetPath: string,
  patch: PartialCriterionConfig,
): PartialCriterionConfig {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const existing = readConfigFile(targetPath) ?? {};
  const merged: PartialCriterionConfig = {
    ...existing,
    ...patch,
    domains: {
      ...(existing.domains ?? {}),
      ...(patch.domains ?? {}),
    },
    rules: {
      ...(existing.rules ?? {}),
      ...(patch.rules ?? {}),
    },
  };

  if (merged.domains && Object.keys(merged.domains).length === 0) {
    delete merged.domains;
  }
  if (merged.rules && Object.keys(merged.rules).length === 0) {
    delete merged.rules;
  }

  const header =
    '# Criterion personal engineering-standards configuration\n' +
    '# Tiers: off | chill | standard | strict | paranoid | auto\n' +
    '# Stages: auto | prototype | implement | deliver | release\n';
  fs.writeFileSync(targetPath, header + YAML.stringify(merged), 'utf8');
  return merged;
}

export function ensureGlobalConfig(): string {
  const globalPath = getGlobalConfigPath();
  if (!fs.existsSync(globalPath)) {
    saveConfigLayer(globalPath, {
      version: 1,
      tier: 'auto',
      stage: 'auto',
      domains: { ...DEFAULT_CONFIG.domains },
    });
  }
  return globalPath;
}

export function updateRuleOverride(
  ruleId: string,
  override: RuleOverride,
  scope: { repoRoot?: string } = {},
): string {
  const targetPath = scope.repoRoot
    ? getProjectOverridePath(scope.repoRoot)
    : getGlobalConfigPath();
  const existing = readConfigFile(targetPath) ?? {};
  const current = existing.rules?.[ruleId] ?? {};
  saveConfigLayer(targetPath, {
    rules: {
      ...(existing.rules ?? {}),
      [ruleId]: { ...current, ...override },
    },
  });
  return targetPath;
}

export function updateDomainToggle(
  domain: RuleDomain,
  enabled: boolean,
  scope: { repoRoot?: string } = {},
): string {
  const targetPath = scope.repoRoot
    ? getProjectOverridePath(scope.repoRoot)
    : getGlobalConfigPath();
  const existing = readConfigFile(targetPath) ?? {};
  saveConfigLayer(targetPath, {
    domains: {
      ...(existing.domains ?? {}),
      [domain]: enabled,
    },
  });
  return targetPath;
}
