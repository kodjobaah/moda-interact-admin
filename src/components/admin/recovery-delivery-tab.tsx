import Link from "next/link";
import { adminI18n } from "@/i18n";
import type { AdminRecoveryDeliveryResult } from "@/lib/admin/recovery-delivery-reader";
import type { AdminRecoveryDelivery } from "@/lib/admin/recovery-delivery/read";
import type { DeliverySlot } from "@/lib/admin/recovery-delivery/delivery-projection";

const t = (key: string) => adminI18n.t(`recoveryDelivery.${key}`);
const date = (value: string | null | undefined) => value ?? null;

type Attempt = AdminRecoveryDelivery["attempts"][number];
function Fact({
  label,
  value,
}: {
  label: string;
  value: string | number | null | undefined;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-gray-500">{t(label)}</dt>
      <dd className="break-all font-medium text-gray-900">{value ?? "—"}</dd>
    </div>
  );
}

function AttemptEvidence({ attempt }: { attempt: Attempt }) {
  const { message, intent, funding, receipts } = attempt;
  return (
    <div className="space-y-3 border-t border-gray-200 pt-3">
      <h5 className="font-semibold">{t("providerEvidence")}</h5>
      <dl className="grid grid-cols-2 gap-2">
        <Fact label="attemptId" value={attempt.id} />
        <Fact label="trigger" value={attempt.trigger} />
        <Fact label="attemptFailureCode" value={attempt.attemptFailureCode} />
        <Fact label="messageId" value={message?.id} />
        <Fact label="messageStatus" value={message?.status} />
        <Fact
          label="providerFailureCode"
          value={message?.providerFailureCode}
        />
        <Fact label="providerMessageId" value={message?.providerMessageId} />
        <Fact label="account" value={message?.providerAccountId} />
        <Fact label="sender" value={message?.providerPhoneNumberId} />
        <Fact label="admittedAt" value={date(message?.admittedAt)} />
      </dl>
      <p className="text-gray-500">{t("providerHelp")}</p>
      <h5 className="font-semibold">{t("receipts")}</h5>
      {receipts.length ? (
        receipts.map((receipt) => (
          <dl
            key={receipt.id}
            className="grid grid-cols-2 gap-2 rounded border border-gray-200 p-2"
          >
            <Fact label="receiptId" value={receipt.id} />
            <Fact label="messageStatus" value={receipt.status} />
            <Fact label="providerFailureCode" value={receipt.failureCode} />
            <Fact
              label="providerTimestamp"
              value={date(receipt.providerTimestamp)}
            />
            <Fact label="receivedAt" value={date(receipt.receivedAt)} />
            <Fact label="partId" value={receipt.partId} />
          </dl>
        ))
      ) : (
        <p className="text-gray-500">{t("noReceipts")}</p>
      )}
      <h5 className="font-semibold">{t("funding")}</h5>
      {funding ? (
        <dl className="grid grid-cols-2 gap-2">
          <Fact label="reservationId" value={funding.id} />
          <Fact label="reservationStatus" value={funding.status} />
          <Fact label="expiresAt" value={date(funding.expiresAt)} />
          <Fact label="releaseReason" value={funding.releaseReason} />
          <Fact label="debitId" value={funding.committedUsageEventId} />
          <Fact label="correctionId" value={funding.compensationUsageEventId} />
          <Fact label="compensationReason" value={funding.compensationReason} />
          <Fact
            label="compensationDisposition"
            value={funding.compensationDisposition}
          />
        </dl>
      ) : (
        <p className="text-gray-500">{t("noFunding")}</p>
      )}
      <h5 className="font-semibold">{t("intent")}</h5>
      {attempt.intentIntegrityConflict ? (
        <p className="text-red-700">{t("intentConflict")}</p>
      ) : null}
      {intent ? (
        <>
          <dl className="grid grid-cols-2 gap-2">
            <Fact label="intentId" value={intent.id} />
            <Fact label="policy" value={intent.policy} />
            <Fact
              label="providerFailureCode"
              value={intent.providerFailureCode}
            />
            <Fact label="recordedDate" value={date(intent.notBeforeAt)} />
            <Fact label="cancelledAt" value={date(intent.cancelledAt)} />
            <Fact
              label="expectedGeneration"
              value={intent.expectedGeneration}
            />
            <Fact
              label="expectedActivity"
              value={date(intent.expectedLastExternalActivityAt)}
            />
            <Fact label="reservationId" value={intent.fundingReservationId} />
          </dl>
          {intent.manual ? (
            <div className="rounded border border-gray-200 p-2">
              <h5 className="mb-2 font-semibold">{t("manualAudit")}</h5>
              <dl className="grid grid-cols-2 gap-2">
                <Fact label="resolution" value={intent.manual.disposition} />
                <Fact
                  label="actor"
                  value={intent.manual.actorPlatformAdminId}
                />
                <Fact
                  label="providerFailureCode"
                  value={intent.manual.providerFailureCode}
                />
                <Fact
                  label="resolvedAt"
                  value={date(intent.manual.resolvedAt)}
                />
                <Fact
                  label="evidence"
                  value={intent.manual.evidenceReference}
                />
                <Fact label="reason" value={intent.manual.reason} />
              </dl>
            </div>
          ) : null}
          {intent.automaticCount ? (
            <div className="space-y-2 rounded border border-gray-200 p-2">
              <h5 className="font-semibold">
                {t("automaticAudit")} ({intent.automaticCount})
              </h5>
              <p className="text-gray-500">{t("automaticHelp")}</p>
              {intent.automatic.map((proof) => (
                <dl
                  key={proof.id}
                  className="grid grid-cols-2 gap-2 border-t border-gray-200 pt-2"
                >
                  <Fact label="configuration" value={proof.configurationId} />
                  <Fact
                    label="configurationVersion"
                    value={proof.configurationVersion}
                  />
                  <Fact
                    label="configurationUpdatedAt"
                    value={date(proof.configurationUpdatedAt)}
                  />
                  <Fact
                    label="providerFailureCode"
                    value={proof.providerFailureCode}
                  />
                  <Fact
                    label="evidenceMessage"
                    value={proof.evidenceMessageId}
                  />
                  <Fact
                    label="evidenceReceipt"
                    value={proof.evidenceReceiptId}
                  />
                  <Fact label="resolvedAt" value={date(proof.resolvedAt)} />
                </dl>
              ))}
            </div>
          ) : null}
        </>
      ) : !attempt.intentIntegrityConflict ? (
        <p className="text-gray-500">{t("noIntent")}</p>
      ) : null}
    </div>
  );
}

