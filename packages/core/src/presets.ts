import type {
  CriterionConfig,
  DevStage,
  IntensityTier,
  ResolvedTier,
  RiskLevel,
} from './types.js';

export const TIER_ORDER: Record<ResolvedTier, number> = {
  off: 0,
  chill: 1,
  standard: 2,
  strict: 3,
  paranoid: 4,
};

export const RISK_ORDER: Record<RiskLevel, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

export const AUTO_STAGE_TO_TIER: Record<DevStage, ResolvedTier> = {
  prototype: 'chill',
  implement: 'standard',
  deliver: 'strict',
  release: 'paranoid',
};

export const DEFAULT_CONFIG: CriterionConfig = {
  version: 1,
  tier: 'auto',
  stage: 'auto',
  fetchRemoteOnSessionStart: true,
  fetchTtlSeconds: 600,
  fetchTimeoutMs: 2500,
  maxHookDepth: 1,
  loopRepeatThreshold: 3,
  loopWindowSeconds: 180,
  autoReapBadProcesses: true,
  hookMaxLifetimeMs: 30_000,
  protectedBranches: ['main', 'master', 'production', 'prod', 'release/*'],
  branchNamePattern:
    '^(main|master|develop|dev|(feat|fix|docs|style|refactor|perf|test|build|ci|chore|hotfix|release|wip|spike|exp)/[a-z0-9._-]+)$',
  sensitivePathPatterns: [
    'auth',
    'login',
    'oauth',
    'jwt',
    'token',
    'secret',
    'crypto',
    'cipher',
    'payment',
    'billing',
    'wallet',
    'checkout',
    'permission',
    'rbac',
    'acl',
    'middleware',
    'security',
    'sql',
    'migration',
    'migrations',
    'prisma/schema',
    '.github/workflows',
    'dockerfile',
    'docker-compose',
    'terraform',
    'k8s',
    '.env',
  ],
  contractPathPatterns: [
    'openapi',
    'swagger',
    'schema',
    'graphql',
    'proto',
    'cli',
    'bin',
    'exports',
    'types.ts',
    'index.ts',
    'routes',
    'api/',
  ],
  scopeDriftFileThreshold: 12,
  scopeDriftModuleThreshold: 4,
  largeDiffLineThreshold: 500,
  deduplicateInSession: true,
  maxNudgesPerEvent: 4,
  loadCustomRules: true,
  commitStyle: {
    convention: 'conventional',
    language: 'any',
    allowedTypes: [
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
    ],
    requireScope: false,
    requireIssueRef: false,
    issuePattern: '#\\d+',
    minSubjectLength: 8,
    maxSubjectLength: 72,
  },
  prTemplate: {
    language: 'zh',
    sections: ['背景与改动摘要', '影响面与风险评估', '验证证据 (实际执行的命令与结果)', '回滚方案 (如适用)'],
  },
  pathPolicies: [],
  domains: {
    'git-sync': true,
    'scope-guard': true,
    verification: true,
    security: true,
    delivery: true,
    'docs-sync': true,
  },
  rules: {},
};

export const TIER_DESCRIPTIONS: Record<IntensityTier, string> = {
  off: 'Disable all automatic engineering checks (manual CLI only).',
  chill: 'Prototype / spike mode: only guard against catastrophic mistakes (secrets, destructive ops, force-push).',
  standard: 'Everyday engineering mode: git sync, basic hygiene, commit conventions, and risk-gated security nudges.',
  strict: 'Delivery / PR mode: verification closure before stopping, scope drift checks, and targeted semantic skills.',
  paranoid: 'Release / critical mode: hard gates on security, sync, verification, and release readiness.',
  auto: 'Adaptive mode: automatically shifts tier based on detected dev stage and change risk.',
};

export function resolveEffectiveTier(
  configuredTier: IntensityTier,
  stage: DevStage,
  risk: RiskLevel,
): ResolvedTier {
  if (configuredTier !== 'auto') {
    return configuredTier;
  }
  let tier = AUTO_STAGE_TO_TIER[stage];
  if (risk === 'critical' && TIER_ORDER[tier] < TIER_ORDER.strict) {
    tier = 'strict';
  } else if (risk === 'high' && stage === 'prototype') {
    tier = 'standard';
  }
  return tier;
}

export function tierMeetsMinimum(actual: ResolvedTier, required: Exclude<ResolvedTier, 'off'>): boolean {
  return TIER_ORDER[actual] >= TIER_ORDER[required];
}

export function riskMeetsMinimum(actual: RiskLevel, required: RiskLevel): boolean {
  return RISK_ORDER[actual] >= RISK_ORDER[required];
}
