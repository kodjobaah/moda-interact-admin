import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isDevelopmentAuthBypass } from "@/lib/auth/environment";
import { resolveAdminAuthCredentials } from "@/lib/auth/platform-auth-credentials";

// Development bypass may use an ephemeral key for outstanding edit forms.
const developmentKey = randomBytes(32);
const SCOPE_LIFETIME_MS = 8 * 60 * 60 * 1000;

type ShopScope = { shopId: string; adminId: string; expiresAt: number };

async function signature(payload: string) {
  const key = isDevelopmentAuthBypass()
    ? process.env.AUTH_SECRET?.trim() || developmentKey
    : (await resolveAdminAuthCredentials()).authSecret.trim();
  return createHmac("sha256", key)
    .update("arch038-live-shop-policy.v1:")
    .update(payload)
    .digest();
}

/** Mint only after the server has resolved the selected Tenant and authenticated the administrator. */
export async function issueLiveShopPolicyScope(
  shopId: string,
  adminId: string,
  now = Date.now(),
): Promise<string> {
  if (!shopId || !adminId)
    throw new Error("Merchant policy scope is unavailable.");
  const encoded = Buffer.from(
    JSON.stringify({
      shopId,
      adminId,
      expiresAt: now + SCOPE_LIFETIME_MS,
    } satisfies ShopScope),
  ).toString("base64url");
  const signed = await signature(encoded);
  return `${encoded}.${signed.toString("base64url")}`;
}

/** Fail closed on tampering, scope substitution, expiry, or a different authenticated Admin. */
export async function verifyLiveShopPolicyScope(
  token: unknown,
  adminId: string,
  now = Date.now(),
): Promise<string> {
  if (typeof token !== "string" || token.length > 4096)
    throw new Error("Merchant scope is invalid. Reload the selected tenant.");
  const pieces = token.split(".");
  if (pieces.length !== 2 || !pieces[0] || !pieces[1])
    throw new Error("Merchant scope is invalid. Reload the selected tenant.");
  const [encoded, supplied] = pieces as [string, string];
  const expected = await signature(encoded);
  const provided = Buffer.from(supplied, "base64url");
  if (
    provided.length !== expected.length ||
    !timingSafeEqual(expected, provided)
  ) {
    throw new Error("Merchant scope is invalid. Reload the selected tenant.");
  }
  let record: unknown;
  try {
    record = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  } catch {
    throw new Error("Merchant scope is invalid. Reload the selected tenant.");
  }
  if (!record || typeof record !== "object" || Array.isArray(record))
    throw new Error("Merchant scope is invalid. Reload the selected tenant.");
  const scope = record as Partial<ShopScope>;
  if (
    typeof scope.shopId !== "string" ||
    !scope.shopId ||
    scope.shopId.length > 128 ||
    scope.adminId !== adminId ||
    typeof scope.expiresAt !== "number" ||
    !Number.isSafeInteger(scope.expiresAt) ||
    scope.expiresAt <= now ||
    scope.expiresAt > now + SCOPE_LIFETIME_MS
  ) {
    throw new Error(
      "Merchant scope is invalid or expired. Reload the selected tenant.",
    );
  }
  return scope.shopId;
}
