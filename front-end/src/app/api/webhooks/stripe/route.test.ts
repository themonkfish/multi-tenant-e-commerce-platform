import { afterEach, describe, expect, it, vi } from "vitest";

const {
  getPlatformStore,
  createTenantCatalogAdapter,
  createTenantOrderAdapter,
  syncCustomerOrderToTenant,
  verifyStripeWebhookEvent,
  StripePaymentModeMismatchError,
} = vi.hoisted(() => ({
  getPlatformStore: vi.fn(),
  createTenantCatalogAdapter: vi.fn(),
  createTenantOrderAdapter: vi.fn(),
  syncCustomerOrderToTenant: vi.fn(),
  verifyStripeWebhookEvent: vi.fn(),
  StripePaymentModeMismatchError: class StripePaymentModeMismatchError extends Error {},
}));

vi.mock("@/lib/server/platform", () => ({ getPlatformStore }));
vi.mock("@/adapters/data/rest/tenant-catalog", () => ({
  createTenantCatalogAdapter,
}));
vi.mock("@/adapters/data/rest/tenant-orders", () => ({
  createTenantOrderAdapter,
}));
vi.mock("@/lib/server/customer-order-sync", () => ({
  syncCustomerOrderToTenant,
}));
vi.mock("@/lib/server/stripe-payments", () => ({
  verifyStripeWebhookEvent,
  StripePaymentModeMismatchError,
  StripePaymentConfigurationError: class StripePaymentConfigurationError extends Error {},
}));

import { POST } from "./route";

const tenantId = "550e8400-e29b-41d4-a716-446655440000";
const hostId = "550e8400-e29b-41d4-a716-446655440010";
const customerId = "550e8400-e29b-41d4-a716-446655440002";
const orderId = "ORD-550e8400-e29b-41d4-a716-446655440001";
const sessionId = "cs_test_checkout_1";

function checkoutEvent(type = "checkout.session.completed") {
  return {
    id: "evt_test_payment_1",
    type,
    data: {
      object: {
        id: sessionId,
        mode: "payment",
        client_reference_id: orderId,
        amount_total: 2500,
        currency: "usd",
        metadata: { tenantId, customerId, orderId },
        payment_status: "paid",
        payment_intent: "pi_test_payment_1",
      },
    },
  };
}

function webhookRequest() {
  return new Request("http://localhost:3000/api/webhooks/stripe", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "stripe-signature": "test-signature",
    },
    body: JSON.stringify({ signed: "payload" }),
  });
}

