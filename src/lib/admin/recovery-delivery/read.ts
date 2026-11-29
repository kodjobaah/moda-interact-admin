import type { Prisma } from "@prisma/client";
import { createRecoveryIdempotencyKey } from "@modainteract/moda-interact-shared/billing";
import { MAX_OUTREACH_HISTORY } from "./outreach-projection.ts";
import {
  projectDeliveryCredit,
  isExactCreditSource,
} from "./delivery-credit.ts";
import {
  projectRecoveryDelivery,
  isRecoveryDeliveryProjection,
} from "./delivery-projection.ts";

// Admin read-only projection. Select normalized provider facts, never payloads,
// configuration secrets or raw provider responses. Recipient is used only for
// internal lineage comparison and is never included in the returned evidence.
const attemptSelect = {
  id: true,
  checkoutRecoveryId: true,
  sequence: true,
  trigger: true,
  recipient: true,
  initiatedBy: true,
  status: true,
  sentAt: true,
  customerRespondedAt: true,
  outboundMessageId: true,
  failureCode: true,
  outboundMessage: {
    select: {
      id: true,
      conversationId: true,
      direction: true,
      senderType: true,
      status: true,
      dispatchProviderAccountId: true,
      dispatchProviderPhoneNumberId: true,
      providerMessageId: true,
      providerDispatchKey: true,
      providerDispatchAdmittedAt: true,
      providerFailureCode: true,
      sentAt: true,
      deliveredAt: true,
      readAt: true,
      failedAt: true,
    },
  },
  deliveryRetryIntent: {
    select: {
      id: true,
      failedAttemptId: true,
      failedMessageId: true,
      fundingReservationId: true,
      providerFailureCode: true,
      cancelledAt: true,
      policy: true,
      notBeforeAt: true,
      expectedGeneration: true,
      expectedLastExternalActivityAt: true,
      repairResolution: {
        select: {
          providerFailureCode: true,
          disposition: true,
          resolvedAt: true,
          actorPlatformAdminId: true,
          evidenceReference: true,
          reason: true,
        },
      },
      automaticRepairEvidence: {
        orderBy: [{ resolvedAt: "desc" }, { id: "desc" }],
        take: 3,
        select: {
          id: true,
          providerFailureCode: true,
          resolvedAt: true,
          configurationId: true,
          configurationVersion: true,
          configurationUpdatedAt: true,
          evidenceMessageId: true,
          evidenceReceiptId: true,
        },
      },
      _count: { select: { automaticRepairEvidence: true } },
    },
  },
} as const satisfies Prisma.RecoveryOutreachAttemptSelect;

const eventSelect = {
  id: true,
  shopId: true,
  provider: true,
  metric: true,
  quantity: true,
  idempotencyKey: true,
  sourceType: true,
  sourceId: true,
  correctionOfUsageEventId: true,
  billingPeriodId: true,
} as const satisfies Prisma.UsageEventSelect;
const reservationSelect = {
  id: true,
  shopId: true,
  sourceKey: true,
  quantity: true,
  status: true,
  expiresAt: true,
  releaseReason: true,
  billingPeriodEntitlementCounterId: true,
  billingPeriodEntitlementCounter: {
    select: { shopId: true, billingPeriodId: true, counter: true },
  },
  counter: { select: { shopId: true, counter: true } },
  purchasedCreditPurchaseId: true,
  purchasedCreditPurchase: { select: { shopId: true } },
  promotionalCreditGrantId: true,
  promotionalCreditGrant: { select: { shopId: true } },
  committedUsageEventId: true,
  committedUsageEvent: { select: eventSelect },
  compensationUsageEventId: true,
  compensationUsageEvent: { select: eventSelect },
  compensationReason: true,
  compensationDisposition: true,
  compensatedAt: true,
} as const satisfies Prisma.UsageReservationSelect;

export const deliveryOwnerSelect = {
  shop: { select: { platform: true } },
  id: true,
  shopId: true,
  customerId: true,
  checkoutToken: true,
  generation: true,
  lastExternalActivityAt: true,
  status: true,
  completedAt: true,
  expiredAt: true,
  admissionBlockReason: true,
  customer: { select: { shopId: true } },
  conversation: {
    select: {
      id: true,
      shopId: true,
      customerId: true,
      checkoutRecoveryId: true,
      type: true,
      controlMode: true,
      inboundVersion: true,
      lastInboundAt: true,
    },
  },
} as const satisfies Prisma.CheckoutRecoverySelect;
export type DeliveryOwner = Prisma.CheckoutRecoveryGetPayload<{
  select: typeof deliveryOwnerSelect;
}>;

