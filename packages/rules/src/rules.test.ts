import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { CriterionEngine, DEFAULT_CONFIG, type EvaluationContext } from '@criterion/core';
import { getBuiltinRules, getRuleById } from './index.js';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-c', 'core.hooksPath=__no_hooks__', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, CRITERION_TIER: 'off', CRITERION_SKIP_GH_AUTH: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  }).trim();
}

function initTempGitRepo(): { repoDir: string; bareRemote: string; peerDir: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'criterion-git-'));
  const bareRemote = path.join(base, 'remote.git');
  const repoDir = path.join(base, 'local');
  const peerDir = path.join(base, 'peer');

  fs.mkdirSync(bareRemote, { recursive: true });
  git(bareRemote, ['init', '--bare', '-b', 'main']);

  fs.mkdirSync(repoDir, { recursive: true });
  git(repoDir, ['init', '-b', 'main']);
  git(repoDir, ['config', 'user.email', 'dev@example.com']);
  git(repoDir, ['config', 'user.name', 'Dev']);
  git(repoDir, ['remote', 'add', 'origin', bareRemote]);

  // Create 3 initial commits so repo is beyond prototype heuristic
  for (let i = 1; i <= 3; i++) {
    fs.writeFileSync(path.join(repoDir, `init-${i}.txt`), `v${i}\n`, 'utf8');
    git(repoDir, ['add', '.']);
    git(repoDir, ['commit', '-m', `chore: initial commit ${i}`]);
  }
  git(repoDir, ['push', '-u', 'origin', 'main']);

  git(base, ['clone', bareRemote, peerDir]);
  git(peerDir, ['config', 'user.email', 'peer@example.com']);
  git(peerDir, ['config', 'user.name', 'Peer']);

  return { repoDir, bareRemote, peerDir };
}

