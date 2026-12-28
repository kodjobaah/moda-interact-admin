"use client";

import type { McpExecutionLimits } from "@/lib/admin/mcp-execution-policy";

type Key = keyof McpExecutionLimits;
export type FieldValues = Record<Key, string>;
const FIELDS: { key: Key; title: string; help: string }[] = [
  {
    key: "toolDeadlineMs",
    title: "Tool deadline (milliseconds)",
    help: "Maximum total time allowed for a single tool execution, including provider operations.",
  },
  {
    key: "providerResponseTimeoutMs",
    title: "Provider response timeout (milliseconds)",
    help: "Maximum time for one provider response. The total tool deadline can end the request sooner.",
  },
  {
    key: "maxProviderRequests",
    title: "Maximum provider requests",
    help: "Maximum external provider requests permitted for one tool execution.",
  },
  {
    key: "maxResponseBytes",
    title: "Maximum response bytes",
    help: "Maximum serialized response size allowed for a tool result.",
  },
];

export function McpExecutionPolicyFields({
  values,
  onChange,
  disabled,
}: {
  values: FieldValues;
  onChange: (key: Key, value: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {FIELDS.map((field) => (
        <label
          key={field.key}
          className="block text-sm font-medium text-gray-800"
        >
          {field.title}
          <input
            name={field.key}
            type="number"
            required
            step="1"
            value={values[field.key]}
            onChange={(event) => onChange(field.key, event.target.value)}
            disabled={disabled}
            aria-describedby={`${field.key}-help`}
            className="mt-1 w-full rounded-md border border-gray-300 bg-white p-2 text-sm"
          />
          <span
            id={`${field.key}-help`}
            className="mt-1 block text-xs font-normal leading-5 text-gray-500"
          >
            {field.help}
          </span>
        </label>
      ))}
    </div>
  );
}
