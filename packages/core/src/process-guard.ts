import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getCriterionHomeDir } from './config.js';
import type { ReapResult, TrackedProcess } from './types.js';

function registryFilePath(): string {
  return path.join(getCriterionHomeDir(), 'processes.json');
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    // EPERM means the process exists, just owned by another privilege level
    return code === 'EPERM';
  }
}

export function killProcessTree(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) {
    return false;
  }
  if (!isProcessAlive(pid)) {
    return false;
  }

  if (process.platform === 'win32') {
    const res = spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
      timeout: 3000,
      stdio: 'ignore',
      windowsHide: true,
    });
    if (res.status === 0 || !isProcessAlive(pid)) {
      return true;
    }
  } else {
    // Try killing process group first, then individual PID
    try {
      process.kill(-pid, 'SIGKILL');
      return true;
    } catch {
      // Fall back to direct PID
    }
  }

  try {
    process.kill(pid, 'SIGKILL');
    return true;
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
      return true;
    } catch {
      return !isProcessAlive(pid);
    }
  }
}

export function listTrackedProcesses(): TrackedProcess[] {
  const filePath = registryFilePath();
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as TrackedProcess[]) : [];
  } catch {
    return [];
  }
}

function saveTrackedProcesses(records: TrackedProcess[]): void {
  try {
    const filePath = registryFilePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(records, null, 2), 'utf8');
  } catch {
    // Process tracking must never crash the main execution path
  }
}

export function registerTrackedProcess(entry: Omit<TrackedProcess, 'startedAt'> & { startedAt?: number }): TrackedProcess {
  const now = entry.startedAt ?? Date.now();
  const record: TrackedProcess = {
    ...entry,
    startedAt: now,
  };
  const existing = listTrackedProcesses().filter((p) => p.pid !== record.pid && isProcessAlive(p.pid));
  existing.push(record);
  saveTrackedProcesses(existing);
  return record;
}

export function unregisterTrackedProcess(pid: number): void {
  const existing = listTrackedProcesses();
  const next = existing.filter((p) => p.pid !== pid);
  if (next.length !== existing.length) {
    saveTrackedProcesses(next);
  }
}

/**
 * Inspects tracked Criterion processes and terminates bad processes:
 * - overtime / hung processes exceeding maxLifetimeMs
 * - duplicate runaway processes for the same (sessionId + kind + event) exceeding concurrency limit
 * - prunes dead/stale registry entries
 */
export function reapBadProcesses(options: {
  now?: number;
  killAll?: boolean;
  excludePids?: number[];
  maxConcurrentSameKey?: number;
} = {}): ReapResult {
  const now = options.now ?? Date.now();
  const exclude = new Set<number>([process.pid, ...(options.excludePids ?? [])]);
  const maxConcurrent = options.maxConcurrentSameKey ?? 1;

  const tracked = listTrackedProcesses();
  const kept: TrackedProcess[] = [];
  const killed: Array<{ pid: number; reason: string; label: string }> = [];
  let prunedStale = 0;

  // Group living processes by concurrency key (newest first) to detect runaway duplicates
  const aliveRecords: TrackedProcess[] = [];
  for (const rec of tracked) {
    if (!isProcessAlive(rec.pid)) {
      prunedStale++;
      continue;
    }
    aliveRecords.push(rec);
  }

  // Sort newest first so if duplicates exist, older stuck duplicates are cancelled first
  aliveRecords.sort((a, b) => b.startedAt - a.startedAt);
  const keyCounts = new Map<string, number>();

  for (const rec of aliveRecords) {
    if (exclude.has(rec.pid)) {
      kept.push(rec);
      continue;
    }

    const ageMs = now - rec.startedAt;
    const key = `${rec.sessionId ?? ''}:${rec.kind}:${rec.event ?? ''}`;
    const seen = keyCounts.get(key) ?? 0;

    let badReason: string | null = null;
    if (options.killAll) {
      badReason = 'manual-cancel-all';
    } else if (ageMs > rec.maxLifetimeMs) {
      badReason = `hung-overtime (${Math.round(ageMs / 1000)}s > ${Math.round(rec.maxLifetimeMs / 1000)}s)`;
    } else if (seen >= maxConcurrent) {
      badReason = `duplicate-runaway (${key})`;
    }

    if (badReason) {
      const terminated = killProcessTree(rec.pid);
      if (terminated || !isProcessAlive(rec.pid)) {
        killed.push({
          pid: rec.pid,
          reason: badReason,
          label: `${rec.kind}${rec.event ? `:${rec.event}` : ''}`,
        });
      } else {
        kept.push(rec);
      }
    } else {
      keyCounts.set(key, seen + 1);
      kept.push(rec);
    }
  }

  if (prunedStale > 0 || killed.length > 0) {
    saveTrackedProcesses(kept);
  }

  return {
    inspected: tracked.length,
    prunedStale,
    killed,
    remaining: kept,
  };
}

/**
 * Safely executes a short-lived external command with strict timeout and guaranteed process-tree cleanup on hang.
 */
export function runSafeSubprocess(
  command: string,
  args: string[],
  options: {
    cwd?: string;
    timeoutMs?: number;
    env?: NodeJS.ProcessEnv;
  } = {},
): { ok: boolean; status: number | null; stdout: string; stderr: string; timedOut: boolean } {
  const timeoutMs = options.timeoutMs ?? 2000;
  const res = spawnSync(command, args, {
    cwd: options.cwd,
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
    env: options.env ?? process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    windowsHide: true,
  });

  const timedOut = Boolean(res.error && (res.error as NodeJS.ErrnoException).code === 'ETIMEDOUT');
  if (timedOut && res.pid) {
    killProcessTree(res.pid);
  }

  return {
    ok: !timedOut && res.status === 0,
    status: res.status,
    stdout: (res.stdout ?? '').trimEnd(),
    stderr: (res.stderr ?? '').trimEnd(),
    timedOut,
  };
}
