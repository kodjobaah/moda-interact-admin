import Link from "next/link";
import { tAdmin } from "@/i18n";
import {
  SHOP_REMOVAL_KEY,
  type ShopRemovalStatusRow,
} from "@/lib/admin/platform-configuration/shop-removal";

const columns = [
  "shop",
  "status",
  "generation",
  "due",
  "deadline",
  "attempt",
  "failure",
  "completed",
];

const dateFormatter = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});

function StatusTime({ value }: { value: Date | null }) {
  return value ? (
    <time dateTime={value.toISOString()}>{dateFormatter.format(value)}</time>
  ) : (
    "—"
  );
}

export function ShopRemovalStatus({
  entries,
  nextCursor,
}: {
  entries: readonly ShopRemovalStatusRow[];
  nextCursor: string | null;
}) {
  return (
    <section
      className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm"
      aria-labelledby="shop-removal-status-title"
    >
      <h2
        id="shop-removal-status-title"
        className="text-lg font-semibold text-gray-900"
      >
        {tAdmin("shopRemoval.history")}
      </h2>
      <p className="mt-1 text-sm text-gray-600">
        {tAdmin("shopRemoval.historyHint")}
      </p>
      {entries.length ? (
        <div className="mt-4 overflow-x-auto">
          <table
            className="w-full border-collapse text-left text-sm text-gray-900"
            aria-labelledby="shop-removal-status-title"
          >
            <thead className="border-b border-gray-200 text-xs text-gray-600">
              <tr>
                {columns.map((column) => (
                  <th
                    key={column}
                    scope="col"
                    className="px-2 py-2 font-semibold"
                  >
                    {tAdmin(`shopRemoval.column.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr
                  key={entry.id}
                  className="border-b border-gray-100 align-top"
                >
                  <th scope="row" className="break-all px-2 py-3 font-medium">
                    {entry.shopDomain}
                  </th>
                  <td className="px-2 py-3">
                    {tAdmin(`shopRemoval.status.${entry.status}`)}
                  </td>
                  <td className="px-2 py-3">{entry.installationGeneration}</td>
                  <td className="px-2 py-3">
                    <StatusTime value={entry.removalDueAt} />
                  </td>
                  <td className="px-2 py-3">
                    <StatusTime value={entry.removalDeadlineAt} />
                  </td>
                  <td className="px-2 py-3">
                    {entry.lastAttempt
                      ? tAdmin(`shopRemoval.event.${entry.lastAttempt}`)
                      : "—"}
                  </td>
                  <td className="break-all px-2 py-3 font-mono text-xs">
                    {entry.lastFailureCode ?? "—"}
                  </td>
                  <td className="px-2 py-3">
                    <StatusTime value={entry.lastRemovalCompletedAt} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-4 text-sm text-gray-500">
          {tAdmin("shopRemoval.empty")}
        </p>
      )}
      {nextCursor && (
        <Link
          className="mt-4 inline-block text-sm underline"
          href={`/system-controls/platform-configuration?key=${SHOP_REMOVAL_KEY}&statusCursor=${encodeURIComponent(nextCursor)}`}
        >
          {tAdmin("shopRemoval.older")}
        </Link>
      )}
    </section>
  );
}
