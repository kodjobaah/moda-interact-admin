import type { ReactNode } from "react";
import Link from "next/link";
import { commercePolicySections } from "@/lib/admin/platform-configuration/platform-policy-navigation";

export function CommerceExecutionPolicyNavigation({
  selected,
  children,
}: {
  selected: (typeof commercePolicySections)[number]["id"];
  children: ReactNode;
}) {
  return (
    <div className="space-y-5">
      <nav
        aria-label="Commerce execution policies"
        className="flex flex-wrap gap-2 border-b border-gray-200 pb-3"
      >
        {commercePolicySections.map(({ id, label }) => (
          <Link
            key={id}
            href={`/system-controls/platform-policy?section=commerce&commerce=${id}`}
            aria-current={id === selected ? "page" : undefined}
            className={`rounded-md px-3 py-2 text-sm font-semibold ${id === selected ? "bg-[var(--brand-700)] text-white" : "bg-gray-100 text-gray-800 hover:bg-gray-200"}`}
          >
            {label}
          </Link>
        ))}
      </nav>
      {children}
    </div>
  );
}
