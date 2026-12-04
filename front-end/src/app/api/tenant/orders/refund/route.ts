import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { canAccessPermission } from "@/core/tenancy/scope";
import { createStripeRefund } from "@/lib/server/stripe-payments";
import { createRazorpayRefund } from "@/lib/server/razorpay-payments";
import { createPhonePeRefund } from "@/lib/server/phonepe-payments";
import { createRateLimitKey, isSameOrigin } from "@/lib/server/http";
import { getPlatformStore, getSecretVault } from "@/lib/server/platform";
import { getTenantPortalSession } from "@/lib/server/session";
import {
  isDemoCheckoutSession,
  isLocalDemoCheckoutEnabled,
} from "@/lib/server/demo-checkout";
import { createTenantCatalogAdapter } from "@/adapters/data/rest/tenant-catalog";
import { createTenantOrderAdapter } from "@/adapters/data/rest/tenant-orders";
import { emitTenantWebhook } from "@/lib/server/tenant-webhooks";

const RefundOrderSchema = z
  .object({ orderId: z.string().regex(/^ORD-[A-Fa-f0-9-]{36}$/) })
  .strict();

export async function POST(request: Request) {
  const session = await getTenantPortalSession();
  if (!session || session.scope.kind !== "tenant") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "refunds:write")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const parsed = RefundOrderSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  const store = getPlatformStore();
  const allowed = await store.consumeRateLimit({
    key: createRateLimitKey(request, "tenant-order-refund", session.userId),
    limit: 10,
    windowMs: 15 * 60 * 1000,
    now: Date.now(),
  });
  if (!allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const tenantOrders = await store.listTenantOrders(session.scope.id);
  const platformOrder = tenantOrders.find(
    (order) => order.id === parsed.data.orderId,
  );
  if (!platformOrder) {
    return NextResponse.json({ error: "order_not_found" }, { status: 404 });
  }
  if (
    !["stripe", "razorpay", "phonepe"].includes(platformOrder.paymentMethod) ||
    platformOrder.paymentStatus !== "paid" ||
    (platformOrder.paymentMethod === "phonepe"
      ? !platformOrder.paymentSessionId
      : !platformOrder.paymentIntentId)
  ) {
    return NextResponse.json(
      { error: "order_not_refundable" },
      { status: 409 },
    );
  }
  if (
    ["stripe", "razorpay", "phonepe"].includes(platformOrder.paymentMethod) &&
    (platformOrder.refundedAmount ?? 0) >= platformOrder.total
  ) {
    return NextResponse.json(
      { error: "order_not_refundable" },
      { status: 409 },
    );
  }

  if (
    platformOrder.paymentMethod === "phonepe" &&
    platformOrder.paymentSessionId &&
    isDemoCheckoutSession(platformOrder.paymentSessionId) &&
    isLocalDemoCheckoutEnabled(request.headers.get("host"))
  ) {
    const refundId = `demo-refund-${randomUUID()}`;
    const refunded = await store.updateCustomerOrderPayment({
      tenantId: platformOrder.tenantId,
      customerId: platformOrder.customerId,
      orderId: platformOrder.id,
      sessionId: platformOrder.paymentSessionId,
      status: "refunded",
      refundedAmount: platformOrder.total,
      refundIds: [...(platformOrder.refundIds ?? []), refundId].slice(-100),
    });
    if (!refunded) {
      return NextResponse.json(
        { error: "refund_update_conflict" },
        { status: 409 },
      );
    }
    if (platformOrder.items.some((item) => item.inventoryTracked)) {
      const catalog = await createTenantCatalogAdapter(
        platformOrder.tenantId,
        session.scope.hostId,
      );
      await catalog.restoreInventory(
        `${platformOrder.id}-${platformOrder.paymentAttempt}`,
      );
    }
    if (platformOrder.discountCode) {
      await store.cancelDiscountRedemption(
        platformOrder.tenantId,
        platformOrder.id,
      );
    }
    const tenantOrders = await createTenantOrderAdapter(
      platformOrder.tenantId,
      session.scope.hostId,
    );
    await tenantOrders.updateOrderStatus(platformOrder.id, "Cancelled");
    await store.updateCustomerOrderStatus({
      tenantId: platformOrder.tenantId,
      orderId: platformOrder.id,
      status: "Cancelled",
    });
    await store.appendAuditEvent({
      id: randomUUID(),
      actorId: session.userId,
      scope: session.scope,
      action: "tenant.order.refunded",
      resourceType: "customer_order",
      resourceId: platformOrder.id,
      createdAt: new Date().toISOString(),
    });
    return NextResponse.json({
      refund: { id: refundId, status: "processed" },
    });
  }

  try {
    let refund: { id: string; status: string };
    if (platformOrder.paymentMethod === "razorpay") {
      const razorpayRefund = await createRazorpayRefund({
        order: platformOrder,
        paymentIntentId: platformOrder.paymentIntentId!,
      });
      if (!razorpayRefund.id) throw new Error("Razorpay refund failed");
      refund = {
        id: razorpayRefund.id,
        status: razorpayRefund.status ?? "requested",
      };
    } else if (platformOrder.paymentMethod === "phonepe") {
      const settings = await store.getTenantStoreSettings(
        session.scope.id,
        session.scope.hostId,
        "",
      );
      const config = settings.payments.phonepeConfig;
      if (!config) {
        return NextResponse.json(
          { error: "payment_not_configured" },
          { status: 503 },
        );
      }
      const secret = await getSecretVault().getSecret(config.credentialsRef);
      const parsedSecret = JSON.parse(secret) as {
        saltKey?: string;
        saltIndex?: number;
      };
      if (!parsedSecret.saltKey || parsedSecret.saltIndex === undefined) {
        return NextResponse.json(
          { error: "payment_not_configured" },
          { status: 503 },
        );
      }
      const phonepeRefund = await createPhonePeRefund({
        order: platformOrder,
        merchantId: config.merchantId,
        merchantTransactionId: platformOrder.paymentSessionId!,
        saltKey: parsedSecret.saltKey,
        saltIndex: parsedSecret.saltIndex,
        mode: config.mode,
      });
      refund = {
        id: phonepeRefund.merchantRefundId,
        status: "requested",
      };
    } else {
      const settings = await store.getTenantStoreSettings(
        session.scope.id,
        session.scope.hostId,
        "",
      );
      const connectedAccountId =
        settings.payments.stripeConnectConfig?.accountId;
      const stripeRefund = await createStripeRefund({
        order: platformOrder,
        paymentIntentId: platformOrder.paymentIntentId!,
        ...(connectedAccountId ? { connectedAccountId } : {}),
      });
      if (!stripeRefund.id) throw new Error("Stripe refund failed");
      refund = {
        id: stripeRefund.id,
        status: stripeRefund.status ?? "requested",
      };
    }
    await emitTenantWebhook({
      tenantId: platformOrder.tenantId,
      hostId: session.scope.hostId,
      event: "payment.updated",
      data: {
        orderId: platformOrder.id,
        paymentStatus: platformOrder.paymentStatus,
        refundedAmount: platformOrder.refundedAmount ?? 0,
        refundId: refund.id,
        refundStatus: refund.status,
      },
    });
    await store.appendAuditEvent({
      id: randomUUID(),
      actorId: session.userId,
      scope: session.scope,
      action: "tenant.order.refund_requested",
      resourceType: "customer_order",
      resourceId: platformOrder.id,
      createdAt: new Date().toISOString(),
    });
    return NextResponse.json({
      refund: { id: refund.id, status: refund.status },
    });
  } catch (error) {
    if (error instanceof Error) {
      if (error.message === "Stripe payment keys are not configured") {
        return NextResponse.json(
          { error: "payment_not_configured" },
          { status: 503 },
        );
      }
    }
    console.error("Tenant refund request failed", error);
    return NextResponse.json({ error: "refund_failed" }, { status: 502 });
  }
}
