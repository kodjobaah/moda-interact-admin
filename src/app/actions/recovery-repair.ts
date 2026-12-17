"use server";

import { randomUUID } from "node:crypto";
import { PlatformAdminRole } from "@prisma/client";
import { redirect } from "next/navigation";
import { requirePlatformAdminMutation } from "@/lib/auth/platform-admin";
import { prisma } from "@/lib/prisma";
import {
  readRecoveryRepairCandidate,
  recoveryRepairPath,
} from "@/lib/admin/recovery-repair";

export async function requestRecoveryRepair(data: FormData) {
  const admin = await requirePlatformAdminMutation();
  const recoveryId = data.get("recoveryId");
  const evidence = data.get("reason");
  const reason = typeof evidence === "string" ? evidence.trim() : "";
  if (admin.role !== PlatformAdminRole.SUPER_ADMIN)
    throw new Error("Super Admin required.");
  if (
    typeof recoveryId !== "string" ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(recoveryId) ||
    reason.length < 10 ||
    reason.length > 1000
  )
    throw new Error("Provide a recovery ID and repair reason.");

  const accepted = await prisma.$transaction(async (tx) => {
    const actor = await tx.platformAdmin.findUnique({
      where: { id: admin.id },
      select: { active: true, role: true },
    });
    if (!actor?.active || actor.role !== PlatformAdminRole.SUPER_ADMIN)
      throw new Error("A current Super Admin is required.");

    const target = await readRecoveryRepairCandidate(tx, recoveryId);
    if (!target) return false;

    const inserted = await tx.$executeRaw`
      INSERT INTO billing."AdminRecoveryRepair"
        ("recoveryId", "shopId", "attemptId", "outboundMessageId", "reservationId", "platformAdminId", reason)
      VALUES (${recoveryId}, ${target.shopId}, ${target.attemptId}, ${target.outboundMessageId},
              ${target.reservationId}, ${admin.id}, ${reason})
      ON CONFLICT ("recoveryId") DO UPDATE
      SET state = 'REQUESTED', "platformAdminId" = EXCLUDED."platformAdminId",
          reason = EXCLUDED.reason, "requestedAt" = CURRENT_TIMESTAMP,
          "finishedAt" = NULL, "checkedAt" = NULL
      WHERE "AdminRecoveryRepair".state = 'HELD'
        AND "AdminRecoveryRepair"."repairedAt" IS NULL
        AND "AdminRecoveryRepair"."queuedAt" IS NULL
        AND "AdminRecoveryRepair"."shopId" = EXCLUDED."shopId"
        AND "AdminRecoveryRepair"."attemptId" = EXCLUDED."attemptId"
        AND "AdminRecoveryRepair"."outboundMessageId" = EXCLUDED."outboundMessageId"
        AND "AdminRecoveryRepair"."reservationId" = EXCLUDED."reservationId"
    `;
    if (!inserted) return false;

    await tx.$executeRaw`
      INSERT INTO billing."BillingAuditEvent"
        (id, action, "shopId", "platformAdminId", reason, "relatedEntityType", "relatedEntityId", "beforeValue", "afterValue")
      VALUES (${randomUUID()}, 'RECOVERY_REPAIR_REQUESTED', ${target.shopId}, ${admin.id}, ${reason},
              'CheckoutRecovery', ${recoveryId}, ${JSON.stringify({ ...target, reservationStatus: "AMBIGUOUS" })}::jsonb,
              '{"state":"REQUESTED"}'::jsonb)
    `;
    return true;
  });
  redirect(
    recoveryRepairPath +
      "?" +
      new URLSearchParams({
        recoveryId,
        result: accepted ? "requested" : "unavailable",
      }),
  );
}
