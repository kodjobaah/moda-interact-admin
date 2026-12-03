import { setTimeout as sleep } from "node:timers/promises";

const MAX_ATTEMPTS = 5;
const BASE_DELAY_MS = 500;

/**
 * Retry only Prisma's explicit transaction rollback/conflict error. A fresh
 * interactive transaction repeats all reads, guards, deletes and postconditions;
 * never retry an individual statement on an aborted transaction or retry an
 * ambiguous connection/commit failure. The caller must keep the callback DB-only.
 */
export async function runMerchantDeletionTransaction(
  prisma,
  shop,
  operation,
  transactionOptions,
  {
    wait = sleep,
    random = Math.random,
    warn = (...args) => console.warn(...args),
  } = {},
) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(operation, transactionOptions);
    } catch (error) {
      if (error?.code !== "P2034") throw error;
      const context = {
        shopId: shop.id,
        domain: shop.domain,
        attempt,
        maxAttempts: MAX_ATTEMPTS,
        code: error.code,
        modelName: error.meta?.modelName,
      };
      if (attempt === MAX_ATTEMPTS) {
        warn(
          "Merchant deletion transaction retries exhausted:",
          context,
          error,
        );
        throw error;
      }
      const base = BASE_DELAY_MS * 2 ** (attempt - 1);
      const delayMs = base + Math.floor(random() * (base / 2));
      warn(
        "Merchant deletion transaction conflict; retrying entire transaction:",
        { ...context, delayMs },
        error,
      );
      // The failed transaction has already settled. Wait outside any tx/lock.
      await wait(delayMs);
    }
  }
}
