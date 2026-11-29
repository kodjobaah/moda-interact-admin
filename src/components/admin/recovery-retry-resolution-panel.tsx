"use client";

import { useActionState, useState } from "react";
import { adminI18n } from "@/i18n";
import { recordRecoveryRetryResolutionAction } from "@/app/actions/recovery-retry-resolutions";
import {
  canBulkRelease,
  type RetryResolutionActionState,
} from "@/lib/admin/recovery-retry-resolution-form";
import type { RetryResolutionRow } from "@/lib/admin/recovery-retry-resolution-reader";
import { RetryResolutionAudit } from "./recovery-retry-resolution-audit";

const t = (key: string) => adminI18n.t(`retryResolution.${key}`);
const date = (value: string | null) =>
  value
    ? new Date(value)
        .toISOString()
        .replace("T", " ")
        .replace(".000Z", " UTC")
        .replace("Z", " UTC")
    : "—";
const field =
  "mt-1 block w-full rounded-md border border-gray-300 bg-white p-2 text-sm";

export function RecoveryRetryResolutionPanel({
  rows,
  canMutate,
}: {
  rows: RetryResolutionRow[];
  canMutate: boolean;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [state, action, pending] = useActionState<
    RetryResolutionActionState,
    FormData
  >(recordRecoveryRetryResolutionAction, null);
  const selectedRows = rows.filter(
    (row) => selected.includes(row.id) && row.resolution,
  );
  const targets = selectedRows.map((row) => row.resolution!.target);
  const repairAllowed =
    canMutate &&
    selectedRows.length > 0 &&
    selectedRows.every((row) => row.resolution!.action === "repair") &&
    (targets.length === 1 || canBulkRelease(targets));
  const reviewAllowed =
    canMutate &&
    selectedRows.length === 1 &&
    selectedRows[0]!.resolution!.action === "review";
  const ready = repairAllowed || reviewAllowed;

  return (
    <form action={action} className="space-y-4">
      <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
        <table className="w-full min-w-[880px] text-left text-sm">
          <thead className="border-b border-gray-200 bg-gray-50 text-xs font-semibold text-gray-700">
            <tr>
              {[
                "select",
                "merchant",
                "failure",
                "policy",
                "retryDate",
                "audit",
              ].map((key) => (
                <th scope="col" key={key} className="p-3">
                  {t(key)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200">
            {rows.map((row) => (
              <tr key={row.id} className="align-top">
                <td className="p-3">
                  <input
                    type="checkbox"
                    aria-label={`${t("select")} ${row.id}`}
                    checked={selected.includes(row.id) && !!row.resolution}
                    disabled={!canMutate || !row.resolution || pending}
                    onChange={(event) =>
                      setSelected((previous) =>
                        event.target.checked
                          ? [...new Set([...previous, row.id])]
                          : previous.filter((id) => id !== row.id),
                      )
                    }
                  />
                </td>
                <td className="p-3">
                  <p className="font-medium break-all">{row.shopDomain}</p>
                  <p>{row.platform}</p>
                  <p className="mt-2 text-xs text-gray-500">
                    {t("recoveryId")}
                  </p>
                  <p className="break-all font-mono text-xs">
                    {row.recoveryId}
                  </p>
                  <p className="text-xs">
                    {row.recoveryStatus} · {t("generation")} {row.generation}
                  </p>
                </td>
                <td className="p-3">
                  <p className="font-medium">
                    {row.providerFailureCode ?? t("missingCode")}
                  </p>
                  <p className="text-xs">{date(row.failedAt)}</p>
                  <p className="mt-2 text-xs text-gray-500">{t("account")}</p>
                  <p className="break-all font-mono text-xs">
                    {row.providerAccountId ?? "—"}
                  </p>
                  <p className="text-xs text-gray-500">{t("sender")}</p>
                  <p className="break-all font-mono text-xs">
                    {row.providerPhoneNumberId ?? "—"}
                  </p>
                  <p className="mt-2 text-xs text-gray-500">{t("intentId")}</p>
                  <p className="break-all font-mono text-xs">{row.id}</p>
                  <p className="text-xs text-gray-500">{t("attemptId")}</p>
                  <p className="break-all font-mono text-xs">{row.attemptId}</p>
                  <p className="text-xs">
                    {row.trigger} · {t("sequence")} {row.sequence}
                  </p>
                </td>
                <td className="p-3">
                  <p className="font-medium">{row.policy}</p>
                  <p className="mt-1 text-xs text-gray-600">
                    {row.cancelledAt
                      ? `${t("cancelled")} ${date(row.cancelledAt)}`
                      : row.resolution
                        ? t("reviewable")
                        : t("noAction")}
                  </p>
                </td>
                <td className="p-3 whitespace-nowrap">
                  {date(row.notBeforeAt)}
                </td>
                <td className="p-3">
                  <RetryResolutionAudit row={row} />
                </td>
              </tr>
            ))}
            {!rows.length ? (
              <tr>
                <td colSpan={6} className="p-6 text-center text-gray-600">
                  {t("empty")}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {state ? (
        <div
          role={state.code === "RESULTS" ? "status" : "alert"}
          aria-live="polite"
          className="rounded-lg border border-gray-200 bg-white p-4 text-sm"
        >
          <p className="font-medium">{t(`result.${state.code}`)}</p>
          {state.results.length ? (
            <ul className="mt-2 space-y-1">
              {state.results.map((result) => (
                <li key={result.intentId} className="break-all">
                  <span className="font-mono text-xs">{result.intentId}</span> —{" "}
                  {t(`result.${result.code}`)}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {canMutate ? (
        <fieldset
          key={targets
            .map(
              (target) =>
                `${target.intentId}:${target.expectedIntentUpdatedAt}`,
            )
            .join("|")}
          disabled={pending}
          className="space-y-3 rounded-lg border border-gray-200 bg-white p-4"
        >
          <legend className="px-2 text-base font-semibold">
            {t("actionTitle")}
          </legend>
          <p className="text-sm text-gray-600">{t("bulkHelp")}</p>
          <p className="text-sm">
            {t("selected")} {targets.length}
          </p>
          {targets.length > 0 && !ready ? (
            <p role="alert" className="text-sm text-amber-800">
              {t("invalidSelection")}
            </p>
          ) : null}
          {targets.map((target) => (
            <input
              key={target.intentId}
              type="hidden"
              name="target"
              value={JSON.stringify(target)}
            />
          ))}
          <label className="block text-sm font-medium">
            {t("operation")}
            <select
              key={`${repairAllowed}:${reviewAllowed}`}
              name="operation"
              required
              defaultValue=""
              disabled={!ready || pending}
              className={field}
            >
              <option value="">{t("choose")}</option>
              {repairAllowed ? (
                <option value="REPAIR_VERIFIED">{t("repair")}</option>
              ) : null}
              {reviewAllowed ? (
                <>
                  <option value="REVIEW_TEMPORARY">{t("temporary")}</option>
                  <option value="REVIEW_TERMINAL">{t("terminal")}</option>
                </>
              ) : null}
            </select>
          </label>
          <label className="block text-sm font-medium">
            {t("evidence")}
            <input
              name="evidenceReference"
              maxLength={256}
              required
              className={field}
            />
          </label>
          <label className="block text-sm font-medium">
            {t("reason")}
            <textarea
              name="reason"
              maxLength={1000}
              required
              rows={3}
              className={field}
            />
          </label>
          <p className="text-xs text-gray-600">{t("sensitiveHelp")}</p>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              name="verified"
              value="yes"
              required
              className="mt-1"
            />
            {t("attestation")}
          </label>
          <button
            type="submit"
            disabled={!ready || pending}
            className="rounded-md bg-[var(--brand-700)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {t(pending ? "pending" : "submit")}
          </button>
        </fieldset>
      ) : (
        <p className="text-sm text-gray-600">{t("readOnly")}</p>
      )}
    </form>
  );
}