describe('@criterion/rules end-to-end scenarios', () => {
  let tmpHome: string;
  let repoDir: string;
  let peerDir: string;
  let baseDir: string;
  const origHome = process.env.CRITERION_HOME;
  const origSkipGh = process.env.CRITERION_SKIP_GH_AUTH;

  beforeEach(() => {
    tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'criterion-rules-home-'));
    process.env.CRITERION_HOME = tmpHome;
    process.env.CRITERION_SKIP_GH_AUTH = '1';
    const setup = initTempGitRepo();
    repoDir = setup.repoDir;
    peerDir = setup.peerDir;
    baseDir = path.dirname(repoDir);
  });

  afterEach(() => {
    if (origHome === undefined) delete process.env.CRITERION_HOME;
    else process.env.CRITERION_HOME = origHome;
    if (origSkipGh === undefined) delete process.env.CRITERION_SKIP_GH_AUTH;
    else process.env.CRITERION_SKIP_GH_AUTH = origSkipGh;
    fs.rmSync(tmpHome, { recursive: true, force: true });
    fs.rmSync(baseDir, { recursive: true, force: true });
  });

  it('detects remote behind commits on session_start (nudge) and blocks git push', async () => {
    // Peer pushes a new commit to origin/main
    fs.writeFileSync(path.join(peerDir, 'remote-change.txt'), 'from remote\n', 'utf8');
    git(peerDir, ['add', '.']);
    git(peerDir, ['commit', '-m', 'feat: remote update']);
    git(peerDir, ['push', 'origin', 'main']);

    const engine = new CriterionEngine({
      rules: getBuiltinRules(),
      configOverride: { tier: 'standard', fetchTtlSeconds: 0 },
      recordTrace: false,
    });

    const startOutcome = await engine.evaluate({
      host: 'antigravity',
      event: 'session_start',
      cwd: repoDir,
      sessionId: 'sync-sess',
    });
    assert.equal(startOutcome.overallAction, 'nudge');
    assert.ok(
      startOutcome.activeFindings.some((f) => f.ruleId === 'git-sync/remote-sync'),
      'expected git-sync/remote-sync nudge on session_start',
    );

    const pushOutcome = await engine.evaluate({
      host: 'claude-code',
      event: 'pre_tool_use',
      cwd: repoDir,
      sessionId: 'sync-sess',
      toolName: 'Bash',
      command: 'git push origin main',
    });
    assert.equal(pushOutcome.overallAction, 'block');
    assert.ok(
      pushOutcome.activeFindings.some(
        (f) => f.ruleId === 'git-sync/remote-sync' && f.action === 'block',
      ),
    );
  });

  it('blocks hardcoded secrets while ignoring placeholders', async () => {
    git(repoDir, ['checkout', '-b', 'feat/payments']);
    fs.mkdirSync(path.join(repoDir, 'src', 'auth'), { recursive: true });

    // First verify placeholder does NOT trigger a false positive
    fs.writeFileSync(
      path.join(repoDir, 'src', 'auth', 'client.ts'),
      'export const api_key = "your_placeholder_api_key_here";\n',
      'utf8',
    );
    git(repoDir, ['add', '.']);

    const engine = new CriterionEngine({
      rules: getBuiltinRules(),
      configOverride: { tier: 'chill' },
      recordTrace: false,
    });

    const placeholderOutcome = await engine.evaluate({
      host: 'git-hook',
      event: 'git_pre_commit',
      cwd: repoDir,
      sessionId: 'sec-placeholder',
    });
    assert.equal(placeholderOutcome.overallAction, 'allow');

    // Now write a real-format AWS key and verify it blocks
    const fakeAwsKey = ['AKIA', '1234567890ABCDEF'].join('');
    fs.writeFileSync(
      path.join(repoDir, 'src', 'auth', 'client.ts'),
      `export const key = "${fakeAwsKey}";\n`,
      'utf8',
    );
    git(repoDir, ['add', '.']);

    const outcome = await engine.evaluate({
      host: 'git-hook',
      event: 'git_pre_commit',
      cwd: repoDir,
      sessionId: 'sec-sess',
    });
    assert.equal(outcome.overallAction, 'block');
    assert.ok(outcome.activeFindings.some((f) => f.ruleId === 'security/secrets-scan'));
  });

  it('skips targeted security audit skill at prototype/low-risk, wakes it at deliver/high-risk', async () => {
    git(repoDir, ['checkout', '-b', 'feat/auth-refactor']);
    fs.mkdirSync(path.join(repoDir, 'src', 'auth'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'src', 'auth', 'jwt.ts'),
      'export function verifyJwt(token: string) { return token.length > 0; }\n',
      'utf8',
    );
    git(repoDir, ['add', '.']);

    // Prototype stage -> skips security audit skill and saves tokens
    const protoEngine = new CriterionEngine({
      rules: getBuiltinRules(),
      configOverride: { tier: 'auto', stage: 'prototype' },
      recordTrace: false,
    });
    const protoOutcome = await protoEngine.evaluate({
      host: 'antigravity',
      event: 'stop',
      cwd: repoDir,
      sessionId: 'proto-audit',
    });
    assert.equal(protoOutcome.awakenedSkills.length, 0);
    assert.ok(protoOutcome.estimatedTokensSaved >= 3500);

    // Deliver stage + sensitive auth path -> wakes criterion-security-audit
    const deliverEngine = new CriterionEngine({
      rules: getBuiltinRules(),
      configOverride: { tier: 'standard', stage: 'deliver' },
      recordTrace: false,
    });
    const deliverOutcome = await deliverEngine.evaluate({
      host: 'antigravity',
      event: 'stop',
      cwd: repoDir,
      sessionId: 'deliver-audit',
    });
    assert.ok(
      deliverOutcome.awakenedSkills.some((s) => s.skill === 'criterion-security-audit'),
      'expected criterion-security-audit skill to wake on auth change at deliver stage',
    );
  });

  it('enforces verification closure on stop until a test/typecheck command succeeds', async () => {
    git(repoDir, ['checkout', '-b', 'feat/core']);
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    const targetFile = path.join(repoDir, 'src', 'math.ts');
    fs.writeFileSync(targetFile, 'export const add = (a: number, b: number) => a + b;\n', 'utf8');

    const engine = new CriterionEngine({
      rules: getBuiltinRules(),
      configOverride: { tier: 'strict', stage: 'deliver' },
      recordTrace: false,
    });

    // Record edit via post_tool_use
    await engine.evaluate({
      host: 'claude-code',
      event: 'post_tool_use',
      cwd: repoDir,
      sessionId: 'verify-sess',
      toolName: 'Write',
      filePaths: [targetFile],
    });

    // Stop without verification -> blocked
    const blockedStop = await engine.evaluate({
      host: 'claude-code',
      event: 'stop',
      cwd: repoDir,
      sessionId: 'verify-sess',
    });
    assert.equal(blockedStop.overallAction, 'block');
    assert.ok(
      blockedStop.activeFindings.some((f) => f.ruleId === 'verification/verify-before-stop'),
    );

    // Record passing test via post_tool_use
    await engine.evaluate({
      host: 'claude-code',
      event: 'post_tool_use',
      cwd: repoDir,
      sessionId: 'verify-sess',
      toolName: 'Bash',
      command: 'npm test',
    });

    // Stop after verification -> allowed
    const passedStop = await engine.evaluate({
      host: 'claude-code',
      event: 'stop',
      cwd: repoDir,
      sessionId: 'verify-sess',
    });
    assert.notEqual(passedStop.overallAction, 'block');
  });

  it('validates commit message conventions and intercepts destructive commands', async () => {
    const engine = new CriterionEngine({
      rules: getBuiltinRules(),
      configOverride: { tier: 'standard' },
      recordTrace: false,
    });

    const badCommit = await engine.evaluate({
      host: 'claude-code',
      event: 'pre_tool_use',
      cwd: repoDir,
      sessionId: 'commit-sess',
      toolName: 'Bash',
      command: 'git commit -m "update"',
    });
    assert.equal(badCommit.overallAction, 'block');

    const goodCommit = await engine.evaluate({
      host: 'claude-code',
      event: 'pre_tool_use',
      cwd: repoDir,
      sessionId: 'commit-sess',
      toolName: 'Bash',
      command: 'git commit -m "feat(auth): validate refresh token expiry"',
    });
    assert.ok(
      !goodCommit.activeFindings.some((f) => f.ruleId === 'delivery/commit-message-spec'),
    );

    const destructive = await engine.evaluate({
      host: 'antigravity',
      event: 'pre_tool_use',
      cwd: repoDir,
      sessionId: 'commit-sess',
      toolName: 'run_command',
      command: 'git reset --hard HEAD~3',
    });
    assert.equal(destructive.overallAction, 'ask');
  });

  it('supports customizable commit styles (zh, gitmoji, requireScope, requireIssueRef)', async () => {
    const zhEngine = new CriterionEngine({
      rules: getBuiltinRules(),
      configOverride: {
        tier: 'standard',
        commitStyle: {
          convention: 'conventional',
          language: 'zh',
          requireScope: true,
          requireIssueRef: true,
          issuePattern: '#\\d+',
        },
      },
      recordTrace: false,
    });

    // Missing Chinese / scope / issue ref -> blocked
    const bad = await zhEngine.evaluate({
      host: 'git-hook',
      event: 'git_commit_msg',
      cwd: repoDir,
      sessionId: 'style-1',
      commitMessage: 'feat: add login check',
    });
    assert.equal(bad.overallAction, 'block');

    // Valid Chinese conventional commit with scope & issue ref -> allowed
    const good = await zhEngine.evaluate({
      host: 'git-hook',
      event: 'git_commit_msg',
      cwd: repoDir,
      sessionId: 'style-2',
      commitMessage: 'feat(auth): 增加刷新令牌校验 #42',
    });
    assert.equal(good.overallAction, 'allow');

    // Gitmoji mode
    const gitmojiEngine = new CriterionEngine({
      rules: getBuiltinRules(),
      configOverride: {
        tier: 'standard',
        commitStyle: { convention: 'gitmoji', language: 'any' },
      },
      recordTrace: false,
    });
    const okEmoji = await gitmojiEngine.evaluate({
      host: 'git-hook',
      event: 'git_commit_msg',
      cwd: repoDir,
      sessionId: 'style-3',
      commitMessage: '✨ add stack-aware verification hints',
    });
    assert.equal(okEmoji.overallAction, 'allow');
  });

  it('detects Python security sinks, hygiene residue, branch naming, and stack verify commands', async () => {
    git(repoDir, ['checkout', '-b', 'random_branch_name']);
    fs.writeFileSync(
      path.join(repoDir, 'pyproject.toml'),
      '[project]\nname = "demo"\ndependencies = ["fastapi"]\n',
      'utf8',
    );
    fs.mkdirSync(path.join(repoDir, 'app'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'app', 'runner.py'),
      [
        'import subprocess',
        'def run(user_cmd):',
        '    breakpoint()',
        '    try:',
        '        subprocess.run(user_cmd, shell=True)',
        '    except:',
        '        pass',
      ].join('\n') + '\n',
      'utf8',
    );
    git(repoDir, ['add', '.']);

    const engine = new CriterionEngine({
      rules: getBuiltinRules(),
      configOverride: { tier: 'strict', stage: 'deliver' },
      recordTrace: false,
    });

    const outcome = await engine.evaluate({
      host: 'antigravity',
      event: 'stop',
      cwd: repoDir,
      sessionId: 'py-sess',
    });

    assert.ok(outcome.stack.languages.includes('python'));
    assert.ok(outcome.stack.frameworks.includes('fastapi'));
    assert.ok(outcome.stack.suggestedVerifyCommands.includes('pytest'));

    const verifyFinding = outcome.activeFindings.find(
      (f) => f.ruleId === 'verification/verify-before-stop',
    );
    assert.ok(verifyFinding?.suggestion?.includes('pytest'));

    assert.ok(
      outcome.activeFindings.some((f) => f.ruleId === 'security/dangerous-patterns'),
      'expected Python shell=True dangerous sink finding',
    );
    assert.ok(
      outcome.activeFindings.some((f) => f.ruleId === 'verification/code-hygiene'),
      'expected Python breakpoint()/bare except hygiene finding',
    );

    // Check branch naming on git_pre_push
    const pushCheck = await engine.evaluate({
      host: 'git-hook',
      event: 'git_pre_push',
      cwd: repoDir,
      sessionId: 'py-sess',
    });
    assert.ok(
      pushCheck.activeFindings.some((f) => f.ruleId === 'delivery/branch-naming'),
      'expected branch naming nudge on non-standard branch',
    );
  });

  it('checks git login before commit/push and prompts agent to offer direct upload when credentials exist', async () => {
    const rule = getRuleById('delivery/git-auth-and-upload');
    assert.ok(rule, 'delivery/git-auth-and-upload rule should be registered');

    const baseCtx: EvaluationContext = {
      event: {
        host: 'antigravity',
        event: 'pre_tool_use',
        cwd: repoDir,
        sessionId: 'auth-test',
        command: 'git commit -m "feat: add auth check"',
      },
      config: DEFAULT_CONFIG,
      effectiveTier: 'standard',
      stage: 'deliver',
      stageSource: 'auto',
      git: {
        isRepo: true,
        repoRoot: repoDir,
        branch: 'feat/auth',
        upstream: 'origin/feat/auth',
        hasRemote: true,
        ahead: 2,
        behind: 0,
        diverged: false,
        isProtectedBranch: false,
        dirtyFiles: [],
        stagedFiles: [],
        untrackedFiles: [],
        changedFiles: [],
        addedLines: 0,
        deletedLines: 0,
        commitCount: 5,
        remoteChecked: true,
      },
      gitAuth: {
        checkedAt: Date.now(),
        userName: null,
        userEmail: null,
        hasUserIdentity: false,
        credentialHelper: null,
        hasSshKey: false,
        ghAuthenticated: false,
        ghAccount: null,
        ghScopes: [],
        hasRemoteAuth: false,
      },
      stack: {
        languages: ['typescript'],
        frameworks: [],
        packageManager: 'npm',
        isMonorepo: false,
        suggestedVerifyCommands: ['npm test'],
      },
      risk: {
        level: 'low',
        score: 0,
        reasons: [],
        sensitiveFiles: [],
        contractFiles: [],
        dependencyFiles: [],
        touchedModules: [],
        changedLines: 0,
      },
      session: {
        sessionId: 'auth-test',
        repoRoot: repoDir,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        lastRemoteFetchAt: 0,
        editedFiles: [],
        verificationRuns: [],
        recentActions: [],
        stopBlockTimestamps: [],
        notifiedRules: {},
        awakenedSkills: [],
      },
      matchedPathPolicies: [],
      now: Date.now(),
    };

    // 1. Missing git user identity blocks commit
    const noId = await rule.evaluate(baseCtx);
    assert.equal(noId?.action, 'block');
    assert.ok(noId?.summary.includes('user.name'));

    // 2. Missing remote auth before git push triggers ask
    const noPushAuth = await rule.evaluate({
      ...baseCtx,
      event: { ...baseCtx.event, command: 'git push origin feat/auth' },
      gitAuth: { ...baseCtx.gitAuth, userName: 'Dev', userEmail: 'd@e.com', hasUserIdentity: true },
    });
    assert.equal(noPushAuth?.action, 'ask');

    // 3. Logged-in host with unpushed commits on stop nudges agent to ask user about direct upload
    const offerUpload = await rule.evaluate({
      ...baseCtx,
      event: { ...baseCtx.event, event: 'stop', command: undefined },
      gitAuth: {
        ...baseCtx.gitAuth,
        userName: 'Dev',
        userEmail: 'd@e.com',
        hasUserIdentity: true,
        ghAuthenticated: true,
        ghAccount: 'StarsofDeduce',
        ghScopes: ['repo'],
        hasRemoteAuth: true,
      },
    });
    assert.equal(offerUpload?.action, 'nudge');
    assert.ok(offerUpload?.summary.includes('StarsofDeduce'));
    assert.ok(offerUpload?.summary.includes('ask the user'));

    // 4. Workflow file push without workflow scope nudges to refresh gh scope
    const missingWorkflowScope = await rule.evaluate({
      ...baseCtx,
      event: { ...baseCtx.event, event: 'git_pre_push', command: undefined },
      git: { ...baseCtx.git, changedFiles: ['.github/workflows/ci.yml'] },
      gitAuth: {
        ...baseCtx.gitAuth,
        userName: 'Dev',
        userEmail: 'd@e.com',
        hasUserIdentity: true,
        ghAuthenticated: true,
        ghAccount: 'StarsofDeduce',
        ghScopes: ['repo'],
        hasRemoteAuth: true,
      },
    });
    assert.equal(missingWorkflowScope?.action, 'nudge');
    assert.ok(missingWorkflowScope?.summary.includes('workflow'));
  });

  it('detects and blocks blind retry loops and resets after a real file edit', async () => {
    const engine = new CriterionEngine({
      rules: getBuiltinRules(),
      configOverride: { tier: 'chill', loopRepeatThreshold: 3 },
      recordTrace: false,
    });

    const sessId = 'loop-detect-sess';
    // Simulate 3 consecutive failing `npm test` runs with no edits
    for (let i = 0; i < 3; i++) {
      await engine.evaluate({
        host: 'antigravity',
        event: 'post_tool_use',
        cwd: repoDir,
        sessionId: sessId,
        toolName: 'run_command',
        command: 'npm test',
        toolError: 'exit status 1',
      });
    }

    // 4th identical retry before any edit -> blocked!
    const blockedRetry = await engine.evaluate({
      host: 'antigravity',
      event: 'pre_tool_use',
      cwd: repoDir,
      sessionId: sessId,
      toolName: 'run_command',
      command: 'npm test',
    });
    assert.equal(blockedRetry.overallAction, 'block');
    assert.ok(
      blockedRetry.activeFindings.some((f) => f.ruleId === 'scope-guard/loop-detector'),
      'expected scope-guard/loop-detector to block repeated blind failures',
    );

    // After making an actual file edit, retrying `npm test` is allowed again!
    await engine.evaluate({
      host: 'antigravity',
      event: 'post_tool_use',
      cwd: repoDir,
      sessionId: sessId,
      toolName: 'edit_file',
      filePaths: ['src/fix.ts'],
    });

    const allowedAfterEdit = await engine.evaluate({
      host: 'antigravity',
      event: 'pre_tool_use',
      cwd: repoDir,
      sessionId: sessId,
      toolName: 'run_command',
      command: 'npm test',
    });
    assert.equal(allowedAfterEdit.overallAction, 'allow');
  });
});
