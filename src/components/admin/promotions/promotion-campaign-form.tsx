"use client";

import { useEffect, useRef, useState } from "react";
import type { BillingPlanKind, PromotionEligibilityType } from "@prisma/client";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";
import { MODA_SUPPORTED_LANGUAGE_TAGS } from "@modainteract/moda-interact-shared/internationalization";
import { mutatePromotionCampaignAction } from "@/app/actions/promotions";
import type { PromotionCampaignRow } from "@/lib/admin/promotions/campaigns";
import {
  PROMOTION_SCOPES,
  type PromotionScope,
} from "@/lib/admin/promotions/validation";

const inputClass =
  "w-full rounded-md border border-gray-300 bg-white p-2 text-sm outline-none focus:border-[var(--brand-500)] focus:ring-2 focus:ring-[var(--brand-200)]";

function localDateTime(value?: Date): string {
  if (!value) return "";
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

function PromotionCampaignSubmitButton({
  isUpdate,
  disabled,
}: {
  isUpdate: boolean;
  disabled: boolean;
}) {
  const { pending } = useFormStatus();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const wasPendingRef = useRef(false);

  useEffect(() => {
    if (wasPendingRef.current && !pending) {
      const form = buttonRef.current?.form;
      if (form) delete form.dataset.submitting;
    }
    wasPendingRef.current = pending;
  }, [pending]);

  return (
    <button
      ref={buttonRef}
      type="submit"
      disabled={pending || disabled}
      className="rounded-md bg-[var(--brand-700)] px-4 py-2 text-sm font-semibold text-white hover:bg-[var(--brand-800)] disabled:cursor-not-allowed disabled:opacity-50"
    >
      {pending
        ? isUpdate
          ? "Saving…"
          : "Creating…"
        : isUpdate
          ? "Save draft"
          : "Create draft"}
    </button>
  );
}

export function PromotionCampaignForm({
  campaign,
  plans,
  shops,
}: {
  campaign?: PromotionCampaignRow;
  plans: {
    id: string;
    name: string;
    shopifyPlanHandle: string;
    kind: BillingPlanKind;
  }[];
  shops: { id: string; domain: string }[];
}) {
  const persistedEnglishTitle = campaign?.englishMerchantTitle ?? "";
  const persistedEnglishDescription =
    campaign?.englishMerchantDescription ?? "";
  const [scope, setScope] = useState<PromotionScope>(
    campaign?.scope ?? "GLOBAL",
  );
  const [eligibilityType, setEligibilityType] =
    useState<PromotionEligibilityType>(campaign?.eligibilityType ?? "STANDARD");
  const [name, setName] = useState(campaign?.name ?? "");
  const [merchantTitle, setMerchantTitle] = useState(persistedEnglishTitle);
  const [merchantDescription, setMerchantDescription] = useState(
    persistedEnglishDescription,
  );
  const editable = !campaign || campaign.status === "DRAFT";
  const translationSourceReady = Boolean(
    name.trim() && merchantTitle.trim() && merchantDescription.trim(),
  );
  const localesTotal = MODA_SUPPORTED_LANGUAGE_TAGS.length;
  const translationsPending =
    editable &&
    (campaign?.translationRunStatus === "PENDING" ||
      campaign?.translationRunStatus === "PROCESSING" ||
      campaign?.translationRunStatus === "READY_TO_APPLY");
  const translationsFailed =
    campaign?.translationRunStatus === "FAILED" ||
    campaign?.translationRunStatus === "STALE";
  const englishChanged = Boolean(
    campaign &&
    (merchantTitle.trim() !== persistedEnglishTitle ||
      merchantDescription.trim() !== persistedEnglishDescription),
  );
  const router = useRouter();
  useEffect(() => {
    if (!translationsPending) return;
    const refresh = window.setInterval(() => {
      if (!document.hidden) router.refresh();
    }, 8000);
    return () => window.clearInterval(refresh);
  }, [router, translationsPending]);

  return (
    <form
      action={mutatePromotionCampaignAction}
      className="space-y-4"
      onSubmitCapture={(event) => {
        const form = event.currentTarget;
        if (!translationSourceReady) {
          event.preventDefault();
          return;
        }
        if (form.dataset.submitting === "true") {
          event.preventDefault();
          return;
        }
        form.dataset.submitting = "true";
      }}
    >
      <input
        type="hidden"
        name="intent"
        value={campaign ? "update" : "create"}
      />
      {campaign ? <input type="hidden" name="id" value={campaign.id} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-medium text-gray-700 sm:col-span-2">
          Internal campaign name
          <input
            className={inputClass}
            name="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            readOnly={!editable}
            required
            maxLength={255}
          />
          <span className="mt-1 block text-xs font-normal text-gray-500">
            Only administrators see this name.
          </span>
        </label>
        <label className="text-sm font-medium text-gray-700 sm:col-span-2">
          English merchant title
          <input
            className={inputClass}
            name="merchantTitle"
            value={merchantTitle}
            onChange={(event) => setMerchantTitle(event.target.value)}
            readOnly={!editable}
            required
            maxLength={255}
          />
        </label>
        <label className="text-sm font-medium text-gray-700 sm:col-span-2">
          English merchant description
          <textarea
            className={inputClass}
            name="merchantDescription"
            value={merchantDescription}
            onChange={(event) => setMerchantDescription(event.target.value)}
            readOnly={!editable}
            rows={3}
            required
            maxLength={10000}
          />
        </label>
        <label className="text-sm font-medium text-gray-700">
          Scope
          <select
            className={inputClass}
            name="scope"
            value={scope}
            onChange={(event) => {
              const selectedScope = event.target.value as PromotionScope;
              setScope(selectedScope);
              if (selectedScope !== "PLAN") setEligibilityType("STANDARD");
            }}
            disabled={!editable}
          >
            {PROMOTION_SCOPES.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium text-gray-700">
          Promotion type
          <select
            className={inputClass}
            name="eligibilityType"
            value={eligibilityType}
            onChange={(event) =>
              setEligibilityType(event.target.value as PromotionEligibilityType)
            }
            disabled={!editable}
          >
            <option value="STANDARD">Standard</option>
            <option
              value="FIRST_PAID_BILLING_CYCLE"
              disabled={scope !== "PLAN"}
            >
              First paid billing cycle
            </option>
          </select>
          {eligibilityType === "FIRST_PAID_BILLING_CYCLE" ? (
            <span className="mt-1 block font-normal">
              Each eligible store can claim once. The credits expire when its
              first paid cycle ends.
            </span>
          ) : null}
        </label>
        <label className="text-sm font-medium text-gray-700">
          Recovery credits
          <input
            className={inputClass}
            name="quantity"
            type="number"
            min="1"
            max="1000000"
            defaultValue={campaign?.quantity ?? 1}
            readOnly={!editable}
            required
          />
        </label>
        <label className="text-sm font-medium text-gray-700">
          Target billing plan
          <select
            className={inputClass}
            name="targetPlanId"
            defaultValue={campaign?.targetPlanId ?? ""}
            disabled={scope !== "PLAN" || !editable}
            required={scope === "PLAN" && editable}
          >
            <option value="">Select a plan</option>
            {plans.map((plan) => (
              <option
                key={plan.id}
                value={plan.id}
                disabled={
                  eligibilityType === "FIRST_PAID_BILLING_CYCLE" &&
                  plan.kind !== "PAID_METERED"
                }
              >
                {plan.name} ({plan.shopifyPlanHandle})
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium text-gray-700">
          Target shop
          <select
            className={inputClass}
            name="targetShopId"
            defaultValue={campaign?.targetShopId ?? ""}
            disabled={scope !== "SHOP" || !editable}
          >
            <option value="">Select a shop</option>
            {shops.map((shop) => (
              <option key={shop.id} value={shop.id}>
                {shop.domain}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm font-medium text-gray-700">
          Starts at
          <input
            className={inputClass}
            name="startsAt"
            type="datetime-local"
            defaultValue={localDateTime(campaign?.startsAt)}
            readOnly={!editable}
            required
          />
        </label>
        <label className="text-sm font-medium text-gray-700">
          {eligibilityType === "FIRST_PAID_BILLING_CYCLE"
            ? "Claims close at"
            : "Expires at"}
          <input
            className={inputClass}
            name="expiresAt"
            type="datetime-local"
            defaultValue={localDateTime(campaign?.expiresAt)}
            readOnly={!editable}
            required
          />
        </label>
      </div>
      {editable ? (
        <>
          <section
            className="space-y-1 rounded-md border bg-gray-50 p-4 text-sm"
            role="status"
          >
            <h3 className="font-semibold">Translations</h3>
            {englishChanged || !campaign ? (
              <p>
                Saving the English copy generates translations automatically.
                You can activate the campaign when all {localesTotal} languages
                are ready.
              </p>
            ) : translationsPending ? (
              <p>
                {campaign.translationCount} / {localesTotal} languages ready.
                Translations are in progress.
              </p>
            ) : translationsFailed ? (
              <p>Translation failed. Save the draft again to retry.</p>
            ) : campaign.translationCount === localesTotal ? (
              <p>All {localesTotal} languages are ready.</p>
            ) : (
              <p>Save this draft to generate the remaining translations.</p>
            )}
          </section>
          <PromotionCampaignSubmitButton
            isUpdate={Boolean(campaign)}
            disabled={!translationSourceReady}
          />
        </>
      ) : (
        <p className="text-sm text-gray-600">
          Activated campaign terms are immutable. Create a new campaign for a
          materially different offer.
        </p>
      )}
    </form>
  );
}
