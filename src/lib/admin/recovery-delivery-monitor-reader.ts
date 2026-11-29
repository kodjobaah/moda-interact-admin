import "server-only";
import { createLogger } from "@modainteract/moda-interact-shared/logging";
import { resolveDeploymentEnvironmentName } from "../auth/environment";
import { requirePlatformAdminRead } from "../auth/platform-admin";
import { prisma } from "../prisma";
import {
  readDeliveryMonitorPage,
  type MonitorPageInput,
  type MonitorPage,
} from "./recovery-delivery/monitor-read";
import { isMonitorId } from "./recovery-delivery/monitor-projection";

const logger = createLogger({
  serviceName: "moda-interact-admin",
  environment: resolveDeploymentEnvironmentName(),
});

export async function readRecoveryDeliveryMonitoring(
  input: MonitorPageInput,
): Promise<MonitorPage> {
  await requirePlatformAdminRead();
  try {
    return await readDeliveryMonitorPage(
      prisma,
      input,
      new Date(),
      (error, recoveryId, shopId) => {
        logger.error("admin.recovery_delivery.monitor_row_failed", {
          error,
          recoveryId,
          shopId,
        });
      },
    );
  } catch (error) {
    logger.error("admin.recovery_delivery.monitor_read_failed", { error });
    return {
      view: input.view,
      recoveryId: isMonitorId(input.recoveryId) ? input.recoveryId : "",
      invalidRecoveryId: false,
      invalidCursor: false,
      rows: [],
      scanned: 0,
      nextCursor: null,
      unavailable: true,
    };
  }
}
