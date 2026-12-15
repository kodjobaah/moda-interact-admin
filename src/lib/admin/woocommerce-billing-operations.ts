import { BillingOperationState } from "@prisma/client";

export const wooBillingOperationsPath =
  "/system-controls/woocommerce-billing-operations";

export const unresolvedWooBillingStates: BillingOperationState[] = [
  BillingOperationState.OUTCOME_UNKNOWN,
  BillingOperationState.AWAITING_CONFIRMATION,
  BillingOperationState.INITIATING,
];

export function canReleaseWooBillingOperation(
  operation: { state: BillingOperationState; updatedAt: Date },
  now: Date,
): boolean {
  // Give a request in flight time to record its provider result first.
  return (
    unresolvedWooBillingStates.includes(operation.state) &&
    (operation.state !== BillingOperationState.INITIATING ||
      now.getTime() - operation.updatedAt.getTime() >= 60_000)
  );
}