function Slot({
  label,
  slot,
  attempts,
}: {
  label: string;
  slot: DeliverySlot;
  attempts: Attempt[];
}) {
  const bySequence = new Map(
    attempts.map((attempt) => [attempt.sequence, attempt]),
  );
  return (
    <section className="space-y-3 rounded-lg border border-gray-200 p-3 text-xs">
      <h4 className="text-sm font-semibold text-gray-900">{t(label)}</h4>
      <dl className="grid grid-cols-2 gap-2">
        <Fact label="lineage" value={slot.state} />
        <Fact label="currentSequence" value={slot.currentSequence} />
        <Fact label="retryStatus" value={slot.retryStatus} />
        <Fact label="recordedDate" value={date(slot.recordedNotBeforeAt)} />
        <Fact
          label="attemptsRecorded"
          value={slot.additionalAttemptsRecorded}
        />
        <Fact label="remaining" value={slot.additionalAttemptsRemaining} />
      </dl>
      {slot.state === "CONFLICT" ? (
        <p className="text-red-700">{t("lineageConflict")}</p>
      ) : null}
      {slot.history.length ? (
        slot.history.map((item) => {
          const attempt = bySequence.get(item.sequence);
          return (
            <details
              key={item.sequence}
              className="space-y-2 rounded border border-gray-200 p-3"
            >
              <summary className="cursor-pointer font-semibold">
                {t(item.retry ? "retry" : "original")} #{item.sequence} ·{" "}
                {item.deliveryState}
              </summary>
              <dl className="grid grid-cols-2 gap-2">
                <Fact label="attemptStatus" value={item.attemptStatus} />
                <Fact label="initiatedBy" value={item.initiatedBy} />
                <Fact label="sentAt" value={date(item.sentAt)} />
                <Fact label="deliveredAt" value={date(item.deliveredAt)} />
                <Fact label="readAt" value={date(item.readAt)} />
                <Fact label="failedAt" value={date(item.failedAt)} />
                <Fact label="failureReason" value={item.failureReason} />
                <Fact
                  label="creditOutcome"
                  value={
                    slot.state === "CONFLICT" ? "UNKNOWN" : item.credit.state
                  }
                />
                <Fact
                  label="compensatedAt"
                  value={
                    slot.state === "CONFLICT"
                      ? null
                      : date(item.credit.compensatedAt)
                  }
                />
              </dl>
              {attempt && slot.state !== "CONFLICT" ? (
                <AttemptEvidence attempt={attempt} />
              ) : null}
            </details>
          );
        })
      ) : (
        <p className="text-gray-500">{t("empty")}</p>
      )}
    </section>
  );
}

