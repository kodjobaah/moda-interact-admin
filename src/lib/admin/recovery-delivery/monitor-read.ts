import type { Prisma, PrismaClient } from "@prisma/client";
import {
  deliveryOwnerSelect,
  readOwnedRecoveryDelivery,
  RecoveryDeliveryIntegrityError,
} from "./read.ts";
import {
  isMonitorId,
  parseMonitorCursor,
  projectFailureMonitorRow,
  matchesMonitorView,
  MONITOR_SCAN_SIZE,
  MONITOR_READ_CONCURRENCY,
  type FailureMonitorRow,
  type MonitorView,
} from "./monitor-projection.ts";

const candidateSelect = {
  id: true,
  checkoutRecoveryId: true,
  sequence: true,
  trigger: true,
  outboundMessageId: true,
  outboundMessage: { select: { id: true, failedAt: true } },
  checkoutRecovery: {
    select: {
      id: true,
      shopId: true,
      shop: { select: { domain: true, platform: true } },
    },
  },
} as const satisfies Prisma.RecoveryOutreachAttemptSelect;
type Candidate = Prisma.RecoveryOutreachAttemptGetPayload<{
  select: typeof candidateSelect;
}>;

export type MonitorPageInput = {
  view: MonitorView;
  recoveryId?: string;
  cursor?: string;
};
export type MonitorPage = {
  view: MonitorView;
  recoveryId: string;
  invalidRecoveryId: boolean;
  invalidCursor: boolean;
  rows: FailureMonitorRow[];
  scanned: number;
  nextCursor: string | null;
  unavailable: boolean;
};

/** Authenticated callers only. Scan bounded candidate pages, then use the
 * same ownership, lineage and financial projection as the Delivery drawer.
 * No status or billing mutations, provider calls, or raw payload projection. */
export async function readDeliveryMonitorPage(
  db: PrismaClient,
  input: MonitorPageInput,
  now: Date,
  onRowError: (error: unknown, recoveryId: string, shopId: string) => void,
): Promise<MonitorPage> {
  const recoveryId = isMonitorId(input.recoveryId) ? input.recoveryId : "";
  const cursor = parseMonitorCursor(input.cursor);
  const page: MonitorPage = {
    view: input.view,
    recoveryId,
    invalidRecoveryId: !!input.recoveryId && !recoveryId,
    invalidCursor: !!input.cursor && !cursor,
    rows: [],
    scanned: 0,
    nextCursor: null,
    unavailable: false,
  };
  if (page.invalidRecoveryId || page.invalidCursor) return page;
  // Match the existing delivery projection's definitive failure rules, not
  // generic FAILED statuses (which can represent unknown provider outcomes).
  const where: Prisma.RecoveryOutreachAttemptWhereInput = {
    ...(recoveryId ? { checkoutRecoveryId: recoveryId } : {}),
    outboundMessage: {
      is: {
        direction: "OUTBOUND",
        status: "FAILED",
        failedAt: { not: null },
        deliveredAt: null,
        readAt: null,
      },
    },
    AND: [
      {
        OR: [
          { outboundMessage: { is: { providerMessageId: { not: null } } } },
          {
            failureCode: "PROVIDER_REJECTED",
            outboundMessage: { is: { sentAt: null, providerMessageId: null } },
          },
          {
            failureCode: "WHATSAPP_RECIPIENT_UNDELIVERABLE",
            outboundMessage: {
              is: {
                sentAt: null,
                providerMessageId: null,
                providerFailureCode: "131026",
              },
            },
          },
        ],
      },
      ...(cursor
        ? [
            {
              OR: [
                {
                  outboundMessage: {
                    is: { failedAt: { lt: cursor.failedAt } },
                  },
                },
                {
                  outboundMessage: { is: { failedAt: cursor.failedAt } },
                  id: { lt: cursor.attemptId },
                },
              ],
            },
          ]
        : []),
    ],
  };
  const found = await db.recoveryOutreachAttempt.findMany({
    where,
    select: candidateSelect,
    take: MONITOR_SCAN_SIZE + 1,
    orderBy: [{ outboundMessage: { failedAt: "desc" } }, { id: "desc" }],
  });
  const candidates = found.slice(0, MONITOR_SCAN_SIZE);
  const last = candidates.at(-1);
  if (found.length > MONITOR_SCAN_SIZE && last) {
    if (!last.outboundMessage?.failedAt || !isMonitorId(last.id))
      throw new RecoveryDeliveryIntegrityError();
    page.nextCursor = `${last.outboundMessage.failedAt.toISOString()}~${last.id}`;
  }
  page.scanned = candidates.length;
  // Multiple failed attempts can share a recovery. Read it once, with a
  // separate bounded repeatable-read transaction per recovery so a slow or
  // corrupt row cannot hold a page-wide transaction or hide other failures.
  const groups = new Map<string, Candidate[]>();
  for (const candidate of candidates) {
    const key = JSON.stringify([
      candidate.checkoutRecovery.shopId,
      candidate.checkoutRecoveryId,
    ]);
    const group = groups.get(key) ?? [];
    group.push(candidate);
    groups.set(key, group);
  }
  const projected = new Map<string, FailureMonitorRow>();
  const readGroup = async (group: Candidate[]) => {
    const first = group[0]!;
    const { shopId } = first.checkoutRecovery;
    const recoveryId = first.checkoutRecoveryId;
    try {
      const data = await db.$transaction(
        async (tx) => {
          const owner = await tx.checkoutRecovery.findFirst({
            where: { id: recoveryId, shopId },
            select: deliveryOwnerSelect,
          });
          if (
            !owner ||
            owner.id !== recoveryId ||
            owner.shopId !== shopId ||
            owner.shop.platform !== first.checkoutRecovery.shop.platform
          ) {
            throw new RecoveryDeliveryIntegrityError();
          }
          return readOwnedRecoveryDelivery(tx, {
            owner,
            shopId,
            platform: owner.shop.platform,
            now,
            includeReceipts: false,
          });
        },
        { isolationLevel: "RepeatableRead" },
      );
      for (const candidate of group)
        projected.set(candidate.id, projectFailureMonitorRow(candidate, data));
    } catch (error) {
      onRowError(error, recoveryId, shopId);
      for (const candidate of group)
        projected.set(candidate.id, projectFailureMonitorRow(candidate, null));
    }
  };
  const orderedGroups = [...groups.values()];
  for (
    let offset = 0;
    offset < orderedGroups.length;
    offset += MONITOR_READ_CONCURRENCY
  ) {
    await Promise.all(
      orderedGroups
        .slice(offset, offset + MONITOR_READ_CONCURRENCY)
        .map(readGroup),
    );
  }
  // Page navigation advances over examined candidates, not matched rows. This
  // matters for sparse derived-state filters and for empty intermediate pages.
  page.rows = candidates
    .map((candidate) => projected.get(candidate.id)!)
    .filter((row) => matchesMonitorView(row, input.view));
  return page;
}
