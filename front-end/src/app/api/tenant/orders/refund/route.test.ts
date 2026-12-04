import { afterEach, describe, expect, it, vi } from "vitest";

const {
  getTenantPortalSession,
  getPlatformStore,
  createStripeRefund,
  createRazorpayRefund,
  createPhonePeRefund,
  getSecretVault,
} = vi.hoisted(() => ({
  getTenantPortalSession: vi.fn(),
  getPlatformStore: vi.fn(),
  createStripeRefund: vi.fn(),
  createRazorpayRefund: vi.fn(),
  createPhonePeRefund: vi.fn(),
  getSecretVault: vi.fn(),
}));

vi.mock("@/lib/server/session", () => ({ getTenantPortalSession }));
vi.mock("@/lib/server/platform", () => ({ getPlatformStore, getSecretVault }));
vi.mock("@/lib/server/stripe-payments", () => ({ createStripeRefund }));
vi.mock("@/lib/server/razorpay-payments", () => ({ createRazorpayRefund }));
vi.mock("@/lib/server/phonepe-payments", () => ({ createPhonePeRefund }));

import { POST } from "./route";

const tenantId = "550e8400-e29b-41d4-a716-446655440000";
const hostId = "550e8400-e29b-41d4-a716-446655440010";
const orderId = "ORD-550e8400-e29b-41d4-a716-446655440001";

function refundRequest() {
  return new Request("http://store.localhost:3000/api/tenant/orders/refund", {
    method: "POST",
    headers: {
      host: "store.localhost:3000",
      origin: "http://store.localhost:3000",
      "content-type": "application/json",
    },
    body: JSON.stringify({ orderId }),
  });
}

