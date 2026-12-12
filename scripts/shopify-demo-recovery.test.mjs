import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {
  digestRecoveryCompositeProfile,
  digestRecoveryCompositeRenderIdentityV2,
} from "@modainteract/moda-interact-shared/commerce/presentation";
import { sha, makeMedia, origin, digest } from "./shopify-demo-media.mjs";
import { plan, clean, insert } from "./seed-shopify-demo-recovery.mjs";
test("clean contact information and links", () => {
  assert.equal(
    clean(
      "Hello demo strore plus scale\nuser@example.com +44 7575 123456\nVisit our shop: https://private.test",
      "Demo",
    ),
    "Hello Demo\n [removed]",
  );
});
test("two isolated demo histories, verified product and composite media", async () => {
  const profile = {
    schemaVersion: 1,
    fontId: "DEJAVU_SANS_2_37",
    canvasWidth: 1125,
    headerOnlyHeight: 300,
    withProductHeight: 900,
    logoLeft: 48,
    logoTop: 60,
    logoWidth: 180,
    logoHeight: 180,
    textLeft: 264,
    textTop: 24,
    textWidth: 813,
    textHeight: 252,
    fontSize: 44,
    textLineSpacingPt: 0,
    productLeft: 0,
    productTop: 300,
    productWidth: 1125,
    productHeight: 600,
  };
  const bytes = await sharp({
    create: { width: 1125, height: 600, channels: 3, background: "#004466" },
  })
    .jpeg()
    .toBuffer();
  const shopId = "source",
    pair = { productId: "30", variantId: null },
    product = {
      shopId,
      ...pair,
      platform: "SHOPIFY",
      contentSha256: sha(bytes),
    };
  const objectKey =
    "conversation-products/v1/" +
    sha(shopId) +
    "/" +
    digest(pair) +
    "/" +
    sha(bytes) +
    ".jpg";
  const single = {
    kind: "IMAGE",
    image: { ...product, objectKey, publicUrl: origin + "/" + objectKey },
  };
  const provenance = {
    schemaVersion: 2,
    shopId,
    logo: {
      origin: {
        kind: "SHOP_BRAND",
        shopId,
        shopDomain: "shop.example",
        role: "LOGO",
        sourceGeneration: 1,
        sourceFingerprint: "sha256:" + sha(bytes),
      },
      contentSha256: sha(bytes),
    },
    product,
    headerText: "Old shop",
    commonReferenceHash: sha("old"),
    layoutVersion: "RECOVERY_COMPOSITE_V2",
    rendererVersion: "RECOVERY_COMPOSITE_V2",
    profile,
    profileSha256: digestRecoveryCompositeProfile(profile, sha),
    fontResourceSha256: sha("font"),
    runtimeSha256: sha("runtime"),
  };
  const tenantSha256 = sha(shopId),
    renderIdentitySha256 = digestRecoveryCompositeRenderIdentityV2(
      provenance,
      sha,
    );
  const key =
    "conversation-composites/v2/" +
    tenantSha256 +
    "/" +
    renderIdentitySha256 +
    "/" +
    sha(bytes) +
    ".jpg";
  const composite = {
    kind: "COMPOSITE_IMAGE",
    image: {
      schemaVersion: 2,
      tenantSha256,
      renderIdentitySha256,
      provenance,
      publicOrigin: origin,
      publicUrl: origin + "/" + key,
      objectKey: key,
      contentSha256: sha(bytes),
      contentType: "image/jpeg",
      byteLength: bytes.length,
      width: 1125,
      height: 900,
    },
  };
  const now = new Date();
  const part = (payload, ordinal = 0) => ({
    ordinal,
    payload: { ...payload, body: "Product https://private.test" },
    role: "PRODUCT",
    state: "READ",
    acknowledgedAt: now,
    readAt: now,
  });
  const messages = Array.from({ length: 69 }, (_, i) => ({
    createdAt: now,
    contentType: "TEXT",
    content: i ? "How much?" : "moda.whatsapp.automated-template-parameters.v1",
    direction: i % 2 ? "INBOUND" : "OUTBOUND",
    senderType: i % 2 ? "CUSTOMER" : "AGENT",
    deliveryParts:
      !i || i % 2
        ? []
        : i === 2
          ? [part(single), part({ kind: "TEXT" }, 1)]
          : [part(i === 4 ? { kind: "TEXT" } : composite)],
  }));
  const r = {
    conversation: { messages },
    lineItems: [{ title: "Board", quantity: 1 }],
    detectedAt: now,
  };
  const plans = [],
    assets = new Map(),
    cache = new Map();
  for (const [id, name, initials] of [
    ["one", "Northline Supply", "NS"],
    ["two", "Sunday & Stem", "SS"],
  ]) {
    const shop = { id, domain: id + ".myshopify.com", name, initials };
    const render = await makeMedia(
      shop,
      shopId,
      assets,
      cache,
      async () => bytes,
    );
    await assert.rejects(
      render({ ...single, image: { ...single.image, shopId: "other" } }),
    );
    const p = await plan(r, shop, render);
    assert.equal(p.parts.length, 35);
    assert.equal(p.parts[3].payload.image.provenance.displayName, name);
    assert(!JSON.stringify(p).includes("private.test"));
    assert.equal(p.customer.email, "avery.morgan@example.invalid");
    assert.equal(p.recovery.status, "EXPIRED");
    plans.push(p);
  }
  assert.equal(assets.size, 4);
  assert.equal(cache.size, 1);
  assert.equal(
    new Set(plans.flatMap((p) => p.parts.map((d) => d.providerMessageId))).size,
    70,
  );
  const calls = [];
  const tx = Object.fromEntries(
    [
      "customer",
      "conversation",
      "checkoutRecovery",
      "conversationDeliveryPart",
      "conversationMessage",
      "recoveryOutreachAttempt",
    ].map((k) => [
      k,
      {
        create: () => calls.push(k),
        createMany: ({ data }) => ({ count: data.length }),
      },
    ]),
  );
  await insert(tx, plans);
  assert.equal(calls.length, 8);
  if (process.env.CHECK_SHOPIFY_PROJECTOR) {
    const { projectConversationDeliveryParts } =
      await import("../../moda-interact/app/services/recoveries/conversation-delivery-preview.server.ts");
    for (const p of plans) {
      assert.equal(
        projectConversationDeliveryParts(p.parts, p.customer.shopId).filter(
          (d) => d.imageUrl,
        ).length,
        33,
      );
      assert.equal(
        projectConversationDeliveryParts(p.parts, "wrong").filter(
          (d) => d.imageUrl,
        ).length,
        0,
      );
    }
  }
});
