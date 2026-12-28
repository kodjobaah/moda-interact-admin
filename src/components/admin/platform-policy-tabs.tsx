"use client";

import { useState, type ReactNode } from "react";

const tabs = [
  ["billing", "Recovery & billing"],
  ["deliveryContinuity", "Recovery delivery continuity"],
  ["commerce", "Commerce execution"],
  ["mcp", "MCP service"],
] as const;
type Tab = (typeof tabs)[number][0];

export function PlatformPolicyTabs({
  initialTab = "billing",
  billing,
  commerce,
  mcp,
  deliveryContinuity,
}: {
  initialTab?: Tab;
  billing: ReactNode;
  commerce: ReactNode;
  mcp: ReactNode;
  deliveryContinuity?: ReactNode;
}) {
  const [active, setActive] = useState<Tab>(initialTab);
  const panels: Record<Tab, ReactNode> = {
    billing,
    commerce,
    mcp,
    deliveryContinuity,
  };
  const visibleTabs = deliveryContinuity
    ? tabs
    : tabs.filter(([key]) => key !== "deliveryContinuity");
  return (
    <div className="space-y-5">
      <div
        role="tablist"
        aria-label="Platform policy sections"
        className="flex flex-wrap gap-2 border-b border-gray-200 pb-3"
      >
        {visibleTabs.map(([key, label], index) => (
          <button
            key={key}
            type="button"
            role="tab"
            id={`platform-policy-tab-${key}`}
            aria-controls={`platform-policy-panel-${key}`}
            aria-selected={active === key}
            tabIndex={active === key ? 0 : -1}
            onClick={() => setActive(key)}
            onKeyDown={(event) => {
              const last = visibleTabs.length - 1;
              let nextIndex: number;
              switch (event.key) {
                case "ArrowLeft":
                  nextIndex = index === 0 ? last : index - 1;
                  break;
                case "ArrowRight":
                  nextIndex = index === last ? 0 : index + 1;
                  break;
                case "Home":
                  nextIndex = 0;
                  break;
                case "End":
                  nextIndex = last;
                  break;
                default:
                  return;
              }
              const next = visibleTabs[nextIndex];
              if (!next) return;
              event.preventDefault();
              setActive(next[0]);
              event.currentTarget.parentElement
                ?.querySelector<HTMLButtonElement>(
                  `#platform-policy-tab-${next[0]}`,
                )
                ?.focus();
            }}
            className={`rounded-md px-4 py-2 text-sm font-semibold ${active === key ? "bg-[var(--brand-700)] text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {visibleTabs.map(([key]) => (
        <div
          key={key}
          role="tabpanel"
          id={`platform-policy-panel-${key}`}
          aria-labelledby={`platform-policy-tab-${key}`}
          hidden={active !== key}
        >
          {panels[key]}
        </div>
      ))}
    </div>
  );
}
