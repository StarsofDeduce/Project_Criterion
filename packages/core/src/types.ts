export type HostKind = 'claude-code' | 'antigravity' | 'git-hook' | 'cli' | 'mcp';

export type EventKind =
  | 'session_start'
  | 'pre_tool_use'
  | 'post_tool_use'
  | 'stop'
  | 'git_pre_commit'
  | 'git_commit_msg'
  | 'git_pre_push'
  | 'manual_check';

export type ResolvedTier = 'off' | 'chill' | 'standard' | 'strict' | 'paranoid';
export type IntensityTier = ResolvedTier | 'auto';

export type DevStage = 'prototype' | 'implement' | 'deliver' | 'release';
export type StageSetting = DevStage | 'auto';

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export type RuleDomain =
  | 'git-sync'
  | 'scope-guard'
  | 'verification'
  | 'security'
  | 'delivery'
  | 'docs-sync';

export type EnforcementAction = 'skip' | 'pass' | 'nudge' | 'wake_skill' | 'ask' | 'block';

export type RuleMode = 'inherit' | 'off' | 'nudge' | 'ask' | 'block';

export interface RuleOverride {
  enabled?: boolean;
  mode?: RuleMode;
  ignorePaths?: string[];
  options?: Record<string, unknown>;
}

export interface PathPolicy {
  name?: string;
  match: string[];
  tier?: ResolvedTier;
  stage?: DevStage;
  enableRules?: string[];
  disableRules?: string[];
}

export interface CommitStyleConfig {
  convention: 'conventional' | 'gitmoji' | 'freeform-clear';
  language: 'any' | 'en' | 'zh';
  allowedTypes: string[];
  requireScope: boolean;
  requireIssueRef: boolean;
  issuePattern: string;
  minSubjectLength: number;
  maxSubjectLength: number;
}

export interface PrTemplateConfig {
  language: 'zh' | 'en';
  sections: string[];
}

export interface ProjectStack {
  languages: string[];
  frameworks: string[];
  packageManager: string | null;
  isMonorepo: boolean;
  suggestedVerifyCommands: string[];
}

export interface DeclarativeRuleSpec {
  id: string;
  domain?: RuleDomain | string;
  title?: string;
  description?: string;
  events?: EventKind[];
  minTier?: Exclude<ResolvedTier, 'off'>;
  stages?: DevStage[];
  minRisk?: RiskLevel;
  action?: Exclude<EnforcementAction, 'skip' | 'pass'>;
  commandRegex?: string;
  diffAddedRegex?: string;
  filePathGlobs?: string[];
  branchRegex?: string;
  summary?: string;
  suggestion?: string;
  skillToWake?: string;
}

export interface CriterionConfig {
  version: number;
  tier: IntensityTier;
  stage: StageSetting;
  fetchRemoteOnSessionStart: boolean;
  fetchTtlSeconds: number;
  fetchTimeoutMs: number;
  maxHookDepth: number;
  loopRepeatThreshold: number;
  loopWindowSeconds: number;
  autoReapBadProcesses: boolean;
  hookMaxLifetimeMs: number;
  protectedBranches: string[];
  branchNamePattern: string;
  sensitivePathPatterns: string[];
  contractPathPatterns: string[];
  scopeDriftFileThreshold: number;
  scopeDriftModuleThreshold: number;
  largeDiffLineThreshold: number;
  deduplicateInSession: boolean;
  maxNudgesPerEvent: number;
  loadCustomRules: boolean;
  commitStyle: CommitStyleConfig;
  prTemplate: PrTemplateConfig;
  pathPolicies: PathPolicy[];
  domains: Record<RuleDomain, boolean>;
  rules: Record<string, RuleOverride>;
}

export type PartialCriterionConfig = {
  version?: number;
  tier?: IntensityTier;
  stage?: StageSetting;
  fetchRemoteOnSessionStart?: boolean;
  fetchTtlSeconds?: number;
  fetchTimeoutMs?: number;
  maxHookDepth?: number;
  loopRepeatThreshold?: number;
  loopWindowSeconds?: number;
  autoReapBadProcesses?: boolean;
  hookMaxLifetimeMs?: number;
  protectedBranches?: string[];
  branchNamePattern?: string;
  sensitivePathPatterns?: string[];
  contractPathPatterns?: string[];
  scopeDriftFileThreshold?: number;
  scopeDriftModuleThreshold?: number;
  largeDiffLineThreshold?: number;
  deduplicateInSession?: boolean;
  maxNudgesPerEvent?: number;
  loadCustomRules?: boolean;
  commitStyle?: Partial<CommitStyleConfig>;
  prTemplate?: Partial<PrTemplateConfig>;
  pathPolicies?: PathPolicy[];
  domains?: Partial<Record<RuleDomain, boolean>>;
  rules?: Record<string, RuleOverride>;
};

export interface CriterionEvent {
  host: HostKind;
  event: EventKind;
  cwd: string;
  sessionId: string;
  toolName?: string;
  toolArgs?: Record<string, unknown>;
  command?: string;
  filePaths?: string[];
  commitMessage?: string;
  toolError?: string;
  continuationActive?: boolean;
  userPrompt?: string;
  raw?: unknown;
}

export interface GitSnapshot {
  isRepo: boolean;
  repoRoot: string;
  branch: string;
  upstream: string | null;
  hasRemote: boolean;
  ahead: number;
  behind: number;
  diverged: boolean;
  isProtectedBranch: boolean;
  dirtyFiles: string[];
  stagedFiles: string[];
  untrackedFiles: string[];
  changedFiles: string[];
  addedLines: number;
  deletedLines: number;
  commitCount: number;
  remoteChecked: boolean;
}

