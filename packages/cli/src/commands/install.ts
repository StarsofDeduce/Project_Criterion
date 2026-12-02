import {
  installAntigravityPlugin,
  installClaudeCode,
  installGitHooks,
  uninstallAntigravityPlugin,
  uninstallClaudeCode,
  uninstallGitHooks,
  type InstallResult,
} from '@criterion/adapters';
import { ensureGlobalConfig } from '@criterion/core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function resolveCliAndSkillsPaths(): { cliEntryPath: string; skillsSourceDir: string } {
  const thisDir = path.dirname(fileURLToPath(import.meta.url));
  // dist/commands -> dist/bin.js
  const cliEntryPath = path.resolve(thisDir, '..', 'bin.js');
  // packages/cli/dist/commands -> repo root/skills
  const skillsSourceDir = path.resolve(thisDir, '..', '..', '..', '..', 'skills');
  return { cliEntryPath, skillsSourceDir };
}

export async function runInstallCommand(args: string[], uninstall = false): Promise<number> {
  const target = (args[0] ?? 'all').toLowerCase();
  const includeMcp = !args.includes('--no-mcp');
  const globalGitHooks = args.includes('--global-git') || args.includes('--global');

  const targets =
    target === 'all' ? ['antigravity', 'claude-code', 'git'] : [target];

  if (uninstall) {
    for (const host of targets) {
      if (host === 'antigravity' || host === 'agy') {
        const ok = uninstallAntigravityPlugin();
        console.log(`antigravity: ${ok ? 'uninstalled' : 'not installed'}`);
      } else if (host === 'claude' || host === 'claude-code') {
        const ok = uninstallClaudeCode();
        console.log(`claude-code: ${ok ? 'uninstalled' : 'not installed'}`);
      } else if (host === 'git' || host === 'git-hook') {
        const ok = uninstallGitHooks({ globalGitHooks });
        console.log(`git-hooks: ${ok ? 'uninstalled' : 'not installed'}`);
      } else {
        console.error(`Unknown host '${host}'. Use: antigravity | claude-code | git | all`);
        return 1;
      }
    }
    return 0;
  }

  const globalConfigPath = ensureGlobalConfig();
  console.log(`Global config ready: ${globalConfigPath}`);

  const { cliEntryPath, skillsSourceDir } = resolveCliAndSkillsPaths();
  const results: InstallResult[] = [];

  for (const host of targets) {
    try {
      if (host === 'antigravity' || host === 'agy') {
        results.push(installAntigravityPlugin({ cliEntryPath, skillsSourceDir, includeMcp }));
      } else if (host === 'claude' || host === 'claude-code') {
        results.push(installClaudeCode({ cliEntryPath, skillsSourceDir, includeMcp }));
      } else if (host === 'git' || host === 'git-hook') {
        results.push(
          installGitHooks({ cliEntryPath, skillsSourceDir, globalGitHooks }),
        );
      } else {
        console.error(`Unknown host '${host}'. Use: antigravity | claude-code | git | all`);
        return 1;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[${host}] skipped/error: ${msg}`);
    }
  }

  for (const res of results) {
    console.log(`\n[${res.host}]`);
    for (const note of res.notes) {
      console.log(`  - ${note}`);
    }
  }

  return 0;
}
