import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { EvaluationOutcome } from '@criterion/core';
import {
  antigravityAdapter,
  claudeCodeAdapter,
  gitHooksAdapter,
  installAntigravityPlugin,
  installClaudeCode,
  installGitHooks,
  uninstallAntigravityPlugin,
  uninstallClaudeCode,
  uninstallGitHooks,
} from './index.js';

function makeOutcome(overrides: Partial<EvaluationOutcome> = {}): EvaluationOutcome {
  return {
    host: 'antigravity',
    event: 'pre_tool_use',
    cwd: '/tmp/repo',
    repoRoot: '/tmp/repo',
    effectiveTier: 'standard',
    configuredTier: 'auto',
    stage: 'deliver',
    stageSource: 'auto',
    stack: {
      languages: ['typescript'],
      frameworks: [],
      packageManager: 'npm',
      isMonorepo: false,
      suggestedVerifyCommands: ['npm test'],
    },
    matchedPathPolicies: [],
    risk: {
      level: 'high',
      score: 60,
      reasons: ['touches 1 sensitive path(s)'],
      sensitiveFiles: ['src/auth/jwt.ts'],
      contractFiles: [],
      dependencyFiles: [],
      touchedModules: ['src/auth'],
      changedLines: 40,
    },
    overallAction: 'block',
    results: [],
    activeFindings: [],
    awakenedSkills: [],
    injectedGuidance: '[Criterion] Blocked for test',
    traceLine: '[Criterion] deliver/standard risk=high | action=block',
    estimatedTokensSaved: 0,
    durationMs: 5,
    ...overrides,
  };
}