export class RecoveryDeliveryIntegrityError extends Error {
  constructor() {
    super("recovery_delivery_integrity_invalid");
    this.name = "RecoveryDeliveryIntegrityError";
  }
}

/** Caller must authenticate the platform administrator.
 * Read all evidence within the same repeatable-read transaction.
 * No writes, Redis, cross-merchant recipient lookup or provider calls. */
export async function readOwnedRecoveryDelivery(
  tx: Prisma.TransactionClient,
  input: {
    shopId: string;
    platform: "SHOPIFY" | "WOOCOMMERCE";
    owner: DeliveryOwner;
    now: Date;
    includeReceipts?: boolean;
  },
) {
  const { owner, shopId, platform, now } = input;
  const conversation = owner.conversation;
  if (
    owner.shopId !== shopId ||
    owner.shop.platform !== platform ||
    !["SHOPIFY", "WOOCOMMERCE"].includes(platform) ||
    (owner.customerId !== null && owner.customer?.shopId !== shopId) ||
    (conversation &&
      (conversation.type !== "RECOVERY" ||
        conversation.checkoutRecoveryId !== owner.id ||
        (conversation.shopId !== null && conversation.shopId !== shopId) ||
        (conversation.customerId !== null &&
          conversation.customerId !== owner.customerId)))
  )
    throw new RecoveryDeliveryIntegrityError();
  const attempts = await tx.recoveryOutreachAttempt.findMany({
    where: { checkoutRecoveryId: owner.id, checkoutRecovery: { shopId } },
    orderBy: { sequence: "asc" },
    take: MAX_OUTREACH_HISTORY + 1,
    select: attemptSelect,
  });
  if (
    attempts.length > MAX_OUTREACH_HISTORY ||
    attempts.some(
      (attempt) =>
        attempt.checkoutRecoveryId !== owner.id ||
        (attempt.outboundMessage &&
          (attempt.outboundMessage.conversationId !== conversation?.id ||
            attempt.outboundMessage.id !== attempt.outboundMessageId)),
    )
  ) {
    throw new RecoveryDeliveryIntegrityError();
  }
  const keys = attempts.map((attempt) =>
    createRecoveryIdempotencyKey(shopId, `recovery-outreach:${attempt.id}`),
  );
  if (new Set(keys).size !== keys.length)
    throw new RecoveryDeliveryIntegrityError();
  const [config, newer, reservations, inbound] = await Promise.all([
    tx.backgroundRuntimeConfig.findUnique({
      where: { id: "default" },
      select: {
        checkoutRecoveryLifetimeDays: true,
        recoveryDeliveryMaxRetries: true,
        recoveryDeliveryTemporaryRetryDelayMinutes: true,
        recoveryDeliveryRateLimitRetryDelayMinutes: true,
        recoveryDeliveryMarketingRetryDelayMinutes: true,
      },
    }),
    tx.checkoutRecovery.findFirst({
      where: {
        shopId,
        checkoutToken: owner.checkoutToken,
        generation: { gt: owner.generation },
      },
      select: { id: true },
    }),
    keys.length
      ? tx.usageReservation.findMany({
          where: {
            shopId,
            OR: [
              { sourceKey: { in: keys } },
              {
                AND: [
                  { sourceKey: { startsWith: "paid-included:" } },
                  {
                    OR: keys.map((key) => ({
                      sourceKey: { endsWith: `:${key}` },
                    })),
                  },
                ],
              },
            ],
          },
          orderBy: { id: "asc" },
          take: MAX_OUTREACH_HISTORY * 2 + 1,
          select: reservationSelect,
        })
      : Promise.resolve([]),
    conversation
      ? tx.conversationMessage.findFirst({
          where: {
            conversationId: conversation.id,
            direction: "INBOUND",
            senderType: "CUSTOMER",
          },
          select: { id: true },
        })
      : Promise.resolve(null),
  ]);
  if (reservations.length > MAX_OUTREACH_HISTORY * 2)
    throw new RecoveryDeliveryIntegrityError();
  const scopes = attempts.map((attempt, index) => ({
    shopId,
    platform,
    logicalKey: keys[index]!,
    expectedReservationId:
      attempt.deliveryRetryIntent?.fundingReservationId ?? null,
  }));
  const credits = new Map(
    attempts.map(
      (attempt, index) =>
        [
          attempt.sequence,
          projectDeliveryCredit(reservations, scopes[index]!, (sourceKey) =>
            createRecoveryIdempotencyKey(shopId, sourceKey),
          ),
        ] as const,
    ),
  );
  const projection = projectRecoveryDelivery({
    recoveryId: owner.id,
    conversationId: conversation?.id ?? null,
    generation: owner.generation,
    lastExternalActivityAt: owner.lastExternalActivityAt,
    recoveryStatus: owner.status,
    completedAt: owner.completedAt,
    expiredAt: owner.expiredAt,
    superseded: newer !== null,
    customerResponded:
      !!inbound ||
      !!conversation?.lastInboundAt ||
      (conversation?.inboundVersion ?? 0) > 0,
    contactRestricted:
      owner.admissionBlockReason === "WHATSAPP_RECIPIENT_SUPPRESSED",
    humanControlled: conversation?.controlMode === "HUMAN",
    config,
    now,
    attempts,
    credits,
  });
  if (!projection || !isRecoveryDeliveryProjection(projection))
    throw new RecoveryDeliveryIntegrityError();
  const conflictingSequences = new Set(
    [projection.initial, projection.followUp]
      .filter((slot) => slot.state === "CONFLICT")
      .flatMap((slot) => slot.history.map((item) => item.sequence)),
  );
  for (const slot of [projection.initial, projection.followUp]) {
    if (slot.state === "CONFLICT")
      for (const item of slot.history)
        item.credit = { state: "UNKNOWN", compensatedAt: null };
  }
  // Only exact historical sender+message identities are used to correlate root
  // receipts. Unmatched or part-only receipts are not proof about this root.
  const identities = attempts.flatMap((attempt) => {
    if (conflictingSequences.has(attempt.sequence)) return [];
    const message = attempt.outboundMessage;
    return message?.providerMessageId &&
      message.dispatchProviderAccountId &&
      message.dispatchProviderPhoneNumberId
      ? [
          {
            providerMessageId: message.providerMessageId,
            providerAccountId: message.dispatchProviderAccountId,
            providerPhoneNumberId: message.dispatchProviderPhoneNumberId,
          },
        ]
      : [];
  });
  const receiptKey = (row: (typeof identities)[number]) =>
    JSON.stringify([
      row.providerAccountId,
      row.providerPhoneNumberId,
      row.providerMessageId,
    ]);
  const expected = new Set(identities.map(receiptKey));
  const receipts =
    input.includeReceipts !== false && identities.length
      ? await tx.conversationDeliveryStatusReceipt.findMany({
          where: { OR: identities },
          orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
          take: 301,
          select: {
            id: true,
            providerMessageId: true,
            providerAccountId: true,
            providerPhoneNumberId: true,
            status: true,
            providerTimestamp: true,
            receivedAt: true,
            failureCode: true,
            partId: true,
          },
        })
      : [];
  if (receipts.some((row) => !expected.has(receiptKey(row))))
    throw new RecoveryDeliveryIntegrityError();
  const receiptsByMessage = new Map<string, typeof receipts>();
  for (const row of receipts.slice(0, 300)) {
    const key = receiptKey(row);
    const group = receiptsByMessage.get(key) ?? [];
    group.push(row);
    receiptsByMessage.set(key, group);
  }
  const iso = (value: Date | null | undefined) => value?.toISOString() ?? null;
  // Provider error text is not persisted in these tables. Return only bounded
  // machine-readable codes, never unstructured error bodies or messages.
  const code = (value: string | null | undefined) =>
    value && /^[A-Za-z0-9_.:-]{1,128}$/.test(value) ? value : null;
  return {
    projection,
    observedAt: now.toISOString(),
    generation: owner.generation,
    configuration: config,
    lastExternalActivityAt: owner.lastExternalActivityAt.toISOString(),
    receiptHistoryTruncated: receipts.length > 300,
    attempts: attempts.flatMap((attempt, index) => {
      if (conflictingSequences.has(attempt.sequence)) return [];
      const message = attempt.outboundMessage;
      const intent = attempt.deliveryRetryIntent;
      const scope = scopes[index]!;
      const credit = credits.get(attempt.sequence)!;
      const matching = reservations.filter((row) =>
        isExactCreditSource(row, scope),
      );
      // Never display foreign or contradictory financial references. The
      // merchant projection has already validated the entire debit/correction.
      const funding =
        credit.state !== "UNKNOWN" &&
        credit.state !== "NOT_RECORDED" &&
        matching.length === 1
          ? matching[0]!
          : null;
      const identity =
        message?.providerMessageId &&
        message.dispatchProviderAccountId &&
        message.dispatchProviderPhoneNumberId
          ? {
              providerMessageId: message.providerMessageId,
              providerAccountId: message.dispatchProviderAccountId,
              providerPhoneNumberId: message.dispatchProviderPhoneNumberId,
            }
          : null;
      const related = identity
        ? (receiptsByMessage.get(receiptKey(identity)) ?? [])
        : [];
      // An intent's duplicated linkage must match this attempt before its
      // evidence can be attributed. Never project audit rows across a mismatch.
      const validIntent =
        intent &&
        message &&
        intent.failedAttemptId === attempt.id &&
        intent.failedMessageId === message.id &&
        intent.providerFailureCode === message.providerFailureCode
          ? intent
          : null;
      return [
        {
          id: attempt.id,
          sequence: attempt.sequence,
          trigger: attempt.trigger,
          attemptFailureCode: code(attempt.failureCode),
          message: message
            ? {
                id: message.id,
                status: message.status,
                providerFailureCode: code(message.providerFailureCode),
                providerMessageId: message.providerMessageId,
                providerAccountId: message.dispatchProviderAccountId,
                providerPhoneNumberId: message.dispatchProviderPhoneNumberId,
                admittedAt: iso(message.providerDispatchAdmittedAt),
              }
            : null,
          receipts: related.map((row) => ({
            id: row.id,
            status: row.status,
            providerTimestamp: row.providerTimestamp.toISOString(),
            receivedAt: row.receivedAt.toISOString(),
            failureCode: code(row.failureCode),
            partId: row.partId,
          })),
          funding: funding
            ? {
                id: funding.id,
                status: funding.status,
                expiresAt: iso(funding.expiresAt),
                releaseReason: funding.releaseReason,
                committedUsageEventId: funding.committedUsageEventId,
                compensationUsageEventId: funding.compensationUsageEventId,
                compensationReason: funding.compensationReason,
                compensationDisposition: funding.compensationDisposition,
              }
            : null,
          intentIntegrityConflict: !!intent && !validIntent,
          intent: validIntent
            ? {
                id: validIntent.id,
                policy: validIntent.policy,
                providerFailureCode: code(validIntent.providerFailureCode),
                notBeforeAt: iso(validIntent.notBeforeAt),
                cancelledAt: iso(validIntent.cancelledAt),
                expectedGeneration: validIntent.expectedGeneration,
                expectedLastExternalActivityAt:
                  validIntent.expectedLastExternalActivityAt.toISOString(),
                fundingReservationId:
                  funding?.id === validIntent.fundingReservationId
                    ? validIntent.fundingReservationId
                    : null,
                manual: validIntent.repairResolution
                  ? {
                      disposition: validIntent.repairResolution.disposition,
                      providerFailureCode: code(
                        validIntent.repairResolution.providerFailureCode,
                      ),
                      actorPlatformAdminId:
                        validIntent.repairResolution.actorPlatformAdminId,
                      evidenceReference:
                        validIntent.repairResolution.evidenceReference,
                      reason: validIntent.repairResolution.reason,
                      resolvedAt:
                        validIntent.repairResolution.resolvedAt.toISOString(),
                    }
                  : null,
                automatic: validIntent.automaticRepairEvidence.map((proof) => ({
                  id: proof.id,
                  providerFailureCode: code(proof.providerFailureCode),
                  configurationId: proof.configurationId,
                  configurationVersion: proof.configurationVersion,
                  evidenceMessageId: proof.evidenceMessageId,
                  evidenceReceiptId: proof.evidenceReceiptId,
                  resolvedAt: proof.resolvedAt.toISOString(),
                  configurationUpdatedAt:
                    proof.configurationUpdatedAt.toISOString(),
                })),
                automaticCount: validIntent._count.automaticRepairEvidence,
              }
            : null,
        },
      ];
    }),
  };
}

export type AdminRecoveryDelivery = Awaited<
  ReturnType<typeof readOwnedRecoveryDelivery>
>;
