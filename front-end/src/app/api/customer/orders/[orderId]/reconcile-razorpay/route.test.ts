import { afterEach, describe, expect, it, vi } from "vitest";

const {
  getCustomerSession,
  getPlatformStore,
  getSecretVault,
  isSameOrigin,
  canAccessPermission,
  syncCustomerOrderToTenant,
  verifyRazorpayPaymentSignature,
  retrieveRazorpayPayment,
} = vi.hoisted(() => ({
  getCustomerSession: vi.fn(),
  getPlatformStore: vi.fn(),
  getSecretVault: vi.fn(),
  isSameOrigin: vi.fn(),
  canAccessPermission: vi.fn(),
  syncCustomerOrderToTenant: vi.fn(),
  verifyRazorpayPaymentSignature: vi.fn(),
  retrieveRazorpayPayment: vi.fn(),
}));

vi.mock("@/lib/server/session", () => ({ getCustomerSession }));
vi.mock("@/lib/server/platform", () => ({ getPlatformStore, getSecretVault }));
vi.mock("@/lib/server/http", () => ({ isSameOrigin }));
vi.mock("@/core/tenancy/scope", () => ({ canAccessPermission }));
vi.mock("@/lib/server/customer-order-sync", () => ({
  syncCustomerOrderToTenant,
}));
vi.mock("@/lib/server/razorpay-payments", () => ({
  verifyRazorpayPaymentSignature,
  retrieveRazorpayPayment,
}));

import { POST } from "./route";

const tenantId = "550e8400-e29b-41d4-a716-446655440000";
const hostId = "550e8400-e29b-41d4-a716-446655440010";
const customerId = "550e8400-e29b-41d4-a716-446655440020";
const orderId = "ORD-550e8400-e29b-41d4-a716-446655440001";

function request() {
  return new Request(
    `https://store.example.com/api/customer/orders/${orderId}/reconcile-razorpay`,
    {
      method: "POST",
      headers: {
        origin: "https://store.example.com",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        razorpayOrderId: "order_R123",
        razorpayPaymentId: "pay_R123",
        razorpaySignature: "a".repeat(64),
      }),
    },
  );
}

describe("POST /api/customer/orders/[orderId]/reconcile-razorpay", () => {
  afterEach(() => vi.clearAllMocks());

  it("reconciles a valid signed paid Razorpay response", async () => {
    isSameOrigin.mockReturnValue(true);
    canAccessPermission.mockReturnValue(true);
    getCustomerSession.mockResolvedValue({
      userId: customerId,
      role: "customer",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["customer:orders:read"],
    });
    const order = {
      id: orderId,
      tenantId,
      customerId,
      status: "Confirmed",
      paymentMethod: "razorpay",
      paymentStatus: "pending",
      paymentAttempt: 1,
      paymentSessionId: "order_R123",
      items: [],
      total: 10000,
      currency: "INR",
      backendSyncStatus: "pending",
    };
    const paid = {
      ...order,
      paymentStatus: "paid",
      paymentIntentId: "pay_R123",
    };
    const synced = { ...paid, backendSyncStatus: "synced" };
    getPlatformStore.mockReturnValue({
      getCustomerOrder: vi.fn().mockResolvedValue(order),
      getTenantStoreSettings: vi.fn().mockResolvedValue({
        payments: {
          razorpayConfig: {
            keyId: "rzp_test_test",
            credentialsRef: "secret-ref",
          },
        },
      }),
      updateCustomerOrderPayment: vi.fn().mockResolvedValue(paid),
      commitDiscountRedemption: vi.fn(),
    });
    getSecretVault.mockReturnValue({
      getSecret: vi.fn().mockResolvedValue(
        JSON.stringify({
          keyId: "rzp_test_test",
          keySecret: "test-secret",
        }),
      ),
    });
    verifyRazorpayPaymentSignature.mockReturnValue(true);
    retrieveRazorpayPayment.mockResolvedValue({
      id: "pay_R123",
      orderId: "order_R123",
      amount: 10000,
      currency: "INR",
    });
    syncCustomerOrderToTenant.mockResolvedValue(synced);

    const response = await POST(request(), {
      params: Promise.resolve({ orderId }),
    });

    expect(response.status).toBe(200);
    expect(verifyRazorpayPaymentSignature).toHaveBeenCalledWith(
      expect.objectContaining({
        keySecret: "test-secret",
        paymentId: "pay_R123",
      }),
    );
  });

  it("rejects an invalid payment signature", async () => {
    isSameOrigin.mockReturnValue(true);
    canAccessPermission.mockReturnValue(true);
    getCustomerSession.mockResolvedValue({
      userId: customerId,
      role: "customer",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["customer:orders:read"],
    });
    getPlatformStore.mockReturnValue({
      getCustomerOrder: vi.fn().mockResolvedValue({
        id: orderId,
        tenantId,
        customerId,
        paymentMethod: "razorpay",
        paymentStatus: "pending",
        paymentSessionId: "order_R123",
      }),
      getTenantStoreSettings: vi.fn().mockResolvedValue({
        payments: {},
      }),
    });
    process.env.RAZORPAY_KEY_SECRET = "test-secret";
    verifyRazorpayPaymentSignature.mockReturnValue(false);

    const response = await POST(request(), {
      params: Promise.resolve({ orderId }),
    });

    expect(response.status).toBe(400);
  });

  it("rejects a provider payment whose amount or order does not match", async () => {
    isSameOrigin.mockReturnValue(true);
    canAccessPermission.mockReturnValue(true);
    getCustomerSession.mockResolvedValue({
      userId: customerId,
      role: "customer",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["customer:orders:read"],
    });
    getPlatformStore.mockReturnValue({
      getCustomerOrder: vi.fn().mockResolvedValue({
        id: orderId,
        tenantId,
        customerId,
        paymentMethod: "razorpay",
        paymentStatus: "pending",
        paymentAttempt: 1,
        paymentSessionId: "order_R123",
        total: 10000,
        currency: "INR",
        items: [],
        backendSyncStatus: "pending",
      }),
      getTenantStoreSettings: vi.fn().mockResolvedValue({
        payments: {
          razorpayConfig: {
            keyId: "rzp_test_test",
            credentialsRef: "secret-ref",
          },
        },
      }),
    });
    getSecretVault.mockReturnValue({
      getSecret: vi.fn().mockResolvedValue(
        JSON.stringify({
          keyId: "rzp_test_test",
          keySecret: "test-secret",
        }),
      ),
    });
    verifyRazorpayPaymentSignature.mockReturnValue(true);
    retrieveRazorpayPayment.mockResolvedValue({
      id: "pay_R123",
      orderId: "order_R123",
      amount: 9999,
      currency: "INR",
    });

    const response = await POST(request(), {
      params: Promise.resolve({ orderId }),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "payment_details_mismatch",
    });
  });

  it("rejects a stale Razorpay order session", async () => {
    isSameOrigin.mockReturnValue(true);
    canAccessPermission.mockReturnValue(true);
    getCustomerSession.mockResolvedValue({
      userId: customerId,
      role: "customer",
      scope: { kind: "tenant", id: tenantId, hostId },
      permissions: ["customer:orders:read"],
    });
    getPlatformStore.mockReturnValue({
      getCustomerOrder: vi.fn().mockResolvedValue({
        id: orderId,
        tenantId,
        customerId,
        paymentMethod: "razorpay",
        paymentStatus: "pending",
        paymentSessionId: "order_other",
      }),
    });

    const response = await POST(request(), {
      params: Promise.resolve({ orderId }),
    });

    expect(response.status).toBe(409);
  });
});