describe("Stripe payment webhook", () => {
  afterEach(() => vi.clearAllMocks());

  it("reconciles an updated tenant Stripe Connect account", async () => {
    vi.mocked(verifyStripeWebhookEvent).mockReturnValue({
      id: "evt_test_account_updated",
      type: "account.updated",
      livemode: false,
      data: {
        object: {
          id: "acct_tenant_test",
          charges_enabled: true,
          payouts_enabled: true,
          details_submitted: true,
          metadata: { tenantId, hostId },
        },
      },
    } as never);
    const updateTenantStoreSettings = vi.fn().mockResolvedValue({});
    getPlatformStore.mockReturnValue({
      listTenantsForHost: vi
        .fn()
        .mockResolvedValue([
          { id: tenantId, hostId, name: "Test tenant", status: "active" },
        ]),
      getTenantStoreSettings: vi.fn().mockResolvedValue({
        payments: {
          stripe: true,
          razorpay: false,
          stripeConnectConfig: {
            accountId: "acct_tenant_test",
            mode: "test",
            country: "IN",
            chargesEnabled: false,
            payoutsEnabled: false,
            detailsSubmitted: false,
          },
        },
      }),
      updateTenantStoreSettings,
      appendAuditEvent: vi.fn().mockResolvedValue(undefined),
    });

    const response = await POST(webhookRequest());

    expect(response.status).toBe(200);
    expect(updateTenantStoreSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({
          payments: expect.objectContaining({
            stripeConnectConfig: expect.objectContaining({
              chargesEnabled: true,
              payoutsEnabled: true,
              detailsSubmitted: true,
            }),
          }),
        }),
      }),
    );
  });

  it("reconciles a host subscription update", async () => {
    vi.mocked(verifyStripeWebhookEvent).mockReturnValue({
      type: "customer.subscription.updated",
      data: {
        object: {
          id: "sub_test_1",
          customer: "cus_test_1",
          status: "past_due",
          cancel_at_period_end: false,
          metadata: { hostId },
          current_period_end: 1798790400,
        },
      },
    } as never);
    const upsert = vi.fn().mockImplementation(async (record) => record);
    const updateHostStatus = vi.fn().mockResolvedValue({
      id: hostId,
      status: "suspended",
    });
    getPlatformStore.mockReturnValue({
      listHosts: vi.fn().mockResolvedValue([{ id: hostId }]),
      getPlatformBillingRecord: vi.fn().mockResolvedValue(null),
      upsertPlatformBillingRecord: upsert,
      updateHostStatus,
      appendAuditEvent: vi.fn().mockResolvedValue(undefined),
    });

    const response = await POST(webhookRequest());

    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        hostId,
        provider: "stripe",
        subscriptionId: "sub_test_1",
        status: "past_due",
      }),
    );
    expect(updateHostStatus).toHaveBeenCalledWith(
      hostId,
      "suspended",
      expect.any(String),
      expect.objectContaining({ action: "host.suspended_billing" }),
    );
  });

  it("returns a specific mismatch response for cross-mode Stripe events", async () => {
    vi.mocked(verifyStripeWebhookEvent).mockImplementation(() => {
      throw new StripePaymentModeMismatchError();
    });

    const response = await POST(webhookRequest());

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "payment_mode_mismatch",
    });
  });

  it("records a fully refunded paid order", async () => {
    const order = {
      id: orderId,
      tenantId,
      customerId,
      status: "Confirmed",
      createdAt: "2026-10-22T12:00:00.000Z",
      items: [],
      total: 2500,
      currency: "USD",
      itemCount: 1,
      paymentStatus: "paid",
      paymentAttempt: 1,
      paymentSessionId: sessionId,
      backendSyncStatus: "synced",
    };
    const updateCustomerOrderPayment = vi.fn().mockResolvedValue({
      ...order,
      paymentStatus: "refunded",
    });
    getPlatformStore.mockReturnValue({
      getCustomerOrder: vi.fn().mockResolvedValue(order),
      updateCustomerOrderPayment,
      listHosts: vi.fn().mockResolvedValue([{ id: hostId, status: "active" }]),
      listTenantsForHost: vi
        .fn()
        .mockResolvedValue([{ id: tenantId, hostId, status: "active" }]),
      updateCustomerOrderStatus: vi.fn().mockResolvedValue({
        ...order,
        status: "Cancelled",
        paymentStatus: "refunded",
      }),
      appendAuditEvent: vi.fn().mockResolvedValue(undefined),
    });
    createTenantOrderAdapter.mockResolvedValue({
      updateOrderStatus: vi
        .fn()
        .mockResolvedValue({ ...order, status: "Cancelled" }),
    });
    verifyStripeWebhookEvent.mockReturnValue({
      id: "evt_test_refund_1",
      type: "charge.refunded",
      livemode: false,
      data: {
        object: {
          refunded: true,
          amount: 2500,
          amount_refunded: 2500,
          metadata: { tenantId, customerId, orderId },
        },
      },
    });

    const response = await POST(webhookRequest());

    expect(response.status).toBe(200);
    expect(updateCustomerOrderPayment).toHaveBeenCalledWith({
      tenantId,
      customerId,
      orderId,
      sessionId,
      status: "refunded",
      refundedAmount: 2500,
      refundIds: expect.arrayContaining(["evt_test_refund_1"]),
    });
  });

  it("records a partial Stripe refund without cancelling the order", async () => {
    const order = {
      id: orderId,
      tenantId,
      customerId,
      status: "Confirmed",
      createdAt: "2026-10-22T12:00:00.000Z",
      items: [],
      total: 2500,
      currency: "USD",
      itemCount: 1,
      paymentStatus: "paid",
      paymentAttempt: 1,
      paymentSessionId: sessionId,
      refundedAmount: 0,
      refundIds: [],
      backendSyncStatus: "synced",
    };
    const updateCustomerOrderPayment = vi.fn().mockResolvedValue({
      ...order,
      refundedAmount: 500,
    });
    getPlatformStore.mockReturnValue({
      getCustomerOrder: vi.fn().mockResolvedValue(order),
      updateCustomerOrderPayment,
      listHosts: vi.fn().mockResolvedValue([{ id: hostId, status: "active" }]),
      listTenantsForHost: vi
        .fn()
        .mockResolvedValue([{ id: tenantId, hostId, status: "active" }]),
      appendAuditEvent: vi.fn().mockResolvedValue(undefined),
    });
    verifyStripeWebhookEvent.mockReturnValue({
      id: "evt_test_partial_refund",
      type: "charge.refunded",
      livemode: false,
      data: {
        object: {
          refunded: false,
          amount: 2500,
          amount_refunded: 500,
          currency: "usd",
          metadata: { tenantId, customerId, orderId },
          refunds: { data: [{ id: "re_partial_1" }] },
        },
      },
    });

    const response = await POST(webhookRequest());

    expect(response.status).toBe(200);
    expect(updateCustomerOrderPayment).toHaveBeenCalledWith({
      tenantId,
      customerId,
      orderId,
      sessionId,
      status: "paid",
      refundedAmount: 500,
      refundIds: ["re_partial_1", "evt_test_partial_refund"],
    });
  });

  it("marks the scoped order paid and only then delivers it to the Tenant backend", async () => {
    const order = {
      id: orderId,
      tenantId,
      customerId,
      status: "Confirmed",
      createdAt: "2026-10-22T12:00:00.000Z",
      items: [
        {
          productId: "product-1",
          quantity: 1,
          inventoryTracked: true,
          variantSelections: { Size: "M" },
        },
      ],
      total: 2500,
      currency: "USD",
      itemCount: 1,
      paymentStatus: "pending",
      paymentAttempt: 1,
      paymentSessionId: sessionId,
      backendSyncStatus: "not_configured",
    };
    const updateCustomerOrderPayment = vi.fn().mockResolvedValue({
      ...order,
      paymentStatus: "paid",
      paymentIntentId: "pi_test_payment_1",
    });
    const store = {
      getCustomerOrder: vi.fn().mockResolvedValue(order),
      updateCustomerOrderPayment,
      listHosts: vi.fn().mockResolvedValue([{ id: hostId, status: "active" }]),
      listTenantsForHost: vi
        .fn()
        .mockResolvedValue([{ id: tenantId, hostId, status: "active" }]),
    };
    const commitInventory = vi.fn().mockResolvedValue(undefined);
    createTenantCatalogAdapter.mockResolvedValue({ commitInventory });
    getPlatformStore.mockReturnValue(store);
    verifyStripeWebhookEvent.mockReturnValue(checkoutEvent());
    syncCustomerOrderToTenant.mockResolvedValue({
      ...order,
      paymentStatus: "paid",
      backendSyncStatus: "synced",
    });

    const response = await POST(webhookRequest());

    expect(response.status).toBe(200);
    expect(updateCustomerOrderPayment).toHaveBeenCalledWith({
      tenantId,
      customerId,
      orderId,
      sessionId,
      status: "paid",
      paymentIntentId: "pi_test_payment_1",
    });
    expect(syncCustomerOrderToTenant).toHaveBeenCalledWith({
      store,
      tenantId,
      hostId,
      order: expect.objectContaining({ paymentStatus: "paid" }),
    });
    expect(commitInventory).toHaveBeenCalledWith(`${orderId}-1`);
  });

  it("rejects stale sessions and does not downgrade a paid order", async () => {
    const order = {
      id: orderId,
      tenantId,
      customerId,
      status: "Confirmed",
      createdAt: "2026-10-22T12:00:00.000Z",
      items: [],
      total: 2500,
      currency: "USD",
      itemCount: 1,
      paymentStatus: "paid",
      paymentAttempt: 1,
      paymentSessionId: "cs_test_newer_session",
      backendSyncStatus: "synced",
    };
    const store = {
      getCustomerOrder: vi.fn().mockResolvedValue(order),
      updateCustomerOrderPayment: vi.fn(),
      listHosts: vi.fn().mockResolvedValue([{ id: hostId, status: "active" }]),
      listTenantsForHost: vi
        .fn()
        .mockResolvedValue([{ id: tenantId, hostId, status: "active" }]),
    };
    getPlatformStore.mockReturnValue(store);
    verifyStripeWebhookEvent.mockReturnValue(checkoutEvent());

    const staleResponse = await POST(webhookRequest());
    expect(staleResponse.status).toBe(409);
    expect(store.updateCustomerOrderPayment).not.toHaveBeenCalled();

    order.paymentSessionId = sessionId;
    verifyStripeWebhookEvent.mockReturnValue(
      checkoutEvent("checkout.session.expired"),
    );
    const expiredResponse = await POST(webhookRequest());
    expect(expiredResponse.status).toBe(200);
    expect(store.updateCustomerOrderPayment).not.toHaveBeenCalled();
    expect(syncCustomerOrderToTenant).not.toHaveBeenCalled();
  });

  it("records failed asynchronous payments without delivering the order", async () => {
    const order = {
      id: orderId,
      tenantId,
      customerId,
      status: "Confirmed",
      createdAt: "2026-10-22T12:00:00.000Z",
      items: [
        {
          productId: "product-1",
          quantity: 1,
          inventoryTracked: true,
          variantSelections: { Size: "M" },
        },
      ],
      total: 2500,
      currency: "USD",
      itemCount: 1,
      paymentStatus: "pending",
      paymentAttempt: 1,
      paymentSessionId: sessionId,
      backendSyncStatus: "not_configured",
    };
    const store = {
      getCustomerOrder: vi.fn().mockResolvedValue(order),
      updateCustomerOrderPayment: vi.fn().mockResolvedValue({
        ...order,
        paymentStatus: "failed",
      }),
      listHosts: vi.fn().mockResolvedValue([{ id: hostId, status: "active" }]),
      listTenantsForHost: vi
        .fn()
        .mockResolvedValue([{ id: tenantId, hostId, status: "active" }]),
    };
    const releaseInventory = vi.fn().mockResolvedValue(undefined);
    getPlatformStore.mockReturnValue(store);
    createTenantCatalogAdapter.mockResolvedValue({ releaseInventory });
    verifyStripeWebhookEvent.mockReturnValue(
      checkoutEvent("checkout.session.async_payment_failed"),
    );

    const response = await POST(webhookRequest());

    expect(response.status).toBe(200);
    expect(store.updateCustomerOrderPayment).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", sessionId }),
    );
    expect(releaseInventory).toHaveBeenCalledWith(`${orderId}-1`);
    expect(syncCustomerOrderToTenant).not.toHaveBeenCalled();

    store.getCustomerOrder.mockResolvedValue({
      ...order,
      paymentStatus: "failed",
    });
    const retryResponse = await POST(webhookRequest());
    expect(retryResponse.status).toBe(200);
    expect(releaseInventory).toHaveBeenCalledTimes(2);
  });

  it("retries Tenant delivery after a paid webhook was already reconciled", async () => {
    const order = {
      id: orderId,
      tenantId,
      customerId,
      status: "Confirmed",
      createdAt: "2026-10-22T12:00:00.000Z",
      items: [
        {
          productId: "product-1",
          quantity: 1,
          inventoryTracked: true,
          variantSelections: { Size: "M" },
        },
      ],
      total: 2500,
      currency: "USD",
      itemCount: 1,
      paymentStatus: "paid",
      paymentIntentId: "pi_test_payment_1",
      paymentAttempt: 1,
      paymentSessionId: sessionId,
      backendSyncStatus: "failed",
    };
    const store = {
      getCustomerOrder: vi.fn().mockResolvedValue(order),
      updateCustomerOrderPayment: vi.fn(),
      listHosts: vi.fn().mockResolvedValue([{ id: hostId, status: "active" }]),
      listTenantsForHost: vi
        .fn()
        .mockResolvedValue([{ id: tenantId, hostId, status: "active" }]),
    };
    const commitInventory = vi.fn().mockResolvedValue(undefined);
    createTenantCatalogAdapter.mockResolvedValue({ commitInventory });
    getPlatformStore.mockReturnValue(store);
    verifyStripeWebhookEvent.mockReturnValue(checkoutEvent());
    syncCustomerOrderToTenant
      .mockRejectedValueOnce(new Error("Tenant sync unavailable"))
      .mockResolvedValueOnce({
        ...order,
        backendSyncStatus: "synced",
      });

    const firstResponse = await POST(webhookRequest());
    expect(firstResponse.status).toBe(503);

    const retryResponse = await POST(webhookRequest());
    expect(retryResponse.status).toBe(200);
    expect(store.updateCustomerOrderPayment).not.toHaveBeenCalled();
    expect(syncCustomerOrderToTenant).toHaveBeenCalledTimes(2);
    expect(commitInventory).not.toHaveBeenCalled();
  });
});
