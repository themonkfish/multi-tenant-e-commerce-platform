import { NextResponse } from "next/server";
import { z } from "zod";
import { createTenantCatalogAdapter } from "@/adapters/data/rest/tenant-catalog";
import { syncCustomerOrderToTenant } from "@/lib/server/customer-order-sync";
import { getPlatformStore, getSecretVault } from "@/lib/server/platform";
import { verifyPhonePeCallback } from "@/lib/server/phonepe-payments";

export const runtime = "nodejs";

const PhonePeCallbackSchema = z.object({
  merchantId: z.string().min(1).max(80),
  merchantTransactionId: z.string().min(1).max(255),
  transactionId: z.string().min(1).max(255),
  amount: z.number().int().positive(),
  state: z.enum(["PENDING", "COMPLETED", "FAILED", "CANCELLED"]),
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
        config.merchantId === parsed.data.merchantId
      ) {
        const order = (await store.listTenantOrders(tenant.id)).find(
          (candidate) => candidate.id === parsed.data.merchantTransactionId,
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
        sessionId: parsed.data.merchantTransactionId,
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
