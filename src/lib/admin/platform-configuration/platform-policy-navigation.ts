import {
  RECOVERY_REPLY_EXECUTION_KEY,
  RECOVERY_REPLY_LAYOUTS_KEY,
} from "@modainteract/moda-interact-shared/commerce";
import { DELIVERY_CONTINUITY_KEY } from "./delivery-continuity-contract";

export const commercePolicySections = [
  {
    id: "recovery",
    label: "Recovery execution",
    key: "commerce.recoveryExecution",
  },
  {
    id: "replies",
    label: "Shopper replies",
    key: RECOVERY_REPLY_EXECUTION_KEY,
  },
  { id: "layouts", label: "Reply layouts", key: RECOVERY_REPLY_LAYOUTS_KEY },
  { id: "live", label: "LIVE budgets", key: null },
] as const;

export function platformPolicyHref(policyKey: string): string | undefined {
  if (policyKey === DELIVERY_CONTINUITY_KEY)
    return "/system-controls/platform-policy?section=deliveryContinuity";
  const section = commercePolicySections.find(({ key }) => key === policyKey);
  if (section)
    return `/system-controls/platform-policy?section=commerce&commerce=${section.id}`;
}
