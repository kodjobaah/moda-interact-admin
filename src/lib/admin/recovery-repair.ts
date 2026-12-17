import type { Prisma } from "@prisma/client";

type Database = Pick<Prisma.TransactionClient, "$queryRaw">;

export const recoveryRepairPath = "/system-controls/recovery-repair";

export async function readRecoveryRepairCandidate(
  db: Database,
  recoveryId: string,
) {
  const rows = await db.$queryRaw<
    {
      shopId: string;
      attemptId: string;
      outboundMessageId: string;
      reservationId: string;
    }[]
  >`
    SELECT r."shopId", a.id AS "attemptId", m.id AS "outboundMessageId",
           u.id AS "reservationId"
    FROM commerce."CheckoutRecovery" r
    JOIN commerce."Shop" s ON s.id = r."shopId"
    JOIN commerce."RecoveryOutreachAttempt" a ON a."checkoutRecoveryId" = r.id
    JOIN whatsapp."Conversation" c ON c."checkoutRecoveryId" = r.id
    JOIN whatsapp."ConversationMessage" m ON m."conversationId" = c.id
    JOIN billing."UsageEvent" e ON e."shopId" = r."shopId"
      AND e."sourceId" = m.id AND e."idempotencyKey" = ('recovery-outreach:' || a.id)
      AND e."sourceType" = 'OUTBOUND_AUTOMATED_MESSAGE' AND e.metric = 'OUTBOUND_AUTOMATED_MESSAGE'
    JOIN billing."UsageReservation" u ON u."shopId" = r."shopId"
      AND (u."sourceKey" = ('recovery:' || r."shopId" || ':recovery-outreach:' || a.id)
        OR (starts_with(u."sourceKey", 'paid-included:') AND
            right(u."sourceKey", length('recovery:' || r."shopId" || ':recovery-outreach:' || a.id) + 1)
              = (':recovery:' || r."shopId" || ':recovery-outreach:' || a.id)))
    WHERE r.id = ${recoveryId} AND r.status = 'DETECTED'
      AND r."completedAt" IS NULL AND r."expiredAt" IS NULL AND r."messageSentAt" IS NULL
      AND s.platform = 'WOOCOMMERCE' AND s.status = 'ACTIVE'
      AND a.sequence = 1 AND a.trigger = 'INITIAL'
      AND a.status IN ('PENDING', 'CAPACITY_BLOCKED')
      AND a."outboundMessageId" IS NULL AND a."sentAt" IS NULL
      AND m.status = 'PENDING' AND m.direction = 'OUTBOUND' AND m."senderType" = 'AUTOMATION'
      AND m."providerDispatchAdmittedAt" IS NULL AND m."providerDispatchKey" IS NULL
      AND m."providerMessageId" IS NULL AND m."sentAt" IS NULL AND m."deliveredAt" IS NULL
      AND u.status = 'AMBIGUOUS' AND u."releaseReason" IS NULL
      AND u."committedUsageEventId" IS NULL AND u."compensationUsageEventId" IS NULL
    LIMIT 2
  `;
  return rows.length === 1 ? rows[0]! : null;
}
