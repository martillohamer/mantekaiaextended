import { describe, it, expect } from 'vitest';
import { evaluateHedgeBudget } from '../../lib/hedgeBudget.js';

describe('evaluateHedgeBudget', () => {
  it('permite el hedge cuando no hay cooldown ni presión de cuota', () => {
    const res = evaluateHedgeBudget({
      platform: 'groq',
      modelId: 'qwen3-32b',
      keyId: 1,
      rpmRemaining: 10,
      tpmRemaining: 5000,
      estimatedTokens: 500,
      checkCooldown: () => false,
    });
    expect(res).toEqual({ allowed: true });
  });

  it('bloquea cuando enabled es false', () => {
    expect(
      evaluateHedgeBudget({
        platform: 'groq',
        modelId: 'qwen3-32b',
        enabled: false,
        checkCooldown: () => false,
      }),
    ).toEqual({ allowed: false, reason: 'disabled' });
  });

  it('bloquea por key_cooldown si la clave está enfriándose', () => {
    const res = evaluateHedgeBudget({
      platform: 'groq',
      modelId: 'qwen3-32b',
      keyId: 7,
      checkCooldown: (_p, _m, keyId) => keyId === 7,
    });
    expect(res).toEqual({ allowed: false, reason: 'key_cooldown' });
  });

  it('bloquea por cooldown global de modelo/plataforma', () => {
    const res = evaluateHedgeBudget({
      platform: 'groq',
      modelId: 'qwen3-32b',
      keyId: null,
      checkCooldown: (_p, _m, keyId) => keyId == null,
    });
    expect(res).toEqual({ allowed: false, reason: 'cooldown' });
  });

  it('bloquea por rpm_exhausted cuando solo queda la reserva', () => {
    const res = evaluateHedgeBudget({
      platform: 'groq',
      modelId: 'qwen3-32b',
      rpmRemaining: 1,
      minRpmReserve: 1,
      checkCooldown: () => false,
    });
    expect(res).toEqual({ allowed: false, reason: 'rpm_exhausted' });
  });

  it('bloquea por tpm_budget cuando no alcanzan los tokens estimados', () => {
    const res = evaluateHedgeBudget({
      platform: 'groq',
      modelId: 'qwen3-32b',
      tpmRemaining: 400,
      estimatedTokens: 500,
      checkCooldown: () => false,
    });
    expect(res).toEqual({ allowed: false, reason: 'tpm_budget' });
  });
});
