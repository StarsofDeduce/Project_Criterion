import {
  addWaiver,
  assessRisk,
  collectGitSnapshot,
  CriterionEngine,
  detectProjectStack,
  detectStage,
  findRepoRoot,
  inspectGitAuth,
  isProcessAlive,
  getCustomRulesFilePath,
  getGlobalConfigPath,
  getPluginsDirPath,
  getProjectOverridePath,
  listTrackedProcesses,
  listWaivers,
  loadAllCustomRules,
  loadConfig,
  readRecentTraces,
  reapBadProcesses,
  resolveEffectiveTier,
  revokeWaiver,
  saveConfigLayer,
  scaffoldDeclarativeRule,
  scaffoldPluginRule,
  TIER_DESCRIPTIONS,
  updateDomainToggle,
  updateRuleOverride,
  type CommitStyleConfig,
  type EventKind,
  type IntensityTier,
  type RuleDomain,
  type RuleMode,
  type StageSetting,
} from '@criterion/core';
import { getBuiltinRules } from '@criterion/rules';

const VALID_TIERS = new Set<IntensityTier>([
  'off',
  'chill',
  'standard',
  'strict',
  'paranoid',
  'auto',
]);

const VALID_STAGES = new Set<StageSetting>([
  'auto',
  'prototype',
  'implement',
  'deliver',
  'release',
]);

const VALID_DOMAINS = new Set<RuleDomain>([
  'git-sync',
  'scope-guard',
  'verification',
  'security',
  'delivery',
  'docs-sync',
]);

function readFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1) return undefined;
  return args[idx + 1];
}