describe('@criterion/adapters protocol formatting & installers', () => {
  let tmpDir: string;
  let skillsDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'criterion-adapters-'));
    skillsDir = path.join(tmpDir, 'skills-src');
    fs.mkdirSync(path.join(skillsDir, 'criterion-security-audit'), { recursive: true });
    fs.writeFileSync(
      path.join(skillsDir, 'criterion-security-audit', 'SKILL.md'),
      '---\nname: criterion-security-audit\ndescription: test\n---\n',
      'utf8',
    );
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('normalizes and formats Antigravity SessionStart / PreToolUse / Stop contracts', () => {
    const startEv = antigravityAdapter.normalizeEvent(
      'session-start',
      JSON.stringify({ conversationId: 'c1', cwd: tmpDir, hookEventName: 'SessionStart' }),
    );
    const startOut = JSON.parse(
      antigravityAdapter.formatOutput(
        startEv,
        makeOutcome({ event: 'session_start', overallAction: 'nudge' }),
      ).stdout,
    );
    assert.equal(
      startOut.injectSteps[0].systemMessage.systemMessage,
      '[Criterion] Blocked for test',
    );

    const preEv = antigravityAdapter.normalizeEvent(
      'pre-tool-use',
      JSON.stringify({
        conversationId: 'c1',
        cwd: tmpDir,
        hookEventName: 'PreToolUse',
        toolCall: { name: 'run_command', args: { CommandLine: 'git push --force' } },
      }),
    );
    assert.equal(preEv.command, 'git push --force');
    const preOut = JSON.parse(antigravityAdapter.formatOutput(preEv, makeOutcome()).stdout);
    assert.equal(preOut.decision, 'deny');

    const stopEv = antigravityAdapter.normalizeEvent(
      'stop',
      JSON.stringify({ conversationId: 'c1', cwd: tmpDir, continuationActive: false }),
    );
    const stopOut = JSON.parse(
      antigravityAdapter.formatOutput(stopEv, makeOutcome({ event: 'stop' })).stdout,
    );
    assert.equal(stopOut.decision, 'continue');
  });

  it('normalizes and formats Claude Code hooks and merges settings.json idempotently', () => {
    const preEv = claudeCodeAdapter.normalizeEvent(
      'pre-tool-use',
      JSON.stringify({
        session_id: 's1',
        cwd: tmpDir,
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command: 'git commit -m "wip"' },
      }),
    );
    assert.equal(preEv.command, 'git commit -m "wip"');
    const formatted = JSON.parse(claudeCodeAdapter.formatOutput(preEv, makeOutcome()).stdout);
    assert.equal(formatted.hookSpecificOutput.permissionDecision, 'deny');

    // Preserve pre-existing user hooks when installing/uninstalling
    const claudeDir = path.join(tmpDir, '.claude');
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.writeFileSync(
      path.join(claudeDir, 'settings.json'),
      JSON.stringify({
        theme: 'dark',
        hooks: {
          PreToolUse: [{ matcher: 'Read', hooks: [{ type: 'command', command: 'echo user-hook' }] }],
        },
      }),
      'utf8',
    );

    installClaudeCode({
      cliEntryPath: '/fake/bin.js',
      skillsSourceDir: skillsDir,
      targetDir: claudeDir,
    });
    // Install twice to confirm idempotency
    installClaudeCode({
      cliEntryPath: '/fake/bin.js',
      skillsSourceDir: skillsDir,
      targetDir: claudeDir,
    });

    const settings = JSON.parse(fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8'));
    assert.equal(settings.theme, 'dark');
    assert.equal(settings.hooks.PreToolUse.length, 2);
    assert.ok(fs.existsSync(path.join(claudeDir, 'skills', 'criterion-security-audit', 'SKILL.md')));

    uninstallClaudeCode(claudeDir);
    const afterUninstall = JSON.parse(
      fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8'),
    );
    assert.equal(afterUninstall.hooks.PreToolUse.length, 1);
    assert.equal(afterUninstall.hooks.PreToolUse[0].hooks[0].command, 'echo user-hook');
  });

  it('installs and uninstalls Antigravity plugin bundle cleanly', () => {
    const pluginDir = path.join(tmpDir, 'agy-plugin');
    const res = installAntigravityPlugin({
      cliEntryPath: '/fake/bin.js',
      skillsSourceDir: skillsDir,
      targetDir: pluginDir,
    });
    assert.equal(res.host, 'antigravity');
    assert.ok(fs.existsSync(path.join(pluginDir, 'plugin.json')));
    assert.ok(fs.existsSync(path.join(pluginDir, 'hooks.json')));
    assert.ok(fs.existsSync(path.join(pluginDir, 'mcp_config.json')));
    assert.ok(fs.existsSync(path.join(pluginDir, 'rules', 'AGENTS.md')));
    assert.ok(fs.existsSync(path.join(pluginDir, 'skills', 'criterion-security-audit', 'SKILL.md')));

    assert.equal(uninstallAntigravityPlugin(pluginDir), true);
    assert.equal(fs.existsSync(pluginDir), false);
  });

  it('installs Git hooks with backup preservation and formats exit codes', () => {
    const hooksDir = path.join(tmpDir, 'git-hooks');
    fs.mkdirSync(hooksDir, { recursive: true });
    fs.writeFileSync(path.join(hooksDir, 'pre-commit'), '#!/bin/sh\necho custom\n', 'utf8');

    installGitHooks({
      cliEntryPath: '/fake/bin.js',
      skillsSourceDir: skillsDir,
      targetDir: hooksDir,
    });

    assert.ok(fs.existsSync(path.join(hooksDir, 'pre-commit.pre-criterion.bak')));
    assert.ok(fs.readFileSync(path.join(hooksDir, 'commit-msg'), 'utf8').includes('hook git commit-msg'));

    const gitBlock = gitHooksAdapter.formatOutput(
      { host: 'git-hook', event: 'git_pre_commit', cwd: tmpDir, sessionId: 'g1' },
      makeOutcome({ overallAction: 'block' }),
    );
    assert.equal(gitBlock.exitCode, 1);

    assert.equal(uninstallGitHooks({ targetDir: hooksDir }), true);
    assert.equal(
      fs.readFileSync(path.join(hooksDir, 'pre-commit'), 'utf8'),
      '#!/bin/sh\necho custom\n',
    );
  });
});
