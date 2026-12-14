// Seed display-only recovery history into the allowlisted demo stores.
import { PrismaClient } from "@prisma/client";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";
import { check, digest, makeMedia, publish } from "./shopify-demo-media.mjs";
const source = "demo-strore-plus-scale.myshopify.com";
const id = "cmxgnopoo003fqb168tdofvpm";
const destinations = [
  {
    domain: "product-demo-plus.myshopify.com",
    name: "Northline Supply",
    initials: "NS",
    logo: process.env.DEMO_PLUS_LOGO,
  },
  {
    domain: "product-demo-non-plus-z5z2onyk.myshopify.com",
    name: "Sunday & Stem",
    initials: "SS",
    logo: process.env.DEMO_NON_PLUS_LOGO,
  },
];
const wooDestination = {
  domain: "https://woo-test.modainteract.com",
  platform: "WOOCOMMERCE",
  name: "Moda Fashion",
  initials: "MF",
};
export function clean(text, name) {
  return String(text ?? "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/gu, "")
    .replace(
      /(?:visit our shop|return to your checkout|return to checkout)\s*:[\s\S]*$/i,
      "",
    )
    .replace(
      /(?:https?:\/\/|www\.)\S+|\S+@\S+|\S*myshopify\.com\S*|\S*(?:key|token|signature)=\S+/gi,
      "",
    )
    .replace(/\+?\d(?:[\s().-]*\d){7,}/g, "[removed]")
    .replace(
      /demo[- ]stro?re[- ]plus[- ]scale|demo[- ]store[- ]plus[- ]scale/gi,
      name,
    )
    .replace(/[_─—-]{5,}\s*$/u, "")
    .trim();
}
export async function plan(r, shop, imageFor) {
  const shopId = shop.id,
    base = "demo-rich-" + shopId;
  const customerId = base + "-customer",
    conversationId = base + "-conversation";
  const messages = [],
    parts = [];
  const cleanText = (t) => clean(t, shop.name);
  const records = r.conversation.messages;
  const first = records[0];
  check(
    first.direction === "OUTBOUND" &&
      first.content.includes("moda.whatsapp.automated-template-parameters.v1"),
    "Expected initial template first",
  );
  const item = r.lineItems[0];
  const title = cleanText(item.title);
  check(
    title && Number.isSafeInteger(item.quantity) && item.quantity > 0,
    "Basket item missing",
  );
  const basket = {
    title,
    quantity: item.quantity,
    variantTitle: cleanText(item.variantTitle) || null,
    price: item.price == null ? null : String(item.price),
  };
  if (/^https:\/\/cdn\.shopify\.com\/s\/files\//.test(item.imageUrl ?? ""))
    basket.imageUrl = item.imageUrl.split(/[?#]/)[0];
  for (const [i, m] of records.entries()) {
    const messageId = base + "-m" + String(i).padStart(3, "0");
    const outbound = m.direction === "OUTBOUND";
    check(i === 0 || m.contentType === "TEXT", "Unexpected non-text root");
    const bodies = [];
    for (const part of m.deliveryParts) {
      const { kind, body } = part.payload;
      check(
        outbound &&
          part.state === "READ" &&
          part.readAt &&
          ["TEXT", "IMAGE", "COMPOSITE_IMAGE"].includes(kind),
        "Unrecognised delivery part",
      );
      const payload = { kind, body: cleanText(body) };
      if (kind !== "TEXT") payload.image = await imageFor(part.payload);
      bodies.push(payload.body);
      const partId = messageId + "-p" + part.ordinal;
      parts.push({
        id: partId,
        messageId,
        ordinal: part.ordinal,
        role: part.role,
        payload,
        payloadDigest: digest(payload),
        sourceIdentity: {
          fixture:
            shop.platform === "WOOCOMMERCE"
              ? "woocommerce-product-demo"
              : "shopify-product-demo",
          shopId,
          messageId,
        },
        state: "READ",
        providerAccountId: "demo_only",
        providerPhoneNumberId: "demo_only",
        providerDispatchKey: partId + "-dispatch",
        providerMessageId: partId + "-read",
        providerDispatchAdmittedAt: m.createdAt,
        acknowledgedAt: part.acknowledgedAt,
        deliveredAt: part.deliveredAt,
        readAt: part.readAt,
        createdAt: m.createdAt,
        deadlineAt: part.readAt,
      });
    }
    const content =
      i === 0
        ? `Hi Avery, you left ${title} in your basket at ${shop.name}. Can I help with any questions?`
        : bodies.filter(Boolean).join("\n") ||
          cleanText(m.content) ||
          "Product details";
    check(
      !content.includes("moda.whatsapp.") && !content.startsWith("{"),
      "Unexpected structured message",
    );
    messages.push({
      id: messageId,
      conversationId,
      direction: m.direction,
      senderType: m.senderType,
      status: outbound ? "READ" : "DELIVERED",
      content,
      createdAt: m.createdAt,
      sentAt: m.sentAt,
      deliveredAt: m.deliveredAt,
      readAt: m.readAt,
    });
  }
  check(
    messages.length === 69 &&
      parts.length === 35 &&
      parts.filter((p) => p.payload.image).length === 33,
    "Source no longer matches inspected history",
  );
  const inbound = messages.filter((m) => m.direction === "INBOUND");
  const last = messages.at(-1).createdAt;
  const sent = first.sentAt || first.createdAt;
  const end = new Date(Math.max(+last, ...parts.map((p) => +p.readAt)) + 60000);
  return {
    customer: {
      id: customerId,
      shopId,
      firstName: "Avery",
      lastName: "Morgan",
      email: "avery.morgan@example.invalid",
      createdAt: r.detectedAt,
    },
    recovery: {
      id: base,
      shopId,
      customerId,
      checkoutToken: base + "-token",
      status: "EXPIRED",
      currency: r.currency,
      totalPrice: r.totalPrice,
      lineItems: [basket],
      detectedAt: r.detectedAt,
      createdAt: r.detectedAt,
      lastExternalActivityAt: last,
      messageSentAt: sent,
      engagedAt: inbound[0].createdAt,
      expiredAt: end,
    },
    conversation: {
      id: conversationId,
      shopId,
      customerId,
      checkoutRecoveryId: base,
      type: "RECOVERY",
      outcome: "EXPIRED",
      createdAt: r.detectedAt,
      lastMessageAt: last,
      lastInboundAt: inbound.at(-1).createdAt,
    },
    messages,
    parts,
    attempt: {
      id: base + "-initial",
      checkoutRecoveryId: base,
      sequence: 1,
      trigger: "INITIAL",
      status: "ENGAGED",
      recipient: "0",
      configuredOfferMode: "NONE",
      outboundMessageId: messages[0].id,
      sentAt: sent,
      customerRespondedAt: inbound[0].createdAt,
      closedAt: end,
      createdAt: first.createdAt,
    },
  };
}

async function load(tx, woocommerce) {
  const shops = [];
  for (const spec of woocommerce ? [wooDestination] : destinations) {
    const s = await tx.shop.findFirstOrThrow({
      where: woocommerce
        ? {
            platform: "WOOCOMMERCE",
            status: "ACTIVE",
            wooCommerceInstallation: {
              canonicalSiteUrl: spec.domain,
              status: "ACTIVE",
            },
          }
        : { domain: spec.domain, platform: "SHOPIFY", status: "ACTIVE" },
      select: {
        id: true,
        domain: true,
        _count: { select: { recoveries: true } },
      },
    });
    if (woocommerce) {
      const fixture = await tx.checkoutRecovery.findUnique({
        where: { id: "demo-rich-" + s.id },
        select: { id: true },
      });
      check(
        !fixture,
        "The Moda Fashion fixture already exists: " + fixture?.id,
      );
    } else {
      check(
        s._count.recoveries === 0,
        "Destination already contains recoveries. No overwrite allowed: " +
          spec.domain,
      );
    }
    shops.push({ ...spec, domain: s.domain, id: s.id });
  }
  const r = await tx.checkoutRecovery.findFirstOrThrow({
    where: { id, shop: { domain: source, platform: "SHOPIFY" } },
    select: {
      shopId: true,
      lineItems: true,
      currency: true,
      totalPrice: true,
      detectedAt: true,
      conversation: {
        select: {
          shopId: true,
          messages: {
            orderBy: [{ createdAt: "asc" }, { id: "asc" }],
            select: {
              content: true,
              contentType: true,
              direction: true,
              senderType: true,
              createdAt: true,
              sentAt: true,
              deliveredAt: true,
              readAt: true,
              deliveryParts: {
                orderBy: { ordinal: "asc" },
                select: {
                  ordinal: true,
                  role: true,
                  payload: true,
                  state: true,
                  acknowledgedAt: true,
                  deliveredAt: true,
                  readAt: true,
                },
              },
            },
          },
        },
      },
    },
  });
  check(
    r.conversation?.shopId === r.shopId && r.lineItems?.length === 1,
    "Source mismatch",
  );
  return { shops, r };
}

export async function insert(tx, plans) {
  for (const p of plans) {
    await tx.customer.create({ data: p.customer });
    await tx.checkoutRecovery.create({ data: p.recovery });
    await tx.conversation.create({ data: p.conversation });
    const m = await tx.conversationMessage.createMany({ data: p.messages });
    const d = await tx.conversationDeliveryPart.createMany({ data: p.parts });
    check(m.count === 69 && d.count === 35, "Unexpected fixture counts");
    await tx.recoveryOutreachAttempt.create({ data: p.attempt });
  }
}
async function main(db) {
  const {
    values: { apply, woocommerce },
  } = parseArgs({
    options: { apply: { type: "string" }, woocommerce: { type: "boolean" } },
  });
  const snapshot = await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return load(tx, woocommerce);
    },
    { isolationLevel: "RepeatableRead", timeout: 45000 },
  );
  const { shops, r } = snapshot;
  const assets = new Map(),
    cache = new Map(),
    plans = [];
  for (const shop of shops) {
    console.log(
      "Preparing",
      shop.name,
      shop.logo ? "with supplied logo" : "with demo monogram",
    );
    plans.push(
      await plan(r, shop, await makeMedia(shop, r.shopId, assets, cache)),
    );
  }
  const fingerprint = digest(JSON.parse(JSON.stringify(plans))).slice(0, 20);
  console.log(
    "Per store: 69 messages, 35 delivery parts, 33 images. Unique media objects:",
    assets.size,
  );
  if (apply === undefined) {
    if (woocommerce) {
      console.log("Preview only. No data or media written.");
      console.log(
        "node scripts/seed-shopify-demo-recovery.mjs --woocommerce --apply " +
          fingerprint,
      );
      return;
    }
    console.log(
      "Local review only. Check all text for private information before applying. Do not share this transcript.",
    );
    for (const p of plans) {
      console.log(
        p.customer.firstName,
        p.customer.lastName,
        p.recovery.lineItems,
      );
      for (const m of p.messages)
        console.log(m.senderType, JSON.stringify(m.content));
    }
    console.log("No changes made. If both previews are safe, run:");
    console.log(
      "node scripts/seed-shopify-demo-recovery.mjs --apply " + fingerprint,
    );
    return;
  }
  check(apply === fingerprint, "Preview changed. Run again without --apply.");
  await publish(assets, shops);
  await db.$transaction(
    async (tx) => {
      const fresh = await load(tx, woocommerce);
      check(
        JSON.stringify(fresh) === JSON.stringify(snapshot),
        "Stores or source changed. Review again.",
      );
      await insert(tx, plans);
    },
    { isolationLevel: "Serializable", timeout: 60000 },
  );
  for (const p of plans) {
    console.log("Saved Avery Morgan demo recovery:", p.recovery.id);
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const db = new PrismaClient();
  try {
    await main(db);
  } catch (e) {
    console.error(
      "Demo import stopped:",
      e.code || e.errorCode || e.name,
      e.constructor === Error ? e.message.slice(0, 180) : "",
    );
    process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}
