import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getCriterionHomeDir } from './config.js';
import type { WaiverRecord } from './types.js';

function waiversFilePath(): string {
  return path.join(getCriterionHomeDir(), 'waivers.json');
}

export function listWaivers(): WaiverRecord[] {
  const filePath = waiversFilePath();
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as WaiverRecord[]) : [];
  } catch {
    return [];
  }
}

function saveWaivers(waivers: WaiverRecord[]): void {
  const filePath = waiversFilePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(waivers, null, 2), 'utf8');
}

export function addWaiver(input: {
  ruleId: string;
  reason: string;
  scope: WaiverRecord['scope'];
  repoRoot?: string;
  branch?: string;
  ttlMinutes?: number;
}): WaiverRecord {
  const now = Date.now();
  const record: WaiverRecord = {
    id: crypto.randomBytes(4).toString('hex'),
    ruleId: input.ruleId,
    reason: input.reason,
    scope: input.scope,
    repoRoot: input.repoRoot ? path.resolve(input.repoRoot) : undefined,
    branch: input.branch,
    createdAt: now,
    expiresAt: input.ttlMinutes ? now + input.ttlMinutes * 60 * 1000 : undefined,
    consumed: false,
  };

  const existing = listWaivers().filter((w) => !isExpired(w, now) && !w.consumed);
  existing.push(record);
  saveWaivers(existing);
  return record;
}

export function revokeWaiver(idOrRuleId: string): number {
  const existing = listWaivers();
  const remaining = existing.filter(
    (w) => w.id !== idOrRuleId && w.ruleId !== idOrRuleId,
  );
  const removed = existing.length - remaining.length;
  if (removed > 0) {
    saveWaivers(remaining);
  }
  return removed;
}

function isExpired(w: WaiverRecord, now: number): boolean {
  return w.expiresAt !== undefined && now > w.expiresAt;
}

export function matchActiveWaiver(
  ruleId: string,
  repoRoot: string,
  branch: string,
  now = Date.now(),
  consumeOnce = true,
): WaiverRecord | null {
  const waivers = listWaivers();
  const normRepo = path.resolve(repoRoot).toLowerCase();
  let changed = false;
  let matched: WaiverRecord | null = null;

  for (const w of waivers) {
    if (w.consumed || isExpired(w, now)) continue;
    if (w.ruleId !== ruleId && w.ruleId !== '*') continue;

    if (w.scope === 'global') {
      matched = w;
    } else if (w.scope === 'project' && w.repoRoot?.toLowerCase() === normRepo) {
      matched = w;
    } else if (
      w.scope === 'branch' &&
      w.repoRoot?.toLowerCase() === normRepo &&
      w.branch === branch
    ) {
      matched = w;
    } else if (
      w.scope === 'once' &&
      (!w.repoRoot || w.repoRoot.toLowerCase() === normRepo)
    ) {
      matched = w;
      if (consumeOnce) {
        w.consumed = true;
        changed = true;
      }
    }

    if (matched) break;
  }

  if (changed) {
    saveWaivers(waivers.filter((w) => !w.consumed && !isExpired(w, now)));
  }

  return matched;
}
