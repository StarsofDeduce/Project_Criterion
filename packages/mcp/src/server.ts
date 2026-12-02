import readline from 'node:readline';
import {
  addWaiver,
  assessRisk,
  collectGitSnapshot,
  CriterionEngine,
  detectProjectStack,
  detectStage,
  findRepoRoot,
  getGlobalConfigPath,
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

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const VALID_DOMAINS = new Set<RuleDomain>([
  'git-sync',
  'scope-guard',
  'verification',
  'security',
  'delivery',
  'docs-sync',
]);

const MCP_TOOLS = [
  {
    name: 'criterion_status',
    description:
      'Inspect Criterion engineering-standards status: active tier, detected dev stage, risk score, enabled domains/rules, waivers, and recent decision traces.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string', description: 'Workspace directory (defaults to process cwd).' },
        traceLimit: { type: 'number', description: 'Number of recent trace entries to include (default 5).' },
      },
    },
  },
  {
    name: 'criterion_evaluate',
    description:
      'Run Criterion policy evaluation on demand for a workspace event (e.g. manual_check, session_start, git_pre_commit, git_pre_push, stop) with optional tier/stage overrides.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: { type: 'string' },
        event: {
          type: 'string',
          enum: [
            'manual_check',
            'session_start',
            'pre_tool_use',
            'stop',
            'git_pre_commit',
            'git_commit_msg',
            'git_pre_push',
          ],
        },
        command: { type: 'string', description: 'Optional command to dry-run against pre_tool_use guards.' },
        commitMessage: { type: 'string', description: 'Optional commit message to validate.' },
        tier: { type: 'string', enum: ['off', 'chill', 'standard', 'strict', 'paranoid', 'auto'] },
        stage: { type: 'string', enum: ['auto', 'prototype', 'implement', 'deliver', 'release'] },
      },
    },
  },
  {
    name: 'criterion_control',
    description:
      'Adjust Criterion personal configuration: switch intensity tier, lock dev stage, toggle a domain or rule, or add/revoke a temporary waiver.',
    inputSchema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: [
            'set_tier',
            'set_stage',
            'set_commit_style',
            'toggle_domain',
            'toggle_rule',
            'add_waiver',
            'revoke_waiver',
            'reap_bad_processes',
          ],
        },
        cwd: { type: 'string' },
        killAll: {
          type: 'boolean',
          description: 'For reap_bad_processes: cancel all active tracked Criterion processes, not only hung/duplicate ones.',
        },
        projectScope: {
          type: 'boolean',
          description: 'If true, store override for current repo only (in ~/.criterion/projects) instead of globally.',
        },
        tier: { type: 'string', enum: ['off', 'chill', 'standard', 'strict', 'paranoid', 'auto'] },
        stage: { type: 'string', enum: ['auto', 'prototype', 'implement', 'deliver', 'release'] },
        convention: { type: 'string', enum: ['conventional', 'gitmoji', 'freeform-clear'] },
        language: { type: 'string', enum: ['any', 'en', 'zh'] },
        target: { type: 'string', description: 'Domain name, rule id, or waiver id.' },
        enabled: { type: 'boolean' },
        mode: { type: 'string', enum: ['inherit', 'off', 'nudge', 'ask', 'block'] },
        reason: { type: 'string', description: 'Required for add_waiver.' },
        waiverScope: { type: 'string', enum: ['once', 'branch', 'project', 'global'] },
        ttlMinutes: { type: 'number' },
      },
    },
  },
];

