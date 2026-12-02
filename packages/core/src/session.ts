import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getCriterionHomeDir } from './config.js';
import type { CriterionEvent, SessionState, VerificationRecord } from './types.js';

function sessionFilePath(sessionId: string): string {
  const safeId = crypto
    .createHash('sha256')
    .update(sessionId)
    .digest('hex')
    .slice(0, 20);
  return path.join(getCriterionHomeDir(), 'sessions', `${safeId}.json`);
}

export function loadSession(sessionId: string, repoRoot: string, now = Date.now()): SessionState {
  const filePath = sessionFilePath(sessionId);
  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as SessionState;
      if (parsed && parsed.sessionId) {
        return {
          ...parsed,
          repoRoot: repoRoot || parsed.repoRoot,
          editedFiles: Array.isArray(parsed.editedFiles) ? parsed.editedFiles : [],
          verificationRuns: Array.isArray(parsed.verificationRuns) ? parsed.verificationRuns : [],
          recentActions: Array.isArray(parsed.recentActions) ? parsed.recentActions : [],
          stopBlockTimestamps: Array.isArray(parsed.stopBlockTimestamps)
            ? parsed.stopBlockTimestamps
            : [],
          notifiedRules: parsed.notifiedRules ?? {},
          awakenedSkills: Array.isArray(parsed.awakenedSkills) ? parsed.awakenedSkills : [],
        };
      }
    } catch {
      // fall through to fresh state
    }
  }

  return {
    sessionId,
    repoRoot,
    createdAt: now,
    updatedAt: now,
    lastRemoteFetchAt: 0,
    editedFiles: [],
    verificationRuns: [],
    recentActions: [],
    stopBlockTimestamps: [],
    notifiedRules: {},
    awakenedSkills: [],
  };
}

export function saveSession(state: SessionState): void {
  const filePath = sessionFilePath(state.sessionId);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  state.updatedAt = Date.now();
  fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
}

const VERIFICATION_PATTERNS: Array<{ kind: VerificationRecord['kind']; regex: RegExp }> = [
  {
    kind: 'test',
    regex: /\b(npm\s+test|npm\s+run\s+test|pnpm\s+test|yarn\s+test|bun\s+test|vitest|jest|pytest|go\s+test|cargo\s+test|node\s+--test|phpunit|rspec|mvn\s+test|gradle\s+test)\b/i,
  },
  {
    kind: 'typecheck',
    regex: /\b(tsc\b|typecheck|mypy|pyright|cargo\s+check|go\s+vet)\b/i,
  },
  {
    kind: 'lint',
    regex: /\b(eslint|biome|ruff|flake8|golangci-lint|cargo\s+clippy|npm\s+run\s+lint|pnpm\s+lint)\b/i,
  },
  {
    kind: 'build',
    regex: /\b(npm\s+run\s+build|pnpm\s+build|yarn\s+build|cargo\s+build|go\s+build|vite\s+build|next\s+build)\b/i,
  },
];

const EDIT_TOOL_NAMES = new Set([
  'write_file',
  'edit_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
  'write',
  'edit',
  'multiedit',
  'notebookedit',
  'apply_patch',
]);

export function recordPostToolActivity(
  session: SessionState,
  event: CriterionEvent,
  now = Date.now(),
): void {
  const toolLower = (event.toolName ?? '').toLowerCase();

  if (EDIT_TOOL_NAMES.has(toolLower) && event.filePaths && event.filePaths.length > 0) {
    const existing = new Set(session.editedFiles);
    for (const p of event.filePaths) {
      existing.add(p);
    }
    session.editedFiles = Array.from(existing);
  }

  if (event.command) {
    const cmd = event.command;
    if (/\bgit\s+(fetch|pull)\b/i.test(cmd) && !event.toolError) {
      session.lastRemoteFetchAt = now;
    }

    for (const { kind, regex } of VERIFICATION_PATTERNS) {
      if (regex.test(cmd)) {
        session.verificationRuns.push({
          kind,
          command: cmd.slice(0, 160),
          ok: !event.toolError,
          timestamp: now,
        });
        // Keep the list bounded
        if (session.verificationRuns.length > 25) {
          session.verificationRuns = session.verificationRuns.slice(-25);
        }
        break;
      }
    }
  }
}

export function isDuplicateNotification(
  session: SessionState,
  ruleId: string,
  fingerprint: string,
  cooldownMs = 15 * 60 * 1000,
  now = Date.now(),
): boolean {
  const prev = session.notifiedRules[ruleId];
  if (!prev) return false;
  return prev.fingerprint === fingerprint && now - prev.timestamp < cooldownMs;
}

export function markRuleNotified(
  session: SessionState,
  ruleId: string,
  fingerprint: string,
  now = Date.now(),
): void {
  session.notifiedRules[ruleId] = { fingerprint, timestamp: now };
}
