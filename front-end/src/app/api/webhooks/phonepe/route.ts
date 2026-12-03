import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createTenantCatalogAdapter } from "@/adapters/data/rest/tenant-catalog";
import { createTenantOrderAdapter } from "@/adapters/data/rest/tenant-orders";
import { syncCustomerOrderToTenant } from "@/lib/server/customer-order-sync";
import { getPlatformStore, getSecretVault } from "@/lib/server/platform";
import { verifyPhonePeCallback } from "@/lib/server/phonepe-payments";

export const runtime = "nodejs";

const PhonePeCallbackSchema = z.object({
  merchantId: z.string().min(1).max(80).optional(),
  merchantTransactionId: z.string().min(1).max(255).optional(),
  merchantRefundId: z.string().min(1).max(255).optional(),
  refundId: z.string().min(1).max(255).optional(),
  transactionId: z.string().min(1).max(255).optional(),
  amount: z.number().int().positive().optional(),
  state: z.enum(["PENDING", "COMPLETED", "FAILED", "CANCELLED"]).optional(),
  refundStatus: z.enum(["PENDING", "COMPLETED", "FAILED", "CANCELLED"]).optional(),
  responseCode: z.string().min(1).max(80).optional(),
});

export async function POST(request: Request) {
  const payloadText = await request.text().catch(() => "");
  if (!payloadText) {
    return NextResponse.json({ error: "invalid_payload" }, { status: 400 });
  }
  const payloadBase64 = Buffer.from(payloadText, "utf8").toString("base64");
  let body: unknown;
  try {
    body = JSON.parse(payloadText);
  } catch {
    return NextResponse.json({ error: "invalid_payload" }, { status: 400 });
  }
  const response =
    typeof body === "object" && body !== null && "response" in body
      ? body.response
      : undefined;
  let decoded: unknown = body;
  let decodedPayloadBase64 = payloadBase64;
  if (typeof response === "string") {
    try {
      decodedPayloadBase64 = response;
      decoded = JSON.parse(
        Buffer.from(response, "base64").toString("utf8"),
      );
    } catch {
      return NextResponse.json({ error: "invalid_payload" }, { status: 400 });
    }
  }
  const parsed = PhonePeCallbackSchema.safeParse(decoded);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "invalid_phonepe_event" },
      { status: 400 },
    );
  }
  const store = getPlatformStore();
  const hosts = await store.listHosts();
  const tenantRecords = await Promise.all(
    hosts.map((host) => store.listTenantsForHost(host.id)),
  );
  let match:
    | { tenantId: string; hostId: string; orderId: string; customerId: string }
    | undefined;
  for (let index = 0; index < hosts.length; index += 1) {
    const host = hosts[index];
    const tenants = tenantRecords[index] ?? [];
    for (const tenant of tenants) {
      const settings = await store.getTenantStoreSettings(
        tenant.id,
        host.id,
        "",
      );
      const config = settings.payments.phonepeConfig;
      if (
        config &&
        parsed.data.merchantId &&
        config.merchantId === parsed.data.merchantId
      ) {
        const order = (await store.listTenantOrders(tenant.id)).find(
          (candidate) =>
            candidate.id === parsed.data.merchantTransactionId ||
            candidate.paymentSessionId === parsed.data.merchantTransactionId ||
            (candidate.refundIds ?? []).includes(
              parsed.data.merchantRefundId ??
                parsed.data.refundId ??
                "",
            ),
        );
        if (order) {
          match = {
            tenantId: tenant.id,
            hostId: host.id,
            orderId: order.id,
            customerId: order.customerId,
          };
        }
        break;
      }
    }
    if (match) break;
  }
  if (!match) {
    return NextResponse.json({ error: "order_not_found" }, { status: 404 });
  }
  const settings = await store.getTenantStoreSettings(
    match.tenantId,
    match.hostId,
    "",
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
  if (
    !verifyPhonePeCallback(
      decodedPayloadBase64,
      request.headers.get("x-verify"),
      credentials.saltKey,
      credentials.saltIndex,
    )
  ) {
    return NextResponse.json(
      { error: "invalid_signature" },
      { status: 401 },
    );
  }
  const refundState =
    parsed.data.refundStatus ??
    (parsed.data.merchantRefundId || parsed.data.refundId
      ? parsed.data.state
      : undefined);
  if (refundState) {
    const refundId =
      parsed.data.merchantRefundId ??
      parsed.data.refundId ??
      "";
    if (!refundId) {
      return NextResponse.json(
        { error: "invalid_refund_metadata" },
        { status: 400 },
      );
    }
    const order = await store.getCustomerOrder(
      match.tenantId,
      match.customerId,
      match.orderId,
    );
    if (!order) {
      return NextResponse.json({ error: "order_not_found" }, { status: 404 });
    }
    if (order.paymentMethod !== "phonepe" || order.paymentStatus !== "paid") {
      if (
        order.paymentMethod === "phonepe" &&
        order.paymentStatus === "refunded"
      ) {
        return NextResponse.json({ received: true });
      }
      return NextResponse.json(
        { error: "payment_details_mismatch" },
        { status: 400 },
      );
    }
    if (!Number.isSafeInteger(parsed.data.amount) || parsed.data.amount! <= 0) {
      return NextResponse.json(
        { error: "payment_details_mismatch" },
        { status: 400 },
      );
    }
    if (refundState === "PENDING") {
      return NextResponse.json({ received: true, pending: true });
    }
    if (refundState === "FAILED" || refundState === "CANCELLED") {
      return NextResponse.json({ received: true, refunded: false });
    }
    const refundIds = order.refundIds ?? [];
    if (refundIds.includes(refundId)) {
      return NextResponse.json({ received: true, eventId: refundId });
    }
    const refundedAmount =
      (order.refundedAmount ?? 0) + parsed.data.amount!;
    if (refundedAmount > order.total) {
      return NextResponse.json(
        { error: "payment_details_mismatch" },
        { status: 400 },
      );
    }
    const nextRefundIds = [...refundIds, refundId].slice(-100);
    if (refundedAmount < order.total) {
      const partial = await store.updateCustomerOrderPayment({
        tenantId: match.tenantId,
        customerId: order.customerId,
        orderId: order.id,
        sessionId: order.paymentSessionId ?? order.id,
        status: "paid",
        refundedAmount,
        refundIds: nextRefundIds,
      });
      if (!partial) {
        return NextResponse.json(
          { error: "refund_update_conflict" },
          { status: 409 },
        );
      }
      await store.appendAuditEvent({
        id: randomUUID(),
        actorId: "phonepe-webhook",
        scope: { kind: "tenant", id: match.tenantId, hostId: match.hostId },
        action: "tenant.order.partial_refunded",
        resourceType: "customer_order",
        resourceId: order.id,
        createdAt: new Date().toISOString(),
      });
      return NextResponse.json({ received: true, partial: true });
    }
    const refunded = await store.updateCustomerOrderPayment({
      tenantId: match.tenantId,
      customerId: order.customerId,
      orderId: order.id,
      sessionId: order.paymentSessionId ?? order.id,
      status: "refunded",
      refundedAmount: order.total,
      refundIds: nextRefundIds,
    });
    if (!refunded) {
      return NextResponse.json(
        { error: "refund_update_conflict" },
        { status: 409 },
      );
    }
    if (order.items.some((item) => item.inventoryTracked)) {
      const catalog = await createTenantCatalogAdapter(
        match.tenantId,
        match.hostId,
      );
      await catalog.restoreInventory(`${order.id}-${order.paymentAttempt}`);
    }
    if (order.discountCode) {
      await store.cancelDiscountRedemption(match.tenantId, order.id);
    }
    const tenantOrders = await createTenantOrderAdapter(
      match.tenantId,
      match.hostId,
    );
    await tenantOrders.updateOrderStatus(order.id, "Cancelled");
    await store.updateCustomerOrderStatus({
      tenantId: match.tenantId,
      orderId: order.id,
      status: "Cancelled",
    });
    await store.appendAuditEvent({
      id: randomUUID(),
      actorId: "phonepe-webhook",
      scope: { kind: "tenant", id: match.tenantId, hostId: match.hostId },
      action: "tenant.order.refunded",
      resourceType: "customer_order",
      resourceId: order.id,
      createdAt: new Date().toISOString(),
    });
    return NextResponse.json({ received: true });
  }
  const order = await store.getCustomerOrder(
    match.tenantId,
    match.customerId,
    match.orderId,
  );
  if (!order) {
    return NextResponse.json({ error: "order_not_found" }, { status: 404 });
  }
  if (
    order.paymentSessionId !== parsed.data.merchantTransactionId ||
    parsed.data.amount !== order.total
  ) {
    return NextResponse.json(
      { error: "payment_details_mismatch" },
      { status: 400 },
    );
  }
  const alreadyPaid = order.paymentStatus === "paid";
  if (parsed.data.state === "COMPLETED") {
    const updated = alreadyPaid
      ? order
      : await store.updateCustomerOrderPayment({
          tenantId: match.tenantId,
          customerId: order.customerId,
          orderId: order.id,
          sessionId:
            parsed.data.merchantTransactionId ??
            order.paymentSessionId ??
            order.id,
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
          match.tenantId,
          match.hostId,
        );
        await catalog.commitInventory(`${order.id}-${order.paymentAttempt}`);
      }
      if (order.discountCode) {
        await store.commitDiscountRedemption(match.tenantId, order.id);
      }
    }
    if (updated.backendSyncStatus !== "synced") {
      await syncCustomerOrderToTenant({
        store,
        tenantId: match.tenantId,
        hostId: match.hostId,
        order: updated,
      });
    }
    return NextResponse.json({ received: true });
  }
  if (parsed.data.state === "FAILED" || parsed.data.state === "CANCELLED") {
    if (order.paymentStatus !== "paid") {
      await store.updateCustomerOrderPayment({
        tenantId: match.tenantId,
        customerId: order.customerId,
        orderId: order.id,
        sessionId:
          parsed.data.merchantTransactionId ??
          order.paymentSessionId ??
          order.id,
        status: "failed",
      });
      if (order.discountCode) {
        await store.releaseDiscountRedemption(match.tenantId, order.id);
      }
      if (order.items.some((item) => item.inventoryTracked)) {
        const catalog = await createTenantCatalogAdapter(
          match.tenantId,
          match.hostId,
        );
        await catalog.releaseInventory(
          `${order.id}-${order.paymentAttempt}`,
        );
      }
    }
    return NextResponse.json({ received: true });
  }
  return NextResponse.json({ received: true });
}
