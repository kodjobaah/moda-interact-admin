import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { PrismaClient } from "@prisma/client";
import { digest } from "./shopify-demo-media.mjs";
import { clean } from "./seed-shopify-demo-recovery.mjs";

const domain = "product-demo-plus.myshopify.com";
const demoEmail = "avery.takeover@example.invalid";
const fixturePrefix = "demo-takeover-v3-";
const windowMs = 24 * 60 * 60 * 1000;

const { values: { apply } } = parseArgs({ options: { apply: { type: "boolean" } } });
const db = new PrismaClient();

try {
  const result = await db.$transaction(async (tx) => {
    if (!apply) await tx.$executeRaw`SET TRANSACTION READ ONLY`;
    const shop = await tx.shop.findFirstOrThrow({
      where: { domain, platform: "SHOPIFY", status: "ACTIVE" },
      select: { id: true },
    });
    const source = await tx.checkoutRecovery.findFirstOrThrow({
      where: {
        id: "demo-rich-" + shop.id,
        shopId: shop.id,
        status: "EXPIRED",
        customer: { email: "avery.morgan@example.invalid" },
      },
      select: {
        currency: true,
        totalPrice: true,
        lineItems: true,
        conversation: {
          select: {
            messages: {
              where: {
                direction: "OUTBOUND",
                deliveryParts: { some: { state: "READ", providerAccountId: "demo_only" } },
              },
              orderBy: [{ createdAt: "asc" }, { id: "asc" }],
              select: {
                deliveryParts: {
                  where: { state: "READ", providerAccountId: "demo_only" },
                  orderBy: { ordinal: "asc" },
                  select: { role: true, payload: true },
                },
              },
            },
          },
        },
      },
    });
    const title = clean(source.lineItems?.[0]?.title, "Northline Supply");
    if (!title) throw new Error("The synthetic source has no basket product.");
    const productPart = source.conversation?.messages
      .flatMap((message) => message.deliveryParts)
      .find(({ payload }) => {
        const image = payload?.image;
        const product = payload?.kind === "COMPOSITE_IMAGE"
          ? image?.provenance?.product
          : payload?.kind === "IMAGE" ? image : null;
        return image?.publicUrl && product?.shopId === shop.id &&
          clean(payload.body, "Northline Supply").toLowerCase().includes(title.toLowerCase());
      });
    if (!productPart) throw new Error("No product photo matches the synthetic basket item.");
    const payload = {
      kind: productPart.payload.kind,
      image: productPart.payload.image,
      body: `Hi Avery! You left ${title} in your basket at Northline Supply. Here is a closer look. Can we help you decide?`,
    };
    const reply = "Thanks for the recommendation! Could someone help me check whether it is right for a beginner?";
    const now = new Date();
    const existing = await tx.checkoutRecovery.findFirst({
      where: {
        id: { startsWith: fixturePrefix },
        shopId: shop.id,
        status: "ENGAGED",
        customer: { email: demoEmail },
        conversation: {
          type: "RECOVERY",
          outcome: "IN_PROGRESS",
          controlMode: "AI",
          lastInboundAt: { gt: new Date(+now - windowMs + 60_000) },
        },
      },
      select: { id: true, conversation: { select: { lastInboundAt: true } } },
      orderBy: { createdAt: "desc" },
    });
    if (existing) {
      return { id: existing.id, expiresAt: new Date(+existing.conversation.lastInboundAt + windowMs) };
    }
    if (!apply) return null;

    const recoveryId = fixturePrefix + randomUUID();
    const outreachAt = new Date(+now - 2 * 60_000);
    const detectedAt = new Date(+now - 5 * 60_000);
    const customer = await tx.customer.create({
      data: {
        shopId: shop.id,
        firstName: "Avery",
        lastName: "Takeover",
        // Customer email is display-only in this fixture and has no routable phone.
        email: demoEmail,
      },
    });
    await tx.checkoutRecovery.create({
      data: {
        id: recoveryId,
        shopId: shop.id,
        customerId: customer.id,
        checkoutToken: recoveryId,
        status: "ENGAGED",
        currency: source.currency,
        totalPrice: source.totalPrice,
        lineItems: source.lineItems,
        detectedAt,
        createdAt: detectedAt,
        lastExternalActivityAt: now,
        messageSentAt: outreachAt,
        engagedAt: now,
      },
    });
    const conversation = await tx.conversation.create({
      data: {
        shopId: shop.id,
        customerId: customer.id,
        checkoutRecoveryId: recoveryId,
        type: "RECOVERY",
        controlMode: "AI",
        lastMessageAt: now,
        lastInboundAt: now,
      },
    });
    const outbound = await tx.conversationMessage.create({
      data: {
        conversationId: conversation.id,
        direction: "OUTBOUND",
        senderType: "AUTOMATION",
        status: "READ",
        content: payload.body,
        providerMessageId: recoveryId + "-outreach-demo",
        createdAt: outreachAt,
        sentAt: outreachAt,
        deliveredAt: outreachAt,
        readAt: now,
      },
    });
    await tx.conversationDeliveryPart.create({
      data: {
        messageId: outbound.id,
        ordinal: 0,
        role: productPart.role,
        payload,
        payloadDigest: digest(payload),
        sourceIdentity: { fixture: "shopify-takeover-demo", shopId: shop.id, messageId: outbound.id },
        state: "READ",
        providerAccountId: "demo_only",
        providerPhoneNumberId: "demo_only",
        providerDispatchKey: recoveryId + "-product-demo",
        providerMessageId: recoveryId + "-product-read",
        providerDispatchAdmittedAt: outreachAt,
        acknowledgedAt: outreachAt,
        deliveredAt: outreachAt,
        readAt: now,
        createdAt: outreachAt,
        deadlineAt: now,
      },
    });
    await tx.conversationMessage.create({
      data: {
        conversationId: conversation.id,
        direction: "INBOUND",
        senderType: "CUSTOMER",
        status: "DELIVERED",
        content: reply,
        // A synthetic inbound ID lets the detail page display its reply window.
        providerMessageId: recoveryId + "-inbound-demo",
        createdAt: now,
        deliveredAt: now,
      },
    });

    await tx.recoveryOutreachAttempt.create({
      data: {
        checkoutRecoveryId: recoveryId,
        sequence: 1,
        trigger: "INITIAL",
        status: "ENGAGED",
        recipient: "0",
        configuredOfferMode: "NONE",
        outboundMessageId: outbound.id,
        sentAt: outreachAt,
        customerRespondedAt: now,
        closedAt: now,
        createdAt: outreachAt,
      },
    });
    return { id: recoveryId, expiresAt: new Date(+now + windowMs) };
  }, { isolationLevel: "Serializable" });

  if (result) {
    console.log("Shopify Plus demo customer: Avery Takeover");
    console.log("Recovery:", result.id);
    console.log("Reply window closes:", result.expiresAt.toISOString());
  } else {
    console.log("Preview verified the synthetic source in", domain);
    console.log("Run with --apply to create Avery Takeover with a fresh reply window.");
  }
} catch (error) {
  console.error("Demo takeover fixture stopped.", error.code ?? error.errorCode ?? error.name);
  if (error.constructor === Error) console.error(error.message.slice(0, 200));
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
