import type { RepairReleaseInput } from "./recovery-retry-repair-resolution.ts";
import type { RetryReviewInput } from "./recovery-retry-review-resolution.ts";

export const RETRY_RESOLUTION_PAGE_SIZE = 25;
export const MAX_REPAIR_RELEASE_BATCH = 25;
export type ResolutionOperation =
  "REPAIR_VERIFIED" | RetryReviewInput["disposition"];
export type RetryResolutionTarget = {
  intentId: string;
  recoveryId: string;
  expectedProviderFailureCode: string;
  expectedIntentUpdatedAt: string;
  providerAccountId: string | null;
  providerPhoneNumberId: string | null;
};
export type RetryResolutionRequest = {
  operation: ResolutionOperation;
  targets: RetryResolutionTarget[];
  evidenceReference: string;
  reason: string;
};
export type RetryResolutionResult = {
  intentId: string;
  code: "RECORDED" | "EXISTING" | "STALE" | "ERROR";
};
export type RetryResolutionActionState = null | {
  code: "RESULTS" | "INVALID" | "FORBIDDEN";
  results: RetryResolutionResult[];
};

const identity = /^[A-Za-z0-9_-]{1,100}$/;
const providerIdentity = /^[0-9]{1,64}$/;
const code = /^[A-Za-z0-9_.:-]{1,64}$/;
export function isRetryResolutionId(value: unknown): value is string {
  return typeof value === "string" && identity.test(value);
}
export function isRetryResolutionVersion(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== 24) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value;
}
function isProviderIdentity(value: unknown): value is string {
  return typeof value === "string" && providerIdentity.test(value);
}
export function credentialRepairScope(target: RetryResolutionTarget) {
  if (
    target.expectedProviderFailureCode !== "190" ||
    !isProviderIdentity(target.providerAccountId) ||
    !isProviderIdentity(target.providerPhoneNumberId)
  )
    return null;
  return {
    providerAccountId: target.providerAccountId,
    providerPhoneNumberId: target.providerPhoneNumberId,
  };
}
export function canBulkRelease(targets: RetryResolutionTarget[]): boolean {
  if (targets.length < 2 || targets.length > MAX_REPAIR_RELEASE_BATCH)
    return false;
  const scope = credentialRepairScope(targets[0]!);
  return (
    !!scope &&
    targets.every((target) => {
      const other = credentialRepairScope(target);
      return (
        other?.providerAccountId === scope.providerAccountId &&
        other?.providerPhoneNumberId === scope.providerPhoneNumberId
      );
    })
  );
}

function requiredText(
  form: FormData,
  field: string,
  max: number,
): string | null {
  const values = form.getAll(field);
  if (values.length !== 1 || typeof values[0] !== "string") return null;
  const value = values[0].trim();
  return value && value.length <= max ? value : null;
}
function parseTarget(raw: FormDataEntryValue): RetryResolutionTarget | null {
  if (typeof raw !== "string" || raw.length > 1024) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (
    !isRetryResolutionId(row.intentId) ||
    !isRetryResolutionId(row.recoveryId) ||
    typeof row.expectedProviderFailureCode !== "string" ||
    !code.test(row.expectedProviderFailureCode) ||
    !isRetryResolutionVersion(row.expectedIntentUpdatedAt) ||
    !(
      row.providerAccountId === null ||
      (typeof row.providerAccountId === "string" &&
        code.test(row.providerAccountId))
    ) ||
    !(
      row.providerPhoneNumberId === null ||
      (typeof row.providerPhoneNumberId === "string" &&
        code.test(row.providerPhoneNumberId))
    )
  )
    return null;
  return {
    intentId: row.intentId,
    recoveryId: row.recoveryId,
    expectedProviderFailureCode: row.expectedProviderFailureCode,
    expectedIntentUpdatedAt: row.expectedIntentUpdatedAt,
    providerAccountId: row.providerAccountId,
    providerPhoneNumberId: row.providerPhoneNumberId,
  };
}

/** Parse the entire selection before doing any mutation. No client-selected
 * actor, policy, due date, or credit/send authorization is accepted. */
export function parseRetryResolutionForm(
  form: FormData,
): RetryResolutionRequest | null {
  const operation = requiredText(form, "operation", 32);
  const evidenceReference = requiredText(form, "evidenceReference", 256);
  const reason = requiredText(form, "reason", 1000);
  if (
    !evidenceReference ||
    !reason ||
    requiredText(form, "verified", 3) !== "yes" ||
    (operation !== "REPAIR_VERIFIED" &&
      operation !== "REVIEW_TEMPORARY" &&
      operation !== "REVIEW_TERMINAL")
  )
    return null;
  const raw = form.getAll("target");
  if (!raw.length || raw.length > MAX_REPAIR_RELEASE_BATCH) return null;
  const targets: RetryResolutionTarget[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    const target = parseTarget(entry);
    if (!target || seen.has(target.intentId)) return null;
    seen.add(target.intentId);
    targets.push(target);
  }
  if (
    targets.length > 1 &&
    (operation !== "REPAIR_VERIFIED" || !canBulkRelease(targets))
  )
    return null;
  return { operation, targets, evidenceReference, reason };
}

export function resolutionInput(
  request: RetryResolutionRequest,
  target: RetryResolutionTarget,
): RepairReleaseInput {
  return {
    intentId: target.intentId,
    recoveryId: target.recoveryId,
    expectedProviderFailureCode: target.expectedProviderFailureCode,
    expectedIntentUpdatedAt: target.expectedIntentUpdatedAt,
    evidenceReference: request.evidenceReference,
    reason: request.reason,
    ...(request.targets.length > 1
      ? { bulkScope: credentialRepairScope(target)! }
      : {}),
  };
}