export interface RiskProfile {
  level: RiskLevel;
  score: number;
  reasons: string[];
  sensitiveFiles: string[];
  contractFiles: string[];
  dependencyFiles: string[];
  touchedModules: string[];
  changedLines: number;
}

export interface GitAuthStatus {
  checkedAt: number;
  userName: string | null;
  userEmail: string | null;
  hasUserIdentity: boolean;
  credentialHelper: string | null;
  hasSshKey: boolean;
  ghAuthenticated: boolean;
  ghAccount: string | null;
  ghScopes: string[];
  hasRemoteAuth: boolean;
}

export interface VerificationRecord {
  kind: 'test' | 'lint' | 'typecheck' | 'build';
  command: string;
  ok: boolean;
  timestamp: number;
}

export interface TrackedProcess {
  pid: number;
  ppid: number;
  kind: 'hook' | 'subprocess' | 'mcp';
  host?: string;
  event?: string;
  sessionId?: string;
  repoRoot?: string;
  command?: string;
  startedAt: number;
  maxLifetimeMs: number;
}

export interface ReapResult {
  inspected: number;
  prunedStale: number;
  killed: Array<{ pid: number; reason: string; label: string }>;
  remaining: TrackedProcess[];
}

export interface LoopActionRecord {
  toolName: string;
  fingerprint: string;
  command?: string;
  isEdit: boolean;
  ok: boolean;
  timestamp: number;
}

export interface LoopDetectionResult {
  detected: boolean;
  kind?: 'repeated-failure' | 'repeated-command' | 'oscillation';
  count?: number;
  fingerprint?: string;
  summary?: string;
  detail?: string;
}

export interface ReentrancyCheckResult {
  isLoop: boolean;
  depth: number;
  chain: string[];
  reason?: string;
}

export interface SessionState {
  sessionId: string;
  repoRoot: string;
  createdAt: number;
  updatedAt: number;
  lastRemoteFetchAt: number;
  gitAuthCache?: GitAuthStatus;
  editedFiles: string[];
  verificationRuns: VerificationRecord[];
  recentActions: LoopActionRecord[];
  stopBlockTimestamps: number[];
  notifiedRules: Record<string, { fingerprint: string; timestamp: number }>;
  awakenedSkills: string[];
}

export interface WaiverRecord {
  id: string;
  ruleId: string;
  reason: string;
  scope: 'once' | 'branch' | 'project' | 'global';
  repoRoot?: string;
  branch?: string;
  createdAt: number;
  expiresAt?: number;
  consumed?: boolean;
}

export interface EvaluationContext {
  event: CriterionEvent;
  config: CriterionConfig;
  effectiveTier: ResolvedTier;
  stage: DevStage;
  stageSource: 'manual' | 'auto' | 'path-policy';
  git: GitSnapshot;
  gitAuth: GitAuthStatus;
  stack: ProjectStack;
  risk: RiskProfile;
  session: SessionState;
  matchedPathPolicies: string[];
  now: number;
}

export interface RuleFinding {
  action?: Exclude<EnforcementAction, 'skip' | 'pass'>;
  severity: 'info' | 'warn' | 'error';
  summary: string;
  detail?: string;
  suggestion?: string;
  skillToWake?: string;
  skillContext?: string;
  fingerprint?: string;
  estimatedTokensSaved?: number;
}

export interface CriterionRule {
  id: string;
  domain: RuleDomain;
  title: string;
  description: string;
  events: EventKind[];
  minTier: Exclude<ResolvedTier, 'off'>;
  stages?: DevStage[];
  minRisk?: RiskLevel;
  defaultAction: Exclude<EnforcementAction, 'skip' | 'pass'>;
  estimatedTokensWhenRun?: number;
  source?: 'builtin' | 'declarative' | 'plugin';
  evaluate(ctx: EvaluationContext): Promise<RuleFinding | null> | RuleFinding | null;
}

export interface RuleEvaluationRecord {
  ruleId: string;
  domain: RuleDomain;
  action: EnforcementAction;
  severity: 'info' | 'warn' | 'error';
  summary: string;
  detail?: string;
  suggestion?: string;
  skillToWake?: string;
  skillContext?: string;
  skipReason?: string;
  waivedBy?: string;
  estimatedTokensSaved?: number;
}

export interface EvaluationOutcome {
  host: HostKind;
  event: EventKind;
  cwd: string;
  repoRoot: string;
  effectiveTier: ResolvedTier;
  configuredTier: IntensityTier;
  stage: DevStage;
  stageSource: 'manual' | 'auto' | 'path-policy';
  stack: ProjectStack;
  risk: RiskProfile;
  matchedPathPolicies: string[];
  overallAction: 'allow' | 'nudge' | 'ask' | 'block';
  results: RuleEvaluationRecord[];
  activeFindings: RuleEvaluationRecord[];
  awakenedSkills: Array<{ skill: string; reason: string; context?: string }>;
  injectedGuidance: string;
  traceLine: string;
  estimatedTokensSaved: number;
  durationMs: number;
}

export interface TraceEntry {
  timestamp: string;
  host: HostKind;
  event: EventKind;
  repoRoot: string;
  stage: DevStage;
  tier: ResolvedTier;
  risk: RiskLevel;
  overallAction: EvaluationOutcome['overallAction'];
  activeRules: string[];
  skippedRules: number;
  awakenedSkills: string[];
  estimatedTokensSaved: number;
  durationMs: number;
}