export async function runStatusCommand(args: string[]): Promise<number> {
  const cwd = process.cwd();
  const repoRoot = findRepoRoot(cwd) ?? cwd;
  const config = loadConfig(repoRoot);
  const git = collectGitSnapshot(cwd, config);
  const gitAuth = inspectGitAuth(cwd);
  const stack = detectProjectStack(git.repoRoot);
  const { stage, source } = detectStage(
    { host: 'cli', event: 'manual_check', cwd, sessionId: `cli:${repoRoot}` },
    git,
    config,
  );
  const risk = assessRisk(
    { host: 'cli', event: 'manual_check', cwd, sessionId: `cli:${repoRoot}` },
    git,
    config,
  );
  const effectiveTier = resolveEffectiveTier(config.tier, stage, risk.level);
  const waivers = listWaivers();
  const customRules = config.loadCustomRules ? await loadAllCustomRules() : [];

  if (args.includes('--json')) {
    console.log(
      JSON.stringify(
        {
          repoRoot: git.repoRoot,
          isRepo: git.isRepo,
          branch: git.branch,
          upstream: git.upstream,
          ahead: git.ahead,
          behind: git.behind,
          gitAuth: {
            hasUserIdentity: gitAuth.hasUserIdentity,
            hasRemoteAuth: gitAuth.hasRemoteAuth,
            ghAuthenticated: gitAuth.ghAuthenticated,
            ghAccount: gitAuth.ghAccount,
            hasSshKey: gitAuth.hasSshKey,
            credentialHelper: gitAuth.credentialHelper,
          },
          stack,
          configuredTier: config.tier,
          effectiveTier,
          stage,
          stageSource: source,
          risk,
          commitStyle: config.commitStyle,
          prTemplate: config.prTemplate,
          pathPolicies: config.pathPolicies,
          domains: config.domains,
          ruleOverrides: config.rules,
          customRulesCount: customRules.length,
          waivers,
          globalConfigPath: getGlobalConfigPath(),
          projectOverridePath: getProjectOverridePath(repoRoot),
        },
        null,
        2,
      ),
    );
    return 0;
  }

  console.log('Criterion Status');
  console.log(`  Workspace : ${git.repoRoot}${git.isRepo ? ` (branch: ${git.branch})` : ' (non-git)'}`);
  if (git.upstream) {
    console.log(`  Upstream  : ${git.upstream} (ahead ${git.ahead}, behind ${git.behind})`);
  }
  const authSummary = [
    gitAuth.hasUserIdentity ? `identity=ok` : `identity=missing`,
    gitAuth.ghAuthenticated
      ? `gh=${gitAuth.ghAccount ?? 'logged-in'}`
      : gitAuth.credentialHelper
        ? `helper=${gitAuth.credentialHelper}`
        : gitAuth.hasSshKey
          ? 'ssh=present'
          : 'remote-auth=none',
  ].join(', ');
  console.log(`  GitAuth   : ${authSummary}`);
  const stackLabel =
    stack.languages.length > 0
      ? `${stack.languages.join(', ')}${stack.frameworks.length ? ` [${stack.frameworks.join(', ')}]` : ''}${stack.packageManager ? ` (${stack.packageManager})` : ''}${stack.isMonorepo ? ' monorepo' : ''}`
      : 'generic';
  console.log(`  Stack     : ${stackLabel}`);
  if (stack.suggestedVerifyCommands.length > 0) {
    console.log(`  VerifyCmd : ${stack.suggestedVerifyCommands.join(' && ')}`);
  }
  console.log(`  Tier      : ${effectiveTier} (configured: ${config.tier})`);
  console.log(`  Stage     : ${stage} (${source})`);
  console.log(
    `  Risk      : ${risk.level} (score=${risk.score}${risk.reasons.length ? `; ${risk.reasons.join(', ')}` : ''})`,
  );
  console.log(
    `  Style     : commit=${config.commitStyle.convention}/${config.commitStyle.language}, pr=${config.prTemplate.language}`,
  );
  console.log('  Domains   :');
  for (const [domain, enabled] of Object.entries(config.domains)) {
    console.log(`    - ${domain.padEnd(14)} ${enabled ? 'ON' : 'OFF'}`);
  }
  if (config.pathPolicies.length > 0) {
    console.log(`  PathRules : ${config.pathPolicies.length} path policy rule(s)`);
  }
  if (customRules.length > 0) {
    console.log(`  Custom    : ${customRules.length} user custom rule(s) loaded`);
  }
  if (Object.keys(config.rules).length > 0) {
    console.log('  Overrides :');
    for (const [id, ov] of Object.entries(config.rules)) {
      console.log(`    - ${id}: ${JSON.stringify(ov)}`);
    }
  }
  if (waivers.length > 0) {
    console.log(`  Waivers   : ${waivers.length} active`);
  }
  console.log(`  Config    : ${getGlobalConfigPath()}`);
  return 0;
}

export async function runCheckCommand(args: string[]): Promise<number> {
  const cwd = process.cwd();
  const repoRoot = findRepoRoot(cwd) ?? cwd;
  const tier = readFlag(args, '--tier') as IntensityTier | undefined;
  const stage = readFlag(args, '--stage') as StageSetting | undefined;
  const event = (readFlag(args, '--event') as EventKind | undefined) ?? 'manual_check';
  const command = readFlag(args, '--command');
  const commitMessage = readFlag(args, '--commit-msg');

  const engine = new CriterionEngine({
    rules: getBuiltinRules(),
    configOverride: {
      ...(tier ? { tier } : {}),
      ...(stage ? { stage } : {}),
    },
    persistState: false,
    recordTrace: true,
  });

  const outcome = await engine.evaluate({
    host: 'cli',
    event,
    cwd,
    sessionId: `cli:${repoRoot}`,
    command,
    commitMessage,
  });

  if (args.includes('--json')) {
    console.log(JSON.stringify(outcome, null, 2));
  } else {
    console.log(outcome.traceLine);
    if (outcome.injectedGuidance) {
      console.log('');
      console.log(outcome.injectedGuidance);
    } else {
      console.log('All applicable checks passed with no active findings.');
    }
  }

  return outcome.overallAction === 'block' ? 1 : 0;
}

