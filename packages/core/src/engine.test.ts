import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  addWaiver,
  checkHookReentrancy,
  CriterionEngine,
  detectProjectStack,
  getCustomRulesFilePath,
  getPluginsDirPath,
  HOOK_CHAIN_ENV,
  HOOK_DEPTH_ENV,
  isProcessAlive,
  matchGlob,
  reapBadProcesses,
  registerTrackedProcess,
  resolveEffectiveTier,
  type CriterionRule,
} from './index.js';

describe('@criterion/core engine & policy resolver', () => {
  let tmpHome: string;
  let tmpWork: string;
  const origHome = process.env.CRITERION_HOME;

  beforeEach(() => {
    tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'criterion-home-'));
    tmpWork = fs.mkdtempSync(path.join(os.tmpdir(), 'criterion-work-'));
    process.env.CRITERION_HOME = tmpHome;
  });

  afterEach(() => {
    if (origHome === undefined) delete process.env.CRITERION_HOME;
    else process.env.CRITERION_HOME = origHome;
    fs.rmSync(tmpHome, { recursive: true, force: true });
    fs.rmSync(tmpWork, { recursive: true, force: true });
  });

  it('resolves auto tier dynamically by stage and risk', () => {
    assert.equal(resolveEffectiveTier('auto', 'prototype', 'low'), 'chill');
    assert.equal(resolveEffectiveTier('auto', 'prototype', 'high'), 'standard');
    assert.equal(resolveEffectiveTier('auto', 'prototype', 'critical'), 'strict');
    assert.equal(resolveEffectiveTier('auto', 'implement', 'low'), 'standard');
    assert.equal(resolveEffectiveTier('auto', 'deliver', 'low'), 'strict');
    assert.equal(resolveEffectiveTier('auto', 'release', 'low'), 'paranoid');
    assert.equal(resolveEffectiveTier('chill', 'release', 'critical'), 'chill');
  });

  it('skips stage-gated expensive rules during prototype and tracks saved tokens', async () => {
    const expensiveRule: CriterionRule = {
      id: 'test/expensive-audit',
      domain: 'security',
      title: 'Expensive audit',
      description: 'Only at deliver/release',
      events: ['manual_check'],
      minTier: 'standard',
      stages: ['deliver', 'release'],
      defaultAction: 'wake_skill',
      estimatedTokensWhenRun: 3500,
      evaluate: () => ({
        severity: 'warn',
        summary: 'Should not fire in prototype',
        skillToWake: 'criterion-security-audit',
      }),
    };

    const engine = new CriterionEngine({
      rules: [expensiveRule],
      configOverride: { tier: 'auto', stage: 'prototype' },
      recordTrace: false,
    });

    const outcome = await engine.evaluate({
      host: 'cli',
      event: 'manual_check',
      cwd: tmpWork,
      sessionId: 'sess-1',
    });

    assert.equal(outcome.effectiveTier, 'chill');
    assert.equal(outcome.activeFindings.length, 0);
    assert.equal(outcome.estimatedTokensSaved, 3500);
    assert.equal(outcome.results[0]?.action, 'skip');
  });

  it('honors domain toggles, rule mode overrides, and once-scoped waivers', async () => {
    const sampleRule: CriterionRule = {
      id: 'delivery/sample-gate',
      domain: 'delivery',
      title: 'Sample gate',
      description: 'Blocks by default',
      events: ['manual_check'],
      minTier: 'chill',
      defaultAction: 'block',
      evaluate: () => ({
        severity: 'error',
        summary: 'Sample violation',
      }),
    };

    // 1. Domain off -> skip
    const engineDomainOff = new CriterionEngine({
      rules: [sampleRule],
      configOverride: {
        tier: 'standard',
        domains: {
          'git-sync': true,
          'scope-guard': true,
          verification: true,
          security: true,
          delivery: false,
          'docs-sync': true,
        },
      },
      recordTrace: false,
    });
    const r1 = await engineDomainOff.evaluate({
      host: 'cli',
      event: 'manual_check',
      cwd: tmpWork,
      sessionId: 'sess-2',
    });
    assert.equal(r1.overallAction, 'allow');

    // 2. Mode override to nudge
    const engineNudge = new CriterionEngine({
      rules: [sampleRule],
      configOverride: {
        tier: 'standard',
        rules: { 'delivery/sample-gate': { mode: 'nudge' } },
      },
      recordTrace: false,
    });
    const r2 = await engineNudge.evaluate({
      host: 'cli',
      event: 'manual_check',
      cwd: tmpWork,
      sessionId: 'sess-2b',
    });
    assert.equal(r2.overallAction, 'nudge');

    // 3. One-time waiver consumes on first hit, blocks on second hit
    addWaiver({
      ruleId: 'delivery/sample-gate',
      reason: 'Emergency hotfix',
      scope: 'once',
      repoRoot: tmpWork,
    });

    const engineBlock = new CriterionEngine({
      rules: [sampleRule],
      configOverride: { tier: 'standard' },
      recordTrace: false,
    });
    const r3 = await engineBlock.evaluate({
      host: 'cli',
      event: 'manual_check',
      cwd: tmpWork,
      sessionId: 'sess-3',
    });
    assert.equal(r3.overallAction, 'allow');
    assert.equal(r3.results[0]?.skipReason, 'waived');

    const r4 = await engineBlock.evaluate({
      host: 'cli',
      event: 'manual_check',
      cwd: tmpWork,
      sessionId: 'sess-3',
    });
    assert.equal(r4.overallAction, 'block');
  });

  it('prevents infinite loops on stop when continuationActive is true', async () => {
    const stopRule: CriterionRule = {
      id: 'verification/stop-test',
      domain: 'verification',
      title: 'Stop rule',
      description: 'Always blocks stop',
      events: ['stop'],
      minTier: 'chill',
      defaultAction: 'block',
      evaluate: () => ({ severity: 'error', summary: 'Must verify' }),
    };

    const engine = new CriterionEngine({
      rules: [stopRule],
      configOverride: { tier: 'strict' },
      recordTrace: false,
    });

    const first = await engine.evaluate({
      host: 'antigravity',
      event: 'stop',
      cwd: tmpWork,
      sessionId: 'sess-loop',
      continuationActive: false,
    });
    assert.equal(first.overallAction, 'block');

    const second = await engine.evaluate({
      host: 'antigravity',
      event: 'stop',
      cwd: tmpWork,
      sessionId: 'sess-loop',
      continuationActive: true,
    });
    assert.equal(second.overallAction, 'allow');
  });

  it('matches globs, applies pathPolicies, and honors per-rule ignorePaths', async () => {
    assert.equal(matchGlob('src/auth/jwt.ts', 'src/auth/**'), true);
    assert.equal(matchGlob('packages/app/src/foo.test.ts', '**/*.test.ts'), true);
    assert.equal(matchGlob('src/ui/button.tsx', 'src/auth/**'), false);

    const strictOnlyRule: CriterionRule = {
      id: 'security/strict-path-check',
      domain: 'security',
      title: 'Strict path check',
      description: 'Requires paranoid tier',
      events: ['pre_tool_use'],
      minTier: 'paranoid',
      defaultAction: 'block',
      evaluate: () => ({ severity: 'error', summary: 'Paranoid path violation' }),
    };

    // Path policy escalates src/payments/** to paranoid
    const engine = new CriterionEngine({
      rules: [strictOnlyRule],
      configOverride: {
        tier: 'standard',
        pathPolicies: [
          { name: 'payments-hard-gate', match: ['src/payments/**'], tier: 'paranoid' },
        ],
      },
      recordTrace: false,
    });

    const hit = await engine.evaluate({
      host: 'claude-code',
      event: 'pre_tool_use',
      cwd: tmpWork,
      sessionId: 'pp-1',
      filePaths: ['src/payments/charge.ts'],
    });
    assert.equal(hit.effectiveTier, 'paranoid');
    assert.equal(hit.overallAction, 'block');
    assert.deepEqual(hit.matchedPathPolicies, ['payments-hard-gate']);

    // ignorePaths skips the rule when all touched files match ignorePaths
    const engineIgnored = new CriterionEngine({
      rules: [strictOnlyRule],
      configOverride: {
        tier: 'paranoid',
        rules: {
          'security/strict-path-check': { ignorePaths: ['experiments/**'] },
        },
      },
      recordTrace: false,
    });
    const skipped = await engineIgnored.evaluate({
      host: 'claude-code',
      event: 'pre_tool_use',
      cwd: tmpWork,
      sessionId: 'pp-2',
      filePaths: ['experiments/demo.ts'],
    });
    assert.equal(skipped.overallAction, 'allow');
    assert.equal(skipped.results[0]?.skipReason, 'ignorePaths');
  });

  it('detects project stack and exact verification commands', () => {
    fs.writeFileSync(
      path.join(tmpWork, 'package.json'),
      JSON.stringify({
        name: 'demo',
        workspaces: ['packages/*'],
        scripts: { typecheck: 'tsc --noEmit', test: 'vitest run' },
        dependencies: { next: '15.0.0', react: '19.0.0' },
        devDependencies: { typescript: '5.8.0' },
      }),
      'utf8',
    );
    fs.writeFileSync(path.join(tmpWork, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n', 'utf8');

    const stack = detectProjectStack(tmpWork);
    assert.ok(stack.languages.includes('typescript'));
    assert.ok(stack.frameworks.includes('nextjs'));
    assert.equal(stack.packageManager, 'pnpm');
    assert.equal(stack.isMonorepo, true);
    assert.ok(stack.suggestedVerifyCommands.includes('pnpm typecheck'));
    assert.ok(stack.suggestedVerifyCommands.includes('pnpm test'));
  });

  it('loads declarative YAML custom rules and isolates failing ESM plugins', async () => {
    const customYamlPath = getCustomRulesFilePath();
    fs.mkdirSync(path.dirname(customYamlPath), { recursive: true });
    fs.writeFileSync(
      customYamlPath,
      [
        'rules:',
        '  - id: custom/no-prod-curl',
        '    domain: scope-guard',
        '    events: [pre_tool_use]',
        '    minTier: chill',
        '    action: block',
        '    commandRegex: "curl.*prod\\\\.example\\\\.com"',
        '    summary: "Blocked direct curl against production API"',
      ].join('\n'),
      'utf8',
    );

    const pluginsDir = getPluginsDirPath();
    fs.mkdirSync(pluginsDir, { recursive: true });
    fs.writeFileSync(
      path.join(pluginsDir, 'good-and-bad.mjs'),
      `export const rules = [
        {
          id: 'plugin/broken-rule',
          domain: 'scope-guard',
          title: 'Broken',
          description: 'Throws intentionally',
          events: ['pre_tool_use'],
          minTier: 'chill',
          defaultAction: 'nudge',
          evaluate() { throw new Error('boom'); }
        }
      ];\n`,
      'utf8',
    );

    const engine = new CriterionEngine({
      rules: [],
      configOverride: { tier: 'standard', loadCustomRules: true },
      recordTrace: false,
    });

    const outcome = await engine.evaluate({
      host: 'claude-code',
      event: 'pre_tool_use',
      cwd: tmpWork,
      sessionId: 'custom-1',
      command: 'curl -X DELETE https://prod.example.com/users',
    });

    assert.equal(outcome.overallAction, 'block');
    assert.ok(outcome.activeFindings.some((f) => f.ruleId === 'custom/no-prod-curl'));
    assert.ok(
      outcome.results.some((r) => r.ruleId === 'plugin/broken-rule' && r.skipReason === 'rule-error'),
    );
  });

  it('breaks hook re-entrancy recursion loops and session-level stop loops', async () => {
    const depthCheck = checkHookReentrancy('git-hook', 'git_pre_commit', 1, {
      [HOOK_DEPTH_ENV]: '1',
    });
    assert.equal(depthCheck.isLoop, true);

    const cycleCheck = checkHookReentrancy('antigravity', 'pre_tool_use', 5, {
      [HOOK_DEPTH_ENV]: '0',
      [HOOK_CHAIN_ENV]: 'antigravity:pre_tool_use',
    });
    assert.equal(cycleCheck.isLoop, true);

    const alwaysBlockRule: CriterionRule = {
      id: 'test/always-block',
      domain: 'verification',
      title: 'Always block',
      description: 'Test rule',
      events: ['stop'],
      minTier: 'chill',
      defaultAction: 'block',
      evaluate: () => ({ severity: 'error', summary: 'Blocked' }),
    };

    const engine = new CriterionEngine({
      rules: [alwaysBlockRule],
      configOverride: { tier: 'strict' },
      recordTrace: false,
    });

    // Engine itself breaks repeated stop blocks within window even if continuationActive is omitted
    const first = await engine.evaluate({
      host: 'claude-code',
      event: 'stop',
      cwd: tmpWork,
      sessionId: 'stop-loop-guard',
      continuationActive: false,
    });
    assert.equal(first.overallAction, 'block');

    const second = await engine.evaluate({
      host: 'claude-code',
      event: 'stop',
      cwd: tmpWork,
      sessionId: 'stop-loop-guard',
      continuationActive: false,
    });
    assert.equal(second.overallAction, 'allow');
  });

  it('reaps and terminates hung/bad tracked child processes cleanly', async () => {
    const sleeper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    assert.ok(sleeper.pid, 'expected sleeper child process PID');
    const childPid = sleeper.pid;

    try {
      assert.equal(isProcessAlive(childPid), true);

      // Register as a hung hook process that exceeded maxLifetimeMs
      registerTrackedProcess({
        pid: childPid,
        ppid: process.pid,
        kind: 'hook',
        host: 'antigravity',
        event: 'pre_tool_use',
        sessionId: 'hung-sess',
        repoRoot: tmpWork,
        command: 'git fetch',
        startedAt: Date.now() - 120_000,
        maxLifetimeMs: 30_000,
      });

      const reaped = reapBadProcesses();
      assert.equal(reaped.killed.length, 1);
      assert.equal(reaped.killed[0]?.pid, childPid);

      // Wait briefly for OS process table cleanup
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(isProcessAlive(childPid), false);
    } finally {
      try {
        sleeper.kill('SIGKILL');
      } catch {
        // already dead
      }
    }
  });
});
