import { loadConfig, mergeConfig } from './config.js';
import { assessRisk, detectStage } from './detector.js';
import { collectGitSnapshot, fetchRemoteIfDue, findRepoRoot, inspectGitAuth } from './git.js';
import {
  checkHookReentrancy,
  hasRecentStopLoop,
  recordLoopAction,
  recordStopBlock,
} from './loop-guard.js';
import { filterOutIgnoredPaths, matchesAnyGlob } from './matcher.js';
import { loadAllCustomRules } from './plugins.js';
import { reapBadProcesses } from './process-guard.js';
import {
  resolveEffectiveTier,
  riskMeetsMinimum,
  TIER_ORDER,
  tierMeetsMinimum,
} from './presets.js';
import {
  isDuplicateNotification,
  loadSession,
  markRuleNotified,
  recordPostToolActivity,
  saveSession,
} from './session.js';
import { detectProjectStack } from './stack.js';
import { appendTrace } from './trace.js';
import type {
  CriterionEvent,
  CriterionRule,
  DevStage,
  EnforcementAction,
  EvaluationContext,
  EvaluationOutcome,
  PartialCriterionConfig,
  ResolvedTier,
  RuleEvaluationRecord,
  RuleMode,
} from './types.js';
import { matchActiveWaiver } from './waiver.js';

export interface EngineOptions {
  rules: CriterionRule[];
  configOverride?: PartialCriterionConfig;
  persistState?: boolean;
  recordTrace?: boolean;
}

const ACTION_PRIORITY: Record<EvaluationOutcome['overallAction'], number> = {
  allow: 0,
  nudge: 1,
  ask: 2,
  block: 3,
};

function mergeOverallAction(
  current: EvaluationOutcome['overallAction'],
  action: EnforcementAction,
): EvaluationOutcome['overallAction'] {
  const mapped: EvaluationOutcome['overallAction'] =
    action === 'block'
      ? 'block'
      : action === 'ask'
        ? 'ask'
        : action === 'nudge' || action === 'wake_skill'
          ? 'nudge'
          : 'allow';
  return ACTION_PRIORITY[mapped] > ACTION_PRIORITY[current] ? mapped : current;
}

function applyModeOverride(
  defaultAction: Exclude<EnforcementAction, 'skip' | 'pass'>,
  mode: RuleMode | undefined,
  effectiveTier: EvaluationContext['effectiveTier'],
): Exclude<EnforcementAction, 'skip' | 'pass'> {
  if (mode && mode !== 'inherit' && mode !== 'off') {
    return mode;
  }
  if (effectiveTier === 'paranoid' && defaultAction === 'ask') {
    return 'block';
  }
  return defaultAction;
}

function formatGuidance(
  outcome: Pick<
    EvaluationOutcome,
    'stage' | 'effectiveTier' | 'risk' | 'activeFindings' | 'awakenedSkills'
  >,
): string {
  if (outcome.activeFindings.length === 0) return '';

  const lines: string[] = [
    `[Criterion | stage=${outcome.stage} | tier=${outcome.effectiveTier} | risk=${outcome.risk.level}]`,
  ];

  for (const item of outcome.activeFindings) {
    const tag =
      item.action === 'block'
        ? 'BLOCK'
        : item.action === 'ask'
          ? 'CONFIRM'
          : item.action === 'wake_skill'
            ? 'SKILL'
            : 'NOTE';
    lines.push(`- [${tag}] (${item.ruleId}) ${item.summary}`);
    if (item.detail) {
      lines.push(`  Detail: ${item.detail}`);
    }
    if (item.suggestion) {
      lines.push(`  Action: ${item.suggestion}`);
    }
  }

  if (outcome.awakenedSkills.length > 0) {
    lines.push('');
    lines.push('Recommended on-demand micro-skills:');
    for (const s of outcome.awakenedSkills) {
      lines.push(`- Load \`${s.skill}\`: ${s.reason}`);
      if (s.context) {
        lines.push(`  Scope: ${s.context}`);
      }
    }
  }

  return lines.join('\n');
}

