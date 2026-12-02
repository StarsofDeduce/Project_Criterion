import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  findRepoRoot,
  getCriterionHomeDir,
  type CriterionEvent,
  type EvaluationOutcome,
  type EventKind,
} from '@criterion/core';
import {
  quotePosixPath,
  type FormattedHookOutput,
  type HostAdapter,
  type InstallOptions,
  type InstallResult,
} from './types.js';

function mapGitEvent(raw: string): EventKind {
  switch (raw.toLowerCase()) {
    case 'pre-commit':
    case 'pre_commit':
    case 'git_pre_commit':
      return 'git_pre_commit';
    case 'commit-msg':
    case 'commit_msg':
    case 'git_commit_msg':
      return 'git_commit_msg';
    case 'pre-push':
    case 'pre_push':
    case 'git_pre_push':
      return 'git_pre_push';
    default:
      return 'manual_check';
  }
}

export const gitHooksAdapter: HostAdapter = {
  name: 'git-hook',

  normalizeEvent(eventArg: string, _stdinRaw: string, extraArgs: string[] = []): CriterionEvent {
    const cwd = process.cwd();
    const event = mapGitEvent(eventArg);
    let commitMessage: string | undefined;

    if (event === 'git_commit_msg' && extraArgs[0] && fs.existsSync(extraArgs[0])) {
      commitMessage = fs.readFileSync(extraArgs[0], 'utf8');
    }

    return {
      host: 'git-hook',
      event,
      cwd,
      sessionId: `git:${cwd}`,
      commitMessage,
    };
  },

  formatOutput(_event: CriterionEvent, outcome: EvaluationOutcome): FormattedHookOutput {
    if (outcome.overallAction === 'block' || outcome.overallAction === 'ask') {
      return {
        stdout: '',
        stderr: `${outcome.injectedGuidance}\n${outcome.traceLine}\n`,
        exitCode: 1,
      };
    }
    if (outcome.injectedGuidance) {
      return {
        stdout: '',
        stderr: `${outcome.injectedGuidance}\n${outcome.traceLine}\n`,
        exitCode: 0,
      };
    }
    return {
      stdout: '',
      exitCode: 0,
    };
  },
};

const HOOK_MARKER = '# criterion-managed-git-hook';
const MANAGED_HOOKS = ['pre-commit', 'commit-msg', 'pre-push'] as const;

function buildHookScript(cliPath: string, hookName: string): string {
  return [
    '#!/usr/bin/env sh',
    HOOK_MARKER,
    `node "${cliPath}" hook git ${hookName} "$@"`,
    'exit $?',
    '',
  ].join('\n');
}

export function installGitHooks(options: InstallOptions): InstallResult {
  const cliPath = quotePosixPath(path.resolve(options.cliEntryPath));
  let hooksDir: string;
  const notes: string[] = [];

  if (options.targetDir) {
    hooksDir = options.targetDir;
  } else if (options.globalGitHooks) {
    hooksDir = path.join(getCriterionHomeDir(), 'git-hooks');
    fs.mkdirSync(hooksDir, { recursive: true });
    execFileSync('git', ['config', '--global', 'core.hooksPath', hooksDir], {
      stdio: 'ignore',
      windowsHide: true,
    });
    notes.push(`Configured global git core.hooksPath -> ${hooksDir}`);
  } else {
    const repoRoot = options.repoRoot ?? findRepoRoot(process.cwd());
    if (!repoRoot) {
      throw new Error(
        'Not inside a Git repository. Pass `--global` to install global Git hooks, or run inside a repo.',
      );
    }
    hooksDir = path.join(repoRoot, '.git', 'hooks');
  }

  fs.mkdirSync(hooksDir, { recursive: true });
  const installedPaths: string[] = [];

  for (const hookName of MANAGED_HOOKS) {
    const hookFile = path.join(hooksDir, hookName);
    if (fs.existsSync(hookFile)) {
      const existing = fs.readFileSync(hookFile, 'utf8');
      if (!existing.includes(HOOK_MARKER)) {
        const backup = `${hookFile}.pre-criterion.bak`;
        fs.copyFileSync(hookFile, backup);
        notes.push(`Backed up existing ${hookName} hook to ${backup}`);
      }
    }
    fs.writeFileSync(hookFile, buildHookScript(cliPath, hookName), {
      encoding: 'utf8',
      mode: 0o755,
    });
    installedPaths.push(hookFile);
  }

  notes.push(`Installed Git hooks (${MANAGED_HOOKS.join(', ')}) in ${hooksDir}`);
  return {
    host: 'git-hook',
    installedPaths,
    notes,
  };
}

export function uninstallGitHooks(options: {
  targetDir?: string;
  repoRoot?: string;
  globalGitHooks?: boolean;
}): boolean {
  let hooksDir: string | null = null;
  if (options.targetDir) {
    hooksDir = options.targetDir;
  } else if (options.globalGitHooks) {
    hooksDir = path.join(getCriterionHomeDir(), 'git-hooks');
    try {
      execFileSync('git', ['config', '--global', '--unset', 'core.hooksPath'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } catch {
      // ignore if unset
    }
  } else {
    const repoRoot = options.repoRoot ?? findRepoRoot(process.cwd());
    if (repoRoot) hooksDir = path.join(repoRoot, '.git', 'hooks');
  }

  if (!hooksDir || !fs.existsSync(hooksDir)) return false;

  let removed = false;
  for (const hookName of MANAGED_HOOKS) {
    const hookFile = path.join(hooksDir, hookName);
    if (!fs.existsSync(hookFile)) continue;
    const content = fs.readFileSync(hookFile, 'utf8');
    if (content.includes(HOOK_MARKER)) {
      fs.rmSync(hookFile, { force: true });
      const backup = `${hookFile}.pre-criterion.bak`;
      if (fs.existsSync(backup)) {
        fs.renameSync(backup, hookFile);
      }
      removed = true;
    }
  }
  return removed;
}
