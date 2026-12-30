import type { OperationalIncidentProviderResponse } from "@modainteract/moda-interact-shared/incidents";

export function OperationalIncidentResponse({
  response,
  capturedAt,
}: {
  response: OperationalIncidentProviderResponse;
  capturedAt: string;
}) {
  const fields = [
    ["Captured at", capturedAt],
    ["Operation", response.operation],
    ["Endpoint", response.endpoint],
    ["HTTP status", String(response.httpStatus)],
    ["Content type", response.contentType],
    ["Content encoding", response.contentEncoding],
    ["Provider request ID", response.providerRequestId],
  ];
  return (
    <section className="mb-4 space-y-3 rounded border p-3 text-sm">
      <h3 className="font-semibold">Captured provider response</h3>
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1">
        {fields
          .filter(([, value]) => value !== undefined)
          .map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="font-medium">{label}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
      </dl>
      {response.payload && (
        <div>
          <h4 className="font-medium">
            {response.payload.encoding === "base64"
              ? "Response body (base64)"
              : "Response body"}
          </h4>
          {response.payload.truncated && (
            <p className="text-gray-600">Only the captured prefix is shown.</p>
          )}
          <pre className="mt-1 max-h-96 overflow-auto whitespace-pre-wrap break-all rounded bg-gray-50 p-2">
            {response.payload.body}
          </pre>
        </div>
      )}
    </section>
  );
}
