import { startMcpStdioServer } from '@criterion/mcp';
import {
  runCheckCommand,
  runInitRuleCommand,
  runKillBadCommand,
  runProcsCommand,
  runRulesCommand,
  runStageCommand,
  runStatusCommand,
  runStyleCommand,
  runTierCommand,
  runToggleCommand,
  runTraceCommand,
  runWaiveCommand,
} from './commands/config-cmd.js';
import { runHookCommand } from './commands/hook.js';
import { runInstallCommand } from './commands/install.js';

function printHelp(): void {
  console.log(`Criterion — Adaptive Engineering Guardrail for AI-Assisted Development

Usage:
  criterion status [--json]
  criterion check [--tier <t>] [--stage <s>] [--event <e>] [--command <cmd>] [--commit-msg <msg>] [--json]
  criterion tier <off|chill|standard|strict|paranoid|auto> [--project]
  criterion stage <auto|prototype|implement|deliver|release> [--project]
  criterion style [--convention conventional|gitmoji|freeform-clear] [--lang any|en|zh] [--pr-lang zh|en] [--project]
  criterion toggle <domain|rule-id> <on|off|nudge|ask|block|inherit> [--project]
  criterion rules
  criterion init-rule <name> [--declarative | --plugin]
  criterion waive <rule-id> --reason "<why>" [--scope once|branch|project|global] [--ttl <min>]
  criterion waive --list | --revoke <id|rule-id>
  criterion trace [--limit 20]
  criterion ps [--json]
  criterion kill-bad [--all] [--json]
  criterion install <antigravity|claude-code|git|all> [--global-git] [--no-mcp]
  criterion uninstall <antigravity|claude-code|git|all> [--global-git]
  criterion hook <antigravity|claude-code|git> <event> [args...]
  criterion mcp
`);
}

export async function runCli(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;

  switch (cmd) {
    case undefined:
    case '-h':
    case '--help':
    case 'help':
      printHelp();
      return 0;
    case 'hook':
      return runHookCommand(rest);
    case 'status':
      return runStatusCommand(rest);
    case 'check':
      return runCheckCommand(rest);
    case 'tier':
      return runTierCommand(rest);
    case 'stage':
      return runStageCommand(rest);
    case 'style':
      return runStyleCommand(rest);
    case 'toggle':
      return runToggleCommand(rest);
    case 'rules':
      return runRulesCommand();
    case 'init-rule':
      return runInitRuleCommand(rest);
    case 'waive':
      return runWaiveCommand(rest);
    case 'trace':
      return runTraceCommand(rest);
    case 'ps':
    case 'procs':
      return runProcsCommand(rest);
    case 'kill-bad':
      return runKillBadCommand(rest);
    case 'install':
      return runInstallCommand(rest, false);
    case 'uninstall':
      return runInstallCommand(rest, true);
    case 'mcp':
      startMcpStdioServer();
      return 0;
    default:
      console.error(`Unknown command '${cmd}'. Run \`criterion --help\` for usage.`);
      return 1;
  }
}
