import { afterEach, describe, expect, it, vi } from "vitest";

const { verifyPhonePeCallback, getPlatformStore, getSecretVault } = vi.hoisted(() => ({
  verifyPhonePeCallback: vi.fn(),
  getPlatformStore: vi.fn(),
  getSecretVault: vi.fn(),
}));

vi.mock("@/lib/server/phonepe-payments", () => ({
  verifyPhonePeCallback,
}));
vi.mock("@/lib/server/platform", () => ({
  getPlatformStore,
  getSecretVault,
}));
vi.mock("@/adapters/data/rest/tenant-catalog", () => ({
  createTenantCatalogAdapter: vi.fn(() => ({
    restoreInventory: vi.fn().mockResolvedValue(undefined),
  })),
}));
vi.mock("@/adapters/data/rest/tenant-orders", () => ({
  createTenantOrderAdapter: vi.fn(() => ({
    updateOrderStatus: vi.fn().mockResolvedValue(undefined),
  })),
}));
vi.mock("@/lib/server/customer-order-sync", () => ({
  syncCustomerOrderToTenant: vi.fn(),
}));

import { POST } from "./route";

describe("POST /api/webhooks/phonepe", () => {
  afterEach(() => vi.clearAllMocks());

  it("rejects invalid JSON callbacks", async () => {
    const response = await POST(
      new Request("https://store.example.com/api/webhooks/phonepe", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-verify": "test###1",
        },
        body: "{invalid",
      }),
    );

    expect(response.status).toBe(400);
    expect(verifyPhonePeCallback).not.toHaveBeenCalled();
  });

  it("rejects malformed base64 wrapped callbacks", async () => {
    const response = await POST(
      new Request("https://store.example.com/api/webhooks/phonepe", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-verify": "test###1",
        },
        body: JSON.stringify({ response: "***" }),
      }),
    );

    expect(response.status).toBe(400);
  });

  it("reconciles a completed full PhonePe refund", async () => {
    verifyPhonePeCallback.mockReturnValue(true);
    const tenantId = "550e8400-e29b-41d4-a716-446655440000";
    const hostId = "550e8400-e29b-41d4-a716-446655440010";
    const customerId = "550e8400-e29b-41d4-a716-446655440020";
    const orderId = "ORD-550e8400-e29b-41d4-a716-446655440001";
    const order = {
      id: orderId,
      tenantId,
      customerId,
      status: "Confirmed",
      paymentMethod: "phonepe",
      paymentStatus: "paid",
      paymentSessionId: orderId,
      paymentAttempt: 0,
      total: 2500,
      currency: "INR",
      items: [],
    };
    const store = {
      listHosts: vi.fn().mockResolvedValue([{ id: hostId }]),
      listTenantsForHost: vi.fn().mockResolvedValue([{ id: tenantId }]),
      getTenantStoreSettings: vi.fn().mockResolvedValue({
        payments: {
          phonepeConfig: {
            merchantId: "merchant-test",
            credentialsRef: "phonepe-secret",
            mode: "test",
          },
        },
      }),
      listTenantOrders: vi.fn().mockResolvedValue([order]),
      getCustomerOrder: vi.fn().mockResolvedValue(order),
      updateCustomerOrderPayment: vi.fn().mockResolvedValue({
        ...order,
        paymentStatus: "refunded",
      }),
      cancelDiscountRedemption: vi.fn().mockResolvedValue(undefined),
      updateCustomerOrderStatus: vi.fn().mockResolvedValue(undefined),
      appendAuditEvent: vi.fn().mockResolvedValue(undefined),
    };
    getPlatformStore.mockReturnValue(store);
    getSecretVault.mockReturnValue({
      getSecret: vi.fn().mockResolvedValue(
        JSON.stringify({ saltKey: "test-salt-key", saltIndex: 1 }),
      ),
    });
    const payload = {
      merchantId: "merchant-test",
      merchantTransactionId: orderId,
      merchantRefundId: "REF-phonepe-1",
      amount: 2500,
      state: "COMPLETED",
    };
    const encoded = Buffer.from(JSON.stringify(payload)).toString("base64");

    const response = await POST(
      new Request("https://store.example.com/api/webhooks/phonepe", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-verify": "test###1",
        },
        body: JSON.stringify({ response: encoded }),
      }),
    );

    expect(response.status).toBe(200);
    expect(store.updateCustomerOrderPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId,
        status: "refunded",
        refundedAmount: 2500,
      }),
    );
  });
});
