import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { z } from "zod";
import { isRestrictedBillingStatus } from "@/core/domain/host-portal";
import { syncCustomerOrderToTenant } from "@/lib/server/customer-order-sync";
import { getPlatformStore } from "@/lib/server/platform";
import { createTenantCatalogAdapter } from "@/adapters/data/rest/tenant-catalog";
import { createTenantOrderAdapter } from "@/adapters/data/rest/tenant-orders";
import {
  StripePaymentModeMismatchError,
  StripePaymentConfigurationError,
  verifyStripeWebhookEvent,
} from "@/lib/server/stripe-payments";
import {
  createStructuredLogger,
  getRequestCorrelationId,
  recordObservabilityMetric,
} from "@/lib/server/observability";

export const runtime = "nodejs";

const OrderMetadataSchema = z.object({
  tenantId: z.uuid(),
  customerId: z.uuid(),
  orderId: z.string().min(1).max(100),
});

export async function POST(request: Request) {
  const requestId = getRequestCorrelationId(request);
  const logger = createStructuredLogger({ requestId });
  recordObservabilityMetric("stripe.webhook.received");
  const signature = request.headers.get("stripe-signature");
  if (!signature) {
    recordObservabilityMetric("stripe.webhook.invalid_signature");
    return NextResponse.json({ error: "missing_signature" }, { status: 400 });
  }
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 1_048_576) {
    return NextResponse.json({ error: "payload_too_large" }, { status: 413 });
  }

  let event: Stripe.Event;
  try {
    const payload = await request.text();
    if (Buffer.byteLength(payload, "utf8") > 1_048_576) {
      return NextResponse.json({ error: "payload_too_large" }, { status: 413 });
    }
    event = verifyStripeWebhookEvent(payload, signature);
  } catch (error) {
    if (error instanceof StripePaymentConfigurationError) {
      return NextResponse.json(
        { error: "payment_not_configured" },
        { status: 503 },
      );
    }
    if (error instanceof StripePaymentModeMismatchError) {
      recordObservabilityMetric("stripe.webhook.mode_mismatch");
      return NextResponse.json(
        { error: "payment_mode_mismatch" },
        { status: 400 },
      );
    }
    recordObservabilityMetric("stripe.webhook.invalid_signature");
    return NextResponse.json({ error: "invalid_signature" }, { status: 400 });
  }

  if (
    event.type === "customer.subscription.created" ||
    event.type === "customer.subscription.updated" ||
    event.type === "customer.subscription.deleted" ||
    event.type === "invoice.paid" ||
    event.type === "invoice.payment_failed"
  ) {
    const store = getPlatformStore();
    let hostId = "";
    let subscriptionId: string | undefined;
    let customerId: string | undefined;
    let status:
      | "none"
      | "trialing"
      | "active"
      | "past_due"
      | "unpaid"
      | "incomplete"
      | "incomplete_expired"
      | "paused"
      | "canceled" = "none";
    let cancelAtPeriodEnd = false;
    let currentPeriodEnd: string | undefined;
    let lastInvoiceId: string | undefined;
    let lastInvoiceStatus:
      "draft" | "open" | "paid" | "uncollectible" | "void" | undefined;

    if (event.type.startsWith("customer.subscription")) {
      const subscription = event.data.object as Stripe.Subscription;
      hostId =
        typeof subscription.metadata.hostId === "string"
          ? subscription.metadata.hostId
          : "";
      subscriptionId = subscription.id;
      customerId =
        typeof subscription.customer === "string"
          ? subscription.customer
          : subscription.customer.id;
      status = subscription.status as typeof status;
      cancelAtPeriodEnd = subscription.cancel_at_period_end;
      const subscriptionWithPeriod = subscription as unknown as {
        current_period_end?: number;
      };
      if (subscriptionWithPeriod.current_period_end) {
        currentPeriodEnd = new Date(
          subscriptionWithPeriod.current_period_end * 1000,
        ).toISOString();
      }
    } else {
      const invoice = event.data.object as Stripe.Invoice;
      hostId =
        typeof invoice.metadata?.hostId === "string"
          ? invoice.metadata.hostId
          : "";
      customerId =
        typeof invoice.customer === "string"
          ? invoice.customer
          : invoice.customer?.id;
      const invoiceWithSubscription = invoice as unknown as {
        subscription?: string | { id?: string };
      };
      subscriptionId =
        typeof invoiceWithSubscription.subscription === "string"
          ? invoiceWithSubscription.subscription
          : invoiceWithSubscription.subscription?.id;
      lastInvoiceId = invoice.id;
      lastInvoiceStatus =
        invoice.status === "draft" ||
        invoice.status === "open" ||
        invoice.status === "paid" ||
        invoice.status === "uncollectible" ||
        invoice.status === "void"
          ? (invoice.status as
              "draft" | "open" | "paid" | "uncollectible" | "void")
          : undefined;
      if (event.type === "invoice.payment_failed") status = "past_due";
      if (event.type === "invoice.paid") status = "active";
    }

    const hosts = await store.listHosts();
    if (!hostId || !hosts.some((host) => host.id === hostId)) {
      return NextResponse.json({ received: true });
    }
    const existing = await store.getPlatformBillingRecord(hostId);
    const record = await store.upsertPlatformBillingRecord({
      hostId,
      provider: "stripe",
      customerId: customerId ?? existing?.customerId,
      subscriptionId: subscriptionId ?? existing?.subscriptionId,
      status:
        event.type === "invoice.paid" || event.type === "invoice.payment_failed"
          ? status
          : status,
      cancelAtPeriodEnd,
      currentPeriodEnd: currentPeriodEnd ?? existing?.currentPeriodEnd,
      lastInvoiceId: lastInvoiceId ?? existing?.lastInvoiceId,
      lastInvoiceStatus: lastInvoiceStatus ?? existing?.lastInvoiceStatus,
      updatedAt: new Date().toISOString(),
    });
    if (isRestrictedBillingStatus(record.status)) {
      await store.updateHostStatus(
        hostId,
        "suspended",
        new Date().toISOString(),
        {
          id: randomUUID(),
          actorId: "stripe-billing-webhook",
          scope: { kind: "platform", id: "platform" },
          action: "host.suspended_billing",
          resourceType: "host",
          resourceId: hostId,
          createdAt: new Date().toISOString(),
        },
      );
    }
    await store.appendAuditEvent({
      id: randomUUID(),
      actorId: "stripe-billing-webhook",
      scope: { kind: "platform", id: "platform" },
      action: "platform.billing.reconciled",
      resourceType: "host_billing",
      resourceId: record.hostId,
      createdAt: new Date().toISOString(),
    });
    recordObservabilityMetric("stripe.billing.reconciled");
    return NextResponse.json({ received: true });
  }

  if (event.type === "account.updated") {
    const account = event.data.object as Stripe.Account;
    const paymentMode =
      typeof account.metadata?.paymentMode === "string"
        ? account.metadata.paymentMode
        : "";
    const eventMode = event.livemode ? "live" : "test";
    if (paymentMode && paymentMode !== eventMode) {
      recordObservabilityMetric("stripe.connect.mode_mismatch");
      return NextResponse.json(
        { error: "payment_mode_mismatch" },
        { status: 400 },
      );
    }
    const tenantId =
      typeof account.metadata?.tenantId === "string"
        ? account.metadata.tenantId
        : "";
    const hostId =
      typeof account.metadata?.hostId === "string"
        ? account.metadata.hostId
        : "";
    const store = getPlatformStore();
    if (!tenantId || !hostId) {
      return NextResponse.json({ received: true });
    }
    const tenants = await store.listTenantsForHost(hostId);
    const tenant = tenants.find(
      (record) => record.id === tenantId && record.hostId === hostId,
    );
    if (!tenant) {
      return NextResponse.json({ received: true });
    }
    const settings = await store.getTenantStoreSettings(
      tenantId,
      hostId,
      tenant.name,
    );
    const config = settings.payments.stripeConnectConfig;
    if (!config || config.accountId !== account.id) {
      return NextResponse.json({ received: true });
    }
    const updatedSettings = await store.updateTenantStoreSettings({
      tenantId,
      hostId,
      settings: {
        ...settings,
        payments: {
          ...settings.payments,
          stripeConnectConfig: {
            ...config,
            chargesEnabled: account.charges_enabled,
            payoutsEnabled: account.payouts_enabled,
            detailsSubmitted: account.details_submitted,
          },
        },
      },
      updatedAt: new Date().toISOString(),
      auditEvent: {
        id: randomUUID(),
        actorId: "stripe-connect-webhook",
        scope: { kind: "tenant", id: tenantId, hostId },
        action: "tenant.stripe_connect.reconciled",
        resourceType: "tenant_stripe_connect",
        resourceId: account.id,
        createdAt: new Date().toISOString(),
      },
    });
    if (updatedSettings) {
      recordObservabilityMetric("stripe.connect.account_reconciled");
    }
    return NextResponse.json({ received: true });
  }

  if (event.type === "charge.refunded") {
    const charge = event.data.object as Stripe.Charge;
    if (!Number.isSafeInteger(charge.amount) || charge.amount <= 0) {
      return NextResponse.json({ received: true });
    }
    if (
      !Number.isSafeInteger(charge.amount_refunded) ||
      charge.amount_refunded < 0 ||
      charge.amount_refunded > charge.amount
    ) {
      return NextResponse.json({ received: true });
    }
    if (charge.amount_refunded === 0) {
      return NextResponse.json({ received: true });
    }
    const metadata = OrderMetadataSchema.safeParse(charge.metadata);
    if (!metadata.success) {
      return NextResponse.json(
        { error: "invalid_order_metadata" },
        { status: 400 },
      );
    }
    const { tenantId, customerId, orderId } = metadata.data;
    const order = await getPlatformStore().getCustomerOrder(
      tenantId,
      customerId,
      orderId,
    );
    if (!order) {
      return NextResponse.json({ error: "order_not_found" }, { status: 404 });
    }
    if (order.paymentStatus !== "paid" && order.paymentStatus !== "refunded") {
      return NextResponse.json({ received: true });
    }
    if (!order.paymentSessionId) {
      return NextResponse.json({ received: true });
    }
    if (
      charge.amount !== order.total ||
      (typeof charge.currency === "string" &&
        charge.currency.toLowerCase() !== order.currency.toLowerCase())
    ) {
      return NextResponse.json(
        { error: "payment_details_mismatch" },
        { status: 400 },
      );
    }
    const refundedAmount = charge.amount_refunded;
    if (refundedAmount > order.total) {
      return NextResponse.json(
        { error: "payment_details_mismatch" },
        { status: 400 },
      );
    }
    const existingRefundIds = order.refundIds ?? [];
    const chargeRefundData = (
      charge.refunds as unknown as { data?: Array<{ id?: string }> } | undefined
    )?.data;
    const chargeRefundIds =
      chargeRefundData
        ?.map((refund) => refund.id)
        .filter((refundId): refundId is string => Boolean(refundId)) ?? [];
    const refundIds = [
      ...new Set([...existingRefundIds, ...chargeRefundIds, event.id]),
    ].slice(-100);
    if (
      refundedAmount === (order.refundedAmount ?? 0) &&
      existingRefundIds.length > 0
    ) {
      recordObservabilityMetric("stripe.webhook.refund_idempotent");
      return NextResponse.json({
        received: true,
        partial: refundedAmount < order.total,
      });
    }
    if (refundedAmount < order.total) {
      const partial = await getPlatformStore().updateCustomerOrderPayment({
        tenantId,
        customerId,
        orderId,
        sessionId: order.paymentSessionId,
        status: "paid",
        refundedAmount,
        refundIds,
      });
      if (!partial) {
        return NextResponse.json(
          { error: "refund_update_conflict" },
          { status: 409 },
        );
      }
      await getPlatformStore().appendAuditEvent({
        id: randomUUID(),
        actorId: "stripe-webhook",
        scope: {
          kind: "tenant",
          id: tenantId,
          hostId: await getActiveTenantHostId(getPlatformStore(), tenantId),
        },
        action: "tenant.order.partial_refunded",
        resourceType: "customer_order",
        resourceId: order.id,
        createdAt: new Date().toISOString(),
      });
      recordObservabilityMetric("stripe.webhook.partial_refund");
      return NextResponse.json({ received: true, partial: true });
    }
    const refunded = await getPlatformStore().updateCustomerOrderPayment({
      tenantId,
      customerId,
      orderId,
      sessionId: order.paymentSessionId,
      status: "refunded",
      refundedAmount: order.total,
      refundIds,
    });
    if (!refunded) {
      return NextResponse.json(
        { error: "refund_update_conflict" },
        { status: 409 },
      );
    }
    if (order.items.some((item) => item.inventoryTracked)) {
      const hostId = await getActiveTenantHostId(getPlatformStore(), tenantId);
      const catalog = await createTenantCatalogAdapter(tenantId, hostId);
      await catalog.restoreInventory(`${order.id}-${order.paymentAttempt}`);
    }
    if (order.discountCode) {
      await getPlatformStore().cancelDiscountRedemption(tenantId, order.id);
    }
    const hostId = await getActiveTenantHostId(getPlatformStore(), tenantId);
    const tenantOrders = await createTenantOrderAdapter(tenantId, hostId);
    await tenantOrders.updateOrderStatus(order.id, "Cancelled");
    await getPlatformStore().updateCustomerOrderStatus({
      tenantId,
      orderId: order.id,
      status: "Cancelled",
    });
    if (order.status !== "Cancelled") {
      await getPlatformStore().appendAuditEvent({
        id: randomUUID(),
        actorId: "stripe-webhook",
        scope: { kind: "tenant", id: tenantId, hostId },
        action: "tenant.order.refunded",
        resourceType: "customer_order",
        resourceId: order.id,
        createdAt: new Date().toISOString(),
      });
    }
    recordObservabilityMetric("stripe.webhook.refunded");
    return NextResponse.json({ received: true });
  }

  const isPaid =
    event.type === "checkout.session.completed" ||
    event.type === "checkout.session.async_payment_succeeded";
  const isFailed =
    event.type === "checkout.session.expired" ||
    event.type === "checkout.session.async_payment_failed";
  if (!isPaid && !isFailed) {
    recordObservabilityMetric("stripe.webhook.ignored");
    return NextResponse.json({ received: true });
  }

  const checkout = event.data.object as Stripe.Checkout.Session;
  const metadata = OrderMetadataSchema.safeParse(checkout.metadata);
  if (!metadata.success) {
    return NextResponse.json(
      { error: "invalid_order_metadata" },
      { status: 400 },
    );
  }
  if (isPaid && checkout.payment_status !== "paid") {
    return NextResponse.json({ received: true });
  }

  const store = getPlatformStore();
  const { tenantId, customerId, orderId } = metadata.data;
  const order = await store.getCustomerOrder(tenantId, customerId, orderId);
  if (!order) {
    return NextResponse.json({ error: "order_not_found" }, { status: 404 });
  }
  if (
    checkout.mode !== "payment" ||
    checkout.client_reference_id !== order.id ||
    (isPaid && checkout.amount_total !== order.total) ||
    checkout.currency !== order.currency.toLowerCase()
  ) {
    return NextResponse.json(
      { error: "payment_details_mismatch" },
      { status: 400 },
    );
  }
  if (order.paymentSessionId !== checkout.id) {
    return NextResponse.json(
      { error: "stale_payment_session" },
      { status: 409 },
    );
  }
  if (isFailed && order.paymentStatus === "paid") {
    recordObservabilityMetric("stripe.webhook.failed_after_paid");
    return NextResponse.json({ received: true });
  }
  if (isFailed && order.paymentStatus === "failed") {
    if (order.discountCode) {
      await store.releaseDiscountRedemption(order.tenantId, order.id);
    }
    if (order.items.some((item) => item.inventoryTracked)) {
      const hostId = await getActiveTenantHostId(store, tenantId);
      const catalog = await createTenantCatalogAdapter(tenantId, hostId);
      await catalog.releaseInventory(`${order.id}-${order.paymentAttempt}`);
    }
    return NextResponse.json({ received: true });
  }

  const paymentIntentId =
    "payment_intent" in checkout
      ? typeof checkout.payment_intent === "string"
        ? checkout.payment_intent
        : (checkout.payment_intent?.id ?? undefined)
      : undefined;
  const updated =
    isPaid && order.paymentStatus === "paid"
      ? order
      : await store.updateCustomerOrderPayment({
          tenantId,
          customerId,
          orderId,
          sessionId: checkout.id,
          status: isPaid ? "paid" : "failed",
          ...(paymentIntentId ? { paymentIntentId } : {}),
        });
  if (!updated) {
    return NextResponse.json(
      { error: "payment_update_conflict" },
      { status: 409 },
    );
  }
  const hostId = await getActiveTenantHostId(store, tenantId);
  if (order.items.some((item) => item.inventoryTracked)) {
    const catalog = await createTenantCatalogAdapter(tenantId, hostId);
    if (updated.paymentStatus !== "paid") {
      await catalog.releaseInventory(`${order.id}-${order.paymentAttempt}`);
      if (order.discountCode) {
        await store.releaseDiscountRedemption(order.tenantId, order.id);
      }
      return NextResponse.json({ received: true });
    }
    if (order.paymentStatus !== "paid") {
      await catalog.commitInventory(`${order.id}-${order.paymentAttempt}`);
    }
  }
  if (updated.paymentStatus !== "paid") {
    if (order.discountCode) {
      await store.releaseDiscountRedemption(order.tenantId, order.id);
    }
    return NextResponse.json({ received: true });
  }
  if (order.discountCode && order.paymentStatus !== "paid") {
    await store.commitDiscountRedemption(order.tenantId, order.id);
  }
  if (updated.backendSyncStatus === "synced") {
    recordObservabilityMetric("stripe.webhook.paid");
    recordObservabilityMetric("stripe.order_sync.synced");
    return NextResponse.json({ received: true });
  }

  let syncedOrder;
  try {
    syncedOrder = await syncCustomerOrderToTenant({
      store,
      tenantId,
      hostId,
      order: updated,
    });
  } catch {
    recordObservabilityMetric("stripe.order_sync.failed");
    logger.error(
      "stripe.order_sync_failed",
      new Error("Tenant sync unavailable"),
      {
        tenantId,
        orderId,
      },
    );
    return NextResponse.json(
      { error: "order_sync_failed", paymentStatus: "paid" },
      { status: 503 },
    );
  }
  if (syncedOrder.backendSyncStatus !== "synced") {
    recordObservabilityMetric("stripe.order_sync.failed");
    return NextResponse.json(
      { error: "order_sync_failed", paymentStatus: "paid" },
      { status: 503 },
    );
  }
  recordObservabilityMetric("stripe.webhook.paid");
  recordObservabilityMetric("stripe.order_sync.synced");
  logger.info("stripe.payment_reconciled", {
    tenantId,
    orderId,
  });
  return NextResponse.json({ received: true });
}

async function getActiveTenantHostId(
  store: ReturnType<typeof getPlatformStore>,
  tenantId: string,
): Promise<string> {
  const hosts = await store.listHosts();
  const tenants = await Promise.all(
    hosts.map((host) => store.listTenantsForHost(host.id)),
  );
  const tenant = tenants.flat().find((record) => record.id === tenantId);
  if (!tenant) throw new Error("Cannot locate the paid order's tenant");
  return tenant.hostId;
}
