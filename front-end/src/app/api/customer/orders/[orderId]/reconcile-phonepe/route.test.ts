import { afterEach, describe, expect, it, vi } from "vitest";

const {
  getCustomerSession,
  getPlatformStore,
  getSecretVault,
  isSameOrigin,
  canAccessPermission,
  retrievePhonePeStatus,
  syncCustomerOrderToTenant,
} = vi.hoisted(() => ({
  getCustomerSession: vi.fn(),
  getPlatformStore: vi.fn(),
  getSecretVault: vi.fn(),
  isSameOrigin: vi.fn(),
  canAccessPermission: vi.fn(),
  retrievePhonePeStatus: vi.fn(),
  syncCustomerOrderToTenant: vi.fn(),
}));

vi.mock("@/lib/server/session", () => ({ getCustomerSession }));
vi.mock("@/lib/server/platform", () => ({ getPlatformStore, getSecretVault }));
vi.mock("@/lib/server/http", () => ({ isSameOrigin }));
vi.mock("@/core/tenancy/scope", () => ({ canAccessPermission }));
vi.mock("@/lib/server/phonepe-payments", () => ({
  retrievePhonePeStatus,
}));
vi.mock("@/lib/server/customer-order-sync", () => ({
  syncCustomerOrderToTenant,
}));

import { POST } from "./route";

const tenantId = "550e8400-e29b-41d4-a716-446655440000";
const hostId = "550e8400-e29b-41d4-a716-446655440010";
const customerId = "550e8400-e29b-41d4-a716-446655440020";
const orderId = "ORD-550e8400-e29b-41d4-a716-446655440001";

function request() {
  return new Request(
    `https://store.example.com/api/customer/orders/${orderId}/reconcile-phonepe`,
    {
      method: "POST",
      headers: {
        origin: "https://store.example.com",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        merchantTransactionId: orderId,
      }),
    },
  );
}

describe("POST /api/customer/orders/[orderId]/reconcile-phonepe", () => {
  afterEach(() => vi.clearAllMocks());

  it("rejects stale PhonePe merchant transaction sessions", async () => {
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
        paymentMethod: "phonepe",
        paymentStatus: "pending",
        paymentSessionId: "other-transaction",
      }),
    });

    const response = await POST(request(), {
      params: Promise.resolve({ orderId }),
    });

    expect(response.status).toBe(409);
  });

  it("returns pending while PhonePe reports PENDING", async () => {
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
        paymentMethod: "phonepe",
        paymentStatus: "pending",
        paymentAttempt: 1,
        paymentSessionId: orderId,
        total: 2500,
        items: [],
        backendSyncStatus: "pending",
      }),
      getTenantStoreSettings: vi.fn().mockResolvedValue({
        payments: {
          phonepeConfig: {
            merchantId: "merchant-test",
            credentialsRef: "secret-ref",
            mode: "test",
          },
        },
      }),
    });
    getSecretVault.mockReturnValue({
      getSecret: vi.fn().mockResolvedValue(
        JSON.stringify({
          saltKey: "test-salt",
          saltIndex: 1,
        }),
      ),
    });
    retrievePhonePeStatus.mockResolvedValue({
      transactionId: orderId,
      amount: 2500,
      state: "PENDING",
    });

    const response = await POST(request(), {
      params: Promise.resolve({ orderId }),
    });

    expect(response.status).toBe(202);
  });

  it("reconciles COMPLETED payment and syncs it to the Tenant backend", async () => {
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
      paymentMethod: "phonepe",
      paymentStatus: "pending",
      paymentAttempt: 1,
      paymentSessionId: orderId,
      total: 2500,
      items: [],
      backendSyncStatus: "pending",
    };
    const paid = { ...order, paymentStatus: "paid" };
    const synced = { ...paid, backendSyncStatus: "synced" };
    getPlatformStore.mockReturnValue({
      getCustomerOrder: vi.fn().mockResolvedValue(order),
      getTenantStoreSettings: vi.fn().mockResolvedValue({
        payments: {
          phonepeConfig: {
            merchantId: "merchant-test",
            credentialsRef: "secret-ref",
            mode: "test",
          },
        },
      }),
      updateCustomerOrderPayment: vi.fn().mockResolvedValue(paid),
      commitDiscountRedemption: vi.fn(),
    });
    getSecretVault.mockReturnValue({
      getSecret: vi.fn().mockResolvedValue(
        JSON.stringify({
          saltKey: "test-salt",
          saltIndex: 1,
        }),
      ),
    });
    retrievePhonePeStatus.mockResolvedValue({
      transactionId: orderId,
      amount: 2500,
      state: "COMPLETED",
    });
    syncCustomerOrderToTenant.mockResolvedValue(synced);

    const response = await POST(request(), {
      params: Promise.resolve({ orderId }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ order: synced });
  });
});
