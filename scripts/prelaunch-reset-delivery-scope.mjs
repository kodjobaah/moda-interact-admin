import { identityTables, scopeSql } from "./prelaunch-reset-delivery-query.mjs";

const blockerKeys = Object.freeze([
  "unresolvedMarketingFailures",
  "providerOptOutFailures",
  "retainedNoContactPhones",
  "activeRecipientSuppressions",
  "unresolvedProviderDispatches",
  "unresolvedPartDispatches",
  "crossMerchantRepairEvidence",
  "crossMerchantReferences",
]);
const validCount = (n) => Number.isSafeInteger(n) && n >= 0;

export async function readResetDeliveryScope(db, shopId) {
  if (typeof shopId !== "string" || !shopId)
    throw new Error("Missing merchant identity");
  const rows = await db.$queryRawUnsafe(scopeSql, shopId);
  if (rows.length !== 1) throw new Error("Invalid delivery reset inventory");
  const { ids, blockers } = rows[0];
  for (const name of Object.keys(identityTables)) {
    if (
      !Array.isArray(ids?.[name]) ||
      ids[name].some((id) => typeof id !== "string" || !id)
    ) {
      throw new Error(`Invalid delivery reset identity inventory: ${name}`);
    }
  }
  if (!blockerKeys.every((name) => validCount(blockers?.[name]))) {
    throw new Error("Invalid recipient safety inventory");
  }
  return { ids, blockers };
}

export function publicResetInventory(scope) {
  return {
    ...Object.fromEntries(
      Object.keys(identityTables).map((name) => [name, scope.ids[name].length]),
    ),
    ...scope.blockers,
  };
}

export function assertResetSafety(
  scope,
  isolatedRehearsalOnly = false,
  purgeTestMarketingHistory = false,
) {
  const blocked = blockerKeys.filter(
    (name) =>
      scope.blockers[name] !== 0 &&
      !(purgeTestMarketingHistory && name === "unresolvedMarketingFailures"),
  );
  // Explicit prelaunch test purge removes ONLY this merchant's local 131049
  // history. It is not Meta clearance and cannot waive any other live blocker.
  // The selected test-purge rehearsal must use the same strict rules as live.
  if (
    blocked.includes("crossMerchantReferences") ||
    blocked.includes("crossMerchantRepairEvidence") ||
    ((!isolatedRehearsalOnly || purgeTestMarketingHistory) && blocked.length)
  ) {
    throw new Error(
      `Prelaunch reset refused: ${blocked.join(", ")}. Resolve recipient safety and unresolved provider evidence before deleting.`,
    );
  }
}

/** Delete only exact, previously matched unlinked receipt IDs. Caller owns
 * the serializable reset transaction and has verified cross-merchant scope. */
export async function deleteScopedRootDeliveryReceipts(tx, scope) {
  const ids = scope.ids.rootDeliveryReceipts;
  if (!ids.length) return 0;
  const removed = await tx.$executeRawUnsafe(
    `DELETE FROM whatsapp."ConversationDeliveryStatusReceipt"
    WHERE "partId" IS NULL AND id IN (SELECT jsonb_array_elements_text($1::jsonb))`,
    JSON.stringify(ids),
  );
  if (removed !== ids.length)
    throw new Error("Scoped root receipt deletion count changed");
  return removed;
}

export async function assertResetDeliveryGone(db, scope) {
  const terms = Object.entries(identityTables).map(
    ([name, [table, key]]) =>
      `SELECT '${name}' AS name, count(*)::int AS count FROM ${table} WHERE ${key} IN (SELECT jsonb_array_elements_text($1::jsonb->'${name}'))`,
  );
  const rows = await db.$queryRawUnsafe(
    terms.join(" UNION ALL "),
    JSON.stringify(scope.ids),
  );
  if (
    rows.length !== Object.keys(identityTables).length ||
    new Set(rows.map((row) => row.name)).size !== rows.length ||
    rows.some(
      (row) => !Object.hasOwn(identityTables, row.name) || row.count !== 0,
    )
  ) {
    throw new Error(
      `Merchant delivery cleanup verification failed: ${rows
        .filter((row) => row.count !== 0)
        .map((row) => row.name)
        .join(", ")}`,
    );
  }
}
