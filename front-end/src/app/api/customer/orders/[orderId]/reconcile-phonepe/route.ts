import { NextResponse } from "next/server";
import { z } from "zod";
import { createTenantCatalogAdapter } from "@/adapters/data/rest/tenant-catalog";
import { canAccessPermission } from "@/core/tenancy/scope";
import { syncCustomerOrderToTenant } from "@/lib/server/customer-order-sync";
import { isSameOrigin } from "@/lib/server/http";
import { getPlatformStore, getSecretVault } from "@/lib/server/platform";
import { retrievePhonePeStatus } from "@/lib/server/phonepe-payments";
import { getCustomerSession } from "@/lib/server/session";

const ReconcileSchema = z
  .object({
    merchantTransactionId: z.string().trim().min(1).max(255),
  })
  .strict();

type ReconcileRouteProps = {
  params: Promise<{ orderId: string }>;
};

export async function POST(
  request: Request,
  { params }: ReconcileRouteProps,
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
  const { orderId } = await params;
  const store = getPlatformStore();
  const order = await store.getCustomerOrder(
    session.scope.id,
    session.userId,
    orderId,
  );
  if (!order || order.paymentMethod !== "phonepe") {
    return NextResponse.json({ error: "order_not_found" }, { status: 404 });
  }
  if (
    order.paymentSessionId !== parsed.data.merchantTransactionId ||
    parsed.data.merchantTransactionId !== order.id
  ) {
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
  const config = settings.payments.phonepeConfig;
  if (!config) {
    return NextResponse.json(
      { error: "payment_not_configured" },
      { status: 503 },
    );
  }
  let credentials:
    | { saltKey: string; saltIndex: number }
    | undefined;
  try {
    const secret = await getSecretVault().getSecret(config.credentialsRef);
    const parsedSecret = JSON.parse(secret) as {
      saltKey?: string;
      saltIndex?: number;
    };
    if (parsedSecret.saltKey && parsedSecret.saltIndex !== undefined) {
      credentials = {
        saltKey: parsedSecret.saltKey,
        saltIndex: parsedSecret.saltIndex,
      };
    }
  } catch {
    credentials = undefined;
  }
  if (!credentials) {
    return NextResponse.json(
      { error: "payment_not_configured" },
      { status: 503 },
    );
  }
  let status;
  try {
    status = await retrievePhonePeStatus({
      merchantId: config.merchantId,
      merchantTransactionId: order.id,
      saltKey: credentials.saltKey,
      saltIndex: credentials.saltIndex,
      mode: config.mode,
    });
  } catch {
    return NextResponse.json(
      { error: "payment_provider_unavailable" },
      { status: 502 },
    );
  }
  if (
    status.amount !== order.total ||
    status.transactionId !== parsed.data.merchantTransactionId
  ) {
    return NextResponse.json(
      { error: "payment_details_mismatch" },
      { status: 400 },
    );
  }
  if (status.state === "PENDING") {
    return NextResponse.json(
      { order, reconciliation: "pending" },
      { status: 202 },
    );
  }
  if (status.state === "FAILED" || status.state === "CANCELLED") {
    const failed =
      order.paymentStatus === "paid"
        ? order
        : await store.updateCustomerOrderPayment({
            tenantId: order.tenantId,
            customerId: order.customerId,
            orderId: order.id,
            sessionId: parsed.data.merchantTransactionId,
            status: "failed",
          });
    if (!failed) {
      return NextResponse.json(
        { error: "payment_update_conflict" },
        { status: 409 },
      );
    }
    if (order.paymentStatus !== "paid") {
      if (order.discountCode) {
        await store.releaseDiscountRedemption(order.tenantId, order.id);
      }
      if (order.items.some((item) => item.inventoryTracked)) {
        const catalog = await createTenantCatalogAdapter(
          order.tenantId,
          session.scope.hostId,
        );
        await catalog.releaseInventory(
          `${order.id}-${order.paymentAttempt}`,
        );
      }
    }
    return NextResponse.json({ order: failed });
  }
  if (status.state !== "COMPLETED") {
    return NextResponse.json(
      { order, reconciliation: "pending" },
      { status: 202 },
    );
  }
  const alreadyPaid = order.paymentStatus === "paid";
  const updated = alreadyPaid
    ? order
    : await store.updateCustomerOrderPayment({
        tenantId: order.tenantId,
        customerId: order.customerId,
        orderId: order.id,
        sessionId: parsed.data.merchantTransactionId,
        status: "paid",
      });
  if (!updated) {
    return NextResponse.json(
      { error: "payment_update_conflict" },
      { status: 409 },
    );
  }
  if (!alreadyPaid) {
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
