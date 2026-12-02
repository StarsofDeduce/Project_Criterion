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

interface AntigravityStdin {
  conversationId?: string;
  workspacePaths?: string[];
  cwd?: string;
  lastUserInput?: string;
  hookEventName?: string;
  continuationActive?: boolean;
  error?: string;
  toolCall?: {
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
  };
}

function mapEventName(raw: string): EventKind {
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

function extractToolCommand(args?: Record<string, unknown>): string | undefined {
  if (!args) return undefined;
  const candidate = args.CommandLine ?? args.command ?? args.cmd;
  return typeof candidate === 'string' ? candidate : undefined;
}

function extractToolPaths(args?: Record<string, unknown>): string[] | undefined {
  if (!args) return undefined;
  const paths: string[] = [];
  for (const key of ['Path', 'TargetFile', 'path', 'file_path', 'filePath']) {
    const val = args[key];
    if (typeof val === 'string' && val.trim()) {
      paths.push(val.trim());
    }
  }
  return paths.length > 0 ? paths : undefined;
}

export const antigravityAdapter: HostAdapter = {
  name: 'antigravity',

  normalizeEvent(eventArg: string, stdinRaw: string): CriterionEvent {
    let payload: AntigravityStdin = {};
    if (stdinRaw.trim()) {
      try {
        payload = JSON.parse(stdinRaw) as AntigravityStdin;
      } catch {
        payload = {};
      }
    }

    const cwd = payload.cwd ?? payload.workspacePaths?.[0] ?? process.cwd();
    const event = mapEventName(payload.hookEventName ?? eventArg);
    const toolName = payload.toolCall?.name;
    const toolArgs = payload.toolCall?.args;

    return {
      host: 'antigravity',
      event,
      cwd,
      sessionId: payload.conversationId ?? `agy:${cwd}`,
      toolName,
      toolArgs,
      command: extractToolCommand(toolArgs),
      filePaths: extractToolPaths(toolArgs),
      toolError: payload.error,
      continuationActive: Boolean(payload.continuationActive),
      userPrompt: payload.lastUserInput,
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
          injectSteps: [
            {
              systemMessage: {
                systemMessage: outcome.injectedGuidance,
              },
            },
          ],
        }),
        exitCode: 0,
      };
    }

    if (event.event === 'pre_tool_use') {
      if (outcome.overallAction === 'block') {
        return {
          stdout: JSON.stringify({
            decision: 'deny',
            reason: outcome.injectedGuidance,
          }),
          exitCode: 0,
        };
      }
      if (outcome.overallAction === 'ask') {
        return {
          stdout: JSON.stringify({
            decision: 'ask',
            reason: outcome.injectedGuidance,
          }),
          exitCode: 0,
        };
      }
      if (outcome.overallAction === 'nudge' && outcome.injectedGuidance) {
        return {
          stdout: JSON.stringify({
            decision: 'allow',
            reason: outcome.injectedGuidance,
          }),
          exitCode: 0,
        };
      }
      return { stdout: JSON.stringify({ decision: 'allow' }), exitCode: 0 };
    }

    if (event.event === 'post_tool_use') {
      return { stdout: '{}', exitCode: 0 };
    }

    if (event.event === 'stop') {
      const shouldContinue =
        !event.continuationActive &&
        (outcome.overallAction === 'block' || outcome.awakenedSkills.length > 0);
      if (shouldContinue && outcome.injectedGuidance) {
        return {
          stdout: JSON.stringify({
            decision: 'continue',
            reason: outcome.injectedGuidance,
          }),
          exitCode: 0,
        };
      }
      return { stdout: JSON.stringify({ decision: 'allow' }), exitCode: 0 };
    }

    return { stdout: JSON.stringify(outcome), exitCode: 0 };
  },
};

function copyDirectoryRecursive(src: string, dest: string): string[] {
  const copied: string[] = [];
  if (!fs.existsSync(src)) return copied;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copied.push(...copyDirectoryRecursive(srcPath, destPath));
    } else {
      fs.copyFileSync(srcPath, destPath);
      copied.push(destPath);
    }
  }
  return copied;
}

