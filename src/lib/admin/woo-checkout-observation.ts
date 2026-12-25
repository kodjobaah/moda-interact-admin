import { createHash } from "node:crypto";

export type WooCheckoutReference = Readonly<{
  shopId: string;
  checkoutKey: string;
}>;

export type WooCheckoutObservation = WooCheckoutReference &
  (
    | { status: "recorded"; checked: boolean; observedAt: string }
    | { status: "missing" | "unavailable" }
  );

/** Read the same shop and checkout key used by the Moda API consent writer. */
export async function readWooCheckoutObservation(
  reference: WooCheckoutReference,
  get: (key: string) => Promise<string | null>,
): Promise<WooCheckoutObservation> {
  const { shopId, checkoutKey } = reference;
  const digest = createHash("sha256")
    .update(shopId)
    .update("\0")
    .update(checkoutKey)
    .digest("hex");
  try {
    const raw = await get(`woocommerce:checkout-consent:{${digest}}`);
    if (raw === null) return { ...reference, status: "missing" };
    if (raw.length > 1_024) return { ...reference, status: "unavailable" };
    const value: unknown = JSON.parse(raw);
    if (
      value &&
      typeof value === "object" &&
      "checked" in value &&
      typeof value.checked === "boolean" &&
      "occurredAt" in value &&
      typeof value.occurredAt === "string" &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.occurredAt) &&
      Number.isFinite(Date.parse(value.occurredAt)) &&
      new Date(value.occurredAt).toISOString() === value.occurredAt
    ) {
      return {
        ...reference,
        status: "recorded",
        checked: value.checked,
        observedAt: value.occurredAt,
      };
    }
  } catch {
    // Job details are still usable if Redis cannot supply the observation.
  }
  return { ...reference, status: "unavailable" };
}
