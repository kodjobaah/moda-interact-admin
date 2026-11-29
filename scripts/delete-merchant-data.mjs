#!/usr/bin/env node

import process from "node:process";
import { PrismaClient } from "@prisma/client";
import {
  deleteMerchantDatabaseRows,
  merchantInventory,
  parseOptions,
  validateDeletion,
} from "./merchant-data-deletion-core.mjs";

import {
  readResetDeliveryScope,
  publicResetInventory,
  assertResetSafety,
  assertResetDeliveryGone,
  deleteScopedRootDeliveryReceipts,
} from "./prelaunch-reset-delivery-scope.mjs";
import {
  assertIsolatedRehearsal,
  verifyRehearsalManifest,
  snapshotProtectedResetRows,
  assertProtectedResetRows,
  assertLegacyInventoryGone,
} from "./prelaunch-reset-verification.mjs";

const HELP = `
Delete ONE merchant's DEVELOPMENT/TEST database data (including its Shop row).

Read-only preview:
  npm run admin:delete-merchant-data -- status --shop example.myshopify.com

Destructive deletion (development/test only):
  npm run admin:delete-merchant-data -- delete --shop example.myshopify.com \\
    --confirm-shop example.myshopify.com --confirm-test-data \\
    --confirm-workers-stopped

If merchant uploaded Merchant Knowledge files, first handle the R2 objects and
also provide --external-assets-handled. For verified remote DEV databases only,
add --allow-remote-development-db. If the preview shows ARCH-021 agent prompt
records, also pass --confirm-immutable-prompt-purge to authorise temporarily
suspending the two prompt immutability guards inside the rollback-safe transaction.
If the preview shows immutable commerce audit records, pass
--confirm-immutable-audit-purge to authorise suspending only their two application
immutability guards in the same transaction. If it shows Woo WhatsApp consent
evidence, pass --confirm-immutable-consent-purge to suspend only its append-only
application guard during deletion. These options need table-owner privileges;
foreign-key triggers are never disabled.

IMPORTANT: This removes the merchant's Shop, billing history, recoveries,
conversations and associated relational data. It is irreversible. It never
removes shared plans/platform settings. It cannot remove R2 objects, Redis/BullMQ
jobs, external Shopify/Meta resources, or unlinked provider webhook receipts.
Stop worker processes before running; use only a disposable/test tenant.
--purge-test-marketing-history is restricted to the selected Shopify prelaunch
reset or its verified local rehearsal; this does not clear Meta restrictions.
`;

async function main() {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    console.log(HELP.trim());
    return;
  }
  const options = parseOptions(process.argv.slice(2));
  if (!process.env.DATABASE_URL) {
    throw new Error(
      "DATABASE_URL must be set to the correct development/test database.",
    );
  }
  const prisma = new PrismaClient();
  try {
    const rehearsal = process.env.MODA_PRELAUNCH_REHEARSAL === "1";
    const copyOnly =
      rehearsal && process.env.MODA_PRELAUNCH_REHEARSAL_ONLY === "1";
    const checkReset =
      options.prelaunchProductionReset ||
      rehearsal ||
      process.env.MODA_PRELAUNCH_RESET_CHECK === "1";
    if (rehearsal) await assertIsolatedRehearsal(prisma, options, process.env);
    const identifier = options.shop.trim();
    const shop = await prisma.shop.findFirst({
      where: { OR: [{ id: identifier }, { domain: identifier.toLowerCase() }] },
      select: { id: true, domain: true, platform: true, status: true },
    });
    if (!shop) throw new Error(`Merchant not found: ${identifier}`);
    const purge = options.purgeTestMarketingHistory === true;
    if (
      purge &&
      (!checkReset ||
        shop.platform !== "SHOPIFY" ||
        (options.command === "delete" &&
          !rehearsal &&
          !options.prelaunchProductionReset))
    ) {
      throw new Error(
        "Test marketing history purge requires a Shopify prelaunch reset or verified rehearsal.",
      );
    }
    const legacyInventory = await merchantInventory(prisma, shop);
    const scope = checkReset
      ? await readResetDeliveryScope(prisma, shop.id)
      : null;
    const inventory = scope
      ? { ...legacyInventory, ...publicResetInventory(scope) }
      : legacyInventory;
    console.log(
      JSON.stringify(
        {
          action: options.command,
          shop,
          inventory,
          note: scope
            ? "Includes delivery/funding identity inventory and recipient safety blockers; other cascade children are additional."
            : "Counts cover major direct-shop tables; cascade children are additional.",
          externalData:
            "R2 assets, Redis/BullMQ jobs and external services are not removed.",
        },
        null,
        2,
      ),
    );
    if (options.command === "status") {
      if (scope && process.env.MODA_PRELAUNCH_REQUIRE_SAFE === "1")
        assertResetSafety(scope, false, purge);
      return;
    }

    validateDeletion(options, shop, inventory, process.env);
    if (scope) assertResetSafety(scope, copyOnly, purge);
    if (options.prelaunchProductionReset) {
      await verifyRehearsalManifest(options.backupFile, shop, purge);
      // Protect against a misleading URL/connection alias: the live server
      // must identify itself as the exact, pre-reviewed prelaunch database.
      const actual = await prisma.$queryRaw`SELECT current_database() AS name`;
      if (actual.length !== 1 || actual[0].name !== options.confirmDatabase) {
        throw new Error(
          "Prelaunch database identity changed; deletion refused.",
        );
      }
    }
    const deletion = await prisma.$transaction(
      async (tx) => {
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
        // The actual destructive path repeats every safety check inside the
        // transaction. No cached preview or rehearsal can authorize a changed state.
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
      },
      {
        maxWait: 15_000,
        timeout: 120_000,
        ...(checkReset ? { isolationLevel: "Serializable" } : {}),
      },
    );
    console.log(
      JSON.stringify(
        {
          result: "deleted",
          shopId: shop.id,
          domain: shop.domain,
          explicitDeletes: deletion,
          note: checkReset
            ? "Scoped delivery identities (including exactly matched root receipts) and protected rows verified. Unmatched provider receipts and external data are not removed."
            : "Database cascades remove additional child rows. Check external data separately.",
        },
        null,
        2,
      ),
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  // Print the complete error and stack for local development diagnostics.
  // This may contain database details: do not post the output unredacted.
  console.error("Merchant deletion failed:", error);
  process.exitCode = 1;
});