export async function runTierCommand(args: string[]): Promise<number> {
  const tier = args[0] as IntensityTier | undefined;
  if (!tier || !VALID_TIERS.has(tier)) {
    console.log('Usage: criterion tier <off|chill|standard|strict|paranoid|auto> [--project]\n');
    for (const [k, desc] of Object.entries(TIER_DESCRIPTIONS)) {
      console.log(`  ${k.padEnd(10)} ${desc}`);
    }
    return tier ? 1 : 0;
  }

  const projectScope = args.includes('--project');
  const repoRoot = findRepoRoot(process.cwd()) ?? process.cwd();
  const target = projectScope ? getProjectOverridePath(repoRoot) : getGlobalConfigPath();
  saveConfigLayer(target, { tier });
  console.log(`Updated tier -> ${tier} (${target})`);
  return 0;
}

export async function runStageCommand(args: string[]): Promise<number> {
  const stage = args[0] as StageSetting | undefined;
  if (!stage || !VALID_STAGES.has(stage)) {
    console.log('Usage: criterion stage <auto|prototype|implement|deliver|release> [--project]');
    return stage ? 1 : 0;
  }

  const projectScope = args.includes('--project');
  const repoRoot = findRepoRoot(process.cwd()) ?? process.cwd();
  const target = projectScope ? getProjectOverridePath(repoRoot) : getGlobalConfigPath();
  saveConfigLayer(target, { stage });
  console.log(`Updated stage -> ${stage} (${target})`);
  return 0;
}

export async function runStyleCommand(args: string[]): Promise<number> {
  const convention = readFlag(args, '--convention') as CommitStyleConfig['convention'] | undefined;
  const lang = readFlag(args, '--lang') as CommitStyleConfig['language'] | undefined;
  const prLang = readFlag(args, '--pr-lang') as 'zh' | 'en' | undefined;
  const requireScope = readFlag(args, '--require-scope');
  const requireIssue = readFlag(args, '--require-issue');

  if (!convention && !lang && !prLang && !requireScope && !requireIssue) {
    console.log(
      'Usage: criterion style [--convention conventional|gitmoji|freeform-clear] [--lang any|en|zh] [--pr-lang zh|en] [--require-scope on|off] [--require-issue on|off] [--project]',
    );
    return 0;
  }

  const commitStyle: Partial<CommitStyleConfig> = {};
  if (convention && ['conventional', 'gitmoji', 'freeform-clear'].includes(convention)) {
    commitStyle.convention = convention;
  }
  if (lang && ['any', 'en', 'zh'].includes(lang)) {
    commitStyle.language = lang;
  }
  if (requireScope === 'on' || requireScope === 'off') {
    commitStyle.requireScope = requireScope === 'on';
  }
  if (requireIssue === 'on' || requireIssue === 'off') {
    commitStyle.requireIssueRef = requireIssue === 'on';
  }

  const projectScope = args.includes('--project');
  const repoRoot = findRepoRoot(process.cwd()) ?? process.cwd();
  const target = projectScope ? getProjectOverridePath(repoRoot) : getGlobalConfigPath();
  saveConfigLayer(target, {
    ...(Object.keys(commitStyle).length > 0 ? { commitStyle } : {}),
    ...(prLang && ['zh', 'en'].includes(prLang) ? { prTemplate: { language: prLang } } : {}),
  });
  console.log(`Updated commit/PR style in ${target}`);
  return 0;
}

