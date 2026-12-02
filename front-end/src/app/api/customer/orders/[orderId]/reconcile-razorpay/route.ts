import { NextResponse } from "next/server";
import { z } from "zod";
import { createTenantCatalogAdapter } from "@/adapters/data/rest/tenant-catalog";
import { canAccessPermission } from "@/core/tenancy/scope";
import { isSameOrigin } from "@/lib/server/http";
import { getPlatformStore, getSecretVault } from "@/lib/server/platform";
import { getCustomerSession } from "@/lib/server/session";
import { syncCustomerOrderToTenant } from "@/lib/server/customer-order-sync";
import {
  retrieveRazorpayPayment,
  verifyRazorpayPaymentSignature,
} from "@/lib/server/razorpay-payments";

const ReconcileSchema = z
  .object({
    razorpayOrderId: z.string().trim().min(1).max(255),
    razorpayPaymentId: z.string().trim().min(1).max(255),
    razorpaySignature: z.string().regex(/^[a-fA-F0-9]{64}$/),
  })
  .strict();

export async function POST(
  request: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  }
  const session = await getCustomerSession();
  if (!session || session.scope.kind !== "tenant") {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!canAccessPermission(session, "customer:orders:read")) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const parsed = ReconcileSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_reconciliation_request" },
      { status: 400 },
    );
  }

  const { orderId } = await context.params;
  const store = getPlatformStore();
  const order = await store.getCustomerOrder(
    session.scope.id,
    session.userId,
    orderId,
  );
  if (!order || order.paymentMethod !== "razorpay") {
    return NextResponse.json({ error: "order_not_found" }, { status: 404 });
  }
  if (order.paymentSessionId !== parsed.data.razorpayOrderId) {
    return NextResponse.json(
      { error: "stale_payment_session" },
      { status: 409 },
    );
  }

  const settings = await store.getTenantStoreSettings(
    session.scope.id,
    session.scope.hostId,
    "Store",
  );
  let keyId: string | undefined;
  let keySecret: string | undefined;
  const config = settings.payments.razorpayConfig;
  if (config) {
    try {
      const secret = await getSecretVault().getSecret(config.credentialsRef);
      const parsedSecret = JSON.parse(secret) as {
        keyId?: string;
        keySecret?: string;
      };
      keyId = parsedSecret.keyId;
      keySecret = parsedSecret.keySecret;
    } catch {
      keySecret = undefined;
    }
  }
  if (!keySecret) {
    const envKeySecret = process.env.RAZORPAY_KEY_SECRET?.trim();
    keySecret = envKeySecret || undefined;
    keyId =
      keyId || process.env.RAZORPAY_KEY_ID?.trim() || undefined;
  }
  if (!keySecret) {
    return NextResponse.json(
      { error: "payment_not_configured" },
      { status: 503 },
    );
  }
  if (
    !verifyRazorpayPaymentSignature({
      orderId: parsed.data.razorpayOrderId,
      paymentId: parsed.data.razorpayPaymentId,
      signature: parsed.data.razorpaySignature,
      keySecret,
    })
  ) {
    return NextResponse.json(
      { error: "invalid_payment_signature" },
      { status: 400 },
    );
  }
  if (!keyId) {
    return NextResponse.json(
      { error: "payment_not_configured" },
      { status: 503 },
    );
  }
  let payment;
  try {
    payment = await retrieveRazorpayPayment({
      paymentId: parsed.data.razorpayPaymentId,
      credentials: { keyId, keySecret },
    });
  } catch {
    return NextResponse.json(
      { error: "payment_provider_unavailable" },
      { status: 502 },
    );
  }
  if (
    payment.orderId !== parsed.data.razorpayOrderId ||
    payment.amount !== order.total ||
    payment.currency !== order.currency
  ) {
    return NextResponse.json(
      { error: "payment_details_mismatch" },
      { status: 400 },
    );
  }

  const updated =
    order.paymentStatus === "paid"
      ? order
      : await store.updateCustomerOrderPayment({
          tenantId: order.tenantId,
          customerId: order.customerId,
          orderId: order.id,
          sessionId: parsed.data.razorpayOrderId,
          status: "paid",
          paymentIntentId: parsed.data.razorpayPaymentId,
        });
  if (!updated) {
    return NextResponse.json(
      { error: "payment_update_conflict" },
      { status: 409 },
    );
  }
  if (order.paymentStatus !== "paid") {
    if (order.items.some((item) => item.inventoryTracked)) {
      const catalog = await createTenantCatalogAdapter(
        order.tenantId,
        session.scope.hostId,
      );
      await catalog.commitInventory(`${order.id}-${order.paymentAttempt}`);
    }
    if (order.discountCode) {
      await store.commitDiscountRedemption(order.tenantId, order.id);
    }
  }
  if (updated.backendSyncStatus === "synced") {
    return NextResponse.json({ order: updated });
  }
  const synced = await syncCustomerOrderToTenant({
    store,
    tenantId: order.tenantId,
    hostId: session.scope.hostId,
    order: updated,
  });
  if (synced.backendSyncStatus !== "synced") {
    return NextResponse.json(
      { error: "order_sync_failed", paymentStatus: "paid", order: synced },
      { status: 503 },
    );
  }
  return NextResponse.json({ order: synced });
}
