import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CriterionEvent, EvaluationOutcome, EventKind } from '@criterion/core';
import {
  quotePosixPath,
  type FormattedHookOutput,
  type HostAdapter,
  type InstallOptions,
  type InstallResult,
} from './types.js';

interface ClaudeCodeStdin {
  session_id?: string;
  cwd?: string;
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: Record<string, unknown>;
  stop_hook_active?: boolean;
  prompt?: string;
}

function mapClaudeEvent(raw: string): EventKind {
  switch (raw.toLowerCase()) {
    case 'sessionstart':
    case 'session_start':
    case 'session-start':
      return 'session_start';
    case 'pretooluse':
    case 'pre_tool_use':
    case 'pre-tool-use':
      return 'pre_tool_use';
    case 'posttooluse':
    case 'post_tool_use':
    case 'post-tool-use':
      return 'post_tool_use';
    case 'stop':
      return 'stop';
    default:
      return 'manual_check';
  }
}

function extractCommand(input?: Record<string, unknown>): string | undefined {
  if (!input) return undefined;
  const cmd = input.command ?? input.cmd;
  return typeof cmd === 'string' ? cmd : undefined;
}

function extractPaths(input?: Record<string, unknown>): string[] | undefined {
  if (!input) return undefined;
  const paths: string[] = [];
  for (const key of ['file_path', 'path', 'notebook_path']) {
    const val = input[key];
    if (typeof val === 'string' && val.trim()) {
      paths.push(val.trim());
    }
  }
  return paths.length > 0 ? paths : undefined;
}

function extractError(resp?: Record<string, unknown>): string | undefined {
  if (!resp) return undefined;
  if (resp.is_error === true || resp.interrupted === true) {
    return typeof resp.stderr === 'string' ? resp.stderr : 'tool failed';
  }
  if (typeof resp.exit_code === 'number' && resp.exit_code !== 0) {
    return `exit code ${resp.exit_code}`;
  }
  return undefined;
}

export const claudeCodeAdapter: HostAdapter = {
  name: 'claude-code',

  normalizeEvent(eventArg: string, stdinRaw: string): CriterionEvent {
    let payload: ClaudeCodeStdin = {};
    if (stdinRaw.trim()) {
      try {
        payload = JSON.parse(stdinRaw) as ClaudeCodeStdin;
      } catch {
        payload = {};
      }
    }

    const cwd = payload.cwd ?? process.cwd();
    const event = mapClaudeEvent(payload.hook_event_name ?? eventArg);

    return {
      host: 'claude-code',
      event,
      cwd,
      sessionId: payload.session_id ?? `claude:${cwd}`,
      toolName: payload.tool_name,
      toolArgs: payload.tool_input,
      command: extractCommand(payload.tool_input),
      filePaths: extractPaths(payload.tool_input),
      toolError: extractError(payload.tool_response),
      continuationActive: Boolean(payload.stop_hook_active),
      userPrompt: payload.prompt,
      raw: payload,
    };
  },

  formatOutput(event: CriterionEvent, outcome: EvaluationOutcome): FormattedHookOutput {
    if (event.event === 'session_start') {
      if (!outcome.injectedGuidance) {
        return { stdout: '{}', exitCode: 0 };
      }
      return {
        stdout: JSON.stringify({
          hookSpecificOutput: {
            hookEventName: 'SessionStart',
            additionalContext: outcome.injectedGuidance,
          },
        }),
        exitCode: 0,
      };
    }

    if (event.event === 'pre_tool_use') {
      if (outcome.overallAction === 'block') {
        return {
          stdout: JSON.stringify({
            hookSpecificOutput: {
              hookEventName: 'PreToolUse',
              permissionDecision: 'deny',
              permissionDecisionReason: outcome.injectedGuidance,
            },
          }),
          exitCode: 0,
        };
      }
      if (outcome.overallAction === 'ask') {
        return {
          stdout: JSON.stringify({
            hookSpecificOutput: {
              hookEventName: 'PreToolUse',
              permissionDecision: 'ask',
              permissionDecisionReason: outcome.injectedGuidance,
            },
          }),
          exitCode: 0,
        };
      }
      if (outcome.overallAction === 'nudge' && outcome.injectedGuidance) {
        return {
          stdout: JSON.stringify({
            hookSpecificOutput: {
              hookEventName: 'PreToolUse',
              permissionDecision: 'allow',
              additionalContext: outcome.injectedGuidance,
            },
          }),
          exitCode: 0,
        };
      }
      return { stdout: '{}', exitCode: 0 };
    }

    if (event.event === 'post_tool_use') {
      return { stdout: '{}', exitCode: 0 };
    }

    if (event.event === 'stop') {
      const shouldBlockStop =
        !event.continuationActive &&
        (outcome.overallAction === 'block' || outcome.awakenedSkills.length > 0);
      if (shouldBlockStop && outcome.injectedGuidance) {
        return {
          stdout: JSON.stringify({
            decision: 'block',
            reason: outcome.injectedGuidance,
          }),
          exitCode: 0,
        };
      }
      return { stdout: '{}', exitCode: 0 };
    }

    return { stdout: JSON.stringify(outcome), exitCode: 0 };
  },
};