export async function runToggleCommand(args: string[]): Promise<number> {
  const [target, setting] = args;
  if (!target || !setting) {
    console.log('Usage: criterion toggle <domain|rule-id> <on|off|nudge|ask|block|inherit> [--project]');
    return 1;
  }
  const projectScope = args.includes('--project');
  const repoRoot = findRepoRoot(process.cwd()) ?? process.cwd();
  const scope = projectScope ? { repoRoot } : {};

  if (VALID_DOMAINS.has(target as RuleDomain)) {
    if (setting !== 'on' && setting !== 'off') {
      console.error('Domain toggle only accepts `on` or `off`.');
      return 1;
    }
    const saved = updateDomainToggle(target as RuleDomain, setting === 'on', scope);
    console.log(`Domain '${target}' -> ${setting.toUpperCase()} (${saved})`);
    return 0;
  }

  const lower = setting.toLowerCase();
  if (lower === 'on') {
    const saved = updateRuleOverride(target, { enabled: true, mode: 'inherit' }, scope);
    console.log(`Rule '${target}' -> ENABLED (${saved})`);
    return 0;
  }
  if (lower === 'off') {
    const saved = updateRuleOverride(target, { enabled: false, mode: 'off' }, scope);
    console.log(`Rule '${target}' -> OFF (${saved})`);
    return 0;
  }
  if (['inherit', 'nudge', 'ask', 'block'].includes(lower)) {
    const saved = updateRuleOverride(target, { enabled: true, mode: lower as RuleMode }, scope);
    console.log(`Rule '${target}' -> mode=${lower} (${saved})`);
    return 0;
  }

  console.error(`Invalid setting '${setting}'. Use: on | off | nudge | ask | block | inherit`);
  return 1;
}

export async function runRulesCommand(): Promise<number> {
  const repoRoot = findRepoRoot(process.cwd()) ?? process.cwd();
  const config = loadConfig(repoRoot);
  const builtin = getBuiltinRules();
  const custom = config.loadCustomRules ? await loadAllCustomRules() : [];
  const rules = [...builtin, ...custom];

  console.log(`Criterion Rules (${builtin.length} built-in, ${custom.length} custom):\n`);
  for (const rule of rules) {
    const domainOn = config.domains[rule.domain] ?? true;
    const ov = config.rules[rule.id];
    const state =
      ov?.mode === 'off' || ov?.enabled === false
        ? 'OFF(rule)'
        : !domainOn && ov?.enabled !== true
          ? 'OFF(domain)'
          : ov?.mode && ov.mode !== 'inherit'
            ? `ON(${ov.mode})`
            : `ON(${rule.defaultAction})`;
    const tag = rule.source && rule.source !== 'builtin' ? `[${rule.source}] ` : '';

    console.log(
      `  ${(tag + rule.id).padEnd(38)} ${state.padEnd(14)} minTier=${rule.minTier.padEnd(8)} ${
        rule.stages ? `stages=${rule.stages.join(',')}` : 'stages=all'
      }${rule.minRisk ? ` minRisk=${rule.minRisk}` : ''}`,
    );
    console.log(`    ${rule.description}`);
  }
  return 0;
}

export async function runInitRuleCommand(args: string[]): Promise<number> {
  const name = args.find((a) => !a.startsWith('--'));
  if (!name) {
    console.log('Usage: criterion init-rule <name> [--declarative | --plugin]');
    console.log(`  Declarative YAML path : ${getCustomRulesFilePath()}`);
    console.log(`  ESM Plugin directory  : ${getPluginsDirPath()}`);
    return 1;
  }

  if (args.includes('--plugin')) {
    const created = scaffoldPluginRule(name);
    console.log(`Created custom rule plugin: ${created}`);
    return 0;
  }

  const created = scaffoldDeclarativeRule(name);
  console.log(`Appended declarative custom rule to: ${created}`);
  return 0;
}