export function RecoveryDeliveryTab({
  result,
  recoveryId,
}: {
  result: AdminRecoveryDeliveryResult | null;
  recoveryId: string;
}) {
  return (
    <div className="space-y-4 text-sm">
      <h3 className="font-semibold text-gray-900">{t("title")}</h3>
      <p className="text-xs text-gray-500">{t("help")}</p>
      <Link
        className="text-sm font-medium text-[var(--brand-700)] underline"
        href={`/system-controls/recovery-retry-resolutions?${new URLSearchParams({ view: "all", recoveryId })}`}
      >
        {t("openResolutions")}
      </Link>
      {result?.kind !== "ready" ? (
        <p role="status" className="text-gray-500">
          {t(result?.kind === "missing" ? "missing" : "unavailable")}
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-2 text-xs">
            <Fact label="observedAt" value={date(result.data.observedAt)} />
            <Fact label="generation" value={result.data.generation} />
            <Fact
              label="lastActivity"
              value={date(result.data.lastExternalActivityAt)}
            />
          </dl>
          <details className="rounded border border-gray-200 p-3 text-xs">
            <summary className="cursor-pointer font-semibold">
              {t("runtimeConfiguration")}
            </summary>
            {result.data.configuration ? (
              <dl className="mt-2 grid grid-cols-2 gap-2">
                <Fact
                  label="maximumRetries"
                  value={result.data.configuration.recoveryDeliveryMaxRetries}
                />
                <Fact
                  label="temporaryMinutes"
                  value={
                    result.data.configuration
                      .recoveryDeliveryTemporaryRetryDelayMinutes
                  }
                />
                <Fact
                  label="rateMinutes"
                  value={
                    result.data.configuration
                      .recoveryDeliveryRateLimitRetryDelayMinutes
                  }
                />
                <Fact
                  label="marketingMinutes"
                  value={
                    result.data.configuration
                      .recoveryDeliveryMarketingRetryDelayMinutes
                  }
                />
                <Fact
                  label="lifetimeDays"
                  value={result.data.configuration.checkoutRecoveryLifetimeDays}
                />
              </dl>
            ) : (
              <p className="text-gray-500">{t("configurationUnavailable")}</p>
            )}
          </details>
          {result.data.receiptHistoryTruncated ? (
            <p role="status" className="text-xs text-amber-800">
              {t("truncated")}
            </p>
          ) : null}
          <Slot
            label="initial"
            slot={result.data.projection.initial}
            attempts={result.data.attempts}
          />
          <Slot
            label="followUp"
            slot={result.data.projection.followUp}
            attempts={result.data.attempts}
          />
        </>
      )}
    </div>
  );
}
