import { clearCustomerData } from "./merchant-customer-cleanup.mjs";
import {
  deleteMerchantDatabaseRows,
  merchantInventory,
  validateDeletionInventory,
} from "./merchant-data-deletion-core.mjs";
import {
  readResetDeliveryScope,
  assertResetSafety,
  assertResetDeliveryGone,
  deleteScopedRootDeliveryReceipts,
} from "./prelaunch-reset-delivery-scope.mjs";
import {
  snapshotProtectedResetRows,
  assertProtectedResetRows,
  assertLegacyInventoryGone,
} from "./prelaunch-reset-verification.mjs";

/** Execute the DB-only reset operation on the caller's transaction. The retry
 * runner invokes this entire operation again on each P2034 conflict. */
export async function deleteMerchantWithinTransaction(
  tx,
  shop,
  options,
  { checkReset, copyOnly, purge },
) {
  // Re-read in the transaction; do not delete a different shop if the
  // identity changed between preview and execution.
  const current = await tx.shop.findUnique({
    where: { id: shop.id },
    select: { id: true, domain: true, platform: true },
  });
  if (
    !current ||
    current.domain !== shop.domain ||
    current.platform !== shop.platform
  ) {
    throw new Error(
      "Merchant identity changed during deletion; transaction aborted.",
    );
  }
  if (options.customersOnly) return clearCustomerData(tx, current, options);

  // The actual destructive path repeats every safety check inside the
  // transaction. No cached preview or rehearsal can authorize a changed state.
  validateDeletionInventory(options, await merchantInventory(tx, current));
  const currentScope = checkReset
    ? await readResetDeliveryScope(tx, current.id)
    : null;
  if (currentScope) assertResetSafety(currentScope, copyOnly, purge);
  const protectedBefore = currentScope
    ? await snapshotProtectedResetRows(tx, current.id)
    : null;
  const rootReceiptsRemoved = currentScope
    ? await deleteScopedRootDeliveryReceipts(tx, currentScope)
    : 0;
  const removed = await deleteMerchantDatabaseRows(tx, current, {
    confirmImmutablePromptPurge: options.confirmImmutablePromptPurge,
    confirmImmutableAuditPurge: options.confirmImmutableAuditPurge,
    confirmImmutableConsentPurge: options.confirmImmutableConsentPurge,
  });
  if (currentScope) {
    removed.rootDeliveryReceipts = rootReceiptsRemoved;
    await assertResetDeliveryGone(tx, currentScope);
    assertLegacyInventoryGone(await merchantInventory(tx, current));
    if (
      await tx.shop.findUnique({
        where: { id: current.id },
        select: { id: true },
      })
    ) {
      throw new Error("Merchant still exists after deletion.");
    }
    assertProtectedResetRows(
      protectedBefore,
      await snapshotProtectedResetRows(tx, current.id),
    );
  }
  return removed;
}