export async function runWaiveCommand(args: string[]): Promise<number> {
  if (args.includes('--list') || args.length === 0) {
    const waivers = listWaivers();
    if (waivers.length === 0) {
      console.log('No active waivers.');
      return 0;
    }
    for (const w of waivers) {
      console.log(
        `  [${w.id}] ${w.ruleId} (${w.scope}) — ${w.reason}${
          w.expiresAt ? ` (expires ${new Date(w.expiresAt).toISOString()})` : ''
        }`,
      );
    }
    return 0;
  }

  const revokeId = readFlag(args, '--revoke');
  if (revokeId) {
    const removed = revokeWaiver(revokeId);
    console.log(`Revoked ${removed} waiver(s).`);
    return 0;
  }

  const ruleId = args[0]!;
  const reason = readFlag(args, '--reason') ?? 'Manual developer waiver';
  const scope = (readFlag(args, '--scope') as 'once' | 'branch' | 'project' | 'global') ?? 'once';
  const ttlRaw = readFlag(args, '--ttl');
  const ttlMinutes = ttlRaw ? Number.parseInt(ttlRaw, 10) : undefined;

  const cwd = process.cwd();
  const repoRoot = findRepoRoot(cwd) ?? cwd;
  const git = collectGitSnapshot(cwd, loadConfig(repoRoot));

  const record = addWaiver({
    ruleId,
    reason,
    scope,
    repoRoot: git.repoRoot,
    branch: git.branch,
    ttlMinutes,
  });

  console.log(`Added waiver [${record.id}] for '${record.ruleId}' (scope=${record.scope}): ${record.reason}`);
  return 0;
}

export async function runTraceCommand(args: string[]): Promise<number> {
  const limitRaw = readFlag(args, '--limit');
  const limit = limitRaw ? Number.parseInt(limitRaw, 10) || 20 : 20;
  const traces = readRecentTraces(limit);

  if (traces.length === 0) {
    console.log('No traces recorded yet.');
    return 0;
  }

  let totalSaved = 0;
  for (const t of traces) {
    totalSaved += t.estimatedTokensSaved;
    console.log(
      `${t.timestamp} [${t.host}:${t.event}] ${t.stage}/${t.tier} risk=${t.risk} -> ${t.overallAction} (${t.durationMs}ms)${
        t.activeRules.length ? ` active=[${t.activeRules.join(', ')}]` : ''
      }${t.estimatedTokensSaved ? ` saved~${t.estimatedTokensSaved}tok` : ''}`,
    );
  }
  console.log(`\nTotal estimated tokens saved across shown traces: ~${totalSaved}`);
  return 0;
}

export async function runProcsCommand(args: string[]): Promise<number> {
  const now = Date.now();
  const procs = listTrackedProcesses();
  if (args.includes('--json')) {
    console.log(
      JSON.stringify(
        procs.map((p) => ({
          ...p,
          alive: isProcessAlive(p.pid),
          ageMs: now - p.startedAt,
          hung: isProcessAlive(p.pid) && now - p.startedAt > p.maxLifetimeMs,
        })),
        null,
        2,
      ),
    );
    return 0;
  }

  if (procs.length === 0) {
    console.log('No tracked Criterion processes.');
    return 0;
  }

  console.log('Tracked Criterion Processes:');
  for (const p of procs) {
    const alive = isProcessAlive(p.pid);
    const ageSec = Math.round((now - p.startedAt) / 1000);
    const status = !alive
      ? 'STALE'
      : now - p.startedAt > p.maxLifetimeMs
        ? 'HUNG/BAD'
        : 'RUNNING';
    console.log(
      `  PID=${String(p.pid).padEnd(7)} ${status.padEnd(9)} ${p.kind}${p.event ? `:${p.event}` : ''} age=${ageSec}s${
        p.command ? ` cmd="${p.command}"` : ''
      }`,
    );
  }
  return 0;
}

export async function runKillBadCommand(args: string[]): Promise<number> {
  const killAll = args.includes('--all');
  const res = reapBadProcesses({ killAll });

  if (args.includes('--json')) {
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }

  if (res.killed.length === 0 && res.prunedStale === 0) {
    console.log(
      `No bad processes found (inspected=${res.inspected}, active=${res.remaining.length}).`,
    );
    return 0;
  }

  for (const k of res.killed) {
    console.log(`Cancelled PID ${k.pid} (${k.label}) — ${k.reason}`);
  }
  if (res.prunedStale > 0) {
    console.log(`Pruned ${res.prunedStale} dead/stale process record(s).`);
  }
  console.log(`Remaining active tracked processes: ${res.remaining.length}`);
  return 0;
}