const CRITERION_HOOK_MARKER = 'hook claude-code';

interface ClaudeHookGroup {
  matcher?: string;
  hooks?: Array<{ type?: string; command?: string; timeout?: number }>;
}

function isCriterionHookGroup(group: ClaudeHookGroup): boolean {
  return Boolean(
    group.hooks?.some((h) => typeof h.command === 'string' && h.command.includes(CRITERION_HOOK_MARKER)),
  );
}

function copySkills(srcDir: string, destDir: string): string[] {
  const copied: string[] = [];
  if (!fs.existsSync(srcDir)) return copied;
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const skillSrc = path.join(srcDir, entry.name, 'SKILL.md');
    if (!fs.existsSync(skillSrc)) continue;
    const skillDestDir = path.join(destDir, entry.name);
    fs.mkdirSync(skillDestDir, { recursive: true });
    const skillDest = path.join(skillDestDir, 'SKILL.md');
    fs.copyFileSync(skillSrc, skillDest);
    copied.push(skillDest);
  }
  return copied;
}

export function installClaudeCode(options: InstallOptions): InstallResult {
  const claudeDir = options.targetDir ?? path.join(os.homedir(), '.claude');
  fs.mkdirSync(claudeDir, { recursive: true });

  const settingsPath = path.join(claudeDir, 'settings.json');
  const cliPath = quotePosixPath(path.resolve(options.cliEntryPath));
  const installedPaths: string[] = [];

  let settings: Record<string, unknown> = {};
  if (fs.existsSync(settingsPath)) {
    try {
      settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as Record<string, unknown>;
    } catch {
      settings = {};
    }
  }

  const hooks = (settings.hooks ?? {}) as Record<string, ClaudeHookGroup[]>;
  const desired: Record<string, ClaudeHookGroup> = {
    SessionStart: {
      hooks: [
        {
          type: 'command',
          command: `node "${cliPath}" hook claude-code session-start`,
          timeout: 10,
        },
      ],
    },
    PreToolUse: {
      matcher: 'Bash|Write|Edit|MultiEdit',
      hooks: [
        {
          type: 'command',
          command: `node "${cliPath}" hook claude-code pre-tool-use`,
          timeout: 10,
        },
      ],
    },
    PostToolUse: {
      matcher: 'Bash|Write|Edit|MultiEdit',
      hooks: [
        {
          type: 'command',
          command: `node "${cliPath}" hook claude-code post-tool-use`,
          timeout: 5,
        },
      ],
    },
    Stop: {
      hooks: [
        {
          type: 'command',
          command: `node "${cliPath}" hook claude-code stop`,
          timeout: 10,
        },
      ],
    },
  };

  for (const [eventName, group] of Object.entries(desired)) {
    const existing = Array.isArray(hooks[eventName]) ? hooks[eventName]! : [];
    const filtered = existing.filter((g) => !isCriterionHookGroup(g));
    filtered.push(group);
    hooks[eventName] = filtered;
  }

  settings.hooks = hooks;
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf8');
  installedPaths.push(settingsPath);

  const skillsDest = path.join(claudeDir, 'skills');
  installedPaths.push(...copySkills(options.skillsSourceDir, skillsDest));

  const notes = [
    `Merged Criterion hooks into ${settingsPath}`,
    `Installed on-demand micro-skills into ${skillsDest}`,
  ];

  if (options.includeMcp !== false) {
    notes.push(
      `Optional MCP registration: run \`claude mcp add criterion -- node "${cliPath}" mcp\``,
    );
  }

  return {
    host: 'claude-code',
    installedPaths,
    notes,
  };
}

export function uninstallClaudeCode(targetDir?: string): boolean {
  const claudeDir = targetDir ?? path.join(os.homedir(), '.claude');
  const settingsPath = path.join(claudeDir, 'settings.json');
  let changed = false;

  if (fs.existsSync(settingsPath)) {
    try {
      const settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')) as Record<string, unknown>;
      const hooks = settings.hooks as Record<string, ClaudeHookGroup[]> | undefined;
      if (hooks) {
        for (const eventName of Object.keys(hooks)) {
          const prev = hooks[eventName] ?? [];
          const next = prev.filter((g) => !isCriterionHookGroup(g));
          if (next.length !== prev.length) {
            changed = true;
            hooks[eventName] = next;
          }
        }
        fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2), 'utf8');
      }
    } catch {
      // ignore malformed file
    }
  }

  const skillsDir = path.join(claudeDir, 'skills');
  if (fs.existsSync(skillsDir)) {
    for (const entry of fs.readdirSync(skillsDir)) {
      if (entry.startsWith('criterion-')) {
        fs.rmSync(path.join(skillsDir, entry), { recursive: true, force: true });
        changed = true;
      }
    }
  }

  return changed;
}