export function installAntigravityPlugin(options: InstallOptions): InstallResult {
  const pluginDir =
    options.targetDir ?? path.join(os.homedir(), '.gemini', 'config', 'plugins', 'criterion');
  fs.mkdirSync(pluginDir, { recursive: true });

  const cliPath = quotePosixPath(path.resolve(options.cliEntryPath));
  const installedPaths: string[] = [];

  const pluginJsonPath = path.join(pluginDir, 'plugin.json');
  fs.writeFileSync(
    pluginJsonPath,
    JSON.stringify(
      {
        name: 'criterion',
        description: 'Adaptive engineering-standards guardrail for AI-assisted development',
      },
      null,
      2,
    ),
    'utf8',
  );
  installedPaths.push(pluginJsonPath);

  const hooksJsonPath = path.join(pluginDir, 'hooks.json');
  const hooksConfig = {
    criterion: {
      enabled: true,
      SessionStart: [
        {
          type: 'command',
          command: `node "${cliPath}" hook antigravity session-start`,
          timeout: 10,
        },
      ],
      PreToolUse: [
        {
          matcher: 'run_command|write_file|edit_file',
          hooks: [
            {
              type: 'command',
              command: `node "${cliPath}" hook antigravity pre-tool-use`,
              timeout: 10,
            },
          ],
        },
      ],
      PostToolUse: [
        {
          matcher: 'run_command|write_file|edit_file',
          hooks: [
            {
              type: 'command',
              command: `node "${cliPath}" hook antigravity post-tool-use`,
              timeout: 5,
            },
          ],
        },
      ],
      Stop: [
        {
          type: 'command',
          command: `node "${cliPath}" hook antigravity stop`,
          timeout: 10,
        },
      ],
    },
  };
  fs.writeFileSync(hooksJsonPath, JSON.stringify(hooksConfig, null, 2), 'utf8');
  installedPaths.push(hooksJsonPath);

  if (options.includeMcp !== false) {
    const mcpPath = path.join(pluginDir, 'mcp_config.json');
    fs.writeFileSync(
      mcpPath,
      JSON.stringify(
        {
          mcpServers: {
            criterion: {
              command: 'node',
              args: [cliPath, 'mcp'],
            },
          },
        },
        null,
        2,
      ),
      'utf8',
    );
    installedPaths.push(mcpPath);
  }

  const rulesDir = path.join(pluginDir, 'rules');
  fs.mkdirSync(rulesDir, { recursive: true });
  const agentsMdPath = path.join(rulesDir, 'AGENTS.md');
  fs.writeFileSync(
    agentsMdPath,
    [
      '# Criterion Engineering Guardrail',
      '',
      '- Criterion lifecycle hooks automatically evaluate git sync, security, scope, and delivery specs.',
      '- Follow `[Criterion]` hook directives concisely; only load a `criterion-*` skill when Criterion explicitly recommends it.',
      '- Use `criterion_control` (MCP) or `criterion tier|stage|toggle|waive` (CLI) if the user asks to adjust strictness or waive a rule.',
      '',
    ].join('\n'),
    'utf8',
  );
  installedPaths.push(agentsMdPath);

  const skillsDest = path.join(pluginDir, 'skills');
  installedPaths.push(...copyDirectoryRecursive(options.skillsSourceDir, skillsDest));

  return {
    host: 'antigravity',
    installedPaths,
    notes: [
      `Installed Antigravity plugin at ${pluginDir}`,
      'Hooks run at SessionStart, PreToolUse, PostToolUse, and Stop with 0-token local fast-path.',
    ],
  };
}

export function uninstallAntigravityPlugin(targetDir?: string): boolean {
  const pluginDir =
    targetDir ?? path.join(os.homedir(), '.gemini', 'config', 'plugins', 'criterion');
  if (!fs.existsSync(pluginDir)) return false;
  fs.rmSync(pluginDir, { recursive: true, force: true });
  return true;
}
