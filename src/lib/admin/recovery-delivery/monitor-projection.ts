import type { DeliveryCredit } from "./delivery-credit.ts";
import type {
  DeliverySlot,
  RecoveryDeliveryProjection,
} from "./delivery-projection.ts";

export const MONITOR_VIEWS = [
  "failures",
  "cooldown",
  "awaiting",
  "repair",
  "review",
  "exhausted",
  "closed",
  "retried",
  "not-recorded",
  "unknown",
] as const;
export type MonitorView = (typeof MONITOR_VIEWS)[number];
export type RetryMonitorView = MonitorView | "held" | "all";
export const MONITOR_SCAN_SIZE = 15;
export const MONITOR_READ_CONCURRENCY = 3;

export function normalizeRetryMonitorView(value: unknown): RetryMonitorView {
  if (value === "held" || value === "all") return value;
  return MONITOR_VIEWS.find((view) => view === value) ?? "failures";
}

export function isMonitorId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,191}$/.test(value);
}

export type MonitorCursor = { failedAt: Date; attemptId: string };
export function parseMonitorCursor(value: unknown): MonitorCursor | null {
  if (typeof value !== "string" || value.length > 216) return null;
  const [time, attemptId, extra] = value.split("~");
  if (
    extra !== undefined ||
    !time ||
    !isMonitorId(attemptId) ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(time)
  )
    return null;
  const failedAt = new Date(time);
  return Number.isFinite(failedAt.getTime()) && failedAt.toISOString() === time
    ? { failedAt, attemptId }
    : null;
}

export type FailureMonitorCandidate = {
  id: string;
  checkoutRecoveryId: string;
  sequence: number;
  trigger: string;
  outboundMessageId: string | null;
  outboundMessage: { id: string; failedAt: Date | null } | null;
  checkoutRecovery: {
    id: string;
    shopId: string;
    shop: { domain: string; platform: string };
  };
};

type Assessment =
  | DeliverySlot["retryStatus"]
  | "SUCCESSFULLY_RETRIED"
  | "RETRY_ACCEPTED"
  | "EVIDENCE_UNAVAILABLE";
export type FailureMonitorRow = {
  attemptId: string;
  recoveryId: string;
  shopId: string;
  shopDomain: string;
  platform: string;
  sequence: number;
  trigger: string;
  failedAt: string | null;
  failureCode: string | null;
  policy: string | null;
  hasIntent: boolean | null;
  assessment: Assessment;
  recordedNotBeforeAt: string | null;
  additionalAttemptsRecorded: number | null;
  additionalAttemptsRemaining: number | null;
  credit: DeliveryCredit;
  observedAt: string | null;
};

type MonitorEvidence = {
  projection: RecoveryDeliveryProjection;
  observedAt: string;
  attempts: readonly {
    id: string;
    sequence: number;
    trigger: string;
    message: {
      id: string;
      status: string;
      providerFailureCode: string | null;
    } | null;
    intent: { policy: string } | null;
    intentIntegrityConflict: boolean;
  }[];
};

/** The row describes the failed physical attempt's credit and the latest
 * assessment of its validated logical outreach chain. Never infer success
 * from HTTP acceptance or from another slot's delivery. */
