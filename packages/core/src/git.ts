import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getCriterionHomeDir } from './config.js';
import { buildChildGuardEnv } from './loop-guard.js';
import { runSafeSubprocess } from './process-guard.js';
import type { CriterionConfig, GitAuthStatus, GitSnapshot } from './types.js';

function runGit(cwd: string, args: string[], timeoutMs = 2000): { ok: boolean; stdout: string } {
  const res = runSafeSubprocess('git', ['-c', 'core.hooksPath=__criterion_noop__', ...args], {
    cwd,
    timeoutMs,
    env: buildChildGuardEnv('core', 'git-internal', { disableNestedChecks: true }),
  });
  return { ok: res.ok, stdout: res.stdout };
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

interface GhCachePayload {
  checkedAt: number;
  ghAuthenticated: boolean;
  ghAccount: string | null;
  ghScopes: string[];
}

function readHostGhCache(ttlSeconds: number, now: number): GhCachePayload | null {
  try {
    const cacheFile = path.join(getCriterionHomeDir(), 'gh-auth-cache.json');
    if (!fs.existsSync(cacheFile)) return null;
    const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8')) as GhCachePayload;
    if (parsed && typeof parsed.checkedAt === 'number' && now - parsed.checkedAt < ttlSeconds * 1000) {
      return parsed;
    }
  } catch {
    // ignore corrupt cache
  }
  return null;
}

function writeHostGhCache(payload: GhCachePayload): void {
  try {
    const cacheFile = path.join(getCriterionHomeDir(), 'gh-auth-cache.json');
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(payload), 'utf8');
  } catch {
    // never fail on cache write
  }
}

export function inspectGitAuth(
  cwd: string,
  cached?: GitAuthStatus,
  ttlSeconds = 600,
  now = Date.now(),
): GitAuthStatus {
  if (cached && now - cached.checkedAt < ttlSeconds * 1000) {
    return cached;
  }

  const nameRes = runGit(cwd, ['config', 'user.name'], 1000);
  const emailRes = runGit(cwd, ['config', 'user.email'], 1000);
  const helperRes = runGit(cwd, ['config', 'credential.helper'], 1000);

  const userName = nameRes.ok && nameRes.stdout.trim() ? nameRes.stdout.trim() : null;
  const userEmail = emailRes.ok && emailRes.stdout.trim() ? emailRes.stdout.trim() : null;
  const credentialHelper = helperRes.ok && helperRes.stdout.trim() ? helperRes.stdout.trim() : null;

  const sshDir = path.join(os.homedir(), '.ssh');
  const hasSshKey = ['id_ed25519', 'id_rsa', 'id_ecdsa'].some((k) =>
    fs.existsSync(path.join(sshDir, k)),
  );

  let ghAuthenticated = false;
  let ghAccount: string | null = null;
  let ghScopes: string[] = [];

  if (process.env.CRITERION_SKIP_GH_AUTH !== '1') {
    const hostCached = readHostGhCache(ttlSeconds, now);
    if (hostCached) {
      ghAuthenticated = hostCached.ghAuthenticated;
      ghAccount = hostCached.ghAccount;
      ghScopes = hostCached.ghScopes;
    } else {
      const ghRes = runSafeSubprocess('gh', ['auth', 'status'], {
        cwd,
        timeoutMs: 1500,
        env: buildChildGuardEnv('core', 'gh-auth', { disableNestedChecks: true }),
      });
      if (ghRes.ok) {
        const combined = `${ghRes.stdout}\n${ghRes.stderr}`;
        ghAuthenticated = true;
        const acctMatch = combined.match(/Logged in to [^\s]+ account ([^\s(]+)/i);
        if (acctMatch?.[1]) {
          ghAccount = acctMatch[1].trim();
        }
        const scopesMatch = combined.match(/Token scopes:\s*(.+)/i);
        if (scopesMatch?.[1]) {
          for (const raw of scopesMatch[1].split(',')) {
            const cleaned = raw.replace(/['"\s]/g, '').trim();
            if (cleaned) ghScopes.push(cleaned);
          }
        }
      }
      writeHostGhCache({ checkedAt: now, ghAuthenticated, ghAccount, ghScopes });
    }
  }

  return {
    checkedAt: now,
    userName,
    userEmail,
    hasUserIdentity: Boolean(userName && userEmail),
    credentialHelper,
    hasSshKey,
    ghAuthenticated,
    ghAccount,
    ghScopes,
    hasRemoteAuth: Boolean(ghAuthenticated || credentialHelper || hasSshKey),
  };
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
