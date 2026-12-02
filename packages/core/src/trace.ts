import fs from 'node:fs';
import path from 'node:path';
import { getCriterionHomeDir } from './config.js';
import type { EvaluationOutcome, TraceEntry } from './types.js';

function traceFilePath(): string {
  return path.join(getCriterionHomeDir(), 'traces.jsonl');
}

export function appendTrace(outcome: EvaluationOutcome): void {
  try {
    const filePath = traceFilePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const entry: TraceEntry = {
      timestamp: new Date().toISOString(),
      host: outcome.host,
      event: outcome.event,
      repoRoot: outcome.repoRoot,
      stage: outcome.stage,
      tier: outcome.effectiveTier,
      risk: outcome.risk.level,
      overallAction: outcome.overallAction,
      activeRules: outcome.activeFindings.map((r) => `${r.ruleId}:${r.action}`),
      skippedRules: outcome.results.filter((r) => r.action === 'skip').length,
      awakenedSkills: outcome.awakenedSkills.map((s) => s.skill),
      estimatedTokensSaved: outcome.estimatedTokensSaved,
      durationMs: outcome.durationMs,
    };
    fs.appendFileSync(filePath, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch {
    // Tracing must never break the hot hook path
  }
}

export function readRecentTraces(limit = 20): TraceEntry[] {
  const filePath = traceFilePath();
  if (!fs.existsSync(filePath)) return [];
  try {
    const lines = fs
      .readFileSync(filePath, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0);
    return lines
      .slice(-limit)
      .reverse()
      .map((line) => JSON.parse(line) as TraceEntry);
  } catch {
    return [];
  }
}