export function projectFailureMonitorRow(
  candidate: FailureMonitorCandidate,
  data: MonitorEvidence | null,
): FailureMonitorRow {
  const owner = candidate.checkoutRecovery;
  const unavailable: FailureMonitorRow = {
    attemptId: candidate.id,
    recoveryId: candidate.checkoutRecoveryId,
    shopId: owner.shopId,
    shopDomain: owner.shop.domain,
    platform: owner.shop.platform,
    sequence: candidate.sequence,
    trigger: candidate.trigger,
    failedAt: null,
    failureCode: null,
    policy: null,
    hasIntent: null,
    assessment: "EVIDENCE_UNAVAILABLE",
    recordedNotBeforeAt: null,
    additionalAttemptsRecorded: null,
    additionalAttemptsRemaining: null,
    credit: { state: "UNKNOWN", compensatedAt: null },
    observedAt: null,
  };
  if (
    !data ||
    owner.id !== candidate.checkoutRecoveryId ||
    data.projection.recoveryId !== owner.id ||
    !candidate.outboundMessageId ||
    candidate.outboundMessage?.id !== candidate.outboundMessageId ||
    !candidate.outboundMessage.failedAt
  )
    return unavailable;
  const slot =
    candidate.trigger === "INITIAL"
      ? data.projection.initial
      : data.projection.followUp;
  const failed = slot.history.find(
    (item) => item.sequence === candidate.sequence,
  );
  const evidence = data.attempts.find(
    (attempt) =>
      attempt.id === candidate.id &&
      attempt.sequence === candidate.sequence &&
      attempt.trigger === candidate.trigger,
  );
  if (
    slot.state !== "CURRENT" ||
    !failed ||
    failed.deliveryState !== "FAILED" ||
    failed.failedAt !== candidate.outboundMessage.failedAt.toISOString() ||
    evidence?.message?.id !== candidate.outboundMessageId ||
    evidence.message.status !== "FAILED" ||
    evidence.intentIntegrityConflict
  )
    return unavailable;
  const current = slot.history.find(
    (item) => item.sequence === slot.currentSequence,
  );
  let assessment: Assessment = slot.retryStatus;
  if (current?.retry && current.sequence > failed.sequence) {
    if (
      current.deliveryState === "DELIVERED" ||
      current.deliveryState === "READ"
    )
      assessment = "SUCCESSFULLY_RETRIED";
    else if (current.deliveryState === "PROVIDER_ACCEPTED")
      assessment = "RETRY_ACCEPTED";
  }
  return {
    ...unavailable,
    failedAt: failed.failedAt,
    failureCode: evidence.message.providerFailureCode,
    policy: evidence.intent?.policy ?? null,
    hasIntent: evidence.intent !== null,
    assessment,
    recordedNotBeforeAt: slot.recordedNotBeforeAt,
    additionalAttemptsRecorded: slot.additionalAttemptsRecorded,
    additionalAttemptsRemaining: slot.additionalAttemptsRemaining,
    credit: failed.credit,
    observedAt: data.observedAt,
  };
}

export function matchesMonitorView(
  row: FailureMonitorRow,
  view: MonitorView,
): boolean {
  switch (view) {
    case "failures":
      return true;
    case "cooldown":
      return row.assessment === "COOLDOWN";
    case "awaiting":
      return ["AWAITING_REVALIDATION", "RETRY_PREPARED"].includes(
        row.assessment,
      );
    case "repair":
      return row.assessment === "REPAIR_REQUIRED";
    case "review":
      return row.assessment === "REVIEW_REQUIRED";
    case "exhausted":
      return row.assessment === "EXHAUSTED";
    case "closed":
      return [
        "CANCELLED",
        "SUPERSEDED",
        "RECOVERY_CLOSED",
        "CUSTOMER_RESPONDED",
        "CONTACT_RESTRICTED",
        "HUMAN_CONTROL",
      ].includes(row.assessment);
    case "retried":
      return row.assessment === "SUCCESSFULLY_RETRIED";
    case "not-recorded":
      return row.hasIntent === false;
    case "unknown":
      return [
        "OUTCOME_UNKNOWN",
        "EVIDENCE_UNAVAILABLE",
        "CONFIGURATION_UNAVAILABLE",
      ].includes(row.assessment);
  }
}

export function recoveryDeliveryHref(
  row: Pick<FailureMonitorRow, "shopId" | "recoveryId">,
): string {
  return `/?${new URLSearchParams({ tenant: row.shopId, tab: "logs", recoveryId: row.recoveryId, drawerTab: "delivery" })}`;
}
