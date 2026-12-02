import type {
  CriterionEvent,
  LoopActionRecord,
  LoopDetectionResult,
  ReentrancyCheckResult,
  SessionState,
} from './types.js';

export const HOOK_DEPTH_ENV = 'CRITERION_HOOK_DEPTH';
export const HOOK_CHAIN_ENV = 'CRITERION_CALL_CHAIN';

const READONLY_COMMAND_RE =
  /^\s*(git\s+(status|log|diff|branch|show|rev-parse)|ls|dir|pwd|cat|head|tail|Get-ChildItem|Get-Content|echo)\b/i;

const EDIT_TOOLS = new Set([
  'write_file',
  'edit_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
  'write',
  'edit',
  'multiedit',
  'notebookedit',
  'apply_patch',
]);

export function checkHookReentrancy(
  host: string,
  event: string,
  maxDepth = 1,
  env: NodeJS.ProcessEnv = process.env,
): ReentrancyCheckResult {
  const rawDepth = Number.parseInt(env[HOOK_DEPTH_ENV] ?? '0', 10);
  const depth = Number.isNaN(rawDepth) ? 0 : rawDepth;
  const chain = (env[HOOK_CHAIN_ENV] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const currentTag = `${host}:${event}`;

  if (depth >= maxDepth) {
    return {
      isLoop: true,
      depth,
      chain,
      reason: `Re-entrancy guard tripped: hook depth ${depth} >= maxHookDepth ${maxDepth} (chain: ${chain.join(' -> ') || 'nested'})`,
    };
  }

  if (chain.includes(currentTag)) {
    return {
      isLoop: true,
      depth,
      chain,
      reason: `Cycle detected in hook call chain: '${currentTag}' already active in [${chain.join(' -> ')}]`,
    };
  }

  return {
    isLoop: false,
    depth,
    chain,
  };
}

export function buildChildGuardEnv(
  host: string,
  event: string,
  options: { disableNestedChecks?: boolean; baseEnv?: NodeJS.ProcessEnv } = {},
): NodeJS.ProcessEnv {
  const base = options.baseEnv ?? process.env;
  const rawDepth = Number.parseInt(base[HOOK_DEPTH_ENV] ?? '0', 10);
  const nextDepth = (Number.isNaN(rawDepth) ? 0 : rawDepth) + 1;
  const prevChain = (base[HOOK_CHAIN_ENV] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  prevChain.push(`${host}:${event}`);

  return {
    ...base,
    [HOOK_DEPTH_ENV]: String(nextDepth),
    [HOOK_CHAIN_ENV]: prevChain.slice(-8).join(','),
    ...(options.disableNestedChecks ? { CRITERION_TIER: 'off' } : {}),
  };
}

export function normalizeCommandFingerprint(command: string): string {
  return command.trim().replace(/\s+/g, ' ').slice(0, 200);
}

export function recordLoopAction(
  session: SessionState,
  event: CriterionEvent,
  now = Date.now(),
): void {
  if (event.event !== 'post_tool_use') return;

  const toolLower = (event.toolName ?? 'unknown').toLowerCase();
  const isEdit = EDIT_TOOLS.has(toolLower);
  const fingerprint = event.command
    ? `cmd:${normalizeCommandFingerprint(event.command)}`
    : event.filePaths && event.filePaths.length > 0
      ? `file:${toolLower}:${event.filePaths.slice().sort().join(',')}`
      : `tool:${toolLower}`;

  const rec: LoopActionRecord = {
    toolName: toolLower,
    fingerprint,
    command: event.command ? normalizeCommandFingerprint(event.command) : undefined,
    isEdit,
    ok: !event.toolError,
    timestamp: now,
  };

  session.recentActions = [...(session.recentActions ?? []), rec].slice(-30);
}

export function detectExecutionLoop(
  session: SessionState,
  event: CriterionEvent,
  options: {
    repeatThreshold?: number;
    windowSeconds?: number;
    now?: number;
  } = {},
): LoopDetectionResult {
  const threshold = options.repeatThreshold ?? 3;
  const windowMs = (options.windowSeconds ?? 180) * 1000;
  const now = options.now ?? Date.now();

  const recent = (session.recentActions ?? []).filter((a) => now - a.timestamp <= windowMs);
  if (recent.length === 0) {
    return { detected: false };
  }

  // Only evaluate incoming command/tool calls on pre_tool_use, or summarize recent loops on stop/manual_check
  const incomingCmd = event.command ? normalizeCommandFingerprint(event.command) : null;
  const incomingFp = incomingCmd
    ? `cmd:${incomingCmd}`
    : event.toolName && event.filePaths && event.filePaths.length > 0
      ? `file:${event.toolName.toLowerCase()}:${event.filePaths.slice().sort().join(',')}`
      : null;

  if (event.event === 'pre_tool_use' && incomingFp) {
    const isReadOnly = incomingCmd ? READONLY_COMMAND_RE.test(incomingCmd) : false;
    const effectiveThreshold = isReadOnly ? threshold + 2 : threshold;

    // Count occurrences since the last file edit (for commands)
    let identicalSinceEdit = 0;
    let consecutiveFailures = 0;
    for (let i = recent.length - 1; i >= 0; i--) {
      const item = recent[i]!;
      if (incomingCmd && item.isEdit) break;
      if (item.fingerprint === incomingFp) {
        identicalSinceEdit++;
        if (!item.ok) consecutiveFailures++;
      } else if (!item.ok && consecutiveFailures > 0) {
        break;
      }
    }

    if (consecutiveFailures >= threshold) {
      return {
        detected: true,
        kind: 'repeated-failure',
        count: consecutiveFailures + 1,
        fingerprint: incomingFp,
        summary: `Execution loop detected: command failed ${consecutiveFailures} consecutive time(s) without an intervening edit.`,
        detail: `Repeated target: ${incomingCmd ?? incomingFp}`,
      };
    }

    if (identicalSinceEdit >= effectiveThreshold) {
      return {
        detected: true,
        kind: 'repeated-command',
        count: identicalSinceEdit + 1,
        fingerprint: incomingFp,
        summary: `Execution loop detected: same action repeated ${identicalSinceEdit} time(s) within ${Math.round(windowMs / 1000)}s without progress.`,
        detail: `Repeated target: ${incomingCmd ?? incomingFp}`,
      };
    }

    // Detect A -> B -> A -> B oscillation
    if (recent.length >= 3) {
      const a = recent[recent.length - 3]!;
      const b = recent[recent.length - 2]!;
      const c = recent[recent.length - 1]!;
      if (
        !a.isEdit &&
        !b.isEdit &&
        !c.isEdit &&
        a.fingerprint !== b.fingerprint &&
        a.fingerprint === c.fingerprint &&
        b.fingerprint === incomingFp
      ) {
        return {
          detected: true,
          kind: 'oscillation',
          count: 4,
          fingerprint: `osc:${a.fingerprint}<->${b.fingerprint}`,
          summary: 'Oscillation loop detected (alternating A -> B -> A -> B commands without edits).',
          detail: `Alternating between '${a.command ?? a.fingerprint}' and '${b.command ?? b.fingerprint}'`,
        };
      }
    }
  }

  // On stop or manual_check, detect if the session ended stuck in consecutive identical failures
  if ((event.event === 'stop' || event.event === 'manual_check') && recent.length >= threshold) {
    const tail = recent.slice(-threshold);
    const firstFp = tail[0]!.fingerprint;
    if (tail.every((a) => !a.ok && a.fingerprint === firstFp)) {
      return {
        detected: true,
        kind: 'repeated-failure',
        count: tail.length,
        fingerprint: firstFp,
        summary: `Session hit ${tail.length} consecutive failures on the same action.`,
        detail: `Failing target: ${tail[0]!.command ?? firstFp}`,
      };
    }
  }

  return { detected: false };
}

export function hasRecentStopLoop(
  session: SessionState,
  windowSeconds = 90,
  maxBlocksInWindow = 1,
  now = Date.now(),
): boolean {
  const cutoff = now - windowSeconds * 1000;
  const recentBlocks = (session.stopBlockTimestamps ?? []).filter((ts) => ts >= cutoff);
  return recentBlocks.length >= maxBlocksInWindow;
}

export function recordStopBlock(session: SessionState, now = Date.now()): void {
  const cutoff = now - 10 * 60 * 1000;
  session.stopBlockTimestamps = [...(session.stopBlockTimestamps ?? []), now]
    .filter((ts) => ts >= cutoff)
    .slice(-10);
}