export class CriterionEngine {
  private readonly rules: CriterionRule[];
  private readonly configOverride?: PartialCriterionConfig;
  private readonly persistState: boolean;
  private readonly recordTrace: boolean;

  constructor(options: EngineOptions) {
    this.rules = options.rules;
    this.configOverride = options.configOverride;
    this.persistState = options.persistState ?? true;
    this.recordTrace = options.recordTrace ?? true;
  }

  async evaluate(event: CriterionEvent): Promise<EvaluationOutcome> {
    const started = performance.now();
    const now = Date.now();
    const repoRoot = findRepoRoot(event.cwd) ?? event.cwd;

    const loaded = loadConfig(repoRoot);
    const config = this.configOverride ? mergeConfig(loaded, this.configOverride) : loaded;

    // 1. Process-level re-entrancy / recursion loop breaker
    const reentrancy = checkHookReentrancy(event.host, event.event, config.maxHookDepth);
    if (reentrancy.isLoop) {
      const durationMs = Math.max(1, Math.round(performance.now() - started));
      return {
        host: event.host,
        event: event.event,
        cwd: event.cwd,
        repoRoot,
        effectiveTier: 'off',
        configuredTier: config.tier,
        stage: 'implement',
        stageSource: 'auto',
        stack: {
          languages: [],
          frameworks: [],
          packageManager: null,
          isMonorepo: false,
          suggestedVerifyCommands: [],
        },
        risk: {
          level: 'low',
          score: 0,
          reasons: [],
          sensitiveFiles: [],
          contractFiles: [],
          dependencyFiles: [],
          touchedModules: [],
          changedLines: 0,
        },
        matchedPathPolicies: [],
        overallAction: 'allow',
        results: [],
        activeFindings: [],
        awakenedSkills: [],
        injectedGuidance: '',
        traceLine: `[Criterion] loop-reentrancy-broken (${reentrancy.reason}) (${durationMs}ms)`,
        estimatedTokensSaved: 0,
        durationMs,
      };
    }

    // 2. Automatically reap hung/duplicate bad Criterion processes
    if (config.autoReapBadProcesses && this.persistState && event.event !== 'post_tool_use') {
      reapBadProcesses({ now });
    }

    const session = loadSession(event.sessionId, repoRoot, now);

    if (event.event === 'post_tool_use') {
      recordPostToolActivity(session, event, now);
      recordLoopAction(session, event, now);
    }

    let remoteChecked = false;
    const shouldFetch =
      config.tier !== 'off' &&
      config.domains['git-sync'] &&
      ((event.event === 'session_start' && config.fetchRemoteOnSessionStart) ||
        event.event === 'git_pre_push' ||
        (event.event === 'pre_tool_use' && /\bgit\s+push\b/i.test(event.command ?? '')));

    if (shouldFetch) {
      const fetched = fetchRemoteIfDue(
        repoRoot,
        session.lastRemoteFetchAt,
        config.fetchTtlSeconds,
        config.fetchTimeoutMs,
        now,
      );
      if (fetched) {
        session.lastRemoteFetchAt = now;
        remoteChecked = true;
      } else if (now - session.lastRemoteFetchAt < config.fetchTtlSeconds * 1000) {
        remoteChecked = true;
      }
    }

    const git = collectGitSnapshot(event.cwd, config, { remoteChecked });
    const needsAuthCheck =
      event.event === 'git_pre_commit' ||
      event.event === 'git_pre_push' ||
      event.event === 'stop' ||
      event.event === 'manual_check' ||
      (event.event === 'pre_tool_use' && /\b(git\s+(commit|push)|gh\s+repo\s+create)\b/i.test(event.command ?? ''));
    const gitAuth = needsAuthCheck
      ? inspectGitAuth(event.cwd, session.gitAuthCache, config.fetchTtlSeconds, now)
      : (session.gitAuthCache ?? {
          checkedAt: 0,
          userName: null,
          userEmail: null,
          hasUserIdentity: true,
          credentialHelper: null,
          hasSshKey: false,
          ghAuthenticated: false,
          ghAccount: null,
          ghScopes: [],
          hasRemoteAuth: false,
        });
    if (needsAuthCheck) {
      session.gitAuthCache = gitAuth;
    }
    const stack = detectProjectStack(git.repoRoot);
    const detected = detectStage(event, git, config);
    const risk = assessRisk(event, git, config);

    let stage: DevStage = detected.stage;
    let stageSource: 'manual' | 'auto' | 'path-policy' = detected.source;
    let effectiveTier: ResolvedTier = resolveEffectiveTier(config.tier, stage, risk.level);

    // Apply matching path policies based on event filePaths / git changedFiles
    const candidateFiles = Array.from(
      new Set([...(event.filePaths ?? []), ...git.changedFiles]),
    );
    const matchedPathPolicies: string[] = [];
    const pathEnabledRules = new Set<string>();
    const pathDisabledRules = new Set<string>();

    if (candidateFiles.length > 0 && config.pathPolicies.length > 0) {
      let policyTierOverride: ResolvedTier | null = null;
      for (const policy of config.pathPolicies) {
        if (!policy.match || policy.match.length === 0) continue;
        const anyMatched = candidateFiles.some((f) => matchesAnyGlob(f, policy.match));
        if (!anyMatched) continue;

        matchedPathPolicies.push(policy.name ?? policy.match.join(','));

        if (policy.stage && config.stage === 'auto') {
          stage = policy.stage;
          stageSource = 'path-policy';
        }
        if (policy.tier) {
          // If multiple policies match, keep the stricter one unless all files are scoped to one chill policy
          const allFilesMatchPolicy = candidateFiles.every((f) => matchesAnyGlob(f, policy.match));
          if (
            policyTierOverride === null ||
            TIER_ORDER[policy.tier] > TIER_ORDER[policyTierOverride] ||
            (allFilesMatchPolicy && matchedPathPolicies.length === 1)
          ) {
            policyTierOverride = policy.tier;
          }
        }
        for (const r of policy.enableRules ?? []) pathEnabledRules.add(r);
        for (const r of policy.disableRules ?? []) pathDisabledRules.add(r);
      }

      if (policyTierOverride !== null) {
        effectiveTier = policyTierOverride;
      } else if (stageSource === 'path-policy') {
        effectiveTier = resolveEffectiveTier(config.tier, stage, risk.level);
      }
    }

    // Load user custom rules (declarative YAML + ESM plugins) if enabled
    const customRules = config.loadCustomRules ? await loadAllCustomRules() : [];
    const allRules: CriterionRule[] = [...this.rules, ...customRules];

    const ctx: EvaluationContext = {
      event,
      config,
      effectiveTier,
      stage,
      stageSource,
      git,
      gitAuth,
      stack,
      risk,
      session,
      matchedPathPolicies,
      now,
    };

    const results: RuleEvaluationRecord[] = [];
    const activeFindings: RuleEvaluationRecord[] = [];
    const awakenedSkills: Array<{ skill: string; reason: string; context?: string }> = [];
    let overallAction: EvaluationOutcome['overallAction'] = 'allow';
    let estimatedTokensSaved = 0;

    const skipForContinuation =
      event.event === 'stop' &&
      (Boolean(event.continuationActive) || hasRecentStopLoop(session, 90, 1, now));

    if (effectiveTier !== 'off' && !skipForContinuation) {
      let nudgeCount = 0;

      for (const rule of allRules) {
        if (!rule.events.includes(event.event)) {
          continue;
        }

        const override = config.rules[rule.id];
        const domainEnabled = config.domains[rule.domain] ?? true;
        const ruleExplicitlyEnabled =
          override?.enabled !== undefined
            ? override.enabled
            : pathEnabledRules.has(rule.id)
              ? true
              : pathDisabledRules.has(rule.id)
                ? false
                : undefined;
        const ruleMode = override?.mode;

        if (
          ruleMode === 'off' ||
          ruleExplicitlyEnabled === false ||
          (!domainEnabled && ruleExplicitlyEnabled !== true)
        ) {
          const saved = rule.estimatedTokensWhenRun ?? 0;
          estimatedTokensSaved += saved;
          results.push({
            ruleId: rule.id,
            domain: rule.domain,
            action: 'skip',
            severity: 'info',
            summary: 'Disabled by user config or path policy',
            skipReason: 'disabled',
            estimatedTokensSaved: saved,
          });
          continue;
        }

        // Honor per-rule ignorePaths: skip if candidate files exist and all are ignored
        if (
          override?.ignorePaths &&
          override.ignorePaths.length > 0 &&
          candidateFiles.length > 0 &&
          filterOutIgnoredPaths(candidateFiles, override.ignorePaths).length === 0
        ) {
          const saved = rule.estimatedTokensWhenRun ?? 0;
          estimatedTokensSaved += saved;
          results.push({
            ruleId: rule.id,
            domain: rule.domain,
            action: 'skip',
            severity: 'info',
            summary: 'All changed files matched rule ignorePaths',
            skipReason: 'ignorePaths',
            estimatedTokensSaved: saved,
          });
          continue;
        }

        if (!tierMeetsMinimum(effectiveTier, rule.minTier) && ruleExplicitlyEnabled !== true) {
          const saved = rule.estimatedTokensWhenRun ?? 0;
          estimatedTokensSaved += saved;
          results.push({
            ruleId: rule.id,
            domain: rule.domain,
            action: 'skip',
            severity: 'info',
            summary: `Skipped at tier=${effectiveTier} (requires ${rule.minTier})`,
            skipReason: `tier:${effectiveTier}<${rule.minTier}`,
            estimatedTokensSaved: saved,
          });
          continue;
        }

        if (rule.stages && !rule.stages.includes(stage) && ruleExplicitlyEnabled !== true) {
          const saved = rule.estimatedTokensWhenRun ?? 0;
          estimatedTokensSaved += saved;
          results.push({
            ruleId: rule.id,
            domain: rule.domain,
            action: 'skip',
            severity: 'info',
            summary: `Skipped at stage=${stage}`,
            skipReason: `stage:${stage}`,
            estimatedTokensSaved: saved,
          });
          continue;
        }

        if (rule.minRisk && !riskMeetsMinimum(risk.level, rule.minRisk)) {
          const saved = rule.estimatedTokensWhenRun ?? 0;
          estimatedTokensSaved += saved;
          results.push({
            ruleId: rule.id,
            domain: rule.domain,
            action: 'skip',
            severity: 'info',
            summary: `Skipped at risk=${risk.level} (requires ${rule.minRisk})`,
            skipReason: `risk:${risk.level}<${rule.minRisk}`,
            estimatedTokensSaved: saved,
          });
          continue;
        }

        let finding = null;
        try {
          finding = await rule.evaluate(ctx);
        } catch {
          // Never allow an individual custom/plugin rule exception to crash the hook
          results.push({
            ruleId: rule.id,
            domain: rule.domain,
            action: 'skip',
            severity: 'info',
            summary: 'Rule threw an error and was safely isolated',
            skipReason: 'rule-error',
          });
          continue;
        }

        if (!finding) {
          results.push({
            ruleId: rule.id,
            domain: rule.domain,
            action: 'pass',
            severity: 'info',
            summary: 'Passed',
          });
          continue;
        }

        const waiver = matchActiveWaiver(
          rule.id,
          git.repoRoot,
          git.branch,
          now,
          this.persistState,
        );
        if (waiver) {
          results.push({
            ruleId: rule.id,
            domain: rule.domain,
            action: 'skip',
            severity: 'info',
            summary: `Waived (${waiver.scope}): ${waiver.reason}`,
            skipReason: 'waived',
            waivedBy: waiver.id,
          });
          continue;
        }

        const resolvedAction = applyModeOverride(
          finding.action ?? rule.defaultAction,
          ruleMode,
          effectiveTier,
        );

        const fp = finding.fingerprint ?? `${rule.id}:${finding.summary}`;
        if (
          config.deduplicateInSession &&
          (resolvedAction === 'nudge' || resolvedAction === 'wake_skill') &&
          event.event !== 'manual_check' &&
          isDuplicateNotification(session, rule.id, fp, 15 * 60 * 1000, now)
        ) {
          results.push({
            ruleId: rule.id,
            domain: rule.domain,
            action: 'skip',
            severity: 'info',
            summary: 'Already notified in this session',
            skipReason: 'deduplicated',
          });
          continue;
        }

        if (
          (resolvedAction === 'nudge' || resolvedAction === 'wake_skill') &&
          nudgeCount >= config.maxNudgesPerEvent
        ) {
          results.push({
            ruleId: rule.id,
            domain: rule.domain,
            action: 'skip',
            severity: 'info',
            summary: 'Deferred due to maxNudgesPerEvent budget',
            skipReason: 'nudge-budget',
          });
          continue;
        }

        if (resolvedAction === 'nudge' || resolvedAction === 'wake_skill') {
          nudgeCount++;
          markRuleNotified(session, rule.id, fp, now);
        }

        const record: RuleEvaluationRecord = {
          ruleId: rule.id,
          domain: rule.domain,
          action: resolvedAction,
          severity: finding.severity,
          summary: finding.summary,
          detail: finding.detail,
          suggestion: finding.suggestion,
          skillToWake: finding.skillToWake,
          skillContext: finding.skillContext,
          estimatedTokensSaved: finding.estimatedTokensSaved,
        };

        results.push(record);
        activeFindings.push(record);
        overallAction = mergeOverallAction(overallAction, resolvedAction);

        if (finding.skillToWake) {
          awakenedSkills.push({
            skill: finding.skillToWake,
            reason: finding.summary,
            context: finding.skillContext,
          });
          if (!session.awakenedSkills.includes(finding.skillToWake)) {
            session.awakenedSkills.push(finding.skillToWake);
          }
        }
      }
    }

    if (
      event.event === 'stop' &&
      (overallAction === 'block' || awakenedSkills.length > 0)
    ) {
      recordStopBlock(session, now);
    }

    if (this.persistState) {
      saveSession(session);
    }

    const durationMs = Math.max(1, Math.round(performance.now() - started));
    const injectedGuidance = formatGuidance({
      stage,
      effectiveTier,
      risk,
      activeFindings,
      awakenedSkills,
    });

    const skippedCount = results.filter((r) => r.action === 'skip').length;
    const passedCount = results.filter((r) => r.action === 'pass').length;
    const traceLine = `[Criterion] ${stage}/${effectiveTier} risk=${risk.level} | action=${overallAction} pass=${passedCount} active=${activeFindings.length} skip=${skippedCount}${
      estimatedTokensSaved > 0 ? ` saved~${estimatedTokensSaved}tok` : ''
    } (${durationMs}ms)`;

    const outcome: EvaluationOutcome = {
      host: event.host,
      event: event.event,
      cwd: event.cwd,
      repoRoot: git.repoRoot,
      effectiveTier,
      configuredTier: config.tier,
      stage,
      stageSource,
      stack,
      risk,
      matchedPathPolicies,
      overallAction,
      results,
      activeFindings,
      awakenedSkills,
      injectedGuidance,
      traceLine,
      estimatedTokensSaved,
      durationMs,
    };

    if (this.recordTrace && event.event !== 'post_tool_use') {
      appendTrace(outcome);
    }

    return outcome;
  }
}