describe("POST /api/tenant/orders/refund", () => {
  afterEach(() => vi.clearAllMocks());

  it("requests a full refund for an authorized paid Stripe order", async () => {
    getTenantPortalSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440020",
      role: "tenant_owner",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: [
        "tenant:read",
        "tenant:write",
        "orders:write",
        "refunds:write",
      ],
    });
    const order = {
      id: orderId,
      tenantId,
      customerId: "550e8400-e29b-41d4-a716-446655440030",
      status: "Confirmed",
      paymentMethod: "stripe",
      paymentStatus: "paid",
      paymentIntentId: "pi_test_1",
      total: 2500,
      items: [],
    };
    getPlatformStore.mockReturnValue({
      consumeRateLimit: vi.fn().mockResolvedValue(true),
      listTenantOrders: vi.fn().mockResolvedValue([order]),
      getTenantStoreSettings: vi.fn().mockResolvedValue({
        payments: {
          stripe: true,
          stripeConnectConfig: { accountId: "acct_tenant_test" },
        },
      }),
      appendAuditEvent: vi.fn().mockResolvedValue(undefined),
    });
    createStripeRefund.mockResolvedValue({
      id: "re_test_1",
      status: "succeeded",
    });

    const response = await POST(refundRequest());

    expect(response.status).toBe(200);
    expect(createStripeRefund).toHaveBeenCalledWith({
      order,
      paymentIntentId: "pi_test_1",
      connectedAccountId: "acct_tenant_test",
    });
  });

  it("rejects a Stripe order whose refund balance is exhausted", async () => {
    getTenantPortalSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440020",
      role: "tenant_owner",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["orders:write", "refunds:write"],
    });
    getPlatformStore.mockReturnValue({
      consumeRateLimit: vi.fn().mockResolvedValue(true),
      listTenantOrders: vi.fn().mockResolvedValue([
        {
          id: orderId,
          paymentMethod: "stripe",
          paymentStatus: "paid",
          paymentIntentId: "pi_test_1",
          total: 2500,
          refundedAmount: 2500,
        },
      ]),
    });

    const response = await POST(refundRequest());

    expect(response.status).toBe(409);
    expect(createStripeRefund).not.toHaveBeenCalled();
  });

  it("requests the remaining Razorpay balance after a partial refund", async () => {
    getTenantPortalSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440020",
      role: "tenant_owner",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["orders:write", "refunds:write"],
    });
    const order = {
      id: orderId,
      tenantId,
      customerId: "550e8400-e29b-41d4-a716-446655440030",
      status: "Confirmed",
      paymentMethod: "razorpay",
      paymentStatus: "paid",
      paymentIntentId: "pay_test_1",
      total: 2500,
      refundedAmount: 500,
      items: [],
    };
    getPlatformStore.mockReturnValue({
      consumeRateLimit: vi.fn().mockResolvedValue(true),
      listTenantOrders: vi.fn().mockResolvedValue([order]),
      appendAuditEvent: vi.fn().mockResolvedValue(undefined),
    });
    createRazorpayRefund.mockResolvedValue({
      id: "rfnd_test_1",
      status: "processed",
    });

    const response = await POST(refundRequest());

    expect(response.status).toBe(200);
    expect(createRazorpayRefund).toHaveBeenCalledWith({
      order,
      paymentIntentId: "pay_test_1",
    });
  });

  it("rejects a Razorpay order whose remaining refund balance is exhausted", async () => {
    getTenantPortalSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440020",
      role: "tenant_owner",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["orders:write", "refunds:write"],
    });
    getPlatformStore.mockReturnValue({
      consumeRateLimit: vi.fn().mockResolvedValue(true),
      listTenantOrders: vi.fn().mockResolvedValue([
        {
          id: orderId,
          paymentMethod: "razorpay",
          paymentStatus: "paid",
          paymentIntentId: "pay_test_1",
          total: 2500,
          refundedAmount: 2500,
        },
      ]),
    });

    const response = await POST(refundRequest());

    expect(response.status).toBe(409);
    expect(createRazorpayRefund).not.toHaveBeenCalled();
  });

  it("requests the remaining PhonePe refund balance with tenant credentials", async () => {
    getTenantPortalSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440020",
      role: "tenant_owner",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["orders:write", "refunds:write"],
    });
    const order = {
      id: orderId,
      tenantId,
      customerId: "550e8400-e29b-41d4-a716-446655440030",
      status: "Confirmed",
      paymentMethod: "phonepe",
      paymentStatus: "paid",
      paymentSessionId: orderId,
      total: 2500,
      refundedAmount: 500,
      items: [],
    };
    getPlatformStore.mockReturnValue({
      consumeRateLimit: vi.fn().mockResolvedValue(true),
      listTenantOrders: vi.fn().mockResolvedValue([order]),
      getTenantStoreSettings: vi.fn().mockResolvedValue({
        payments: {
          phonepeConfig: {
            merchantId: "merchant-test",
            credentialsRef: "phonepe-secret",
            mode: "test",
          },
        },
      }),
      appendAuditEvent: vi.fn().mockResolvedValue(undefined),
    });
    getSecretVault.mockReturnValue({
      getSecret: vi
        .fn()
        .mockResolvedValue(
          JSON.stringify({ saltKey: "salt-key-test", saltIndex: 1 }),
        ),
    });
    createPhonePeRefund.mockResolvedValue({
      merchantRefundId: "REF-phonepe-1",
    });

    const response = await POST(refundRequest());

    expect(response.status).toBe(200);
    expect(createPhonePeRefund).toHaveBeenCalledWith({
      order,
      merchantId: "merchant-test",
      merchantTransactionId: orderId,
      saltKey: "salt-key-test",
      saltIndex: 1,
      mode: "test",
    });
  });

  it("rejects a COD or unpaid order", async () => {
    getTenantPortalSession.mockResolvedValue({
      userId: "550e8400-e29b-41d4-a716-446655440020",
      role: "tenant_owner",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["orders:write", "refunds:write"],
    });
    getPlatformStore.mockReturnValue({
      consumeRateLimit: vi.fn().mockResolvedValue(true),
      listTenantOrders: vi.fn().mockResolvedValue([
        {
          id: orderId,
          paymentMethod: "cash_on_delivery",
          paymentStatus: "cod_due",
        },
      ]),
    });

    const response = await POST(refundRequest());

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "order_not_refundable" });
  });
});
