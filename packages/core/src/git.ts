import { execFileSync } from 'node:child_process';
import path from 'node:path';
import type { CriterionConfig, GitSnapshot } from './types.js';

function runGit(cwd: string, args: string[], timeoutMs = 2000): { ok: boolean; stdout: string } {
  try {
    const stdout = execFileSync('git', args, {
      cwd,
      timeout: timeoutMs,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      windowsHide: true,
    });
    return { ok: true, stdout: stdout.trimEnd() };
  } catch {
    return { ok: false, stdout: '' };
  }
}

export function matchesBranchPattern(branch: string, patterns: string[]): boolean {
  const lower = branch.toLowerCase();
  for (const raw of patterns) {
    const pattern = raw.toLowerCase();
    if (pattern.endsWith('/*')) {
      const prefix = pattern.slice(0, -1);
      if (lower.startsWith(prefix)) return true;
    } else if (lower === pattern) {
      return true;
    }
  }
  return false;
}

export function findRepoRoot(cwd: string): string | null {
  const res = runGit(cwd, ['rev-parse', '--show-toplevel']);
  if (!res.ok || !res.stdout) return null;
  return path.resolve(res.stdout.trim());
}

export function fetchRemoteIfDue(
  repoRoot: string,
  lastFetchAt: number,
  ttlSeconds: number,
  timeoutMs: number,
  now: number,
): boolean {
  if (now - lastFetchAt < ttlSeconds * 1000) {
    return false;
  }
  const remotes = runGit(repoRoot, ['remote'], 1000);
  if (!remotes.ok || !remotes.stdout.trim()) {
    return false;
  }
  const fetched = runGit(repoRoot, ['fetch', '--quiet', '--no-tags'], timeoutMs);
  return fetched.ok;
}

export function readStagedDiff(repoRoot: string, maxBytes = 120_000): string {
  const res = runGit(repoRoot, ['diff', '--cached', '--unified=1', '--no-color'], 2500);
  if (!res.ok) return '';
  return res.stdout.length > maxBytes ? res.stdout.slice(0, maxBytes) : res.stdout;
}

export function readWorkingDiff(repoRoot: string, maxBytes = 120_000): string {
  const res = runGit(repoRoot, ['diff', '--unified=1', '--no-color'], 2500);
  if (!res.ok) return '';
  return res.stdout.length > maxBytes ? res.stdout.slice(0, maxBytes) : res.stdout;
}

export function readCombinedDiff(repoRoot: string, maxBytes = 120_000): string {
  const staged = readStagedDiff(repoRoot, Math.floor(maxBytes / 2));
  const working = readWorkingDiff(repoRoot, Math.floor(maxBytes / 2));
  if (staged && working) return `${staged}\n${working}`;
  return staged || working;
}

export function collectGitSnapshot(
  cwd: string,
  config: CriterionConfig,
  options: { remoteChecked?: boolean } = {},
): GitSnapshot {
  const repoRoot = findRepoRoot(cwd);
  if (!repoRoot) {
    return {
      isRepo: false,
      repoRoot: path.resolve(cwd),
      branch: '',
      upstream: null,
      hasRemote: false,
      ahead: 0,
      behind: 0,
      diverged: false,
      isProtectedBranch: false,
      dirtyFiles: [],
      stagedFiles: [],
      untrackedFiles: [],
      changedFiles: [],
      addedLines: 0,
      deletedLines: 0,
      commitCount: 0,
      remoteChecked: false,
    };
  }

  const branchRes = runGit(repoRoot, ['symbolic-ref', '--short', 'HEAD']);
  const branch = branchRes.ok
    ? branchRes.stdout.trim()
    : runGit(repoRoot, ['rev-parse', '--short', 'HEAD']).stdout.trim() || 'HEAD';

  const remotesRes = runGit(repoRoot, ['remote']);
  const hasRemote = remotesRes.ok && remotesRes.stdout.trim().length > 0;

  const upstreamRes = runGit(repoRoot, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
  const upstream = upstreamRes.ok && upstreamRes.stdout.trim() ? upstreamRes.stdout.trim() : null;

  let ahead = 0;
  let behind = 0;
  if (upstream) {
    const revList = runGit(repoRoot, ['rev-list', '--left-right', '--count', `HEAD...${upstream}`]);
    if (revList.ok) {
      const parts = revList.stdout.trim().split(/\s+/);
      ahead = Number.parseInt(parts[0] ?? '0', 10) || 0;
      behind = Number.parseInt(parts[1] ?? '0', 10) || 0;
    }
  }

  const statusRes = runGit(repoRoot, ['status', '--porcelain=v1']);
  const dirtyFiles: string[] = [];
  const stagedFiles: string[] = [];
  const untrackedFiles: string[] = [];

  if (statusRes.ok && statusRes.stdout) {
    for (const line of statusRes.stdout.split(/\r?\n/)) {
      if (line.length < 4) continue;
      const x = line[0] ?? ' ';
      const y = line[1] ?? ' ';
      const rawPath = line.slice(3).trim();
      const filePath = rawPath.includes(' -> ') ? rawPath.split(' -> ').pop()! : rawPath;
      if (x === '?' && y === '?') {
        untrackedFiles.push(filePath);
      } else {
        if (x !== ' ' && x !== '?') stagedFiles.push(filePath);
        if (y !== ' ' && y !== '?') dirtyFiles.push(filePath);
      }
    }
  }

  const changedFiles = Array.from(new Set([...stagedFiles, ...dirtyFiles, ...untrackedFiles]));

  let addedLines = 0;
  let deletedLines = 0;
  for (const args of [
    ['diff', '--numstat'],
    ['diff', '--cached', '--numstat'],
  ]) {
    const numstat = runGit(repoRoot, args);
    if (!numstat.ok || !numstat.stdout) continue;
    for (const line of numstat.stdout.split(/\r?\n/)) {
      const [a, d] = line.split('\t');
      const addNum = Number.parseInt(a ?? '0', 10);
      const delNum = Number.parseInt(d ?? '0', 10);
      if (!Number.isNaN(addNum)) addedLines += addNum;
      if (!Number.isNaN(delNum)) deletedLines += delNum;
    }
  }

  const countRes = runGit(repoRoot, ['rev-list', '--count', 'HEAD']);
  const commitCount = countRes.ok ? Number.parseInt(countRes.stdout.trim(), 10) || 0 : 0;

  return {
    isRepo: true,
    repoRoot,
    branch,
    upstream,
    hasRemote,
    ahead,
    behind,
    diverged: ahead > 0 && behind > 0,
    isProtectedBranch: matchesBranchPattern(branch, config.protectedBranches),
    dirtyFiles,
    stagedFiles,
    untrackedFiles,
    changedFiles,
    addedLines,
    deletedLines,
    commitCount,
    remoteChecked: Boolean(options.remoteChecked),
  };
}
