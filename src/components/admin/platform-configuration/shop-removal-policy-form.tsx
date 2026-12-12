"use client";

import { useActionState, useState } from "react";
import { saveShopRemovalConfigurationAction } from "@/app/actions/platform-configuration";
import { tAdmin } from "@/i18n";
import type {
  SHOP_REMOVAL_FIELDS,
  ShopRemovalPolicyValues,
} from "@/lib/admin/platform-configuration/shop-removal";

export function ShopRemovalPolicyForm({
  fields,
  values,
  version,
}: {
  fields: typeof SHOP_REMOVAL_FIELDS;
  values: ShopRemovalPolicyValues;
  version: number;
}) {
  const [result, action, pending] = useActionState(
    saveShopRemovalConfigurationAction,
    null,
  );
  const [draft, setDraft] = useState({
    removalDelaySeconds: String(values.removalDelaySeconds),
    schedulerIntervalMinutes: String(values.schedulerIntervalMinutes),
  });
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
      <h2 className="text-lg font-semibold text-gray-900">
        {tAdmin("shopRemoval.title")}
      </h2>
      <p className="mt-1 text-sm text-gray-600">
        {tAdmin("shopRemoval.description")}
      </p>
      <form action={action} className="mt-5 space-y-4">
        <input
          type="hidden"
          name="expectedVersion"
          value={result?.ok ? result.version : version}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.map((field) => (
            <div key={field.name}>
              <label
                htmlFor={field.name}
                className="block text-sm font-semibold text-gray-900"
              >
                {tAdmin(`shopRemoval.${field.name}`)}
              </label>
              <input
                className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900"
                id={field.name}
                name={field.name}
                type="number"
                inputMode="numeric"
                min={field.min}
                max={field.max}
                step={1}
                required
                aria-describedby={`${field.name}-hint`}
                value={draft[field.name]}
                onChange={(event) => {
                  setDraft({
                    ...draft,
                    [field.name]: event.currentTarget.value,
                  });
                }}
              />
              <p
                className="mt-1 text-xs text-gray-600"
                id={`${field.name}-hint`}
              >
                {tAdmin("shopRemoval.range", {
                  min: field.min,
                  max: field.max,
                  defaultValue: field.defaultValue,
                })}
              </p>
            </div>
          ))}
        </div>
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-[var(--brand-800)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
        >
          {tAdmin(pending ? "shopRemoval.saving" : "shopRemoval.save")}
        </button>
        {result?.ok && (
          <p role="status" className="text-sm text-gray-700">
            {tAdmin("shopRemoval.saved")}
          </p>
        )}
        {result && !result.ok && (
          <p role="alert" className="text-sm text-red-700">
            {result.message}
          </p>
        )}
      </form>
    </section>
  );
}
