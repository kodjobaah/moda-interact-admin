import "server-only";
import { createLogger } from "@modainteract/moda-interact-shared/logging";
import { resolveDeploymentEnvironmentName } from "../auth/environment";
import { requirePlatformAdminRead } from "../auth/platform-admin";
import { prisma } from "../prisma";
import {
  deliveryOwnerSelect,
  readOwnedRecoveryDelivery,
  type AdminRecoveryDelivery,
} from "./recovery-delivery/read";

const logger = createLogger({
  serviceName: "moda-interact-admin",
  environment: resolveDeploymentEnvironmentName(),
});
const validId = (id: string) => /^[A-Za-z0-9_-]{1,191}$/.test(id);
export type AdminRecoveryDeliveryResult =
  | { kind: "ready"; data: AdminRecoveryDelivery }
  | { kind: "unavailable" | "missing" };

/** Diagnostic read only. Authenticate before all lookups and keep ownership,
 * delivery and billing evidence within one database snapshot. */
export async function readAdminRecoveryDelivery(input: {
  shopId: string;
  recoveryId: string;
}): Promise<AdminRecoveryDeliveryResult> {
  await requirePlatformAdminRead();
  if (!validId(input.shopId) || !validId(input.recoveryId))
    return { kind: "missing" };
  try {
    return await prisma.$transaction(
      async (tx) => {
        const owner = await tx.checkoutRecovery.findFirst({
          where: { shopId: input.shopId, id: input.recoveryId },
          select: deliveryOwnerSelect,
        });
        if (
          !owner ||
          owner.id !== input.recoveryId ||
          owner.shopId !== input.shopId
        )
          return { kind: "missing" } as const;
        const data = await readOwnedRecoveryDelivery(tx, {
          shopId: input.shopId,
          owner,
          platform: owner.shop.platform,
          now: new Date(),
        });
        return { kind: "ready", data } as const;
      },
      { isolationLevel: "RepeatableRead" },
    );
  } catch (error) {
    logger.error("admin.recovery_delivery.read_failed", {
      error,
      recoveryId: input.recoveryId,
      shopId: input.shopId,
    });
    // Keep other recovery tabs accessible; expose no database error or payload.
    return { kind: "unavailable" };
  }
}