export async function handleMcpToolCall(
  name: string,
  args: Record<string, unknown> = {},
): Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }> {
  const cwd = typeof args.cwd === 'string' && args.cwd.trim() ? args.cwd : process.cwd();
  const repoRoot = findRepoRoot(cwd) ?? cwd;

  if (name === 'criterion_status') {
    const config = loadConfig(repoRoot);
    const git = collectGitSnapshot(cwd, config);
    const stack = detectProjectStack(git.repoRoot);
    const { stage, source } = detectStage(
      { host: 'mcp', event: 'manual_check', cwd, sessionId: `mcp:${repoRoot}` },
      git,
      config,
    );
    const risk = assessRisk(
      { host: 'mcp', event: 'manual_check', cwd, sessionId: `mcp:${repoRoot}` },
      git,
      config,
    );
    const effectiveTier = resolveEffectiveTier(config.tier, stage, risk.level);
    const traceLimit = typeof args.traceLimit === 'number' ? args.traceLimit : 5;
    const customRules = config.loadCustomRules ? await loadAllCustomRules() : [];

    const payload = {
      repoRoot: git.repoRoot,
      isRepo: git.isRepo,
      branch: git.branch,
      upstream: git.upstream,
      ahead: git.ahead,
      behind: git.behind,
      stack,
      configuredTier: config.tier,
      effectiveTier,
      stage,
      stageSource: source,
      risk,
      commitStyle: config.commitStyle,
      prTemplate: config.prTemplate,
      pathPoliciesCount: config.pathPolicies.length,
      customRulesCount: customRules.length,
      domains: config.domains,
      ruleOverrides: config.rules,
      activeWaivers: listWaivers(),
      trackedProcessesCount: listTrackedProcesses().length,
      recentTraces: readRecentTraces(traceLimit),
    };
    return {
      content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    };
  }

  if (name === 'criterion_evaluate') {
    const eventKind = (args.event as EventKind | undefined) ?? 'manual_check';
    const engine = new CriterionEngine({
      rules: getBuiltinRules(),
      configOverride: {
        ...(args.tier ? { tier: args.tier as IntensityTier } : {}),
        ...(args.stage ? { stage: args.stage as StageSetting } : {}),
      },
      persistState: false,
      recordTrace: true,
    });
    const outcome = await engine.evaluate({
      host: 'mcp',
      event: eventKind,
      cwd,
      sessionId: `mcp:${repoRoot}`,
      command: typeof args.command === 'string' ? args.command : undefined,
      commitMessage: typeof args.commitMessage === 'string' ? args.commitMessage : undefined,
    });
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify(
            {
              traceLine: outcome.traceLine,
              overallAction: outcome.overallAction,
              stage: outcome.stage,
              effectiveTier: outcome.effectiveTier,
              risk: outcome.risk,
              activeFindings: outcome.activeFindings,
              awakenedSkills: outcome.awakenedSkills,
              estimatedTokensSaved: outcome.estimatedTokensSaved,
            },
            null,
            2,
          ),
        },
      ],
    };
  }

  if (name === 'criterion_control') {
    const action = String(args.action ?? '');
    const projectScope = Boolean(args.projectScope);
    const targetConfigPath = projectScope
      ? getProjectOverridePath(repoRoot)
      : getGlobalConfigPath();

    if (action === 'set_tier') {
      const tier = args.tier as IntensityTier | undefined;
      if (!tier) {
        return { isError: true, content: [{ type: 'text', text: 'Missing `tier` parameter.' }] };
      }
      saveConfigLayer(targetConfigPath, { tier });
      return {
        content: [{ type: 'text', text: `Set tier=${tier} in ${targetConfigPath}` }],
      };
    }

    if (action === 'set_stage') {
      const stage = args.stage as StageSetting | undefined;
      if (!stage) {
        return { isError: true, content: [{ type: 'text', text: 'Missing `stage` parameter.' }] };
      }
      saveConfigLayer(targetConfigPath, { stage });
      return {
        content: [{ type: 'text', text: `Set stage=${stage} in ${targetConfigPath}` }],
      };
    }

    if (action === 'set_commit_style') {
      const commitStyle: Partial<CommitStyleConfig> = {};
      if (typeof args.convention === 'string') {
        commitStyle.convention = args.convention as CommitStyleConfig['convention'];
      }
      if (typeof args.language === 'string') {
        commitStyle.language = args.language as CommitStyleConfig['language'];
      }
      if (Object.keys(commitStyle).length === 0) {
        return {
          isError: true,
          content: [{ type: 'text', text: 'Provide `convention` and/or `language`.' }],
        };
      }
      saveConfigLayer(targetConfigPath, { commitStyle });
      return {
        content: [
          { type: 'text', text: `Updated commitStyle=${JSON.stringify(commitStyle)} in ${targetConfigPath}` },
        ],
      };
    }

    if (action === 'toggle_domain') {
      const domain = args.target as RuleDomain | undefined;
      if (!domain || !VALID_DOMAINS.has(domain) || typeof args.enabled !== 'boolean') {
        return {
          isError: true,
          content: [{ type: 'text', text: 'Provide valid `target` domain and boolean `enabled`.' }],
        };
      }
      const saved = updateDomainToggle(domain, args.enabled, projectScope ? { repoRoot } : {});
      return {
        content: [{ type: 'text', text: `Set domain ${domain}=${args.enabled} in ${saved}` }],
      };
    }

    if (action === 'toggle_rule') {
      const ruleId = typeof args.target === 'string' ? args.target : '';
      if (!ruleId) {
        return { isError: true, content: [{ type: 'text', text: 'Missing `target` rule id.' }] };
      }
      const saved = updateRuleOverride(
        ruleId,
        {
          ...(typeof args.enabled === 'boolean' ? { enabled: args.enabled } : {}),
          ...(typeof args.mode === 'string' ? { mode: args.mode as RuleMode } : {}),
        },
        projectScope ? { repoRoot } : {},
      );
      return {
        content: [{ type: 'text', text: `Updated rule override for ${ruleId} in ${saved}` }],
      };
    }

    if (action === 'add_waiver') {
      const ruleId = typeof args.target === 'string' ? args.target : '';
      const reason = typeof args.reason === 'string' ? args.reason : '';
      if (!ruleId || !reason) {
        return {
          isError: true,
          content: [{ type: 'text', text: 'Both `target` (ruleId) and `reason` are required.' }],
        };
      }
      const git = collectGitSnapshot(cwd, loadConfig(repoRoot));
      const waiver = addWaiver({
        ruleId,
        reason,
        scope: (args.waiverScope as 'once' | 'branch' | 'project' | 'global') ?? 'once',
        repoRoot: git.repoRoot,
        branch: git.branch,
        ttlMinutes: typeof args.ttlMinutes === 'number' ? args.ttlMinutes : undefined,
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(waiver, null, 2) }],
      };
    }

    if (action === 'revoke_waiver') {
      const target = typeof args.target === 'string' ? args.target : '';
      const count = revokeWaiver(target);
      return {
        content: [{ type: 'text', text: `Revoked ${count} waiver(s) matching '${target}'.` }],
      };
    }

    if (action === 'reap_bad_processes') {
      const result = reapBadProcesses({ killAll: Boolean(args.killAll) });
      return {
        content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      };
    }

    return { isError: true, content: [{ type: 'text', text: `Unknown action: ${action}` }] };
  }

  return { isError: true, content: [{ type: 'text', text: `Unknown tool: ${name}` }] };
}

