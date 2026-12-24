import {
  EffectiveRecoveryPolicySchema,
  type EffectiveRecoveryPolicy,
} from "@modainteract/moda-interact-shared/recovery-policy";

export type RecoveryPolicySnapshot = Omit<
  EffectiveRecoveryPolicy,
  "source" | "fixedShopifyDiscountId"
> & { fixedDiscountId: string | null };
export type RecoveryPolicyAuditSnapshot = RecoveryPolicySnapshot & {
  expiresAt: string | null;
};

export function parseRecoveryPolicySnapshot(
  value: RecoveryPolicySnapshot,
): RecoveryPolicySnapshot {
  const { fixedDiscountId, ...settings } = value;
  const validated = EffectiveRecoveryPolicySchema.parse({
    ...settings,
    fixedShopifyDiscountId: fixedDiscountId,
    source: "ADMIN_OVERRIDE",
  });
  return {
    recoveryDelayMinutes: validated.recoveryDelayMinutes,
    recoveryOfferMode: validated.recoveryOfferMode,
    fixedDiscountId: validated.fixedShopifyDiscountId,
    followUpEnabled: validated.followUpEnabled,
    followUpDelayMinutes: validated.followUpDelayMinutes,
  };
}

export function effectiveRecoveryPolicy(
  merchant: RecoveryPolicySnapshot,
  override: RecoveryPolicySnapshot | null,
  overrideExpiresAt: Date | null,
  now = new Date(),
): RecoveryPolicySnapshot & { source: EffectiveRecoveryPolicy["source"] } {
  if (override && (!overrideExpiresAt || overrideExpiresAt > now))
    return { ...parseRecoveryPolicySnapshot(override), source: "ADMIN_OVERRIDE" };
  return { ...merchant, source: "MERCHANT" };
}

export function policySnapshot(
  value: RecoveryPolicySnapshot,
  expiresAt: Date | null = null,
): RecoveryPolicyAuditSnapshot {
  return {
    recoveryDelayMinutes: value.recoveryDelayMinutes,
    recoveryOfferMode: value.recoveryOfferMode,
    fixedDiscountId: value.fixedDiscountId,
    followUpEnabled: value.followUpEnabled,
    followUpDelayMinutes: value.followUpDelayMinutes,
    expiresAt: expiresAt?.toISOString() ?? null,
  };
}
