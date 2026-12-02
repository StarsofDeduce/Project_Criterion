import {
  antigravityAdapter,
  claudeCodeAdapter,
  gitHooksAdapter,
  type HostAdapter,
} from '@criterion/adapters';
import {
  checkHookReentrancy,
  CriterionEngine,
  loadConfig,
  registerTrackedProcess,
  unregisterTrackedProcess,
} from '@criterion/core';
import { getBuiltinRules } from '@criterion/rules';

async function readStdinAll(): Promise<string> {
  if (process.stdin.isTTY) return '';
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function getAdapter(host: string): HostAdapter {
  switch (host.toLowerCase()) {
    case 'antigravity':
    case 'agy':
      return antigravityAdapter;
    case 'claude':
    case 'claude-code':
      return claudeCodeAdapter;
    case 'git':
    case 'git-hook':
      return gitHooksAdapter;
    default:
      throw new Error(`Unsupported hook host '${host}'. Use: antigravity | claude-code | git`);
  }
}

export async function runHookCommand(args: string[]): Promise<number> {
  const [host, eventArg, ...rest] = args;
  if (!host || !eventArg) {
    process.stderr.write('Usage: criterion hook <antigravity|claude-code|git> <event> [args...]\n');
    return 1;
  }

  const adapter = getAdapter(host);

  // Fast-path re-entrancy guard before doing any heavy I/O
  const preConfig = loadConfig(process.cwd());
  const reentrancy = checkHookReentrancy(adapter.name, eventArg, preConfig.maxHookDepth);
  if (reentrancy.isLoop) {
    if (adapter.name === 'antigravity') {
      const isPreTool = eventArg.toLowerCase().includes('pre');
      process.stdout.write(isPreTool ? '{"decision":"allow"}\n' : '{}\n');
    } else if (adapter.name === 'claude-code') {
      process.stdout.write('{}\n');
    }
    return 0;
  }

  const stdinRaw = host === 'git' || host === 'git-hook' ? '' : await readStdinAll();
  const event = adapter.normalizeEvent(eventArg, stdinRaw, rest);

  registerTrackedProcess({
    pid: process.pid,
    ppid: process.ppid,
    kind: 'hook',
    host: adapter.name,
    event: event.event,
    sessionId: event.sessionId,
    repoRoot: event.cwd,
    command: event.command?.slice(0, 120),
    maxLifetimeMs: preConfig.hookMaxLifetimeMs,
  });

  const cleanup = () => unregisterTrackedProcess(process.pid);
  process.once('SIGINT', cleanup);
  process.once('SIGTERM', cleanup);

  try {
    const engine = new CriterionEngine({
      rules: getBuiltinRules(),
      persistState: true,
      recordTrace: true,
    });

    const outcome = await engine.evaluate(event);
    const formatted = adapter.formatOutput(event, outcome);

    if (formatted.stdout) {
      process.stdout.write(
        formatted.stdout.endsWith('\n') ? formatted.stdout : `${formatted.stdout}\n`,
      );
    }
    if (formatted.stderr) {
      process.stderr.write(
        formatted.stderr.endsWith('\n') ? formatted.stderr : `${formatted.stderr}\n`,
      );
    }

    return formatted.exitCode;
  } finally {
    cleanup();
  }
}