export async function handleJsonRpcMessage(
  req: JsonRpcRequest,
): Promise<Record<string, unknown> | null> {
  const { id, method, params } = req;

  if (method === 'notifications/initialized') {
    return null;
  }

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: {
          tools: {},
        },
        serverInfo: {
          name: 'criterion-mcp',
          version: '0.1.0',
        },
      },
    };
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id, result: {} };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: MCP_TOOLS,
      },
    };
  }

  if (method === 'tools/call') {
    const toolName = typeof params?.name === 'string' ? params.name : '';
    const toolArgs = (params?.arguments as Record<string, unknown> | undefined) ?? {};
    const result = await handleMcpToolCall(toolName, toolArgs);
    return {
      jsonrpc: '2.0',
      id,
      result,
    };
  }

  if (id === undefined) return null;

  return {
    jsonrpc: '2.0',
    id,
    error: {
      code: -32601,
      message: `Method not found: ${method}`,
    },
  };
}

export function startMcpStdioServer(): void {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on('line', async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const req = JSON.parse(trimmed) as JsonRpcRequest;
      const resp = await handleJsonRpcMessage(req);
      if (resp) {
        process.stdout.write(`${JSON.stringify(resp)}\n`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid JSON-RPC payload';
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message },
        })}\n`,
      );
    }
  });
}
