import type {
  CriterionConfig,
  CriterionEvent,
  DevStage,
  GitSnapshot,
  RiskLevel,
  RiskProfile,
} from './types.js';

const DEPENDENCY_FILES = new Set([
  'package.json',
  'package-lock.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'bun.lockb',
  'bun.lock',
  'requirements.txt',
  'pyproject.toml',
  'poetry.lock',
  'cargo.toml',
  'cargo.lock',
  'go.mod',
  'go.sum',
  'gemfile',
  'gemfile.lock',
  'composer.json',
  'pom.xml',
  'build.gradle',
  'build.gradle.kts',
]);

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').toLowerCase();
}

function topModuleKey(filePath: string): string {
  const parts = filePath.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length <= 1) return '(root)';
  if (parts[0] === 'packages' || parts[0] === 'apps' || parts[0] === 'src') {
    return parts.slice(0, 2).join('/');
  }
  return parts[0]!;
}

export function detectStage(
  event: CriterionEvent,
  git: GitSnapshot,
  config: CriterionConfig,
): { stage: DevStage; source: 'manual' | 'auto' } {
  if (config.stage !== 'auto') {
    return { stage: config.stage, source: 'manual' };
  }

  const branch = git.branch.toLowerCase();
  const cmd = (event.command ?? '').toLowerCase();

  // Explicit release signals
  if (
    /^(release|hotfix)\//.test(branch) ||
    /\bgit\s+tag\b/.test(cmd) ||
    /\b(npm|pnpm|yarn)\s+publish\b/.test(cmd) ||
    /\bgh\s+release\s+create\b/.test(cmd)
  ) {
    return { stage: 'release', source: 'auto' };
  }

  // Delivery / commit / push / PR signals
  if (
    event.event === 'git_pre_commit' ||
    event.event === 'git_commit_msg' ||
    event.event === 'git_pre_push' ||
    /\bgit\s+(commit|push)\b/.test(cmd) ||
    /\bgh\s+pr\s+create\b/.test(cmd)
  ) {
    if (git.isProtectedBranch) {
      return { stage: 'release', source: 'auto' };
    }
    return { stage: 'deliver', source: 'auto' };
  }

  // Prototype / spike signals
  if (
    !git.isRepo ||
    git.commitCount <= 2 ||
    /^(wip|spike|proto|prototype|exp|experiment|playground|sandbox)[/-]/.test(branch)
  ) {
    return { stage: 'prototype', source: 'auto' };
  }

  // On stop event with substantial edits in an established repo, evaluate at deliver readiness
  if (event.event === 'stop' && git.changedFiles.length > 0) {
    return { stage: git.isProtectedBranch ? 'release' : 'deliver', source: 'auto' };
  }

  return { stage: 'implement', source: 'auto' };
}

export function assessRisk(
  event: CriterionEvent,
  git: GitSnapshot,
  config: CriterionConfig,
): RiskProfile {
  const allFiles = Array.from(
    new Set([...(event.filePaths ?? []), ...git.changedFiles]),
  );

  const sensitiveFiles: string[] = [];
  const contractFiles: string[] = [];
  const dependencyFiles: string[] = [];
  const modules = new Set<string>();

  for (const file of allFiles) {
    const norm = normalizePath(file);
    const base = norm.split('/').pop() ?? norm;
    modules.add(topModuleKey(file));

    if (config.sensitivePathPatterns.some((pat) => norm.includes(pat.toLowerCase()))) {
      sensitiveFiles.push(file);
    }
    if (config.contractPathPatterns.some((pat) => norm.includes(pat.toLowerCase()))) {
      contractFiles.push(file);
    }
    if (DEPENDENCY_FILES.has(base)) {
      dependencyFiles.push(file);
    }
  }

  const changedLines = git.addedLines + git.deletedLines;
  let score = 0;
  const reasons: string[] = [];

  if (sensitiveFiles.length > 0) {
    score += Math.min(65, 45 + (sensitiveFiles.length - 1) * 8);
    reasons.push(`touches ${sensitiveFiles.length} sensitive path(s)`);
  }
  if (dependencyFiles.length > 0) {
    score += 20;
    reasons.push(`modifies dependency manifest (${dependencyFiles.join(', ')})`);
  }
  if (contractFiles.length > 0) {
    score += 12;
    reasons.push(`changes ${contractFiles.length} API/contract file(s)`);
  }
  if (git.isProtectedBranch && allFiles.length > 0) {
    score += 25;
    reasons.push(`working directly on protected branch '${git.branch}'`);
  }
  if (changedLines >= 400 || allFiles.length >= 15) {
    score += 22;
    reasons.push(`large blast radius (${allFiles.length} files, ${changedLines} lines)`);
  } else if (changedLines >= 120 || allFiles.length >= 6) {
    score += 10;
    reasons.push(`moderate blast radius (${allFiles.length} files, ${changedLines} lines)`);
  }

  const cmd = (event.command ?? '').toLowerCase();
  if (
    /\b(git\s+push\s+.*--force|git\s+push\s+-f|git\s+reset\s+--hard|drop\s+table|rm\s+-rf)\b/.test(
      cmd,
    )
  ) {
    score = Math.max(score, 85);
    reasons.push('destructive command detected');
  }

  score = Math.min(100, score);

  let level: RiskLevel = 'low';
  if (score >= 75) level = 'critical';
  else if (score >= 45) level = 'high';
  else if (score >= 20) level = 'medium';

  return {
    level,
    score,
    reasons,
    sensitiveFiles,
    contractFiles,
    dependencyFiles,
    touchedModules: Array.from(modules),
    changedLines,
  };
}
