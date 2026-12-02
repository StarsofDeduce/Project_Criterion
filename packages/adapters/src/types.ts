import type { CriterionEvent, EvaluationOutcome } from '@criterion/core';

export interface FormattedHookOutput {
  stdout: string;
  stderr?: string;
  exitCode: number;
}

export interface InstallOptions {
  cliEntryPath: string;
  skillsSourceDir: string;
  includeMcp?: boolean;
  targetDir?: string;
  repoRoot?: string;
  globalGitHooks?: boolean;
}

export interface InstallResult {
  host: string;
  installedPaths: string[];
  notes: string[];
}

export interface HostAdapter {
  readonly name: string;
  normalizeEvent(eventArg: string, stdinRaw: string, extraArgs?: string[]): CriterionEvent;
  formatOutput(event: CriterionEvent, outcome: EvaluationOutcome): FormattedHookOutput;
}

export function quotePosixPath(p: string): string {
  return p.replace(/\\/g, '/');
}
