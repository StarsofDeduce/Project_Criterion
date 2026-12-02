import type { CriterionRule, RuleDomain } from '@criterion/core';
import { deliveryRules } from './domains/delivery.js';
import { docsSyncRules } from './domains/docs-sync.js';
import { gitSyncRules } from './domains/git-sync.js';
import { scopeGuardRules } from './domains/scope-guard.js';
import { securityRules } from './domains/security.js';
import { verificationRules } from './domains/verification.js';

export const BUILTIN_RULES: CriterionRule[] = [
  ...gitSyncRules,
  ...scopeGuardRules,
  ...verificationRules,
  ...securityRules,
  ...deliveryRules,
  ...docsSyncRules,
];

export function getBuiltinRules(): CriterionRule[] {
  return [...BUILTIN_RULES];
}

export function getRuleById(id: string): CriterionRule | undefined {
  return BUILTIN_RULES.find((r) => r.id === id);
}

export function getRulesByDomain(domain: RuleDomain): CriterionRule[] {
  return BUILTIN_RULES.filter((r) => r.domain === domain);
}
