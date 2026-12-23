import { isOnCooldown } from '../services/ratelimit.js';

export type HedgeSkipReason =
  | 'cooldown'
  | 'key_cooldown'
  | 'rpm_exhausted'
  | 'tpm_budget'
  | 'disabled';

export interface HedgeBudgetInput {
  platform: string;
  modelId: string;
  keyId?: number | null;
  enabled?: boolean;
  estimatedTokens?: number;
  rpmRemaining?: number | null;
  tpmRemaining?: number | null;
  minRpmReserve?: number;
  minTpmReserve?: number;
  checkCooldown?: (platform: string, modelId: string, keyId?: number | null) => boolean;
}

export interface HedgeBudgetDecision {
  allowed: boolean;
  reason?: HedgeSkipReason;
}

export function evaluateHedgeBudget(input: HedgeBudgetInput): HedgeBudgetDecision {
  if (input.enabled === false) {
    return { allowed: false, reason: 'disabled' };
  }

  const cooldownFn =
    input.checkCooldown ??
    ((platform: string, modelId: string, keyId?: number | null) =>
      keyId != null ? isOnCooldown(platform, modelId, keyId) : false);

  if (input.keyId != null && cooldownFn(input.platform, input.modelId, input.keyId)) {
    return { allowed: false, reason: 'key_cooldown' };
  }

  if (cooldownFn(input.platform, input.modelId, null)) {
    return { allowed: false, reason: 'cooldown' };
  }

  const minRpm = input.minRpmReserve ?? 1;
  if (typeof input.rpmRemaining === 'number' && input.rpmRemaining <= minRpm) {
    return { allowed: false, reason: 'rpm_exhausted' };
  }

  const neededTokens = Math.max(0, input.estimatedTokens ?? 0);
  const minTpm = input.minTpmReserve ?? neededTokens;
  if (typeof input.tpmRemaining === 'number' && input.tpmRemaining < minTpm) {
    return { allowed: false, reason: 'tpm_budget' };
  }

  return { allowed: true };
}
